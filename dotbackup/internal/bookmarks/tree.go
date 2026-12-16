// Package bookmarks implements Chromium export and Floccus-compatible XBEL.
package bookmarks

import (
	"bytes"
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/pbkdf2"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"encoding/xml"
	"errors"
	"fmt"
	"html"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"
	"unicode/utf8"

	"dotbackup/internal/registry"
	"dotbackup/internal/safefile"
)

var bookmarkMarker = regexp.MustCompile(`(?m)^<!-- dotfiles-source:([a-z]+/(?:Default|Profile [0-9]+)) -->$`)
var bookmarkProfile = regexp.MustCompile(`^(Default|Profile [0-9]+)$`)
var Selector = regexp.MustCompile(`^[a-z]+(?:/(?:Default|Profile [0-9]+))?$`)
var bookmarkSalt = regexp.MustCompile(`^[0-9a-f]{128}$`)

const MaxPayload = 32 << 20
const XBELStart = `<?xml version="1.0" encoding="UTF-8"?>` + "\n" + `<xbel version="1.0">` + "\n"

type encryptedBookmarks struct {
	Salt       string `json:"salt"`
	Ciphertext string `json:"ciphertext"`
}

func bookmarkGCM(pass, salt string) (cipher.AEAD, error) {
	key, err := pbkdf2.Key(sha256.New, pass, []byte(salt), 250000, 32)
	if err != nil {
		return nil, err
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	// Floccus stores the 16-byte IV first, followed by ciphertext and tag.
	return cipher.NewGCMWithNonceSize(block, 16)
}
func Seal(content []byte, pass string) ([]byte, error) {
	var salt [64]byte
	var nonce [16]byte
	if _, e := rand.Read(salt[:]); e != nil {
		return nil, e
	}
	if _, e := rand.Read(nonce[:]); e != nil {
		return nil, e
	}
	s := hex.EncodeToString(salt[:])
	gcm, e := bookmarkGCM(pass, s)
	if e != nil {
		return nil, e
	}
	return json.Marshal(encryptedBookmarks{s, base64.StdEncoding.EncodeToString(gcm.Seal(nonce[:], nonce[:], content, nil))})
}
func Unseal(raw []byte, pass string) ([]byte, error) {
	denied := errors.New("bookmark payload could not be authenticated with the configured passphrase")
	var doc encryptedBookmarks
	if registry.DecodeStrictJSON(raw, &doc) != nil || !bookmarkSalt.MatchString(doc.Salt) {
		return nil, denied
	}
	blob, e := base64.StdEncoding.Strict().DecodeString(doc.Ciphertext)
	if e != nil || len(blob) < 32 {
		return nil, denied
	}
	gcm, e := bookmarkGCM(pass, doc.Salt)
	if e != nil {
		return nil, denied
	}
	plain, e := gcm.Open(nil, blob[:16], blob[16:], nil)
	if e != nil || !utf8.Valid(plain) {
		return nil, denied
	}
	return plain, nil
}

type Source struct{ ID, Label, Path string }

var browsers = []struct{ id, name, folder string }{
	{"helium", "Helium", "net.imput.helium"}, {"chrome", "Google Chrome", "Google/Chrome"}, {"canary", "Google Chrome Canary", "Google/Chrome Canary"},
	{"brave", "Brave Browser", "BraveSoftware/Brave-Browser"}, {"edge", "Microsoft Edge", "Microsoft Edge"}, {"chromium", "Chromium", "Chromium"},
}

func Discover(home string) ([]Source, error) {
	var sources []Source
	for _, b := range browsers {
		installed := false
		for _, base := range []string{"/Applications", filepath.Join(home, "Applications"), "/System/Applications"} {
			if regularDir(filepath.Join(base, b.name+".app")) {
				installed = true
				break
			}
		}
		if !installed {
			continue
		}
		dir := filepath.Join(home, "Library/Application Support", b.folder)
		raw, err := safefile.ReadBounded(filepath.Join(dir, "Local State"), MaxPayload)
		if errors.Is(err, os.ErrNotExist) {
			continue
		}
		if err != nil {
			return nil, errors.New("could not read Chromium profile inventory")
		}
		var state struct {
			Profile struct {
				InfoCache map[string]json.RawMessage `json:"info_cache"`
			}
		}
		if json.Unmarshal(raw, &state) != nil {
			return nil, errors.New("invalid Chromium profile inventory")
		}
		var profiles []string
		for profile := range state.Profile.InfoCache {
			if bookmarkProfile.MatchString(profile) {
				profiles = append(profiles, profile)
			}
		}
		sort.Strings(profiles)
		for _, profile := range profiles {
			path := filepath.Join(dir, profile)
			if !regularDir(path) {
				continue
			}
			for _, f := range []string{"Bookmarks", "AccountBookmarks"} {
				if info, e := os.Lstat(filepath.Join(path, f)); e == nil && info.Mode().IsRegular() {
					sources = append(sources, Source{b.id + "/" + profile, b.name, path})
					break
				}
			}
		}
	}
	return sources, nil
}

type chromiumNode struct {
	Type, GUID, ID string
	Name, URL      *string
	Children       *[]chromiumNode
}

var chromiumRoots = []struct{ id, label string }{{"bookmark_bar", "Bookmarks Bar"}, {"other", "Other Bookmarks"}, {"synced", "Mobile Bookmarks"}}

func xbelEscape(s *string) (string, error) {
	if s == nil || !utf8.ValidString(*s) {
		return "", errors.New("invalid bookmark text")
	}
	for _, r := range *s {
		if !(r == 9 || r == 10 || r == 13 || r >= 32 && r <= 0xD7FF || r >= 0xE000 && r <= 0xFFFD || r >= 0x10000 && r <= 0x10FFFF) {
			return "", errors.New("invalid XML character in bookmark text")
		}
	}
	return strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;", "\"", "&quot;", "'", "&apos;", "\t", "&#9;", "\n", "&#10;", "\r", "&#13;").Replace(*s), nil
}
func Export(s Source) ([]byte, int, error) {
	var stores []struct {
		name  string
		roots map[string]chromiumNode
	}
	for _, name := range []string{"Bookmarks", "AccountBookmarks"} {
		raw, e := safefile.ReadBounded(filepath.Join(s.Path, name), MaxPayload)
		if errors.Is(e, os.ErrNotExist) {
			continue
		}
		if e != nil {
			return nil, 0, errors.New("could not read saved bookmark store")
		}
		var doc struct{ Roots map[string]chromiumNode }
		if json.Unmarshal(raw, &doc) != nil || !utf8.Valid(raw) || len(doc.Roots) != len(chromiumRoots) {
			return nil, 0, errors.New("unrecognized Chromium bookmark roots")
		}
		for _, r := range chromiumRoots {
			n := doc.Roots[r.id]
			if n.Type != "folder" || n.Children == nil {
				return nil, 0, errors.New("unrecognized Chromium bookmark roots")
			}
		}
		stores = append(stores, struct {
			name  string
			roots map[string]chromiumNode
		}{name, doc.Roots})
	}
	if len(stores) == 0 {
		return nil, 0, errors.New("no bookmark files remain for source")
	}
	var body strings.Builder
	var highest uint64
	count := 0
	used := map[uint64]bool{}
	id := func(stable string) (uint64, error) {
		sum := sha256.Sum256([]byte(s.ID + "\x00" + stable))
		var n uint64
		for _, b := range sum[:6] {
			n = (n << 8) | uint64(b)
		}
		if n == 0 || used[n] {
			return 0, errors.New("duplicate or colliding bookmark identifiers")
		}
		used[n] = true
		highest = max(highest, n)
		return n, nil
	}
	var emit func(chromiumNode, string, int) error
	emit = func(node chromiumNode, store string, depth int) error {
		if depth > 128 || body.Len() > MaxPayload {
			return errors.New("bookmark tree exceeds nesting or size limit")
		}
		stable := node.GUID
		if stable == "" {
			stable = node.ID
		}
		if stable == "" {
			return errors.New("bookmark has no stable ID")
		}
		n, e := id(store + "\x00" + stable)
		if e != nil {
			return e
		}
		title, e := xbelEscape(node.Name)
		if e != nil {
			return e
		}
		switch {
		case node.Type == "folder" && node.Children != nil:
			fmt.Fprintf(&body, `<folder id="%d"><title>%s</title>`, n, title)
			for _, child := range *node.Children {
				if e := emit(child, store, depth+1); e != nil {
					return e
				}
			}
			body.WriteString("</folder>")
		case node.Type == "url" && node.URL != nil && *node.URL != "":
			href, e := xbelEscape(node.URL)
			if e != nil {
				return e
			}
			fmt.Fprintf(&body, `<bookmark id="%d" href="%s"><title>%s</title></bookmark>`, n, href, title)
			count++
		default:
			return errors.New("unrecognized bookmark node")
		}
		return nil
	}
	for _, root := range chromiumRoots {
		n, e := id(root.id)
		if e != nil {
			return nil, 0, e
		}
		fmt.Fprintf(&body, `<folder id="%d"><title>%s</title>`, n, root.label)
		for _, store := range stores {
			for _, child := range *store.roots[root.id].Children {
				if e := emit(child, store.name, 1); e != nil {
					return nil, 0, e
				}
			}
		}
		body.WriteString("</folder>\n")
	}
	data := fmt.Appendf([]byte(XBELStart), "<!--- highestId :%d: for Floccus bookmark sync -->\n<!-- dotfiles-source:%s -->\n%s</xbel>\n", highest, s.ID, body.String())
	if len(data) > MaxPayload*7/10 {
		return nil, 0, errors.New("bookmark document exceeds upload limit")
	}
	return data, count, nil
}
func CaptureStable(ctx context.Context, read func() ([]byte, int, error), delay time.Duration) ([]byte, int, error) {
	prev, _, err := read()
	if err != nil {
		return nil, 0, err
	}
	for range 3 {
		timer := time.NewTimer(delay)
		select {
		case <-ctx.Done():
			timer.Stop()
			return nil, 0, ctx.Err()
		case <-timer.C:
		}
		next, count, err := read()
		if err != nil {
			return nil, 0, err
		}
		if bytes.Equal(prev, next) {
			return next, count, nil
		}
		prev = next
	}
	return nil, 0, errors.New("saved bookmarks are changing; pause edits and rerun")
}

