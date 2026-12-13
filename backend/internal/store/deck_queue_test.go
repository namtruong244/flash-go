package store

import (
	"fmt"
	"net/url"
	"os"
	"slices"
	"testing"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
)

func TestDeckQueueDynamoLocal(t *testing.T) {
	endpoint := os.Getenv("DYNAMODB_TEST_ENDPOINT")
	if endpoint == "" {
		t.Skip("DYNAMODB_TEST_ENDPOINT not configured")
	}
	u, err := url.Parse(endpoint)
	if err != nil || u.Scheme != "http" || !slices.Contains([]string{"localhost", "127.0.0.1", "::1"}, u.Hostname()) {
		t.Fatal("expected loopback")
	}
	ctx := t.Context()
	repo, err := NewDynamo(ctx, "flash-go", endpoint)
	if err != nil {
		t.Fatal(err)
	}
	d := repo.(*dynamo)
	owner := fmt.Sprintf("test-queue-%d", time.Now().UnixNano())
	queue := func(want int) {
		t.Helper()
		query := &dynamodb.QueryInput{TableName: &d.table, IndexName: aws.String("GSI2"), KeyConditionExpression: aws.String("GSI2PK = :pk"), ExpressionAttributeValues: item{":pk": str("USER#" + owner + "#QUEUE")}}
		for range 25 {
			result, e := d.db.Query(ctx, query)
			if e != nil {
				t.Fatal(e)
			}
			if len(result.Items) == want {
				return
			}
			time.Sleep(50 * time.Millisecond)
		}
		t.Fatalf("queue membership did not reach %d", want)
	}
	records := []Record{record("deck", "words", `{"deckId":"words","status":"active"}`)}
	for i := range 205 {
		records = append(records, record("card", fmt.Sprint(i), fmt.Sprintf(`{"createdAt":"2026-12-11T01:00:00Z","deckId":"words","fsrs":{"state":"new"},"status":"active","suspended":%t}`, i < 3)))
	}
	var rev int64
	for group := range slices.Chunk(records, MaxChanges) {
		if e := repo.Apply(ctx, owner, rev, group, nil); e != nil {
			t.Fatal(e)
		}
		rev++
	}
	queue(202)
	for _, status := range []string{"archived", "active", "trashed", "active"} {
		_, rev, e := repo.Load(ctx, owner)
		if e != nil {
			t.Fatal(e)
		}
		transition := []Record{record("deck", "words", `{"deckId":"words","status":"`+status+`"}`), record(DeckQueue, "words", `{"job":"test"}`)}
		if e = repo.Apply(ctx, owner, rev, transition, nil); e != nil {
			t.Fatal(e)
		}
		if pending, e := ReconcileDeckQueues(ctx, repo, owner, "words", 1); e != nil || !pending {
			t.Fatal("did not stop after one batch", pending, e)
		}
		if pending, e := ReconcileDeckQueues(ctx, repo, owner, "", 8); e != nil || pending {
			t.Fatal("did not finish", pending, e)
		}
		if status == "active" {
			queue(202)
		} else {
			queue(0)
		}
	}
}
