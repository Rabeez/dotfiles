package cli

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"

	"github.com/spf13/cobra"

	"dotbackup/internal/recovery"
	"dotbackup/internal/registry"
)

const version = "0.1.0-dev"

func rootCommand(a *recovery.App) *cobra.Command {
	root := &cobra.Command{Use: "dotbackup", Short: "Plan, back up and recover selected dotfiles data", Version: version, SilenceErrors: true, SilenceUsage: true,
		PersistentPreRunE: func(*cobra.Command, []string) error {
			if a.Profile != "personal" {
				return errors.New("only --profile personal is supported")
			}
			return nil
		},
	}
	root.SetIn(a.In)
	root.SetOut(a.Out)
	root.SetErr(a.ErrOut)
	root.PersistentFlags().StringVar(&a.Profile, "profile", "personal", "Recovery profile (v1: personal only)")
	root.PersistentFlags().BoolVar(&a.JSON, "json", false, "Emit undecorated versioned JSON reports")
	root.PersistentFlags().StringVar(&a.Repo, "repo", a.Repo, "Dotfiles checkout containing dotbackup/manifest.json")
	complete := func(cmd *cobra.Command, args []string, prefix string) ([]string, cobra.ShellCompDirective) {
		var values []string
		if len(args) == 0 {
			if m, err := registry.Load(a.Repo); err == nil {
				for _, t := range m.Targets {
					if strings.HasPrefix(t.ID, prefix) {
						values = append(values, t.ID+"\t"+t.Label)
					}
				}
			}
		}
		return values, cobra.ShellCompDirectiveNoFileComp
	}
	for _, op := range []string{"backup", "restore"} {
		o := new(recovery.Options)
		cmd := &cobra.Command{Use: op + " TARGET", Short: map[string]string{"backup": "Plan or capture selected data", "restore": "Plan or recover latest data"}[op], Args: cobra.ExactArgs(1), ValidArgsFunction: complete,
			RunE: func(cmd *cobra.Command, args []string) error {
				m, err := registry.Load(a.Repo)
				if err != nil {
					return err
				}
				t, ok := m.Lookup(args[0])
				if !ok {
					return errors.New("unknown target; use --help")
				}
				return a.Target(cmd.Context(), op, t, *o)
			},
		}
		cmd.Flags().BoolVar(&o.Apply, "apply", false, "Apply changes; transfers require confirmation")
		cmd.Flags().BoolVar(&o.Preview, "preview", false, "Preview locally without applying (default)")
		cmd.Flags().BoolVar(&o.DryRun, "dry-run", false, "Alias for --preview")
		cmd.Flags().BoolVar(&o.Online, "online", false, "Query the actual remote without applying")
		cmd.Flags().StringVar(&o.Group, "group", "", "Select a package group from the local manifest")
		cmd.Flags().StringSliceVar(&o.Only, "only", nil, "Select browser components (comma-separated: bookmarks, extensions, settings)")
		cmd.Flags().StringVar(&o.HeliumProfile, "helium-profile", "", "Existing Helium directory, e.g. Default or Profile 1")
		if op == "restore" {
			cmd.Flags().BoolVar(&o.StageBookmarks, "stage-bookmarks", false, "Stage XBEL and HTML instead of replacing Helium bookmarks")
			cmd.Flags().BoolVar(&o.OpenExtensionStores, "open-extension-stores", false, "Open missing Web Store listings in Helium for installation approval")
		}

		if op == "backup" {
			cmd.Flags().StringVar(&o.Browser, "browser", "", "Bookmark browser/profile, such as helium/Default")
			cmd.Flags().BoolVar(&o.Debug, "debug", false, "Include omitted ThirdParty checkouts in backup diagnostics")
			cmd.Flags().BoolVar(&o.ForceBrowser, "force-browser", false, "Allow a reviewed bookmark source change")
			cmd.Flags().BoolVar(&o.AllowEmpty, "allow-empty", false, "Allow replacement with an intentionally empty bookmark tree")
		}
		_ = cmd.RegisterFlagCompletionFunc("group", func(_ *cobra.Command, args []string, prefix string) ([]string, cobra.ShellCompDirective) {
			var values []string
			if len(args) == 1 && args[0] == "external_tools" {
				if m, err := registry.Load(a.Repo); err == nil {
					t, _ := m.Lookup(args[0])
					for _, g := range t.Groups {
						if strings.HasPrefix(g.ID, prefix) {
							values = append(values, g.ID)
						}
					}
				}
			}
			return values, cobra.ShellCompDirectiveNoFileComp
		})
		_ = cmd.RegisterFlagCompletionFunc("only", func(_ *cobra.Command, args []string, prefix string) ([]string, cobra.ShellCompDirective) {
			var values []string
			if len(args) == 1 && args[0] == "browser" {
				if m, err := registry.Load(a.Repo); err == nil {
					t, _ := m.Lookup("browser")
					for _, g := range t.Groups {
						if strings.HasPrefix(g.ID, prefix) {
							values = append(values, g.ID)
						}
					}
				}
			}
			return values, cobra.ShellCompDirectiveNoFileComp
		})
		cmd.SetHelpFunc(func(cmd *cobra.Command, _ []string) {
			fmt.Fprint(cmd.OutOrStdout(), cmd.UsageString())
			if m, err := registry.Load(a.Repo); err == nil {
				fmt.Fprintln(cmd.OutOrStdout(), "\nTargets:")
				for _, t := range m.Targets {
					fmt.Fprintf(cmd.OutOrStdout(), "  %-19s %s\n", t.ID, t.Label)
				}
			}
		})
		root.AddCommand(cmd)
	}
	var online bool
	doctor := &cobra.Command{Use: "doctor", Short: "Validate locally or explicitly query remote services", Args: cobra.NoArgs, RunE: func(cmd *cobra.Command, _ []string) error {
		return a.Doctor(cmd.Context(), online)
	}}
	doctor.Flags().BoolVar(&online, "online", false, "Read-only checks against configured Programming and bookmark services")
	root.AddCommand(doctor, setupCommand(a))
	return root
}

