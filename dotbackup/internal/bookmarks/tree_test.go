package bookmarks

import (
	"fmt"
	"strings"
	"testing"
)

func TestReadsIndependentFloccusWireFixture(t *testing.T) {
	// Generated with Node crypto: PBKDF2-SHA256 over an ASCII hex salt,
	// then AES-256-GCM with a 16-byte IV and a 16-byte authentication tag.
	raw := fmt.Appendf(nil, `{"salt":"%s","ciphertext":"CQkJCQkJCQkJCQkJCQkJCfOl8cU25+D35w8vNqvetP6PuRNsFU1V2SvrtvRZr8TiYYcOqQOiflf9qXXir1E="}`, strings.Repeat("ab", 64))
	got, e := Unseal(raw, "fixture-only")
	if e != nil || string(got) != "Floccus wire fixture — UTF-8" {
		t.Fatalf("cannot read independent fixture: %q, %v", got, e)
	}
}
