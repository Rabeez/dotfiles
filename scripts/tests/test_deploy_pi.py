import importlib.util
from pathlib import Path
import subprocess
import tempfile
import unittest

spec = importlib.util.spec_from_file_location(
    "deploy_pi", Path(__file__).resolve().parents[1] / "lib/deploy_pi.py"
)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class DeploymentTest(unittest.TestCase):
    def test_deploy_preserves_runtime_and_backs_up_conflicts(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo, agent = Path(tmp) / "repo", Path(tmp) / "agent"
            source = repo / ".pi/agent"
            source.mkdir(parents=True)
            agent.mkdir()
            (source / "settings.template.json").write_text("{}")
            (source / "auth.json").write_text("not tracked")
            (agent / "auth.json").write_text("personal auth")
            (agent / "settings.json").write_text("runtime settings")
            (agent / "settings.template.json").write_text("old config")
            subprocess.run(["git", "init", "-q", str(repo)], check=True)
            subprocess.run(["git", "-C", str(repo), "add",
                            ".pi/agent/settings.template.json"], check=True)
            module.deploy(repo, agent)
            module.deploy(repo, agent)
            self.assertEqual((agent / "auth.json").read_text(), "personal auth")
            self.assertEqual((agent / "settings.json").read_text(), "runtime settings")
            self.assertTrue((agent / "settings.template.json").is_symlink())
            backups = list((agent / "deployment-backups").rglob("settings.template.json"))
            self.assertEqual(len(backups), 1)
            self.assertEqual(backups[0].read_text(), "old config")


if __name__ == "__main__":
    unittest.main()