// Execute runs the command with the process streams and returns an exit code.
func Execute() int {
	home, err := os.UserHomeDir()
	if err != nil {
		fmt.Fprintln(os.Stderr, "HOME is required")
		return 1
	}
	repo := filepath.Join(home, "dotfiles")
	if override := os.Getenv("DOTBACKUP_REPO"); override != "" {
		repo = override
	}
	a := recovery.App{Repo: repo, Home: home, In: os.Stdin, Out: os.Stdout, ErrOut: os.Stderr}
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()
	if err := rootCommand(&a).ExecuteContext(ctx); err != nil {
		var reported *recovery.ReportedError
		if !errors.As(err, &reported) {
			fmt.Fprintln(os.Stderr, err)
		}
		return 1
	}
	return 0
}

func setupCommand(a *recovery.App) *cobra.Command {
	var apply bool
	var retry string
	cmd := &cobra.Command{Use: "setup 1|2|all", Short: "Plan or run Mac setup checkpoints", Args: cobra.ExactArgs(1), ValidArgs: []string{"1", "2", "all"}, RunE: func(cmd *cobra.Command, args []string) error {
		var phase int
		switch args[0] {
		case "1":
			phase = 1
		case "2":
			phase = 2
		case "all":
			if retry != "" {
				return errors.New("--retry requires a specific phase")
			}
		default:
			return errors.New("specify setup phase 1, 2, or all")
		}
		return a.Setup(cmd.Context(), args[0], phase, apply, retry)
	}}
	cmd.Flags().BoolVar(&apply, "apply", false, "Apply the selected setup steps; data transfers still ask separately")
	cmd.Flags().StringVar(&retry, "retry", "", "Rerun one named step; retain the other checkpoints")
	return cmd
}
