package recovery

import (
	"context"
	"encoding/json"
	"io"
	"reflect"
	"slices"
	"testing"
)

func TestFileHandlersRequiresCompletePortablePolicy(t *testing.T) {
	want := map[string]string{}
	for _, kind := range fileHandlerTypes {
		want[kind] = "example.Markdown"
	}
	check := func(valid bool) {
		t.Helper()
		raw, err := json.Marshal(want)
		if err != nil {
			t.Fatal(err)
		}
		got, err := parseFileHandlers(raw)
		if valid && (err != nil || !reflect.DeepEqual(got, want)) || !valid && err == nil {
			t.Fatalf("parseFileHandlers valid=%v: %#v, %v", valid, got, err)
		}
	}
	check(true)
	want["public.markdown"] = "/tmp/Untrusted.app"
	check(false)
	delete(want, "public.markdown")
	want["public.plain-text"] = "example.Markdown"
	check(false)
}

// Run the apply policy without changing any quarantine attributes on the host.
func TestGatekeeperReportsUnmatchedAndContinues(t *testing.T) {
	a := App{JSON: true, Out: io.Discard, ErrOut: io.Discard}
	attrs := map[string]string{"unknown": "com.apple.quarantine", "changed": "com.apple.quarantine", "safe": "com.apple.quarantine", "match": "com.apple.quarantine", "stuck": "com.apple.quarantine"}
	allow := map[string][]quarantineEntry{
		"changed.app": {{"changed.app", "example.changed", "old"}},
		"match.app":   {{"match.app", "example.match", "same"}},
		"stuck.app":   {{"stuck.app", "example.stuck", "same"}},
		"missing.app": {{"missing.app", "example.missing", "same"}},
	}
	var cleared []string
	ops := quarantineOps{
		attributes: func(_ context.Context, path string) (string, error) { return attrs[path], nil },
		accepted:   func(_ context.Context, path string) bool { return path == "safe" },
		exception: func(_ context.Context, path, rel string) (quarantineEntry, bool) {
			return quarantineEntry{rel, "example." + path, "same"}, true
		},
		clear: func(_ context.Context, path string) error {
			cleared = append(cleared, path)
			if path != "stuck" {
				delete(attrs, path)
			}
			return nil
		},
	}
	r := &report{}
	var candidates []appCandidate
	for _, name := range []string{"unknown", "changed", "safe", "match", "stuck", "unquarantined"} {
		candidates = append(candidates, appCandidate{name, name + ".app"})
	}
	if err := a.restoreQuarantineApps(context.Background(), r, allow, candidates, ops); err == nil {
		t.Fatal("unresolved apps must fail restore")
	}
	if !slices.Equal(cleared, []string{"match", "stuck"}) {
		t.Fatalf("unexpected app quarantine changes: %v", cleared)
	}
	want := map[string]string{"unknown.app": "failed", "changed.app": "failed", "missing.app": "failed", "stuck.app": "failed", "match.app": "complete"}
	got := map[string]string{}
	for _, entry := range r.Events {
		got[entry.Step] = entry.Status
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("unexpected app report: %v", got)
	}
}

func TestNativeWindowAndKeyboardPolicyIgnoresIncidentalState(t *testing.T) {
	for _, tc := range []struct {
		domain, key string
		value       any
	}{
		{"com.apple.symbolichotkeys", "AppleSymbolicHotKeys", map[string]any{"1": map[string]any{"enabled": false}}},
		{"com.apple.WindowManager", "EnableTiledWindowMargins", false},
	} {
		got := portablePreferences(tc.domain, map[string]any{tc.key: tc.value, "RecentDocuments": []string{"private"}}, "/old", "/new")
		if !reflect.DeepEqual(got, map[string]any{tc.key: tc.value}) {
			t.Fatalf("%s: got %#v", tc.domain, got)
		}
	}
}
