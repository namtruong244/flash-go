// Maintenance is fail-closed without explicit pool/table configuration.
package main

import (
	"context"
	"encoding/json"
	"log"
	"os"
	"time"

	"github.com/aws/aws-lambda-go/lambda"
	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/config"
	cognito "github.com/aws/aws-sdk-go-v2/service/cognitoidentityprovider"
	"github.com/namtruong244/flash-go/backend/internal/auth"
	"github.com/namtruong244/flash-go/backend/internal/store"
	"github.com/namtruong244/flash-go/backend/internal/store/r2"
)

type entry struct {
	Status        string
	PurgeAt       string
	DeckID        string
	NoteID        string
	SessionID     string
	CardID        string
	ReviewEventID string
}

func recordMeta(r store.Record) entry { var v entry; _ = json.Unmarshal(r.Data, &v); return v }
func expired(v entry, t time.Time) bool {
	d, e := time.Parse(time.RFC3339Nano, v.PurgeAt)
	return v.Status == "trashed" && e == nil && !d.After(t)
}
func selectExpired(rs []store.Record, t time.Time) []store.Record {
	deck, note, card := map[string]bool{}, map[string]bool{}, map[string]bool{}
	for _, r := range rs {
		m := recordMeta(r)
		if r.Kind == "deck" && expired(m, t) {
			deck[m.DeckID] = true
		}
	}
	for _, r := range rs {
		m := recordMeta(r)
		if r.Kind == "note" && (expired(m, t) || deck[m.DeckID]) {
			note[m.NoteID] = true
		}
	}
	for _, r := range rs {
		m := recordMeta(r)
		if r.Kind == "card" && (deck[m.DeckID] || note[m.NoteID]) {
			card[m.CardID] = true
		}
	}
	out := []store.Record{}
	add := func(pred func(store.Record, entry) bool) {
		for _, r := range rs {
			if pred(r, recordMeta(r)) {
				out = append(out, r)
			}
		}
	}
	// Delete dependants first so a subsequent run can still identify a partially purged parent.
	add(func(r store.Record, m entry) bool {
		return (r.Kind == "review" || (r.Kind == "revEvent" || r.Kind == "revevent")) && (card[m.CardID] || note[m.NoteID] || deck[m.DeckID]) || r.Kind == "session" && deck[m.DeckID]
	})
	add(func(r store.Record, m entry) bool { return r.Kind == "card" && card[m.CardID] })
	add(func(r store.Record, m entry) bool { return r.Kind == "note" && note[m.NoteID] })
	add(func(r store.Record, m entry) bool { return r.Kind == "deck" && deck[m.DeckID] })
	return out
}
func main() {
	table, pool := os.Getenv("DYNAMODB_TABLE"), os.Getenv("COGNITO_USER_POOL_ID")
	if table == "" || pool == "" {
		log.Fatal("DYNAMODB_TABLE and COGNITO_USER_POOL_ID are required")
	}
	ctx := context.Background()
	cfg, e := config.LoadDefaultConfig(ctx)
	if e != nil {
		log.Fatal(e)
	}
	db, e := store.NewDynamo(ctx, table, "")
	if e != nil {
		log.Fatal(e)
	}
	users := cognito.NewFromConfig(cfg)
	var rm objectRemover
	if os.Getenv("R2_GC_ENABLED") == "true" {
		if e := auth.LoadParameters(ctx); e != nil {
			log.Fatal(e)
		}
		client, e := r2.New(os.Getenv("R2_ACCOUNT_ID"), os.Getenv("R2_ACCESS_KEY_ID"), os.Getenv("R2_SECRET_ACCESS_KEY"), os.Getenv("R2_BUCKET"), os.Getenv("MEDIA_BASE_URL"))
		if e != nil {
			log.Fatal(e)
		}
		rm = client
	}
	lambda.Start(func(ctx context.Context) (map[string]int, error) {
		now := time.Now().UTC()
		out := map[string]int{"usersChecked": 0, "recordsPurged": 0, "mediaPurged": 0, "pendingDeckProjections": 0}
		iter := cognito.NewListUsersPaginator(users, &cognito.ListUsersInput{UserPoolId: aws.String(pool)})
		for iter.HasMorePages() {
			pg, e := iter.NextPage(ctx)
			if e != nil {
				return nil, e
			}
			for _, u := range pg.Users {
				var sub string
				for _, a := range u.Attributes {
					if aws.ToString(a.Name) == "sub" {
						sub = aws.ToString(a.Value)
						break
					}
				}
				if sub == "" {
					continue
				}
				out["usersChecked"]++
				for batches := 0; batches < 250; batches++ {
					rs, v, e := db.Load(ctx, sub)
					if e != nil {
						return nil, e
					}
					expired := selectExpired(rs, now)
					if len(expired) == 0 {
						if store.HasDeckQueueWork(rs) {
							pending, e := store.ReconcileDeckQueues(ctx, db, sub, "", 250)
							if e != nil {
								return nil, e
							}
							if pending {
								out["pendingDeckProjections"]++
							}
						}
						break
					}
					n := min(len(expired), 99)
					if e = db.Apply(ctx, sub, v, nil, expired[:n]); e != nil {
						return nil, e
					}
					out["recordsPurged"] += n
				}
				if rm != nil {
					n, e := purgeMedia(ctx, db, rm, sub, now)
					if e != nil {
						return nil, e
					}
					out["mediaPurged"] += n
				}
			}
		}
		return out, nil
	})
}
