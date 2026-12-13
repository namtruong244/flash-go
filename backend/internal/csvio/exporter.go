package csvio

import (
	"archive/zip"
	"encoding/csv"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"strconv"
	"strings"
	"unicode/utf8"
)

// spreadsheetCell protects learners opening a CSV in a spreadsheet. A backup
// should additionally serialize the original account data as JSON, unaltered.
func spreadsheetCell(s string) string {
	s1 := strings.TrimSpace(s)
	if s1 != "" && strings.ContainsRune("=+-@", rune(s1[0])) {
		if _, err := strconv.ParseFloat(s1, 64); err == nil {
			return s
		}
		return "'" + s
	}
	return s
}

func WriteCSV(w io.Writer, headers []string, rows [][]string) error {
	if len(headers) == 0 {
		return errors.New("missing CSV header")
	}
	writer := csv.NewWriter(w)
	write := func(row []string) error {
		if len(row) != len(headers) {
			return errors.New("CSV column count does not match header")
		}
		rec := make([]string, len(row))
		for i, v := range row {
			if !utf8.ValidString(v) {
				return errors.New("invalid UTF-8 in CSV")
			}
			rec[i] = spreadsheetCell(v)
		}
		return writer.Write(rec)
	}
	if err := write(headers); err != nil {
		return err
	}
	for _, row := range rows {
		if err := write(row); err != nil {
			return err
		}
	}
	writer.Flush()
	return writer.Error()
}

// File.Write streams one file. It must return errors from the source and
// destination (including failed object fetches), not silently skip media.
type File struct {
	Name  string
	Write func(io.Writer) error
}

// WriteZIP emits a portable archive without buffering its members. On any
// error the caller must abort the upload and not publish a download link.
func WriteZIP(w io.Writer, files []File) error {
	if len(files) == 0 {
		return errors.New("cannot export an empty archive")
	}
	names := map[string]bool{}
	for _, f := range files {
		folded := strings.ToLower(f.Name)
		if !fs.ValidPath(f.Name) || f.Name == "." || strings.ContainsAny(f.Name, "\\:\x00\r\n") || names[folded] || f.Write == nil {
			return fmt.Errorf("invalid or duplicate export filename: %q", f.Name)
		}
		names[folded] = true
	}
	z := zip.NewWriter(w)
	for _, f := range files {
		entry, err := z.Create(f.Name)
		if err != nil {
			return err
		}
		if err = f.Write(entry); err != nil {
			return fmt.Errorf("export %q: %w", f.Name, err)
		}
	}
	return z.Close()
}
