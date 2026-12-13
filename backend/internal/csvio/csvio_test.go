package csvio

import (
	"archive/zip"
	"bytes"
	"encoding/csv"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"strings"
	"testing"
)

var basic = []Field{{FieldID: "A", Name: "Front", Type: "text", Required: true}, {FieldID: "B", Name: "Back", Type: "text", Required: true}}

func TestPreview(t *testing.T) {
	src := "\uFEFFWord,Translation,Tags\r\n\"Hello, world\",\"xin\nchào\",greeting\r\n,answer,x\r\nhorse,,y\r\nBIRD,chim,animal\r\nRobin,chim,x\r\n robin ,chim,y\r\n"
	res, err := Preview(src, "auto", nil, basic, []string{"bird"})
	if err != nil {
		t.Fatal(err)
	}
	if len(res.InvalidRows) != 2 || res.InvalidRows[0].RowNumber != 4 || res.InvalidRows[1].RowNumber != 5 || res.InvalidRows[1].MissingField != "Back" {
		t.Fatal(res.InvalidRows)
	}
	if res.NewNoteCount != 2 || res.DuplicateCount != 2 || len(res.Rows) != 4 || res.Rows[0].Fields["B"] != "xin\nchào" || res.Rows[0].Tags[0] != "greeting" || !res.Rows[1].Duplicate || !res.Rows[3].Duplicate {
		t.Fatalf("%#v", res)
	}
	api, _ := json.Marshal(res)
	if strings.Contains(string(api), `"Rows"`) {
		t.Fatal("commit rows leaked")
	}
}
func TestTabMapping(t *testing.T) {
	src := "\"Column, one\"\tText\tExtra\n虹\trainbow\tImage\n"
	res, err := Preview(src, "auto", map[string]string{"Column, one": "Front", "Text": "B", "Extra": ""}, basic, nil)
	if err != nil || len(res.Rows) != 1 || res.Rows[0].Fields["A"] != "虹" || res.Rows[0].Fields["B"] != "rainbow" {
		t.Fatal(res, err)
	}
	for _, m := range []map[string]string{{"Text": "A", "Extra": "A"}, {"Extra": "bogus"}, {"Missing": "A"}} {
		if _, err = Preview(src, "tab", m, basic, nil); err == nil {
			t.Error("accepted invalid mapping", m)
		}
	}
}
func TestFormatChecks(t *testing.T) {
	for _, src := range []string{"", ",\n", "Front,front\nx,y", "Front,Back\n\"broken", "Front,Back", "\xffabcd", "\x00", strings.Repeat("a", MaxBytes+1)} {
		if _, err := Preview(src, "auto", nil, basic, nil); err == nil {
			t.Errorf("accepted invalid CSV (%d bytes)", len(src))
		}
	}
	fields := append(basic, Field{FieldID: "C", Name: "N", Type: "number"}, Field{FieldID: "D", Name: "Names", Type: "list"})
	res, err := Preview("Front,Back,N,Names\na,b,0.3,x|y\nc,d,NaN,\ne,f,1,2,3\ng", "comma", nil, fields, nil)
	if err != nil || len(res.Rows) != 1 || len(res.InvalidRows) != 3 || res.Rows[0].Fields["C"] != 0.3 || len(res.Rows[0].Fields["D"].([]any)) != 2 {
		t.Fatal(res, err)
	}
}
func TestFiveHundred(t *testing.T) {
	var src strings.Builder
	src.WriteString("Front,Back\n")
	for i := 0; i < 500; i++ {
		fmt.Fprintf(&src, "word%d,answer\n", i)
	}
	res, err := Preview(src.String(), "auto", nil, basic, []string{"word3"})
	if err != nil || res.NewNoteCount != 499 || res.DuplicateCount != 1 || len(res.SampleRows) != 5 {
		t.Fatal(err)
	}
}
func TestStreamingArchive(t *testing.T) {
	files := []File{{"deck.csv", func(w io.Writer) error {
		return WriteCSV(w, []string{"Front", "Back"}, [][]string{{"自転車", "bicycle, bike"}, {"=formula", "multi\nline"}})
	}}}
	for i := range 100 {
		files = append(files, File{fmt.Sprintf("media/%d.png", i), func(w io.Writer) error { _, err := fmt.Fprint(w, i); return err }})
	}
	var out bytes.Buffer
	if err := WriteZIP(&out, files); err != nil {
		t.Fatal(err)
	}
	z, err := zip.NewReader(bytes.NewReader(out.Bytes()), int64(out.Len()))
	if err != nil || len(z.File) != 101 {
		t.Fatal(err)
	}
	for i, f := range z.File {
		r, err := f.Open()
		if err != nil {
			t.Fatal(err)
		}
		b, err := io.ReadAll(r)
		r.Close()
		if err != nil {
			t.Fatal(err)
		}
		if i == 0 {
			records, err := csv.NewReader(bytes.NewReader(b)).ReadAll()
			if err != nil || len(records) != 3 || records[1][0] != "自転車" || records[1][1] != "bicycle, bike" || records[2][0] != "'=formula" {
				t.Fatal(records, err)
			}
		} else if string(b) != fmt.Sprint(i-1) {
			t.Fatal("wrong media content")
		}
	}
	for _, n := range []string{"../bad", "/bad", "bad\\bad", "DECK.CSV", "c:/bad"} {
		if WriteZIP(io.Discard, []File{files[0], {n, files[0].Write}}) == nil {
			t.Error("accepted unsafe path", n)
		}
	}
	failed := errors.New("missing asset")
	if !errors.Is(WriteZIP(io.Discard, []File{{"asset", func(io.Writer) error { return failed }}}), failed) {
		t.Fatal("asset error suppressed")
	}
}

func TestExportRoundTrip(t *testing.T) {
	var out bytes.Buffer
	headers := []string{"Front", "Back", "Score", "Examples", "Picture", "Tags"}
	if err := WriteCSV(&out, headers, [][]string{{"自転車", "bike", "-1", `["hello, world","next"]`, "media/abc.jpg", "transport 初級"}}); err != nil {
		t.Fatal(err)
	}
	fields := append(basic,
		Field{FieldID: "n", Name: "Score", Type: "number"},
		Field{FieldID: "list", Name: "Examples", Type: "list"},
		Field{FieldID: "img", Name: "Picture", Type: "image"},
	)
	res, err := Preview(out.String(), "auto", map[string]string{}, fields, nil)
	if err != nil || len(res.Rows) != 1 {
		t.Fatal(res, err)
	}
	row := res.Rows[0]
	if row.Fields["list"].([]any)[0] != "hello, world" || row.Fields["n"] != float64(-1) || row.Fields["img"] != "abc" || len(row.Tags) != 2 {
		t.Fatal(row)
	}
}
