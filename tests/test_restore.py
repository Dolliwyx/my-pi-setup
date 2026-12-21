import contextlib
import importlib.util
import io
import json
from pathlib import Path
import shutil
import tempfile
import unittest

SPEC = importlib.util.spec_from_file_location(
    "restore", Path(__file__).resolve().parents[1] / "scripts/restore.py"
)
restore = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(restore)


class RestoreTests(unittest.TestCase):
    def run_restore(self, home, apply=False):
        with contextlib.redirect_stdout(io.StringIO()) as output:
            restore.restore(home, apply)
        return output.getvalue()

    def test_preview_does_not_write(self):
        with tempfile.TemporaryDirectory() as directory:
            home = Path(directory)
            output = self.run_restore(home)
            self.assertIn("WOULD RESTORE .pi/agent/settings.json", output)
            self.assertEqual(list(home.iterdir()), [])

    def test_restore_preserves_credentials_backs_up_and_is_repeatable(self):
        with tempfile.TemporaryDirectory() as directory:
            home = Path(directory)
            agent = home / ".pi/agent"
            agent.mkdir(parents=True)
            (agent / "AGENTS.md").write_text("old instructions")
            (agent / "auth.json").write_text("existing credentials")
            (agent / "settings.json").write_text("old settings")
            (agent / "skills").mkdir()
            (agent / "skills/domain-modeling").write_text("old skill entry")
            shared = home / ".agents/skills/domain-modeling/SKILL.md"
            shared.parent.mkdir(parents=True)
            shared.write_text("existing shared skill")
            output = self.run_restore(home, True)
            backup = Path(output.split("Existing files backed up to ")[1].split(";")[0])
            try:
                self.assertEqual((backup / ".pi/agent/settings.json").read_text(), "old settings")
                self.assertEqual((backup / ".pi/agent/AGENTS.md").read_text(), "old instructions")
                self.assertFalse((backup / ".pi/agent/skills").exists())
                self.assertEqual((agent / "auth.json").read_text(), "existing credentials")
                self.assertNotIn("deviceId", json.loads((agent / "settings.json").read_text()))
                self.assertEqual(
                    (home / "AGENTS.md").read_bytes(),
                    (restore.REPO / "home/AGENTS.md").read_bytes(),
                )
                self.assertEqual(shared.read_text(), "existing shared skill")
                self.assertEqual(list((home / ".agents/skills").glob("*/SKILL.md")), [shared])
                entry = agent / "skills/domain-modeling"
                self.assertFalse(entry.is_symlink())
                self.assertEqual(entry.read_text(), "old skill entry")
                self.assertIn("0 file changes", self.run_restore(home, True))
            finally:
                shutil.rmtree(backup)

    def test_fresh_restore_excludes_skills_and_machine_extensions(self):
        with tempfile.TemporaryDirectory() as directory:
            home = Path(directory)
            self.run_restore(home, True)
            agent = home / ".pi/agent"
            self.assertFalse((home / ".agents").exists())
            self.assertFalse((agent / "skills").exists())
            self.assertFalse((agent / "subagent-manager").exists())
            self.assertEqual(
                sorted(p.stem for p in (agent / "agents").glob("*.md")),
                ["Plan"],
            )
            for theme in ("claude-code", "fx-color", "fx-dark"):
                self.assertTrue((agent / f"themes/{theme}.json").is_file())
            self.assertTrue((agent / "extensions/fx-style/index.ts").is_file())
            self.assertTrue((agent / "extensions/assistant-style/index.ts").is_file())
            self.assertEqual((agent / "AGENTS.md").readlink(), Path("../../AGENTS.md"))
            self.assertTrue((agent / "AGENTS.md").samefile(home / "AGENTS.md"))
            self.assertTrue((agent / "extensions/lean-tools.ts").is_file())
            compact = agent / "extensions/compact-skills"
            for name in ("index.ts", "package.json", "package-lock.json"):
                self.assertTrue((compact / name).is_file())
            self.assertFalse((compact / "node_modules").exists())
            for name in ("skill", "session-diff"):
                self.assertFalse((agent / "extensions" / name).exists())
            self.assertFalse((agent / "extensions/finish-sound.ts").exists())
            self.assertFalse((agent / "extensions/herdr-agent-state.ts").exists())
            self.assertEqual(list((agent / "extensions").glob("orca-*")), [])
            self.assertIn("0 file changes", self.run_restore(home, True))

    def test_symlink_parent_is_rejected_before_writing(self):
        with tempfile.TemporaryDirectory() as directory:
            home = Path(directory) / "home"
            outside = Path(directory) / "outside"
            home.mkdir()
            outside.mkdir()
            (home / ".pi").symlink_to(outside, target_is_directory=True)
            with self.assertRaisesRegex(ValueError, "not a plain directory"):
                self.run_restore(home, True)
            self.assertEqual(list(outside.iterdir()), [])
            self.assertEqual(list(home.iterdir()), [home / ".pi"])

    def test_snapshot_has_portable_credentials_and_pinned_packages(self):
        settings = json.loads((restore.REPO / "agent/settings.json").read_text())
        self.assertNotIn("deviceId", settings)
        for package in settings["packages"]:
            source = package["source"] if isinstance(package, dict) else package
            self.assertIn("@", source.rsplit("/", 1)[-1])
        servers = json.loads((restore.REPO / "agent/mcp.json").read_text())["mcpServers"]
        self.assertEqual(servers["shortcut"]["headers"]["Authorization"], "Bearer ${SHORTCUT_TOKEN}")
        self.assertEqual(servers["TeamBrain"]["headers"]["Authorization"], "Bearer ${TEAM_BRAIN_TOKEN}")
        self.assertNotIn("--executable-path", servers["playwright"]["args"])


if __name__ == "__main__":
    unittest.main()
