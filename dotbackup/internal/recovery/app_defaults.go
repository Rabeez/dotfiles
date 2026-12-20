package recovery

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"reflect"
	"strconv"
	"strings"

	"dotbackup/internal/safefile"

	"howett.net/plist"
)

type appDefaultsPolicy struct {
	name, domain, keys string
}

// Only stable scalar settings with reviewed semantics. Complex and path-bearing
// settings (including third-party themes and shortcuts) need a separate adapter.
var appDefaultsPolicies = []appDefaultsPolicy{
	{"Xcode", "com.apple.dt.Xcode", "IDEAppearance:int IDEKeyBindingCurrentPreferenceSet:str XCFontAndColorCurrentDarkTheme:str XCFontAndColorCurrentTheme:str IDEFileExtensionDisplayMode:int IDEStringCatalogAutomaticCommentGenerationEnabled:bool DVTConvertExistingFilesLineEndings:bool DVTTextShowFoldingSidebar:bool DVTTextEditorTrimWhitespaceOnlyLines:bool DVTTextEnableTypeOverCompletions:bool"},
	{"IINA", "com.colliderli.iina", "currentInputConfigName:str controlBarPositionVertical:float controlBarPositionHorizontal:float horizontalScrollAction:int playlistWidth:int actionAfterLaunch:int forceDedicatedGPU:bool autoSearchOnlineSub:bool PluginEnabled.io.iina.opensub:bool PluginEnabled.io.iina.user-script:bool PluginEnabled.io.iina.ytdl:bool keepOpenOnFileEnd:bool showChapterPos:bool enableToneMapping:bool audioLanguage:str subLang:str subTextSize:int subPos:int maxVolume:int softVolume:float PluginOrder:list arrowBtnAction:int alwaysFloatOnTop:bool videoViewAcceptsFirstMouse:bool loadIccProfile:bool recordPlaybackHistory:bool"},
	{"Transmission", "org.m0k.transmission", "BadgeDownloadRate:bool BadgeUploadRate:bool DeleteOriginalTorrent:bool DownloadLocationConstant:bool BindPort:int FilterSearchType:str GroupDicts:data"},
	{"Middle", "com.knollsoft.Middle", "wideOneCenterClick:int trackpadFourTap:bool"},
	{"TopNotch", "pl.maketheweb.TopNotch", "roundCorners:bool hideOnBuiltInOnly:bool isEnabled:bool"},
	{"Knowledge Atlas", "local.knowledge-atlas-app", "appearance.policy:str appearance.paper:bool appearance.ink:bool"},
	{"Spark Desktop", "com.readdle.SparkDesktop", "SUAutomaticallyUpdate:bool SUEnableAutomaticChecks:bool"},
	{"VLC", "org.videolan.vlc", "language:str SUEnableAutomaticChecks:bool"},
	{"BetterDisplay", "pro.betterdisplay.BetterDisplay", "moreOptions:bool hideMenuIcon:bool toolsMoreOptions:bool menuCollapsed:bool menuLevelBrightness:str menuLevelSettings:str menuLevelResolution:str menuLevelDisplayConnect:str menuLevelDisplaysAndVirtualScreens:str menuLevelConfigProtection:str menuLevelVirtualScreenDisconnect:str menuLevelVirtualScreenConnect:str menuLevelStream:str menuLevelManageVirtualScreen:str menuLevelXDRPreset:str menuLevelShowConsole:str menuLevelMove:str menuLevelColorProfile:str menuLevelBlueLight:str menuLevelRotation:str menuLevelDDCAdjustments:str menuLevelMirror:str menuLevelDisplayDisconnect:str menuLevelPIP:str menuLevelImageAdjustments:str menuLevelColorMode:str menuLevelDDCInput:str menuLevelGroups:str menuLevelContrast:str menuLevelRefreshRate:str menuLevelColorDepth:str menuLevelVolume:str menuLevelManageDisplay:str menuLevelDisplayMode:str menuLevelToggles:str menuLevelQuit:str"},
	{"AlDente", "com.apphousekitchen.aldente-pro", "showDockIcon:bool showPercentage:bool colorMode:int reduceTransparency:bool chargeVal:float useTahoeNativeLimit:bool sailingMode:bool heatProtectMode:bool useRealPercentage:bool lowChargeLimitWarning:bool lpmPreference:bool selectedMenubarItems:data noMenubarIcon:bool menuBarIconStyle:int"},
}

