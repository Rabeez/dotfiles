package recovery

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"strings"

	"dotbackup/internal/safefile"
)

var calibrePolicy = map[string]map[string]string{
	"tweak_book_gui.json": {"choose_tweak_fmt": "bool", "search-panel-visible": "bool"},
	"gui.json":            {"action-layout-toolbar": "list", "action-layout-toolbar-device": "list", "color_palette": "str", "dark_palette_name": "str", "light_palette_name": "str", "dark_palettes": "dict", "light_palettes": "dict", "bookshelf view visible": "bool", "grid view visible": "bool", "quickview visible": "bool", "search bar visible": "bool", "tag browser search box visible": "bool", "manual_add_auto_convert": "bool", "general_category_editor_row_height": "int"},
	"customize.py.json":   {"enabled_plugins": "dict", "disabled_plugins": "dict", "filetype_mapping": "dict"},
	"gui.py.json": {
		"auto_download_cover": "bool", "confirm_delete": "bool", "disable_animations": "bool", "disable_tray_notification": "bool",
		"gui_layout": "str", "highlight_search_matches": "bool", "internally_viewed_formats": "list", "new_version_notification": "bool",
		"search_as_you_type": "bool", "separate_cover_flow": "bool", "show_avg_rating": "bool", "sort_tags_by": "str", "use_roman_numerals_for_series_number": "bool", "cover_flow_queue_length": "int", "default_send_to_device_action": "str", "delete_news_from_library_on_upload": "bool", "enforce_cpu_limit": "bool", "match_tags_type": "str", "oldest_news": "int", "overwrite_author_title_metadata": "bool", "send_to_storage_card_by_default": "bool", "upload_news_to_device": "bool", "worker_limit": "int",
	},
	"global.py.json": {
		"add_formats_to_existing": "bool", "case_sensitive": "bool", "check_for_dupes_on_ctl": "bool", "input_format_order": "list", "language": "str",
		"limit_search_columns": "bool", "numeric_collation": "bool", "output_format": "str", "read_file_metadata": "bool", "swap_author_names": "bool", "add_new_book_tags_when_importing_books": "bool", "manage_device_metadata": "str", "mark_new_books": "bool", "new_book_tags": "list", "limit_search_columns_to": "list", "worker_process_priority": "str",
		"use_primary_find_in_search": "bool",
	},
	"viewer-webengine.json": {"viewer-search-case-sensitive": "bool", "viewer-search-mode": "str"},
}

func selectCalibre(raw map[string]any, policy map[string]string) (map[string]any, error) {
	selected, err := selectSettings(raw, policy)
	if err != nil {
		return nil, err
	}
	portable := func(v any) bool {
		s, ok := v.(string)
		return ok && len(s) <= 128 && !strings.ContainsAny(s, "/\\\r\n\x00")
	}
	for key, v := range selected {
		switch value := v.(type) {
		case string:
			if !portable(value) {
				return nil, fmt.Errorf("invalid calibre value for %s", key)
			}
		case map[string]any:
			encoded, err := json.Marshal(value)
			if err != nil || len(encoded) > 16<<10 || strings.Contains(string(encoded), "/Users/") || strings.Contains(string(encoded), "file://") || strings.Contains(string(encoded), "/Volumes/") {
				return nil, fmt.Errorf("non-portable calibre dictionary for %s", key)
			}
		case []any:
			if len(value) > 128 {
				return nil, fmt.Errorf("too many calibre values for %s", key)
			}
			for _, elem := range value {
				if elem != nil && !portable(elem) {
					return nil, fmt.Errorf("invalid calibre list entry for %s", key)
				}
			}
		}
	}
	return selected, nil
}

func (a App) calibreSettings(ctx context.Context, op, dir string, r *report) error {
	snapshot := filepath.Join(dir, "calibre-settings.json")
	return a.bufferedProgress(r, func(quiet App) error {
		return a.progress(ctx, "Checking calibre preferences", func() error {
			saved, old, err := optionalJSON(snapshot)
			if err != nil {
				return err
			}
			if op == "restore" && old == nil {
				return nil
			}
			if op == "restore" {
				if !a.desktopInstalled("calibre") {
					return errors.New("saved settings require calibre; install it and retry app settings")
				}
				for _, proc := range []string{"calibre", "ebook-viewer"} {
					if err := closed(ctx, proc); err != nil {
						return err
					}
				}
				if len(saved) == 0 || len(saved) > len(calibrePolicy) {
					return errors.New("invalid calibre snapshot")
				}
				for file, value := range saved {
					data, ok := value.(map[string]any)
					if !ok || len(data) == 0 || calibrePolicy[file] == nil {
						return errors.New("invalid calibre snapshot section")
					}
					portable, err := selectCalibre(data, calibrePolicy[file])
					if err != nil || len(data) != len(portable) {
						return errors.New("invalid calibre snapshot preference")
					}
				}
			}
			captured := map[string]any{}
			type update struct {
				path string
				raw  []byte
			}
			var updates []update
			for _, file := range []string{"global.py.json", "gui.py.json", "viewer-webengine.json", "gui.json", "customize.py.json", "tweak_book_gui.json"} {
				if op == "restore" && saved[file] == nil {
					continue
				}
				path, err := plainSettingsPath(a.Home, filepath.Join("Library/Preferences/calibre", file))
				if err != nil {
					return err
				}
				live, raw, err := optionalJSON(path)
				if err != nil {
					return err
				}
				if op == "backup" {
					selected, err := selectCalibre(live, calibrePolicy[file])
					if err != nil {
						return err
					}
					if len(selected) > 0 {
						captured[file] = selected
					} else if saved[file] != nil {
						return fmt.Errorf("no portable values in %s; prior snapshot retained", file)
					}
					continue
				}
				changed := false
				for key, value := range saved[file].(map[string]any) {
					if !reflect.DeepEqual(live[key], value) {
						changed = true
						live[key] = value
					}
				}
				if !changed {
					continue
				}
				merged, err := json.MarshalIndent(live, "", "  ")
				if err != nil {
					return err
				}
				merged = append(merged, '\n')
				if !bytes.Equal(merged, raw) {
					updates = append(updates, update{path, merged})
				}
			}
			if op == "backup" {
				if len(captured) == 0 {
					return nil
				}
				raw, err := json.MarshalIndent(captured, "", "  ")
				if err != nil {
					return err
				}
				if err := safefile.ReplaceRegular(snapshot, append(raw, '\n')); err != nil {
					return err
				}
				quiet.record(r, "calibre", "saved", "Portable UI, search, and import preferences; no library paths, history, or credentials", snapshot)
				return nil
			}
			for _, u := range updates {
				if err := ctx.Err(); err != nil {
					return err
				}
				if err := os.MkdirAll(filepath.Dir(u.path), 0700); err != nil {
					return err
				}
				if err := safefile.ReplaceRegular(u.path, u.raw); err != nil {
					return err
				}
				if raw, err := safefile.ReadBounded(u.path, snapshotLimit); err != nil || !bytes.Equal(raw, u.raw) {
					return errors.New("could not verify calibre settings merge; retry app settings")
				}
			}
			quiet.record(r, "calibre", "verified", "Portable settings merged; unrelated preferences preserved", snapshot)
			return nil
		})
	})
}
