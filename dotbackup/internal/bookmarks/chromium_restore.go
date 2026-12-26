package bookmarks

import (
	"crypto/md5" // Chromium's file-format checksum, not an authentication mechanism.
	"crypto/rand"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"encoding/xml"
	"errors"
	"fmt"
	"strconv"
	"time"
	"unicode/utf16"
)

type xbelNode struct {
	XMLName  xml.Name
	Title    string     `xml:"title"`
	URL      string     `xml:"href,attr"`
	Children []xbelNode `xml:",any"`
}

// ChromiumRestore rebuilds the three local roots from an authenticated publisher
// document. The publisher format has no original Chromium IDs or timestamps.
func ChromiumRestore(content []byte, now time.Time) ([]byte, string, int, error) {
	_, source, count, err := ImportHTML(content)
	if err != nil {
		return nil, "", 0, err
	}
	var doc struct {
		Nodes []xbelNode `xml:",any"`
	}
	if err := xml.Unmarshal(content, &doc); err != nil {
		return nil, "", 0, errors.New("could not decode publisher roots")
	}
	if len(doc.Nodes) != len(chromiumRoots) {
		return nil, "", 0, errors.New("expected exactly three publisher bookmark roots")
	}
	type node struct {
		ID           string  `json:"id"`
		GUID         string  `json:"guid"`
		Name         string  `json:"name"`
		Type         string  `json:"type"`
		URL          string  `json:"url,omitempty"`
		Children     *[]node `json:"children,omitempty"`
		DateAdded    string  `json:"date_added"`
		DateModified string  `json:"date_modified,omitempty"`
		LastUsed     string  `json:"date_last_used"`
	}
	var id int = 3
	date := strconv.FormatInt(now.UnixMicro()+11644473600000000, 10)
	rootGUIDs := []string{"0bc5d13f-2cba-5d74-951f-3f233fe6c908", "82b081ec-3dd3-529c-8475-ab6c344590dd", "4cf2e351-0e85-532b-bb37-df045d8f8d0f"}
	h := md5.New()
	var build func(xbelNode, int) (node, error)
	build = func(input xbelNode, rootNumber int) (node, error) {
		n := node{Name: input.Title, DateAdded: date, LastUsed: "0"}
		if rootNumber > 0 {
			n.GUID, n.ID = rootGUIDs[rootNumber-1], strconv.Itoa(rootNumber)
		} else {
			var bits [16]byte
			if _, err := rand.Read(bits[:]); err != nil {
				return n, err
			}
			bits[6] = (bits[6] & 0x0f) | 0x40
			bits[8] = (bits[8] & 0x3f) | 0x80
			n.GUID = fmt.Sprintf("%x-%x-%x-%x-%x", bits[:4], bits[4:6], bits[6:8], bits[8:10], bits[10:])
			id++
			n.ID = strconv.Itoa(id)
		}
		n.Type = "folder"
		if input.XMLName.Local == "bookmark" {
			n.Type, n.URL = "url", input.URL
		}
		h.Write([]byte(n.ID))
		for _, unit := range utf16.Encode([]rune(n.Name)) {
			var buf [2]byte
			binary.LittleEndian.PutUint16(buf[:], unit)
			h.Write(buf[:])
		}
		h.Write([]byte(n.Type))
		if n.Type == "url" {
			h.Write([]byte(n.URL))
			return n, nil
		}
		children := []node{}
		for _, child := range input.Children {
			if child.XMLName.Local == "title" {
				continue
			}
			added, err := build(child, 0)
			if err != nil {
				return n, err
			}
			children = append(children, added)
		}
		n.Children, n.DateModified = &children, date
		return n, nil
	}
	roots := map[string]node{}
	for i, root := range chromiumRoots {
		n := doc.Nodes[i]
		if n.XMLName.Local != "folder" || n.Title != root.label {
			return nil, "", 0, errors.New("publisher bookmark roots are missing or reordered")
		}
		built, err := build(n, i+1)
		if err != nil {
			return nil, "", 0, err
		}
		roots[root.id] = built
	}
	raw, err := json.MarshalIndent(struct {
		Version  int             `json:"version"`
		Checksum string          `json:"checksum"`
		Roots    map[string]node `json:"roots"`
	}{1, hex.EncodeToString(h.Sum(nil)), roots}, "", "  ")
	if len(raw) > MaxPayload {
		return nil, "", 0, errors.New("restored bookmark JSON exceeds the size limit")
	}
	return raw, source, count, err
}
