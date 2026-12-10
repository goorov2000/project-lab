"""Local catalogue monitor. Python 3.10+, standard library only."""
import argparse
from collections import Counter
from dataclasses import dataclass, field
from datetime import datetime
from html.parser import HTMLParser
from pathlib import Path
import re
import json
import math
import sys
import time


@dataclass(frozen=True)
class Product:
    name: str
    available: bool
    price: int | None


@dataclass
class Card:
    sku: str
    fields: dict = field(default_factory=dict)
    malformed: bool = False


class CatalogParser(HTMLParser):
    """Extract product cards and nested text without third-party packages."""
    VOID = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.cards = []
        self.stack = []
        self.card = None
        self.card_depth = 0
        self.fields = []

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        classes = attrs.get("class", "").split()
        if tag not in self.VOID:
            self.stack.append(tag)
        if tag == "article" and "product" in classes:
            if self.card is not None:
                self.card.malformed = True
                self.cards.append(self.card)
            self.card = Card(attrs.get("data-sku", "").strip())
            self.card_depth = len(self.stack)
            self.fields = []
        if self.card is not None:
            for name in ("name", "availability", "price"):
                if name in classes:
                    self.fields.append((len(self.stack), name))
                    self.card.fields.setdefault(name, []).append("")

    def handle_endtag(self, tag):
        if tag not in self.stack:
            return
        depth = len(self.stack) - self.stack[::-1].index(tag)
        if self.card is not None:
            if depth == self.card_depth and tag == "article":
                self.cards.append(self.card)
                self.card = None
            self.fields = [(level, name) for level, name in self.fields if level < depth]
        del self.stack[depth - 1:]

    def handle_startendtag(self, tag, attrs):
        self.handle_starttag(tag, attrs)
        if tag not in self.VOID:
            self.handle_endtag(tag)

    def handle_data(self, data):
        if self.card is not None:
            for _, name in self.fields:
                self.card.fields[name][-1] += data

    def finish(self):
        self.close()
        if self.card is not None:
            self.card.malformed = True
            self.cards.append(self.card)
            self.card = None
        return self.cards


def read_product(card):
    def text(name):
        values = card.fields.get(name, [])
        if len(values) != 1:
            raise ValueError(f"Поле {name}: требуется одно значение")
        return " ".join(values[0].split())

    if card.malformed:
        raise ValueError("Незавершённая карточка HTML")
    name = text("name")
    if not name:
        raise ValueError("Не указано название")
    status = text("availability").casefold()
    if status not in {"в наличии", "нет в наличии"}:
        raise ValueError("Неизвестный статус наличия")
    available = status == "в наличии"
    price = None
    if available:
        value = text("price")
        if not re.fullmatch(r"[0-9]+(?: [0-9]{3})*(?:\s*₽)?", value):
            raise ValueError("Некорректная цена товара в наличии")
        price = int(value.replace(" ", "").removesuffix("₽"))
    return Product(name, available, price)


class Monitor:
    def __init__(self):
        self.state = {}

    def check(self, path):
        report = {"timestamp": datetime.now().astimezone().isoformat(timespec="seconds"), "changes": [], "errors": []}
        parser = CatalogParser()
        try:
            content = Path(path).read_text(encoding="utf-8-sig")
        except (OSError, UnicodeError):
            report["errors"].append({"sku": None, "message": "Не удалось прочитать UTF-8 файл каталога; состояние сохранено"})
            return report
        parser.feed(content)
        cards = parser.finish()
        if not cards:
            report["errors"].append({"sku": None, "message": "Каталог не содержит карточек article.product; состояние сохранено"})
            return report
        counts = Counter(card.sku for card in cards)
        rejected = set()
        for card in cards:
            if not card.sku or counts[card.sku] > 1:
                if card.sku not in rejected:
                    report["errors"].append({"sku": card.sku or None, "message": "Не указан артикул" if not card.sku else "Повтор артикула в каталоге"})
                    rejected.add(card.sku)
                continue
            try:
                product = read_product(card)
            except ValueError as error:
                report["errors"].append({"sku": card.sku, "message": str(error)})
                continue
            previous = self.state.get(card.sku)
            if previous is not None:
                if previous.available != product.available:
                    report["changes"].append({"sku": card.sku, "type": "availability", "before": previous.available, "after": product.available})
                elif previous.available and previous.price != product.price:
                    report["changes"].append({"sku": card.sku, "type": "price", "before": previous.price, "after": product.price})
            self.state[card.sku] = product
        return report


def format_report(report):
    """Render one check as a human-readable Russian report."""
    lines = [f"Проверка: {report['timestamp']} | Изменений: {len(report['changes'])} | Ошибок: {len(report['errors'])}"]
    for change in report["changes"]:
        if change["type"] == "availability":
            before = "В наличии" if change["before"] else "Нет в наличии"
            after = "В наличии" if change["after"] else "Нет в наличии"
            label = "наличие"
        else:
            before, after = f"{change['before']} ₽", f"{change['after']} ₽"
            label = "цена"
        lines.append(f"  {change['sku']} | {label}: {before} → {after}")
    for error in report["errors"]:
        lines.append(f"  ОШИБКА {error['sku'] or 'каталог'}: {error['message']}")
    return "\n".join(lines)


def positive_interval(value):
    try:
        interval = float(value)
    except ValueError:
        raise argparse.ArgumentTypeError("интервал должен быть числом секунд > 0") from None
    if not math.isfinite(interval) or interval <= 0:
        raise argparse.ArgumentTypeError("интервал должен быть конечным числом секунд > 0")
    return interval


def positive_cycles(value):
    try:
        cycles = int(value)
    except ValueError:
        raise argparse.ArgumentTypeError("число проверок должно быть целым > 0") from None
    if cycles <= 0:
        raise argparse.ArgumentTypeError("число проверок должно быть целым > 0")
    return cycles


def main(argv=None):
    parser = argparse.ArgumentParser(description="Локальный монитор учебного HTML-каталога")
    parser.add_argument("--input", default="current.html", type=Path, help="UTF-8 HTML-файл (по умолчанию current.html)")
    parser.add_argument("--interval", default=5.0, type=positive_interval, help="секунд между проверками, > 0 (по умолчанию 5)")
    parser.add_argument("--cycles", type=positive_cycles, help="число проверок; без параметра — до Ctrl+C")
    parser.add_argument("--format", choices=("text", "json"), default="text", help="текст или JSONL, один объект на проход")
    args = parser.parse_args(argv)
    monitor = Monitor()
    cycle = 0
    try:
        while args.cycles is None or cycle < args.cycles:
            report = monitor.check(args.input)
            if args.format == "json":
                output = dict(report, change_count=len(report["changes"]), error_count=len(report["errors"]))
                print(json.dumps(output, ensure_ascii=False), flush=True)
            else:
                print(format_report(report), flush=True)
            cycle += 1
            if args.cycles is None or cycle < args.cycles:
                time.sleep(args.interval)
    except KeyboardInterrupt:
        print("Мониторинг остановлен.", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
