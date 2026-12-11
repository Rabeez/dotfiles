"""Exercise setup previews, Stow migration, and plugin pins without services."""
import os
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parents[1]
BACKUP = SCRIPTS / "backup_system"


class SetupWorkflows(unittest.TestCase):
    def test_local_previews_dont_run_mutating_tools(self):
        with tempfile.TemporaryDirectory() as root:
            bin_dir = Path(root) / "bin"
            bin_dir.mkdir()
            log = Path(root) / "calls"
            for name in ("brew", "gum", "defaults", "git", "killall", "rclone", "stow"):
                stub = bin_dir / name
                stub.write_text('#!/bin/sh\nprintf "%s\\n" "$0" >> "$CALLS"\nexit 99\n')
                stub.chmod(0o755)
            env = dict(os.environ, HOME=root, PATH=f"{bin_dir}:/usr/bin:/bin", CALLS=str(log), HOMEBREW_PREFIX=root)
            scripts = [SCRIPTS / "system_setup" / name for name in
                       ("setup_new_mac.sh", "install_nvim.sh", "setup_zsh_plugins.sh")]
            scripts += [BACKUP / kind / op for kind in ("mac_system", "external_tools")
                        for op in ("backup.sh", "restore.sh")]
            for script in scripts:
                with self.subTest(script=script):
                    run = subprocess.run([script], env=env, capture_output=True, text=True, check=True)
                    self.assertIn("--apply", run.stdout)
                    invalid = subprocess.run([script, "--apply", "--bogus"], env=env, capture_output=True, check=False)
                    self.assertEqual(invalid.returncode, 2)
            self.assertFalse(log.exists())
            self.assertFalse((Path(root) / ".local").exists())

    def test_setup_phase_previews_are_isolated(self):
        setup = SCRIPTS / "system_setup" / "setup_new_mac.sh"
        phases = {"bootstrap": "external_tools/restore.sh", "configure": "setup_pi.sh",
                  "preferences": "mac_system/restore.sh"}
        for phase, text in phases.items():
            run = subprocess.run([setup, "--phase", phase], capture_output=True, text=True, check=True)
            assert text in run.stdout
            self.assertEqual("setup_zsh_plugins.sh" in run.stdout, phase == "configure")
            assert all(marker not in run.stdout for name, marker in phases.items() if name != phase)
        both = subprocess.run([setup, "--preview", "--apply"], capture_output=True, check=False)
        assert both.returncode == 2

    @unittest.skipUnless(shutil.which("stow"), "GNU Stow not installed")
    def test_stow_does_not_deploy_retained_zsh_plugins(self):
        with tempfile.TemporaryDirectory() as root:
            home = Path(root)
            repo = home / "dotfiles"
            shutil.copytree(SCRIPTS / "lib", repo / "scripts/lib", ignore=shutil.ignore_patterns("__pycache__"))
            deploy = repo / "scripts/system_setup/deploy_dotfiles.sh"
            deploy.parent.mkdir()
            shutil.copy2(SCRIPTS / "system_setup/deploy_dotfiles.sh", deploy)
            shutil.copy2(SCRIPTS.parent / ".stow-local-ignore", repo)
            (repo / ".zshrc").write_text("# fixture\n")
            for name in ("fsh", "fzf-tab", "zsh"):
                config = repo / ".config" / name
                config.mkdir(parents=True)
                (config / "fixture").write_text(name)
            env = dict(os.environ, HOME=root, HOMEBREW_PREFIX=root)
            local_zshrc = home / ".zshrc"
            local_zshrc.write_text("keep")
            conflict = subprocess.run([deploy], env=env, capture_output=True, check=False)
            self.assertNotEqual(conflict.returncode, 0)
            self.assertEqual(local_zshrc.read_text(), "keep")
            self.assertFalse((home / ".config").exists())
            local_zshrc.unlink()
            subprocess.run([deploy], env=env, capture_output=True, check=True)
            self.assertTrue(local_zshrc.is_symlink())
            self.assertEqual((home / ".config/zsh/fixture").read_text(), "zsh")
            for name in ("fsh", "fzf-tab"):
                self.assertFalse((home / ".config" / name).exists())
                self.assertEqual((repo / ".config" / name / "fixture").read_text(), name)

    def test_zsh_pins_and_wrapper_without_network(self):
        with tempfile.TemporaryDirectory() as root:
            home = Path(root)
            repo = home / "dotfiles"
            upstream = home / "upstream"
            upstream.mkdir()
            env = dict(os.environ, HOME=root, XDG_DATA_HOME=str(home / "data with spaces"),
                       GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_NOSYSTEM="1",
                       GIT_CONFIG_COUNT="1", GIT_CONFIG_KEY_0="url." + upstream.as_uri() + ".insteadOf",
                       GIT_CONFIG_VALUE_0="https://github.com/test/plugin.git")

            def git(*args):
                return subprocess.check_output(["git", *args], env=env, text=True).strip()

            git("-C", upstream, "init", "-q")
            entry = "test.plugin.zsh"
            (upstream / entry).write_text(":\n")
            git("-C", upstream, "add", entry)
            git("-C", upstream, "-c", "user.name=CI", "-c", "user.email=ci@example.com",
                "commit", "-qm", "entry point")
            pin = git("-C", upstream, "rev-parse", "HEAD")
            names = [line.split("\t")[0] for line in (SCRIPTS.parent / ".config/zsh/plugins.tsv").read_text().splitlines()
                     if line and not line.startswith("#")]
            manifest = repo / ".config/zsh/plugins.tsv"
            manifest.parent.mkdir(parents=True)
            manifest.write_text("".join(f"{name}\thttps://github.com/test/plugin.git\t{pin}\t{entry}\n" for name in names))
            for directory in ("system_setup", "utilities"):
                target = repo / "scripts" / directory
                target.mkdir(parents=True)
                shutil.copy2(SCRIPTS / directory / "setup_zsh_plugins.sh", target)
            wrapper = repo / "scripts/utilities/setup_zsh_plugins.sh"
            data = Path(env["XDG_DATA_HOME"]) / "zsh/plugins"

            def run(*args, check=True):
                return subprocess.run([wrapper, *args], cwd=home, env=env, check=check, capture_output=True, text=True)

            self.assertIn("Preview only", run().stdout)
            self.assertFalse(data.exists())
            conflict = data / names[-1]
            conflict.mkdir(parents=True)
            sentinel = conflict / "local"
            sentinel.write_text("keep")
            refused = run("--apply", check=False)
            self.assertNotEqual(refused.returncode, 0)
            self.assertIn("unmanaged destination", refused.stderr)
            self.assertEqual(sentinel.read_text(), "keep")
            self.assertEqual(list(data.iterdir()), [conflict])
            shutil.rmtree(conflict)

            run("--apply")
            for name in names:
                checkout = data / name
                self.assertEqual(git("-C", checkout, "rev-parse", "HEAD"), pin)
                self.assertEqual((checkout / entry).read_text(), ":\n")
            self.assertEqual(run("--apply").stdout.count("Keep "), len(names))
            (data / names[-1] / entry).write_text("# local change\n")
            self.assertIn("local changes", run("--apply", check=False).stderr)
            self.assertEqual((data / names[-1] / entry).read_text(), "# local change\n")


if __name__ == "__main__":
    unittest.main()
