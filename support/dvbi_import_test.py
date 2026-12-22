#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Tvheadend contributors

"""Test DVB-I import against an isolated, locally built Tvheadend instance.

Run from the source tree after building: python3 support/dvbi_import_test.py.
"""

import json
import os
import socket
import subprocess
import tempfile
import time
import unittest
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path


def free_port():
    """Return a currently available localhost TCP port."""
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


class DvbiImportTest(unittest.TestCase):
    """Exercise the DVB-I import API without touching the user's configuration."""

    def test_mux_priorities_follow_streaming_priorities(self):
        """Set both mux priorities from each imported streaming priority."""
        binary = Path(os.environ.get(
            "TVH_DVBI_TEST_BINARY",
            str(Path(__file__).resolve().parents[1] / "build.linux" / "tvheadend"),
        ))
        with tempfile.TemporaryDirectory(prefix="tvh-dvbi-test-") as config, \
                tempfile.TemporaryFile(mode="w+") as log:
            port = free_port()
            htsp_port = free_port()
            while htsp_port == port:
                htsp_port = free_port()
            process = subprocess.Popen(
                [str(binary), "-c", config, "-B", "--noacl", "-b", "127.0.0.1",
                 "--http_port", str(port), "--htsp_port", str(htsp_port),
                 "-a", "-1", "--nosatipcli"],
                stdout=log, stderr=subprocess.STDOUT,
            )
            base = f"http://127.0.0.1:{port}/api/"

            def request(endpoint, params):
                body = urllib.parse.urlencode(params).encode()
                with urllib.request.urlopen(base + endpoint, body, timeout=5) as response:
                    return json.load(response)

            try:
                for _ in range(100):
                    try:
                        request("serverinfo", {})
                        break
                    except (urllib.error.URLError, TimeoutError):
                        if process.poll() is not None:
                            log.seek(0)
                            self.fail(f"Test server exited: {log.read()}")
                        time.sleep(0.1)
                else:
                    self.fail("Test server did not start.")

                entries = []
                for priority in (0, 2, 4):
                    entries.append({
                        "iptv_url": "rtsp://127.0.0.1:9/test",
                        "iptv_muxname": f"Test {priority}",
                        "iptv_sname": f"Test {priority}",
                        "channel_number": "1",
                        "iptv_icon": "",
                        "iptv_epgid": "",
                        "iptv_interface": "",
                        "iptv_ret_url": "",
                        "iptv_tags": "News\nSport\nUnchanged",
                        "spriority": priority,
                        "iptv_send_reports": 0,
                        "enabled": 0,
                        "dvbi_service_type": 0,
                    })
                for name, index in (("News", 3), ("Unchanged", 9)):
                    request("channeltag/create", {
                        "conf": json.dumps({"name": name, "index": index, "enabled": True}),
                    })
                result = request("mpegts/network/import_dvbi", {
                    "name": "Test Network", "entries": json.dumps(entries),
                    "pnetworkname": "Provider", "nid": 65535,
                    "epgauto_default": 0, "epg_scan": 0, "ignore_chnum": 1, "max_timeout": 15,
                    "tag_indexes": json.dumps([{"name": "News", "index": 10},
                                               {"name": "Sport", "index": 2}]),
                })
                self.assertEqual(result["imported"], 3)
                networks = request("mpegts/network/grid", {"start": 0, "limit": 10})
                network = networks["entries"][0]
                self.assertEqual(network["pnetworkname"], "Provider")
                self.assertEqual(network["nid"], 65535)
                self.assertEqual(network["max_timeout"], 15)
                self.assertFalse(network["epgauto_default"])
                self.assertTrue(network["ignore_chnum"])
                tags = request("channeltag/grid", {"start": 0, "limit": 10})
                indexes = {tag["name"]: tag["index"] for tag in tags["entries"]}
                self.assertEqual(indexes, {"News": 10, "Sport": 2, "Unchanged": 9})
                grid = request("mpegts/mux/grid", {"start": 0, "limit": 10})
                self.assertTrue(all(row["epg"] == 0 for row in grid["entries"]))
                actual = {row["name"]: (row["priority"], row["spriority"])
                          for row in grid["entries"]}
                self.assertEqual(actual, {
                    "Test 0": (0, 0), "Test 2": (2, 2), "Test 4": (4, 4),
                })
                for field, value in (("nid", "-1"), ("nid", "65536"),
                                     ("nid", "garbage"), ("epgauto_default", "2"),
                                     ("ignore_chnum", "invalid"), ("max_timeout", ""),
                                     ("epg_scan", ""), ("epg_scan", "2"),
                                     ("max_timeout", "-1"), ("max_timeout", "invalid"),
                                     ("max_timeout", "2147483648")):
                    with self.subTest(field=field, value=value):
                        with self.assertRaises(urllib.error.HTTPError) as error:
                            request("mpegts/network/import_dvbi", {
                                "name": "Invalid", "entries": json.dumps(entries),
                                field: value,
                            })
                        self.assertEqual(error.exception.code, 400)
                networks = request("mpegts/network/grid", {"start": 0, "limit": 10})
                self.assertEqual(networks["total"], 1)
                for indexes in ([{"name": "News", "index": -1}],
                                [{"name": "News", "index": 4294967296}],
                                [{"name": "News", "index": "invalid"}],
                                [{"name": "Unrelated", "index": 1}],
                                [{"name": "News", "index": 1}, {"name": "news", "index": 2}]):
                    with self.subTest(indexes=indexes):
                        with self.assertRaises(urllib.error.HTTPError) as error:
                            request("mpegts/network/import_dvbi", {
                                "name": "Invalid", "entries": json.dumps(entries),
                                "tag_indexes": json.dumps(indexes),
                            })
                        self.assertEqual(error.exception.code, 400)
                networks = request("mpegts/network/grid", {"start": 0, "limit": 10})
                self.assertEqual(networks["total"], 1)
                request("mpegts/network/import_dvbi", {
                    "name": "Legacy", "entries": json.dumps(entries),
                })
                networks = request("mpegts/network/grid", {"start": 0, "limit": 10})
                legacy = next(row for row in networks["entries"]
                              if row["networkname"] == "Legacy")
                self.assertEqual(legacy["nid"], 0)
                self.assertEqual(legacy["max_timeout"], 0)
                self.assertTrue(legacy["epgauto_default"])
                self.assertFalse(legacy["ignore_chnum"])
                muxes = request("mpegts/mux/grid", {"start": 0, "limit": 10})
                legacy_muxes = [row for row in muxes["entries"]
                                if row["network_uuid"] == legacy["uuid"]]
                self.assertEqual(len(legacy_muxes), 3)
                self.assertTrue(all(row["epg"] == 1 for row in legacy_muxes))
                request("mpegts/network/import_dvbi", {
                    "name": "WBA Defaults", "entries": json.dumps(entries),
                    "pnetworkname": "", "nid": 0, "epgauto_default": 1,
                    "ignore_chnum": 1,
                })
                networks = request("mpegts/network/grid", {"start": 0, "limit": 10})
                defaults = next(row for row in networks["entries"]
                                if row["networkname"] == "WBA Defaults")
                self.assertEqual(defaults["nid"], 0)
                self.assertTrue(defaults["epgauto_default"])
                self.assertTrue(defaults["ignore_chnum"])
                for timeout in (0, 2147483647):
                    with self.subTest(timeout=timeout):
                        request("mpegts/network/import_dvbi", {
                            "name": f"Timeout {timeout}", "entries": json.dumps(entries),
                            "max_timeout": timeout,
                        })
                        networks = request("mpegts/network/grid", {"start": 0, "limit": 10})
                        network = next(row for row in networks["entries"]
                                       if row["networkname"] == f"Timeout {timeout}")
                        self.assertEqual(network["max_timeout"], timeout)
            finally:
                if process.poll() is None:
                    process.terminate()
                process.wait(timeout=30)


if __name__ == "__main__":
    unittest.main()
