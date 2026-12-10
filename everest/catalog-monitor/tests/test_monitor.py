import sys
import json
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from monitor import Monitor


class MonitorTests(unittest.TestCase):
    def test_initial_snapshot_and_price_spaces(self):
        monitor = Monitor()
        report = monitor.check(ROOT / "data/catalog_a.html")
        self.assertEqual(report["changes"], [])
        self.assertEqual(report["errors"], [])
        self.assertEqual(monitor.state["A101"].price, 1290)
        self.assertEqual(monitor.state["A105"].price, 460)
        self.assertRegex(report["timestamp"], r"[+-]\d\d:\d\d$")
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "spaces.html"
            path.write_text((ROOT / "data/catalog_a.html").read_text(encoding="utf-8").replace("1\u00a0290", "1\u202f290"), encoding="utf-8")
            self.assertEqual(monitor.check(path)["changes"], [])
            self.assertEqual(monitor.state["A101"].price, 1290)

    def test_a_b_b_is_idempotent_and_preserves_invalid_price(self):
        monitor = Monitor()
        monitor.check(ROOT / "data/catalog_a.html")
        report = monitor.check(ROOT / "data/catalog_b.html")
        self.assertEqual(report["changes"], [
            {"sku": "A101", "type": "price", "before": 1290, "after": 1150},
            {"sku": "A102", "type": "availability", "before": True, "after": False},
            {"sku": "A104", "type": "price", "before": 990, "after": 1050},
        ])
        self.assertEqual([error["sku"] for error in report["errors"]], ["A105"])
        self.assertEqual(monitor.state["A105"].price, 460)
        again = monitor.check(ROOT / "data/catalog_b.html")
        self.assertEqual(again["changes"], [])
        self.assertEqual(len(again["errors"]), 1)

    def test_bad_cards_duplicate_status_and_recovery_are_isolated(self):
        monitor = Monitor()
        monitor.check(ROOT / "data/catalog_a.html")
        original = (ROOT / "data/catalog_a.html").read_text(encoding="utf-8")
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "current.html"
            # Both occurrences of A101 must be rejected, regardless of order.
            duplicate = '<article class="product" data-sku="A101"><h2 class="name">Duplicate</h2><p class="availability">В наличии</p><p class="price">100 ₽</p></article>'
            broken = original.replace("1\u00a0290", "1 100").replace("790 ₽", "bad")
            broken = broken.replace('<p class="sku">A104</p>\n      <p class="availability">В наличии</p>', '<p class="sku">A104</p><p class="availability">Неизвестно</p>')
            path.write_text(broken + duplicate, encoding="utf-8")
            report = monitor.check(path)
            self.assertEqual(report["changes"], [])
            self.assertEqual({error["sku"] for error in report["errors"]}, {"A101", "A103", "A104"})
            self.assertEqual(monitor.state["A101"].price, 1290)
            self.assertEqual(monitor.state["A104"].price, 990)
            # Broken A105 in B retains 460; a later valid card compares to it.
            monitor.check(ROOT / "data/catalog_b.html")
            path.write_text(original.replace("460 ₽", "500 ₽"), encoding="utf-8")
            recovery = monitor.check(path)
            self.assertIn({"sku": "A105", "type": "price", "before": 460, "after": 500}, recovery["changes"])
            availability = [change for change in recovery["changes"] if change["sku"] == "A102"]
            self.assertEqual(availability, [{"sku": "A102", "type": "availability", "before": False, "after": True}])

    def test_missing_empty_invalid_utf8_and_partial_catalog_preserve_state(self):
        monitor = Monitor()
        monitor.check(ROOT / "data/catalog_a.html")
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "current.html"
            for content in (None, b"<html></html>", b"\xff"):
                if content is not None:
                    path.write_bytes(content)
                report = monitor.check(path)
                self.assertEqual(report["changes"], [])
                self.assertEqual(len(report["errors"]), 1)
                self.assertEqual(monitor.state["A105"].price, 460)
            path.write_text('<article class="product" data-sku="NEW"><h2 class="name">Новинка <b>1</b></h2><p class="availability">В наличии</p><p class="price">200 ₽</p></article>', encoding="utf-8")
            report = monitor.check(path)
            self.assertEqual(report["changes"], [])
            self.assertEqual(report["errors"], [])
            self.assertEqual(monitor.state["NEW"].name, "Новинка 1")
            self.assertEqual(monitor.state["A101"].price, 1290)
            path.write_text('<article class="product"><h2 class="name">Без SKU</h2></article>', encoding="utf-8")
            self.assertEqual(len(monitor.check(path)["errors"]), 1)

    def test_cli_polling_observes_replaced_file_and_rejects_invalid_options(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "current.html"
            path.write_bytes((ROOT / "data/catalog_a.html").read_bytes())
            command = [sys.executable, str(ROOT / "monitor.py"), "--input", str(path), "--interval", "0.2", "--cycles", "3", "--format", "json"]
            # The writer waits for the immediately flushed first report.
            process = subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, encoding="utf-8")
            try:
                first = process.stdout.readline()
                self.assertTrue(first, "CLI должен немедленно вывести исходную сводку")
                replacement = path.with_suffix(".tmp")
                replacement.write_bytes((ROOT / "data/catalog_b.html").read_bytes())
                replacement.replace(path)
                tail, errors = process.communicate(timeout=5)
                self.assertEqual(process.returncode, 0, errors)
                reports = [json.loads(line) for line in (first + tail).splitlines()]
                self.assertEqual([(len(report["changes"]), len(report["errors"])) for report in reports], [(0, 0), (3, 1), (0, 1)])
            finally:
                if process.poll() is None:
                    process.kill()
                    process.communicate()
                process.stdout.close()
                process.stderr.close()
            for option, value in (("--interval", "0"), ("--interval", "nan"), ("--interval", "inf"), ("--cycles", "0")):
                result = subprocess.run([sys.executable, str(ROOT / "monitor.py"), option, value], capture_output=True, text=True)
                self.assertEqual(result.returncode, 2)
                self.assertNotIn("Traceback", result.stderr)

    def test_demo_runs_real_cli_and_saves_all_three_reports(self):
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "reports"
            result = subprocess.run(
                [sys.executable, str(ROOT / "demo.py"), "--output", str(output), "--interval", "0.05"],
                capture_output=True, text=True, encoding="utf-8", timeout=5,
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            reports = [json.loads(line) for line in (output / "reports.jsonl").read_text(encoding="utf-8").splitlines()]
            self.assertEqual([(report["change_count"], report["error_count"]) for report in reports], [(0, 0), (3, 1), (0, 1)])
            self.assertEqual(reports[1]["changes"][0], {"sku": "A101", "type": "price", "before": 1290, "after": 1150})
            text_report = (output / "report.txt").read_text(encoding="utf-8")
            self.assertIn("1290 ₽ → 1150 ₽", text_report)
            self.assertIn("A105", text_report)
