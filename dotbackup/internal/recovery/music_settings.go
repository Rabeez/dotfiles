package recovery

import (
	"context"
	"encoding/json"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"strings"

	"dotbackup/internal/safefile"
)

// This Electron config also carries playback URLs, proxy settings and window
// state. Only copy typed portable options and resolve known CSS at restore.
func musicPortable(data map[string]any) map[string]any {
	out := map[string]any{}
	if options, ok := data["options"].(map[string]any); ok {
		selected := map[string]any{}
		for _, key := range strings.Fields("tray alwaysOnTop hideMenu trayClickPlayPause likeButtons usePodcastParticipantAsArtist") {
			if v, ok := options[key].(bool); ok {
				selected[key] = v
			} else if v, ok := options[key].(string); key == "likeButtons" && ok && len(v) < 40 {
				selected[key] = v
			}
		}
		if themes, ok := options["themes"].([]any); ok {
			list := []any{}
			for _, v := range themes {
				if path, ok := v.(string); ok {
					switch name := filepath.Base(path); name {
					case "catppuccin-latte.css", "catppuccin-mocha.css":
						list = append(list, name)
					}
				}
			}
			if len(list) > 0 {
				selected["themes"] = list
			}
		}
		if len(selected) > 0 {
			out["options"] = selected
		}
	}
	if plugins, ok := data["plugins"].(map[string]any); ok {
		selected := map[string]any{}
		for _, name := range strings.Fields("notifications video-toggle precise-volume discord visualizer synced-lyrics") {
			if p, ok := plugins[name].(map[string]any); ok {
				if enabled, ok := p["enabled"].(bool); ok {
					selected[name] = map[string]any{"enabled": enabled}
				}
			}
		}
		if len(selected) > 0 {
			out["plugins"] = selected
		}
	}
	return out
}

func (a App) musicSettings(ctx context.Context, op, dir string, r *report) error {
	live := filepath.Join(a.Home, "Library/Application Support/YouTube Music/config.json")
	snapshot := filepath.Join(dir, "youtube-music.json")
	src, dst := live, snapshot
	if op == "restore" {
		if !a.desktopInstalled("YouTube Music") && !a.desktopInstalled("Pear Desktop") {
			if _, err := os.Lstat(snapshot); !errors.Is(err, fs.ErrNotExist) {
				return errors.New("saved settings require YouTube Music; install it and retry app settings")
			}
			return nil
		}
		src, dst = snapshot, live
	}
	data, raw, err := optionalJSON(src)
	if err != nil {
		return err
	}
	if raw == nil {
		a.record(r, "YouTube Music", "skipped", "No source settings; destination unchanged", src)
		return nil
	}
	selected := musicPortable(data)
	if len(selected) == 0 {
		return errors.New("no portable YouTube Music settings found")
	}
	out := selected
	var prior []byte
	if op == "restore" {
		if err := closed(ctx, "YouTube Music"); err != nil {
			return err
		}
		if err := closed(ctx, "Pear Desktop"); err != nil {
			return err
		}
		if options, ok := selected["options"].(map[string]any); ok {
			if themes, ok := options["themes"].([]any); ok {
				for i, name := range themes {
					path, err := filepath.Abs(filepath.Join(a.Repo, ".config/youtube-music", name.(string)))
					if err != nil {
						return err
					}
					if _, err := os.Stat(path); err != nil {
						return err
					}
					themes[i] = path
				}
			}
		}
		out, prior, err = optionalJSON(live)
		if err != nil {
			return err
		}
		mergeSettings(out, selected)
		if err := replaceAppJSON(dst, out, prior); err != nil {
			return err
		}
	} else {
		content, err := json.MarshalIndent(out, "", "  ")
		if err != nil {
			return err
		}
		if err := nonRedirectedJSON(dst, append(content, '\n')); err != nil {
			return err
		}
	}
	status := "saved"
	if op == "restore" {
		status = "applied"
	}
	a.record(r, "YouTube Music", status, "Portable UI options and theme references only", dst)
	return nil
}

func nonRedirectedJSON(path string, data []byte) error {
	if _, err := readRegularSettings(path); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	return safefile.ReplaceRegular(path, data)
}
