package store

import (
	"context"
	"encoding/json"
	"errors"
	"net/url"
	"strconv"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/config"
	"github.com/aws/aws-sdk-go-v2/credentials"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"
)

const versionKey = "!REVISION"
const MaxChanges = 99 // TransactWriteItems permits 100 operations, including the revision.

type dynamo struct {
	db    *dynamodb.Client
	table string
	cache warmCache
}

// An explicit emulator URL never receives a user's configured AWS credentials.
func NewDynamo(ctx context.Context, table, endpoint string) (Repository, error) {
	if table == "" {
		return nil, ErrInvalid
	}
	opt := []func(*config.LoadOptions) error{config.WithRegion("ap-southeast-1")}
	if endpoint != "" {
		u, err := url.Parse(endpoint)
		if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Hostname() == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" {
			return nil, errors.New("invalid DynamoDB Local endpoint")
		}
		opt = append(opt, config.WithCredentialsProvider(credentials.NewStaticCredentialsProvider("local", "local", "")))
	}
	cfg, err := config.LoadDefaultConfig(ctx, opt...)
	if err != nil {
		return nil, err
	}
	db := dynamodb.NewFromConfig(cfg, func(o *dynamodb.Options) {
		if endpoint != "" {
			o.BaseEndpoint = aws.String(endpoint)
		}
	})
	return &dynamo{db: db, table: table}, nil
}

type item = map[string]types.AttributeValue

func str(v string) types.AttributeValue { return &types.AttributeValueMemberS{Value: v} }
func num(v int64) types.AttributeValue {
	return &types.AttributeValueMemberN{Value: strconv.FormatInt(v, 10)}
}
func readString(i item, key string) string {
	if v, ok := i[key].(*types.AttributeValueMemberS); ok {
		return v.Value
	}
	return ""
}
func primary(pk, sk string) item { return item{"PK": str(pk), "SK": str(sk)} }

func (d *dynamo) version(ctx context.Context, pk string) (int64, error) {
	out, err := d.db.GetItem(ctx, &dynamodb.GetItemInput{
		TableName: &d.table, Key: primary(pk, versionKey), ConsistentRead: aws.Bool(true),
	})
	if err != nil {
		return 0, err
	}
	if len(out.Item) == 0 {
		return 0, nil
	}
	n, ok := out.Item["revision"].(*types.AttributeValueMemberN)
	if !ok {
		return 0, ErrInvalid
	}
	version, err := strconv.ParseInt(n.Value, 10, 64)
	if err != nil || version < 1 {
		return 0, ErrInvalid
	}
	return version, nil
}

// Load uses only the authenticated PK (no Scan). DynamoDB's consistent Query
// isn't a snapshot across pages; the revision fence detects concurrent writes.
// Direct TTL expiry is asynchronous and must never authorize a device session.
func (d *dynamo) Load(ctx context.Context, user string) ([]Record, int64, error) {
	if !validUser(user) {
		return nil, 0, ErrInvalid
	}
	pk := "USER#" + user
	for attempt := 0; attempt < 3; attempt++ {
		before, err := d.version(ctx, pk)
		if err != nil {
			return nil, 0, err
		}
		if rows, ok := d.cache.read(user, before, time.Now()); ok {
			return rows, before, nil
		}
		pages := dynamodb.NewQueryPaginator(d.db, &dynamodb.QueryInput{
			TableName: &d.table, KeyConditionExpression: aws.String("PK = :pk"),
			ExpressionAttributeValues: item{":pk": str(pk)}, ConsistentRead: aws.Bool(true),
		})
		records := []Record{}
		for pages.HasMorePages() {
			page, err := pages.NextPage(ctx)
			if err != nil {
				return nil, 0, err
			}
			for _, i := range page.Items {
				if readString(i, "PK") != pk {
					return nil, 0, ErrInvalid
				}
				if readString(i, "SK") == versionKey {
					continue
				}
				r := Record{Kind: readString(i, "kind"), ID: readString(i, "id"), Data: json.RawMessage(readString(i, "body"))}
				if sk, err := sortKey(r); err != nil || sk != readString(i, "SK") || !json.Valid(r.Data) {
					return nil, 0, ErrInvalid
				}
				records = append(records, r)
			}
		}
		after, err := d.version(ctx, pk)
		if err != nil {
			return nil, 0, err
		}
		if before == after {
			d.cache.fill(user, after, records, time.Now())
			return records, after, nil
		}
	}
	return nil, 0, ErrConflict
}

func projectedItem(pk string, op change) (item, int, error) {
	r := op.record
	ix, err := project(pk, op.sk, r)
	if err != nil {
		return nil, 0, err
	}
	// Strings preserve the JSON types and precision verbatim. Leave the
	// optional sparse-index attributes absent, rather than empty strings.
	i := primary(pk, op.sk)
	i["kind"] = str(r.Kind)
	i["id"] = str(r.ID)
	i["body"] = str(string(r.Data))
	if ix.GSI1PK != "" {
		i["GSI1PK"] = str(ix.GSI1PK)
		i["GSI1SK"] = str(ix.GSI1SK)
	}
	if ix.GSI2PK != "" {
		i["GSI2PK"] = str(ix.GSI2PK)
		i["GSI2SK"] = str(ix.GSI2SK)
	}
	size := 0
	for k, attr := range i {
		size += len(k) + len(attr.(*types.AttributeValueMemberS).Value)
	}
	if ix.TTL > 0 {
		i["ttl"] = num(ix.TTL)
		size += 24
	}
	if size > 400*1024 {
		return nil, 0, ErrTooLarge
	}
	return i, size, nil
}

func (d *dynamo) Apply(ctx context.Context, user string, version int64, puts, deletes []Record) error {
	if len(puts)+len(deletes) > MaxChanges {
		return ErrTooLarge
	}
	ops, err := changes(user, version, puts, deletes)
	if err != nil {
		return err
	}
	pk := "USER#" + user
	meta := primary(pk, versionKey)
	meta["revision"] = num(version + 1)
	guard := &types.Put{TableName: &d.table, Item: meta, ConditionExpression: aws.String("attribute_not_exists(PK)")}
	if version != 0 {
		guard.ConditionExpression = aws.String("#rev = :version")
		guard.ExpressionAttributeNames = map[string]string{"#rev": "revision"}
		guard.ExpressionAttributeValues = item{":version": num(version)}
	}
	writes := []types.TransactWriteItem{{Put: guard}}
	total := len(pk) + 64
	for _, op := range ops {
		if op.remove {
			writes = append(writes, types.TransactWriteItem{Delete: &types.Delete{TableName: &d.table, Key: primary(pk, op.sk)}})
			total += len(pk) + len(op.sk) + 4
			continue
		}
		i, size, err := projectedItem(pk, op)
		if err != nil {
			return err
		}
		total += size
		put := &types.Put{TableName: &d.table, Item: i}
		if isGuard(op.sk) {
			put.ConditionExpression = aws.String("attribute_not_exists(SK)")
		}
		writes = append(writes, types.TransactWriteItem{Put: put})
	}
	if total > 4*1024*1024 {
		return ErrTooLarge
	}
	_, err = d.db.TransactWriteItems(ctx, &dynamodb.TransactWriteItemsInput{TransactItems: writes})
	if err == nil {
		d.cache.advance(user, version, ops, time.Now())
		return nil
	}
	var canceled *types.TransactionCanceledException
	if errors.As(err, &canceled) {
		for _, reason := range canceled.CancellationReasons {
			switch aws.ToString(reason.Code) {
			case "ConditionalCheckFailed", "TransactionConflict":
				return ErrConflict
			}
		}
	}
	return err
}
