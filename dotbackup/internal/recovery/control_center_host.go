package recovery

import (
	"context"
	"errors"
	"io/fs"
	"path/filepath"
	"reflect"
	"strconv"
	"strings"

	"dotbackup/internal/safefile"
	"howett.net/plist"
)

var controlCenterHost = appDefaultsPolicy{"Control Center", "com.apple.controlcenter", "AirDrop:int Battery:int BatteryShowPercentage:bool Bluetooth:int Display:int FocusModes:int Hearing:int KeyboardBrightness:int MusicRecognition:int NowPlaying:int ScreenMirroring:int ShowSuggestions:bool Siri:int Sound:int StageManager:int VoiceControl:int WiFi:int"}

func (a App) controlCenterHostSettings(ctx context.Context, op, dir string, r *report) error {
	path := filepath.Join(dir, "control-center-host.plist")
	domain := controlCenterHost.domain
	return a.bufferedProgress(r, func(quiet App) error {
		return a.progress(ctx, "Checking Control Center and menu bar selections", func() error {
			read := func() (map[string]any, error) {
				raw, err := commandOutput(ctx, "/usr/bin/defaults", nil, 1<<20, "-currentHost", "export", domain, "-")
				if err != nil {
					return nil, err
				}
				return decodePlist(raw)
			}
			if op == "backup" {
				current, err := read()
				if err != nil {
					return err
				}
				data, err := selectAppDefaults(controlCenterHost, current)
				if err != nil {
					return err
				}
				if len(data) == 0 {
					return errors.New("no host Control Center settings found; previous snapshot retained")
				}
				raw, err := plist.MarshalIndent(data, plist.XMLFormat, "\t")
				if err != nil {
					return err
				}
				if err := safefile.ReplaceRegular(path, raw); err != nil {
					return err
				}
				quiet.record(r, "Control Center host selections", "saved", "Portable built-in item choices; hardware IDs and service tokens excluded", path)
				return nil
			}
			raw, err := safefile.ReadBounded(path, 8192)
			if errors.Is(err, fs.ErrNotExist) {
				return nil
			}
			if err != nil {
				return err
			}
			saved, err := decodePlist(raw)
			if err != nil {
				return err
			}
			selected, err := selectAppDefaults(controlCenterHost, saved)
			if err != nil || len(selected) != len(saved) || len(selected) == 0 {
				return errors.New("invalid host Control Center snapshot")
			}
			current, err := read()
			if err != nil {
				return err
			}
			for _, field := range strings.Fields(controlCenterHost.keys) {
				key, _, _ := strings.Cut(field, ":")
				v, ok := selected[key]
				if !ok || reflect.DeepEqual(v, current[key]) {
					continue
				}
				args := []string{"-currentHost", "write", domain, key}
				switch x := v.(type) {
				case bool:
					args = append(args, "-bool", strconv.FormatBool(x))
				case int64:
					args = append(args, "-int", strconv.FormatInt(x, 10))
				case uint64:
					args = append(args, "-int", strconv.FormatUint(x, 10))
				}
				if _, err := commandOutput(ctx, "/usr/bin/defaults", nil, 4096, args...); err != nil {
					return errors.New("could not apply Control Center selection " + key + "; retry mac_system")
				}
			}
			actual, err := read()
			if err != nil {
				return err
			}
			for key, value := range selected {
				if !reflect.DeepEqual(value, actual[key]) {
					return errors.New("could not verify Control Center selection " + key)
				}
			}
			quiet.record(r, "Control Center host selections", "verified", "Saved built-in item choices read back", path)
			return nil
		})
	})
}
