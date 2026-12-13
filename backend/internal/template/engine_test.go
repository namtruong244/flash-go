package template

import (
	"strings"
	"testing"
)

func TestTemplate(t *testing.T) {
	const src = `<section class="answer"><h2>{{Meaning}}</h2>{{#Example}}<p>{{Example}}{{^Memory cue}} (add memory cue){{/Memory cue}}</p>{{/Example}}{{#Memory cue}}<aside>{{Memory cue}}</aside>{{/Memory cue}}</section>`
	v := map[string]string{"Meaning": "自転車", "Example": "my bicycle", "Memory cue": ""}
	rendered, err := Render(src, v)
	if err != nil || rendered != `<section class="answer"><h2>自転車</h2><p>my bicycle (add memory cue)</p></section>` {
		t.Fatalf("%s / %v", rendered, err)
	}
	v["Example"] = ""
	v["Memory cue"] = "remember"
	rendered, err = Render(src, v)
	if err != nil || strings.Contains(rendered, "<p>") || !strings.Contains(rendered, "<aside>remember</aside>") {
		t.Fatal(rendered, err)
	}
	for _, bad := range []string{"{{Unknown}}", "{{#Meaning}}", "{{#Example}}{{/Meaning}}", "{{/Meaning}}", "{{{Meaning}}}", "{{}}", "{{Meaning"} {
		if _, err := Render(bad, v); err == nil {
			t.Errorf("accepted %s", bad)
		}
	}
	if _, err := Sanitize("{{One}} {{Two}} {{One}}", nil); err == nil || !strings.Contains(err.Error(), "One, Two") {
		t.Fatal(err)
	}
}
func TestSanitizeHTML(t *testing.T) {
	const src = `<p onclick="run()">Hi {{Field}}</p><script>run()</script><a href="javascript:run()">bad</a><iframe src="x"></iframe><style>body{color:red}</style>`
	v, err := Render(src, map[string]string{"Field": "<img src=x onerror=run()>"})
	if err != nil {
		t.Fatal(err)
	}
	for _, unsafe := range []string{"onclick", "<script", "javascript:", "<img", "<iframe", "<style"} {
		if strings.Contains(v, unsafe) {
			t.Errorf("unsafe result %q", v)
		}
	}
	if !strings.Contains(v, "&lt;img") {
		t.Errorf("expected literal field text, got %q", v)
	}
}
func TestScopedCSS(t *testing.T) {
	src := `body, .answer, h2 {color:#555;zoom:5;position:fixed; background:url(test);font-family:'Poppins', sans-serif}
             .answer .example {line-height:1.4; color:rgb(0, 0, 1)}
             :host{color:red} html {font-size:40px} .x {background:expression(bad)}`
	got, err := CSS(src)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(got, ".flash-card .answer, .flash-card h2") || !strings.Contains(got, ".flash-card .answer .example") || !strings.Contains(got, "'Poppins'") {
		t.Fatal(got)
	}
	for _, s := range []string{"body", "html", "host", "url", "expression", "position", "zoom"} {
		if strings.Contains(got, s) {
			t.Error(got)
		}
	}
	if got2, _ := CSS(got); got2 != got {
		t.Fatalf("non-idempotent style: %s", got2)
	}
	if _, err := CSS(".card{"); err == nil {
		t.Fatal("missing closing brace accepted")
	}
}
