package store

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"os"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
)

func record(kind, id, data string) Record {
	return Record{Kind: kind, ID: id, Data: json.RawMessage(data)}
}

func TestKeysAndIndexes(t *testing.T) {
	const ts = "2026-12-12T01:02:03Z"
	for _, c := range []struct {
		r                      Record
		sk, pk1, sk1, pk2, sk2 string
	}{
		{record("profile", "me", "{}"), "PROFILE", "", "", "", ""},
		{record("device", "d", "{}"), "DEVICE#d", "", "", "", ""},
		{record("preset", "p", "{}"), "PRESET#p", "", "", "", ""},
		{record("noteType", "type", "{}"), "NOTETYPE#type", "", "", "", ""},
		{record("note", "n", `{"status":"active","updatedAt":"`+ts+`"}`), "NOTE#n", "USER#a#NOTES", "UPDATED#" + ts + "#n", "", ""},
		{record("deck", "d", `{"status":"trashed","purgeAt":"`+ts+`"}`), "DECK#d", "USER#a#TRASH", "EXPIRES#" + ts + "#DECK#d", "", ""},
		{record("session", "s", `{"status":"paused","updatedAt":"`+ts+`"}`), "SESSION#s", "USER#a#SESSIONS", "ACTIVE#" + ts + "#s", "", ""},
		{record("review", "e", `{"cardId":"c","reviewedAt":"`+ts+`"}`), "REVIEW#" + ts + "#e", "USER#a#CARD#c", "REVIEW#" + ts + "#e", "", ""},
		{record("daily", "2026-12-12#ALL", "{}"), "DAILY#2026-12-12#ALL", "", "", "", ""},
		{record("card", "c", `{"cardKey":"cloze:1","noteId":"n","status":"active","deckId":"d","fsrs":{"state":"review","due":"`+ts+`"}}`), "CARD#c", "USER#a#NOTE#n", "CARD#cloze:1", "USER#a#QUEUE", "DUE#" + ts + "#d#c"},
		{record("card", "c", `{"status":"active","deckId":"d","createdAt":"`+ts+`","fsrs":{"state":"new"}}`), "CARD#c", "", "", "USER#a#QUEUE", "NEW#d#" + ts + "#c"},
	} {
		sk, err := sortKey(c.r)
		if err != nil || sk != c.sk {
			t.Errorf("%v: got %q %v, want %q", c.r, sk, err, c.sk)
		}
		ix, err := project("USER#a", sk, c.r)
		if err != nil || ix.GSI1PK != c.pk1 || ix.GSI1SK != c.sk1 || ix.GSI2PK != c.pk2 || ix.GSI2SK != c.sk2 {
			t.Errorf("unexpected projections for %q: %+v %v", sk, ix, err)
		}
	}
	for _, field := range []string{`"suspended":true`, `"queueDisabled":true`, `"status":"archived"`, `"deckStatus":"trashed"`, `"noteStatus":"trashed"`} {
		r := record("card", "id", `{"status":"active","deckId":"deck","createdAt":"2026-12-11T01:33:00Z","fsrs":{"state":"new"},`+field+`,"ttl":2000000000,"GSI2PK":"USER#b#QUEUE"}`)
		i, _, err := projectedItem("USER#a", change{record: r, sk: "CARD#id"})
		if err != nil || i["GSI2PK"] != nil || i["GSI2SK"] != nil || i["ttl"] == nil {
			t.Errorf("wrong sparse index/expiry for %s: %v %v", field, i, err)
		}
	}
}

func TestMemory(t *testing.T) { exercise(t, NewMemory()) }

func exercise(t *testing.T, repo Repository) {
	t.Helper()
	ctx := context.Background()
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		t.Fatal(err)
	}
	user := "test-" + hex.EncodeToString(b[:])
	empty, v, err := repo.Load(ctx, user)
	if err != nil || len(empty) != 0 || v != 0 {
		t.Fatal("not empty", v, err)
	}
	p := []Record{record("profile", "me", `{"displayName":"Joe"}`), record("deck", "deck1", `{"status":"active"}`), record("revEvent", "evt", "{}")}
	if err := repo.Apply(ctx, user, 0, p, nil); err != nil {
		t.Fatal(err)
	}
	p[0].Data[0] = 'X'
	rows, v, err := repo.Load(ctx, user)
	if err != nil || len(rows) != 3 || v != 1 || !slices.ContainsFunc(rows, func(r Record) bool { return string(r.Data) == `{"displayName":"Joe"}` }) {
		t.Fatal(rows, v, err)
	}
	rows[0].Data[0] = 'Y'
	if err := repo.Apply(ctx, user, 0, nil, p[1:2]); !errors.Is(err, ErrConflict) {
		t.Fatalf("stale version not rejected: %v", err)
	}
	if err := repo.Apply(ctx, user, 1, p[2:], p[1:2]); !errors.Is(err, ErrConflict) {
		t.Fatalf("duplicate event not rejected: %v", err)
	}
	rows, v, err = repo.Load(ctx, user)
	if err != nil || len(rows) != 3 || v != 1 || !json.Valid(rows[0].Data) {
		t.Fatalf("partial write or data alias %+v %v %v", rows, v, err)
	}
	other, v2, err := repo.Load(ctx, user+"-2")
	if err != nil || v2 != 0 || len(other) > 0 {
		t.Fatal(other, v2, err)
	}
	if err := repo.Apply(ctx, user, 1, nil, p[1:2]); err != nil {
		t.Fatal(err)
	}
	rows, v, err = repo.Load(ctx, user)
	if err != nil || v != 2 || len(rows) != 2 {
		t.Fatal(rows, v, err)
	}
	if err := repo.Apply(ctx, user, v, nil, rows); err != nil {
		t.Fatal(err)
	}
}

