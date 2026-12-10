"""Demonstrate A → B → B by replacing a file while the real CLI is running."""
import argparse
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

from monitor import format_report, positive_interval


ROOT = Path(__file__).resolve().parent


def main(argv=None):
    parser = argparse.ArgumentParser(description="Демонстрация реального цикла A → B → B")
    parser.add_argument("--output", type=Path, default=Path("demo_output"), help="каталог для reports.jsonl и report.txt")
    parser.add_argument("--interval", type=positive_interval, default=5.0, help="интервал проверок в секундах (по умолчанию 5)")
    args = parser.parse_args(argv)
    try:
        args.output.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(prefix="catalog-demo-") as directory:
            current = Path(directory) / "current.html"
            shutil.copyfile(ROOT / "data/catalog_a.html", current)
            command = [sys.executable, str(ROOT / "monitor.py"), "--input", str(current),
                       "--interval", str(args.interval), "--cycles", "3", "--format", "json"]
            with subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                  text=True, encoding="utf-8") as process:
                try:
                    # Receiving a flushed report proves that A has actually been read.
                    first = process.stdout.readline()
                    if not first:
                        raise RuntimeError("CLI не вывел первую сводку")
                    replacement = current.with_suffix(".tmp")
                    shutil.copyfile(ROOT / "data/catalog_b.html", replacement)
                    replacement.replace(current)
                    tail, errors = process.communicate(timeout=2 * args.interval + 10)
                    if process.returncode:
                        raise RuntimeError(f"CLI завершился с кодом {process.returncode}")
                    raw = first + tail
                finally:
                    if process.poll() is None:
                        process.kill()
                        process.communicate()
        reports = [json.loads(line) for line in raw.splitlines()]
        counts = [(report["change_count"], report["error_count"]) for report in reports]
        if counts != [(0, 0), (3, 1), (0, 1)]:
            raise RuntimeError(f"Неожиданный результат демонстрации: {counts}")
        labels = ["A — исходный снимок", "B — файл заменён", "B — повторная проверка"]
        rendered = "\n\n".join(f"{label}\n{format_report(report)}" for label, report in zip(labels, reports)) + "\n"
        (args.output / "reports.jsonl").write_text(raw, encoding="utf-8")
        (args.output / "report.txt").write_text(rendered, encoding="utf-8")
        print(rendered, end="")
        print(f"Отчёты сохранены: {args.output}")
    except (OSError, RuntimeError, ValueError, subprocess.TimeoutExpired) as error:
        print(f"Ошибка демонстрации: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