func selectAppDefaults(p appDefaultsPolicy, source map[string]any) (map[string]any, error) {
	out := map[string]any{}
	for _, field := range strings.Fields(p.keys) {
		key, kind, _ := strings.Cut(field, ":")
		v, exists := source[key]
		if !exists {
			continue
		}
		valid := false
		switch kind {
		case "bool":
			_, valid = v.(bool)
		case "int":
			switch v.(type) {
			case int64, uint64:
				valid = true
			}
		case "list":
			items, ok := v.([]any)
			valid = ok && len(items) <= 32
			for _, item := range items {
				id, ok := item.(string)
				if !ok || !bundlePattern.MatchString(id) {
					valid = false
				}
			}
		case "float":
			f, ok := v.(float64)
			valid = ok && f >= 0 && f <= 1000
		case "data":
			b, ok := v.([]byte)
			valid = ok && len(b) <= 16384 && !strings.Contains(string(b), "/Users/") && !strings.Contains(string(b), "file://")
		case "str":
			s, ok := v.(string)
			valid = ok && len(s) <= 128 && !strings.ContainsAny(s, "/\\\r\n")
		}
		if !valid {
			return nil, fmt.Errorf("invalid portable app preference %s", key)
		}
		out[key] = v
	}
	return out, nil
}

func loadUserDomain(ctx context.Context, home, domain string) (map[string]any, error) {
	prefs := filepath.Join(home, "Library", "Preferences")
	resolved, err := filepath.EvalSymlinks(prefs)
	if err != nil || resolved != prefs {
		return nil, errors.New("user preferences directory unavailable or redirected")
	}
	info, err := os.Lstat(filepath.Join(prefs, domain+".plist"))
	if err == nil && !info.Mode().IsRegular() {
		return nil, errors.New("app preference file is not a regular file")
	}
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return nil, err
	}
	values, _, err := loadDefaults(ctx, "/usr/bin/defaults", domain)
	return values, err
}

func (a App) portableAppDefaults(ctx context.Context, op, dir string, p appDefaultsPolicy, r *report) error {
	path := filepath.Join(dir, p.domain+".plist")
	var selected map[string]any
	if op == "restore" {
		raw, err := safefile.ReadBounded(path, 32<<10)
		if errors.Is(err, fs.ErrNotExist) {
			return nil
		}
		if err != nil {
			return err
		}
		data, err := decodePlist(raw)
		if err != nil {
			return err
		}
		selected, err = selectAppDefaults(p, data)
		if err != nil || len(selected) != len(data) || len(selected) == 0 {
			return errors.New("invalid or unsupported keys in app preference snapshot")
		}
		if !a.desktopInstalled(p.name) {
			return errors.New("saved preferences require the app; install it and retry app settings")
		}
	}
	label := "Capturing " + p.name + " preferences"
	if op == "restore" {
		label = "Restoring " + p.name + " preferences"
	}
	return a.bufferedProgress(r, func(quiet App) error {
		return a.progress(ctx, label, func() error {
			if op == "restore" {
				if err := closed(ctx, p.name); err != nil {
					return err
				}
			}
			current, err := loadUserDomain(ctx, a.Home, p.domain)
			if err != nil {
				return err
			}
			if op == "backup" {
				data, err := selectAppDefaults(p, current)
				if err != nil {
					return err
				}
				if len(data) == 0 {
					if _, err := os.Lstat(path); !errors.Is(err, fs.ErrNotExist) {
						return errors.New("no portable settings found; previous snapshot retained")
					}
					return nil
				}
				raw, err := plist.MarshalIndent(data, plist.XMLFormat, "\t")
				if err != nil {
					return err
				}
				if err := safefile.ReplaceRegular(path, raw); err != nil {
					return err
				}
				quiet.record(r, p.name, "saved", "Reviewed portable preference keys", path)
				return nil
			}
			for key, value := range selected {
				if reflect.DeepEqual(current[key], value) {
					continue
				}
				args := []string{"write", p.domain, key}
				switch v := value.(type) {
				case bool:
					args = append(args, "-bool", strconv.FormatBool(v))
				case int64:
					args = append(args, "-int", strconv.FormatInt(v, 10))
				case uint64:
					args = append(args, "-int", strconv.FormatUint(v, 10))
				case float64:
					args = append(args, "-float", strconv.FormatFloat(v, 'g', -1, 64))
				case []any:
					args = append(args, "-array")
					for _, item := range v {
						args = append(args, item.(string))
					}
				case []byte:
					args = append(args, "-data", fmt.Sprintf("%x", v))
				case string:
					args = append(args, "-string", v)
				}
				if _, err := commandOutput(ctx, "/usr/bin/defaults", nil, 4096, args...); err != nil {
					return fmt.Errorf("write %s; preceding changes may have applied: %w", key, err)
				}
			}
			applied, err := loadUserDomain(ctx, a.Home, p.domain)
			for key, value := range selected {
				if err != nil || !reflect.DeepEqual(applied[key], value) {
					return fmt.Errorf("could not verify %s; retry app settings", key)
				}
			}
			quiet.record(r, p.name, "verified", "Saved preference values read back", path)
			return nil
		})
	})
}