func TestBadInput(t *testing.T) {
	ctx := context.Background()
	repo := NewMemory()
	if _, _, err := repo.Load(ctx, "x#NOTES"); !errors.Is(err, ErrInvalid) {
		t.Fatal(err)
	}
	for _, records := range [][]Record{
		{record("bad#kind", "id", "{}")}, {record("note", "id", "null")}, {record("note", "", "{}")},
		{record("profile", "a", "{}"), record("profile", "b", "{}")},
	} {
		if err := repo.Apply(ctx, "a", 0, records, nil); !errors.Is(err, ErrInvalid) {
			t.Fatal(records, err)
		}
	}
	d := &dynamo{}
	if err := d.Apply(ctx, "a", 0, make([]Record, MaxChanges+1), nil); !errors.Is(err, ErrTooLarge) {
		t.Fatal(err)
	}
	r := record("note", "id", `{"t":"`+strings.Repeat("x", 400*1024)+`"}`)
	if err := d.Apply(ctx, "a", 0, []Record{r}, nil); !errors.Is(err, ErrTooLarge) {
		t.Fatal(err)
	}
}

func TestSingleWinner(t *testing.T) {
	repo := NewMemory()
	errs := make(chan error, 20)
	var wg sync.WaitGroup
	for i := 0; i < cap(errs); i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			errs <- repo.Apply(context.Background(), "me", 0, []Record{record("note", fmt.Sprint(i), "{}")}, nil)
		}()
	}
	wg.Wait()
	close(errs)
	winners := 0
	for err := range errs {
		if err == nil {
			winners++
		} else if !errors.Is(err, ErrConflict) {
			t.Fatal(err)
		}
	}
	if winners != 1 {
		t.Fatalf("expected one winning mutation, got %d", winners)
	}
}

// Run after infra/scripts/init-dynamodb.sh with DYNAMODB_TEST_ENDPOINT set
// explicitly. Never tests against an ambient AWS account or a remote table.
func TestDynamoLocal(t *testing.T) {
	endpoint := os.Getenv("DYNAMODB_TEST_ENDPOINT")
	if endpoint == "" {
		t.Skip("DYNAMODB_TEST_ENDPOINT not configured")
	}
	u, err := url.Parse(endpoint)
	if err != nil || u.Scheme != "http" ||
		(u.Hostname() != "127.0.0.1" && u.Hostname() != "localhost" && u.Hostname() != "::1") {
		t.Fatal("expected loopback endpoint")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
	defer cancel()
	repo, err := NewDynamo(ctx, "flash-go", endpoint)
	if err != nil {
		t.Fatal(err)
	}
	exercise(t, repo)
	user := fmt.Sprintf("test-%d", time.Now().UnixNano())
	big := `{"data":"` + strings.Repeat("a", 275*1024) + `"}`
	puts := []Record{record("card", "abc", `{"status":"active","fsrs":{"state":"new"},"createdAt":"2026-12-12T01:02:03Z","deckId":"abc"}`)}
	for i := 0; i < 4; i++ {
		puts = append(puts, record("note", fmt.Sprint(i), big))
	}
	if err := repo.Apply(ctx, user, 0, puts, nil); err != nil {
		t.Fatal(err)
	}
	rows, version, err := repo.Load(ctx, user)
	if err != nil || len(rows) != len(puts) {
		t.Fatal("pagination:", len(rows), version, err)
	}
	d := repo.(*dynamo)
	queue := func(want int) {
		t.Helper()
		in := &dynamodb.QueryInput{TableName: &d.table, IndexName: aws.String("GSI2"), KeyConditionExpression: aws.String("GSI2PK = :pk"), ExpressionAttributeValues: item{":pk": str("USER#" + user + "#QUEUE")}}
		for n := 0; n < 20; n++ {
			result, err := d.db.Query(ctx, in)
			if err != nil {
				t.Fatal(err)
			}
			if len(result.Items) == want {
				return
			}
			time.Sleep(50 * time.Millisecond)
		}
		t.Fatalf("wrong queue length; wanted %d", want)
	}
	queue(1)
	blocked := record("card", "abc", `{"status":"active","queueDisabled":true,"fsrs":{"state":"new"},"createdAt":"2026-12-12T01:02:03Z","deckId":"abc"}`)
	if err := repo.Apply(ctx, user, version, []Record{blocked}, nil); err != nil {
		t.Fatal(err)
	}
	queue(0)
	if err := repo.Apply(ctx, user, version+1, nil, rows); err != nil {
		t.Fatal(err)
	}
}