const htmlStart = "<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<META HTTP-EQUIV=\"Content-Type\" CONTENT=\"text/html; charset=UTF-8\">\n<TITLE>Bookmarks</TITLE>\n<H1>Bookmarks</H1>\n<DL><p>\n"

func ImportHTML(content []byte) ([]byte, string, int, error) {
	bad := errors.New("invalid or unsupported publisher XBEL document")
	source := bookmarkMarker.FindSubmatch(content)
	if !bytes.HasPrefix(content, []byte(XBELStart)) || len(source) != 2 || len(bookmarkMarker.FindAll(content, 2)) != 1 {
		return nil, "", 0, bad
	}
	d := xml.NewDecoder(bytes.NewReader(content))
	var b strings.Builder
	b.WriteString(htmlStart)
	type frame struct {
		kind, href string
		title      bool
	}
	var stack []frame
	count := 0
	seenRoot := false
	for {
		tok, e := d.Token()
		if e == io.EOF {
			break
		}
		if e != nil {
			return nil, "", 0, bad
		}
		switch n := tok.(type) {
		case xml.Directive:
			return nil, "", 0, bad
		case xml.ProcInst:
			if n.Target != "xml" || seenRoot {
				return nil, "", 0, bad
			}
		case xml.StartElement:
			if len(stack) > 130 || n.Name.Space != "" {
				return nil, "", 0, bad
			}
			if len(stack) == 0 {
				if seenRoot || n.Name.Local != "xbel" {
					return nil, "", 0, bad
				}
				seenRoot = true
				stack = append(stack, frame{kind: "xbel"})
				continue
			}
			parent := &stack[len(stack)-1]
			f := frame{kind: n.Name.Local}
			switch f.kind {
			case "folder", "bookmark":
				if parent.kind != "xbel" && (parent.kind != "folder" || !parent.title) {
					return nil, "", 0, bad
				}
				if f.kind == "bookmark" {
					for _, attr := range n.Attr {
						if attr.Name.Space == "" && attr.Name.Local == "href" && f.href == "" {
							f.href = attr.Value
						}
					}
					if f.href == "" {
						return nil, "", 0, bad
					}
				}
			case "title":
				if parent.title || (parent.kind != "folder" && parent.kind != "bookmark") {
					return nil, "", 0, bad
				}
				parent.title = true
				if parent.kind == "folder" {
					b.WriteString("<DT><H3>")
				} else {
					fmt.Fprintf(&b, "<DT><A HREF=\"%s\">", html.EscapeString(parent.href))
					count++
				}
			default:
				return nil, "", 0, bad
			}
			stack = append(stack, f)
		case xml.CharData:
			if len(stack) > 0 && stack[len(stack)-1].kind == "title" {
				b.WriteString(html.EscapeString(string(n)))
			} else if strings.TrimSpace(string(n)) != "" {
				return nil, "", 0, bad
			}
		case xml.EndElement:
			if len(stack) == 0 {
				return nil, "", 0, bad
			}
			f := stack[len(stack)-1]
			stack = stack[:len(stack)-1]
			if f.kind != n.Name.Local {
				return nil, "", 0, bad
			}
			switch f.kind {
			case "title":
				if stack[len(stack)-1].kind == "folder" {
					b.WriteString("</H3>\n<DL><p>\n")
				} else {
					b.WriteString("</A>\n")
				}
			case "folder", "bookmark":
				if !f.title {
					return nil, "", 0, bad
				}
				if f.kind == "folder" {
					b.WriteString("</DL><p>\n")
				}
			case "xbel":
				b.WriteString("</DL><p>\n")
			}
		}
	}
	if !seenRoot || len(stack) != 0 {
		return nil, "", 0, bad
	}
	return []byte(b.String()), string(source[1]), count, nil
}

func regularDir(p string) bool { s, e := os.Lstat(p); return e == nil && s.IsDir() }
