package recovery

import (
	"bytes"
	"context"
	"dotbackup/internal/safefile"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"maps"
	"os"
	"path/filepath"
	"reflect"
	"slices"
)

const heliumDomain = "net.imput.helium"
const heliumRoot = "Library/Application Support/" + heliumDomain

var heliumMAC = map[string]string{"SUEnableAutomaticChecks": "bool", "SUAutomaticallyUpdate": "bool", "NSUserKeyEquivalents": "dict"}

func (a App) heliumSettings(ctx context.Context, op, dir, profile string, r *report) error {
	snapshot := filepath.Join(dir, heliumDomain+".plist")
	root, profileDir, err := a.heliumPaths(profile)
	if err != nil {
		return err
	}
	prefs := filepath.Join(profileDir, "Preferences")
	local := filepath.Join(root, "Local State")
	macPath, err := plainSettingsPath(a.Home, filepath.Join("Library/Preferences", heliumDomain+".plist"))
	if err != nil {
		return err
	}
	readMac := func() (map[string]any, []byte, error) {
		if st, e := os.Lstat(macPath); errors.Is(e, fs.ErrNotExist) {
			return map[string]any{}, nil, nil
		} else if e != nil || !st.Mode().IsRegular() {
			return nil, nil, errors.New("cannot safely read the Helium macOS preference domain")
		}
		return loadDefaults(ctx, "defaults", heliumDomain)
	}
	if op == "backup" {
		p, raw, e := optionalJSON(prefs)
		if e != nil {
			return e
		}
		if raw == nil {
			return errors.New("Helium Preferences unavailable; retained prior settings")
		}
		l, lr, e := optionalJSON(local)
		if e != nil || lr == nil {
			return errors.New("Helium Local State unavailable")
		}
		mac, _, e := readMac()
		if e != nil {
			return e
		}
		live := []map[string]any{p, l, mac}
		fields := []map[string]string{heliumProfile, heliumLocal, heliumMAC}
		names := []string{"preferences", "localState", "macOS"}
		doc := map[string]any{"version": 1}
		for i, d := range live {
			selected, e := selectSettings(d, fields[i])
			if e != nil {
				return e
			}
			doc[names[i]] = plistCompatible(selected)
		}
		if e := savePlist(snapshot, doc); e != nil {
			return e
		}
		a.record(r, "Helium", "saved", "Allowlisted Helium and macOS settings only", snapshot)
		return nil
	}
	sections, e := readHeliumSnapshot(snapshot)
	if e != nil {
		return e
	}
	if e := closed(ctx, "Helium"); e != nil {
		return e
	}
	rollback, e := a.browserRollback("settings")
	if e != nil {
		return e
	}
	a.record(r, "Helium rollback inputs", "staging", "No writes until exact prior files are staged", rollback)
	files := []string{local, prefs}
	originals := make([][]byte, 2)
	updates := make([]map[string]any, 2)
	changed := make([]bool, 2)
	for i, path := range files {
		old, raw, e := optionalJSON(path)
		if e != nil {
			return e
		}
		originals[i] = raw
		next := maps.Clone(old)
		if raw != nil {
			next, _, _ = decodeAppJSON(raw)
		}
		mergeSettings(next, JSONCompatible(sections[i]).(map[string]any))
		changed[i] = !reflect.DeepEqual(next, old)
		updates[i] = next
		name := filepath.Base(path) + ".before"
		if raw == nil {
			name += ".absent"
		}
		if e := os.WriteFile(filepath.Join(rollback, name), raw, 0600); e != nil {
			return e
		}
	}
	mac, macRaw, e := readMac()
	if e != nil {
		return e
	}
	name := "macOS.before.plist"
	if macRaw == nil {
		name += ".absent"
	}
	if e := os.WriteFile(filepath.Join(rollback, name), macRaw, 0600); e != nil {
		return e
	}
	if e := closed(ctx, "Helium"); e != nil {
		return e
	}
	var written []int
	var nativeWriteAttempted bool
	apply := func() error {
		for i, path := range files {
			if !changed[i] {
				continue
			}
			if e := closed(ctx, "Helium"); e != nil {
				return e
			}
			if e := replaceAppJSON(path, updates[i], originals[i]); e != nil {
				return e
			}
			written = append(written, i)
			got, _, err := optionalJSON(path)
			if err != nil || !reflect.DeepEqual(got, updates[i]) {
				return errors.New("Helium settings readback failed")
			}
		}
		if len(sections[2]) > 0 {
			current, _, err := readMac()
			if err != nil || !reflect.DeepEqual(current, mac) {
				return errors.New("Helium macOS preferences changed after preflight")
			}
			mergeSettings(current, sections[2])
			if reflect.DeepEqual(current, mac) {
				return nil
			}
			path := filepath.Join(rollback, "macOS.desired.plist")
			if e := savePlist(path, current); e != nil {
				return e
			}
			if err := closed(ctx, "Helium"); err != nil {
				return err
			}
			nativeWriteAttempted = true
			if _, err := commandOutput(ctx, "defaults", nil, 4096, "import", heliumDomain, path); err != nil {
				return err
			}
			got, _, err := loadDefaults(ctx, "defaults", heliumDomain)
			if err != nil || !reflect.DeepEqual(got, current) {
				return errors.New("Helium macOS settings readback failed")
			}
		}
		return nil
	}
	if e := apply(); e != nil {
		restored := closed(context.WithoutCancel(ctx), "Helium") == nil
		if restored {
			for _, i := range slices.Backward(written) {
				raw, e := json.Marshal(updates[i])
				if e != nil {
					restored = false
					continue
				}
				_, now, e := optionalJSON(files[i])
				if e != nil || !bytes.Equal(now, raw) {
					restored = false
					continue
				}
				if originals[i] == nil {
					e = os.Remove(files[i])
				} else {
					e = safefile.ReplaceRegular(files[i], originals[i])
				}
				if e != nil {
					restored = false
				}
			}
		}
		if !restored {
			return fmt.Errorf("Helium settings rollback incomplete; exact originals retained: %w", e)
		}
		if nativeWriteAttempted {
			return fmt.Errorf("Helium profile changes rolled back; inspect macOS preferences using the saved original: %w", e)
		}
		return fmt.Errorf("Helium profile changes rolled back: %w", e)
	}
	a.record(r, "Helium", "applied", "Portable preferences merged", rollback)

	return nil
}

func readHeliumSnapshot(snapshot string) ([]map[string]any, error) {
	raw, e := safefile.ReadBounded(snapshot, snapshotLimit)
	if e != nil {
		return nil, e
	}
	doc, e := decodePlist(raw)
	if e != nil {
		return nil, e
	}
	if fmt.Sprint(doc["version"]) != "1" {
		return nil, errors.New("unrecognized Helium snapshot version")
	}
	if len(doc) != 4 {
		return nil, errors.New("unexpected Helium snapshot section")
	}
	names := []string{"localState", "preferences", "macOS"}
	fields := []map[string]string{heliumLocal, heliumProfile, heliumMAC}
	sections := make([]map[string]any, 3)
	for i, name := range names {
		m, ok := doc[name].(map[string]any)
		if !ok {
			return nil, errors.New("missing Helium snapshot section")
		}
		selected, e := selectSettings(m, fields[i])
		if e != nil || !reflect.DeepEqual(selected, m) {
			return nil, errors.New("Helium snapshot contains an unsupported setting")
		}
		sections[i] = selected
	}
	return sections, nil
}
