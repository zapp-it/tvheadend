#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later

"""Test optional transcoder defaults against a locally built Tvheadend.

Run from the source tree after a transcoding-enabled, non-bundled build:
python3 support/transcoder_defaults_test.py.
"""

import json
import shutil
import subprocess
import tempfile
import time
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
BINARY = ROOT / "build.linux" / "tvheadend"


def saved_entries(directory):
    """Return saved settings by name, retaining their file paths."""
    entries = {}
    for path in directory.iterdir():
        value = json.loads(path.read_text(encoding="utf-8"))
        entries[value["name"]] = (path, value)
    return entries


class TranscoderDefaultsTest(unittest.TestCase):
    """Exercise optional encoder availability and existing profile preservation."""

    def test_optional_profiles(self):
        """Create available profiles, skip missing ones, and preserve saved settings."""
        with tempfile.TemporaryDirectory(prefix="tvh-transcoder-test-") as temp:
            root = Path(temp)
            shutil.copytree(ROOT / "data" / "conf", root / "data" / "conf")
            binary_dir = root / "build.linux"
            binary_dir.mkdir()
            binary = shutil.copy2(BINARY, binary_dir / "tvheadend")
            defaults = root / "data" / "conf" / "transcoder"
            codecs = [
                {"name": "test-video", "codec_name": "mpeg2video", "optional": True},
                {"name": "test-audio", "codec_name": "aac", "optional": True},
                {"name": "test-missing", "codec_name": "not-an-encoder", "optional": True},
            ]
            profiles = [
                {"name": "test-available", "pro_vcodec": "test-video",
                 "pro_acodec": "test-audio", "container": 1, "enabled": False,
                 "comment": "Original", "optional": True},
                {"name": "test-unavailable", "pro_vcodec": "test-missing",
                 "pro_acodec": "test-audio", "container": 1, "optional": True},
            ]
            (defaults / "codecs").write_text(json.dumps(codecs), encoding="utf-8")
            (defaults / "profiles").write_text(json.dumps(profiles), encoding="utf-8")
            config = root / "settings"
            log_path = root / "server.log"

            def start_and_stop():
                with log_path.open("w+", encoding="utf-8") as log:
                    process = subprocess.Popen(
                        [str(binary), "-c", str(config), "-B", "-b", "127.0.0.1",
                         "--http_port", "0", "--htsp_port", "0", "-a", "-1",
                         "--nosatipcli", "--stderr", "--nosyslog"],
                        cwd=root, stdout=log, stderr=subprocess.STDOUT,
                    )
                    try:
                        for _ in range(300):
                            log.seek(0)
                            output = log.read()
                            if "START: HTS Tvheadend" in output:
                                return output
                            if process.poll() is not None:
                                self.fail(f"Test server exited: {output}")
                            time.sleep(0.1)
                        self.fail(f"Test server did not start: {output}")
                    finally:
                        process.terminate()
                        try:
                            process.wait(timeout=30)
                        except subprocess.TimeoutExpired:
                            process.kill()
                            process.wait()
                            raise

            output = start_and_stop()
            self.assertNotIn("codec 'not-an-encoder' not found", output)
            saved_codecs = saved_entries(config / "codec")
            self.assertIn("test-video", saved_codecs)
            self.assertIn("test-audio", saved_codecs)
            self.assertNotIn("test-missing", saved_codecs)
            saved_profiles = saved_entries(config / "profile")
            self.assertNotIn("test-unavailable", saved_profiles)
            path, profile = saved_profiles["test-available"]
            self.assertFalse(profile["enabled"])
            profile["comment"] = "Customized"
            path.write_text(json.dumps(profile), encoding="utf-8")
            start_and_stop()
            saved_profiles = saved_entries(config / "profile")
            self.assertEqual(saved_profiles["test-available"][0], path)
            self.assertEqual(saved_profiles["test-available"][1]["comment"], "Customized")

    def test_shipped_profile_references(self):
        """Check optional profile references and disabled VAAPI defaults."""
        defaults = ROOT / "data" / "conf" / "transcoder"
        codecs = json.loads((defaults / "codecs").read_text(encoding="utf-8"))
        profiles = json.loads((defaults / "profiles").read_text(encoding="utf-8"))
        names = {codec["name"] for codec in codecs}
        self.assertEqual(len(names), len(codecs))
        self.assertEqual(len({profile["name"] for profile in profiles}), len(profiles))
        for profile in profiles:
            if profile.get("optional"):
                self.assertIn(profile["pro_vcodec"], names)
                self.assertIn(profile["pro_acodec"], names)
                if "-vaapi-" in profile["name"]:
                    self.assertFalse(profile["enabled"])


if __name__ == "__main__":
    unittest.main()
