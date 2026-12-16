package recovery

import (
	"bytes"
	"context"
	"testing"

	"dotbackup/internal/bookmarks"
)

func TestBookmarksCryptoAndRecovery(t *testing.T) {
	data := []byte(bookmarks.XBELStart + `<!-- dotfiles-source:helium/Default -->
<folder id="1"><title>Here &amp; now</title><bookmark id="2" href="https://example.com?q=&quot;x&quot;"><title>Link &lt;Name&gt;</title></bookmark></folder>
</xbel>`)
	raw, e := bookmarks.Seal(data, "fixture-only")
	if e != nil {
		t.Fatal(e)
	}
	out, e := bookmarks.Unseal(raw, "fixture-only")
	if e != nil || !bytes.Equal(out, data) {
		t.Fatal("crypto round trip failed", e)
	}
	if _, e := bookmarks.Unseal(raw, "wrong"); e == nil {
		t.Fatal("accepted wrong passphrase")
	}
	html, src, n, e := bookmarks.ImportHTML(out)
	if e != nil || src != "helium/Default" || n != 1 || !bytes.Contains(html, []byte("Link &lt;Name&gt;")) {
		t.Fatalf("unexpected HTML: %s / %s / %d / %v", html, src, n, e)
	}
	if e := bookmarkGuard("helium/Default", "chrome/Default", 0, true, false); e == nil {
		t.Fatal("source override also bypassed empty guard")
	}
	if e := bookmarkGuard("helium/Default", "chrome/Default", 1, false, true); e == nil {
		t.Fatal("empty override also bypassed source guard")
	}
	if e := bookmarkGuard("helium/Default", "chrome/Default", 0, true, true); e != nil {
		t.Fatal(e)
	}
	tries := 0
	if _, _, e := bookmarks.CaptureStable(context.Background(), func() ([]byte, int, error) { tries++; return []byte{byte(tries)}, 1, nil }, 0); e == nil {
		t.Fatal("accepted unstable tree")
	}
}
func TestPortablePreferences(t *testing.T) {
	got := portablePreferences("com.apple.screencapture", map[string]any{"location": "/Users/a/Pictures/Screenshots", "secret": "never"}, "/Users/a", portableHome)
	if got["location"] != portableHome+"/Pictures/Screenshots" || len(got) != 1 {
		t.Fatal(got)
	}
}
