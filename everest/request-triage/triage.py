"""Локальный разбор заявок, Python 3.10+, без внешних сервисов."""

import argparse
import json
from pathlib import Path
import re
import sys


CATEGORIES = ("ИТ", "Склад", "Бухгалтерия", "Кадры", "Уточнить")
CONTACT_MARKER = "[контакт удалён]"
EMAIL = re.compile(r"[\w.!#$%&'*+/=?^`{|}~-]+@[\w-]+(?:\.[\w-]+)*", re.UNICODE)
PHONE = re.compile(
    r"(?<!\d)(?:\+?[78][\s().\-\u2010-\u2015\u2212]*)?(?:\([3489]\d{2}\)|[3489]\d{2})"
    r"[\s.\-\u2010-\u2015\u2212]*\d{3}[\s.\-\u2010-\u2015\u2212]*\d{2}"
    r"[\s.\-\u2010-\u2015\u2212]*\d{2}(?!\d)"
)
LOCAL_PHONE = re.compile(r"(?<![\w-])\d{3}[\s\-\u2010-\u2015]\d{2}[\s\-\u2010-\u2015]\d{2}(?![\w-])")
PHONE_LABEL = r"\b(?:телефон\b|тел\.?(?!\w))(?:\s+для\s+связи)?\s*:?\s*"
CALLBACK_PREFIX = (
    r"\b(?:(?:пере|по)?звон(?:ите|ить)|наберите|набрать|свяжитесь|связаться)\b"
    r"(?:\s*,?\s*пожалуйста\b\s*,?)?"
    r"(?:\s+(?:мне|нам|со\s+мной|с\s+нами))?"
    r"(?:\s+(?:на|по))?(?:\s+(?:телефону|телефон|номеру|номер))?\s*:?\s*"
)
LABELED_LOCAL_PHONE = re.compile("(" + PHONE_LABEL + r")\d{7}(?![\w-])", re.I)
CALLBACK_LOCAL_PHONE = re.compile("(" + CALLBACK_PREFIX + r")\d{7}(?![\w-])", re.I)
COURTESY = re.compile(
    r"^(?:(?:здравствуйте|добрый день|добрый вечер|доброе утро)(?:[, ]+коллеги)?|"
    r"(?:заранее\s+)?(?:спасибо|благодарю)(?:\s+за\s+помощь)?|"
    r"буду (?:признателен|благодарен) за помощь|пожалуйста[, ]+помогите разобраться)"
    r"(?:[!.,\s]+|$)", re.I
)
INTRO = re.compile(
    r"^(?:обращаюсь к вам со следующей просьбой[.!:\s]*|"
    r"дело в том[, ]+что\s+|(?:я\s+)?хотел(?:а)? бы попросить(?: вас)?\s+|"
    r"(?:пожалуйста|прошу вас)[, ]+|повторюсь[: ,]+)", re.I
)
CONTACT_PHRASE = re.compile(
    r"(?:" + CALLBACK_PREFIX + r"|(?:мой\s+)?" + PHONE_LABEL
    + r"|(?:ответьте|пишите)(?:\s+мне)?(?:\s+на)?\s+|"
    r"(?:почта|e-?mail)\s+для\s+связи\s*:?\s*)" + re.escape(CONTACT_MARKER)
    + r"(?:\s+или\s+пишите\s+" + re.escape(CONTACT_MARKER) + r")?", re.I
)
CONTACT_WORDS = frozenset((
    "ответьте на мой моя тел телефон телефоны email e-mail электронная почта для связи "
    "контакт контакты или пишите звоните мне адрес свяжитесь со мной"
).split())
ACCESS_RULE = re.compile(
    r"\b(?:доступ\w*|прав(?:а|ами|ах|о|ам|у)|разреш\w*\s+(?:мне\s+)?вход)\b"
    r"|\b(?:недостаточно|нет|не\s+хватает)\s+прав\b|\bправ\s+(?:нет|недостаточно)\b"
)
CATEGORY_RULES = {
    "ИТ": re.compile(r"\b(?:парол\w*|почт\w*(?:\s+ящик\w*)?|письм\w*|принтер\w*|компьютер\w*|"
                     r"ноутбук\w*|сканер\w*|vpn|авториз\w*|логин\w*|программ\w*|"
                     r"приложени\w*|учетн\w*\s+(?:систем\w*|запис\w*)|1с|"
                     r"интернет\w*|сайт\w*|e-?mail|wi[\s-]?fi|распечат\w*)\b"),
    "Склад": re.compile(r"\b(?:ячейк\w*|короб\w*|недостач\w*|отгруз\w*|приемк\w*|"
                        r"инвентаризац\w*|паллет\w*|комплектац\w*)\b"),
    "Бухгалтерия": re.compile(r"\b(?:акт\w*\s+сверки|счет-фактур\w*|счет\w*\s+(?:№|на\s+оплат\w*)|"
                              r"(?:выстав|перевыстав)\w*\s+счет\w*|платеж\w*|оплат\w*|"
                              r"взаиморасчет\w*)"),
    "Кадры": re.compile(r"\b(?:отпуск\w*|больничн\w*|увольн\w*|трудов\w*\s+(?:договор\w*|стаж\w*)|"
                        r"прием\w*\s+на\s+работ\w*|кадров\w*)\b"),
}
CLAUSES = re.compile(r"[.!?;\n]+|(?<!\d),(?!\d)|\b(?:но|однако|зато)\b")
TECH_FAILURE = re.compile(
    r"\b(?:не\s+(?:(?:могу|можем|удается|получается|стали|может)\s+)?"
    r"(?:работ\w*|отправ\w*|приход\w*|прикреп\w*|откры\w*|подключ\w*|"
    r"печат\w*|распечат\w*|пуска\w*|вход\w*|войти|авториз\w*|"
    r"уход\w*|доход\w*|загру[жз]\w*)|работ\w*\s+(?:нестабильно|неправильно|с\s+ошибками)|"
    r"перестал\w*|пропал\w*|завис\w*|слом\w*|ошиб\w*|сбо\w*|тормоз\w*|отказ\w*)\b"
)
TECH_ACTION = re.compile(
    TECH_FAILURE.pattern + r"|\b(?:нуж\w*|требуется|прошу|проверь\w*|настро\w*|"
    r"установ\w*|сброс\w*|восстанов\w*)\b"
)


def _background(clause: str, match: re.Match) -> bool:
    """Only explicit local 'working / not needed' phrases suppress topic evidence."""
    before, after = clause[:match.start()], clause[match.end():]
    if re.search(r"\b(?:не\s+(?:нуж\w*|требуется|требуются)(?:\s+\w+){0,2}|"
                 r"нет\s+проблем\s+с)\s*$", before):
        return True
    if re.match(r"\s+не\s+(?:нуж\w*|требуется|требуются)\b", after):
        return True
    if re.search(r"\bпроблем\w*\s+с\s*$", before) and re.match(r"\s+нет\b", after):
        return True
    if re.match(r"(?:\s+[а-яa-z]-?\d+)?\s+(?:все\s+(?:в\s+порядке|верно)|"
                r"(?:уже\s+)?(?:работает|работают)\s*(?:нормально|исправно|без\s+ошибок|$))", after):
        return True
    if ACCESS_RULE.fullmatch(match.group()):
        if re.search(r"\b(?:есть|получил\w*|предоставили)\s*$", before):
            return True
        if re.match(r"(?:\s+(?:к|на)\s+[\w -]{1,45}?)?\s+"
                    r"(?:есть|получен\w*|предоставлен\w*|открыт\w*)\b", after):
            return True
    return False


def _clean_contacts(text: str) -> str:
    cleaned = PHONE.sub(CONTACT_MARKER, EMAIL.sub(CONTACT_MARKER, text))
    # Без разделителей местный номер очищается при явной метке телефона.
    cleaned = LABELED_LOCAL_PHONE.sub(r"\g<1>" + CONTACT_MARKER, cleaned)
    # Просьба позвонить/связаться задаёт тот же контекст только для следующего номера.
    cleaned = CALLBACK_LOCAL_PHONE.sub(r"\g<1>" + CONTACT_MARKER, cleaned)
    # Семизначный номер без кода неоднозначен: номер договора сохраняется.
    return LOCAL_PHONE.sub(
        lambda match: match.group() if re.search(
            r"(?:договор\w*|акт\w*|счет\w*|номер\s+документа)\s*(?:№\s*)?$",
            cleaned[max(0, match.start() - 45):match.start()], re.I,
        ) else CONTACT_MARKER,
        cleaned,
    )


def _summarize(text: str) -> str:
    cleaned = _clean_contacts(text)
    sentences = re.split(r"(?<=[.!?])\s+|\n+", cleaned)
    kept = []
    seen = set()
    for sentence in sentences:
        sentence = " ".join(sentence.split())
        # Anchored edits remove only known introductions, never arbitrary tails.
        while True:
            shorter = INTRO.sub("", COURTESY.sub("", sentence)).strip()
            if shorter == sentence:
                break
            sentence = shorter
        if CONTACT_MARKER in sentence:
            words = re.findall(r"[\w-]+", sentence.replace(CONTACT_MARKER, "").lower())
            if set(words) <= CONTACT_WORDS:
                continue
            sentence = CONTACT_PHRASE.sub("", sentence)
            sentence = re.sub(r"\s+([.;,!?])", r"\1", sentence)
            sentence = re.sub(r"[;,]\s*(?=[.!?]|$)", "", sentence)
            sentence = " ".join(sentence.split()).strip(" ;,.")
            if sentence and sentence[-1] not in ".!?":
                sentence += "."
        # Case alone is noise in prose, but can distinguish SKU/document codes.
        key = (sentence.casefold().rstrip(".! "),
               tuple(re.findall(r"\b(?=[\w-]*\d)[\w-]+", sentence)))
        if key[0] and key not in seen:
            kept.append(sentence)
            seen.add(key)
    return " ".join(kept) or "Содержание заявки не указано."


def _topics(summary: str) -> tuple[set[str], set[str], bool]:
    active, mentioned = set(), set()
    access = False
    for clause in CLAUSES.split(summary.lower().replace("ё", "е")):
        for match in ACCESS_RULE.finditer(clause):
            if not _background(clause, match):
                access = True
        for category, rule in CATEGORY_RULES.items():
            for match in rule.finditer(clause):
                mentioned.add(category)
                action = TECH_FAILURE if match.group().startswith("письм") else TECH_ACTION
                if not _background(clause, match) and (category != "ИТ" or action.search(clause)):
                    active.add(category)
    return active, mentioned, access


def _category(active: set[str], access: bool) -> str:
    if access:
        return "ИТ"
    return next(iter(active)) if len(active) == 1 else "Уточнить"


def classify(text: str) -> str:
    active, _, access = _topics(_summarize(text))
    return _category(active, access)


def _question(summary: str, active: set[str], mentioned: set[str]) -> str:
    # Questions use static templates; the original text or contact never enters them.
    if len(active) > 1:
        departments = ", ".join(category for category in CATEGORIES if category in active)
        return f"В обращении несколько тем: {departments}; с какой задачи начать?"
    normalized = summary.lower().replace("ё", "е")
    if re.search(r"\bотчет\w*\b", normalized):
        return "Какой отчёт нужно проверить и что в нём не соответствует ожидаемому?"
    if re.search(r"\bдоговор\w*\b", normalized):
        return "Какой договор требуется: трудовой или с контрагентом, и что нужно с ним сделать?"
    if mentioned == {"ИТ"}:
        return "Что происходит с почтой, устройством или программой и при каком действии возникает проблема?"
    if "не работает" in normalized:
        return "Что именно не работает и какое действие приводит к проблеме?"
    return "С каким объектом или процессом нужна помощь и что требуется сделать?"


def process_request(request_id: str | int, text: str) -> dict:
    summary = _summarize(text)
    active, mentioned, access = _topics(summary)
    category = _category(active, access)
    safe_id = _clean_contacts(str(request_id))
    return {
        "id": request_id if isinstance(request_id, int) and safe_id == str(request_id) else safe_id,
        "category": category,
        "summary": summary,
        "clarification": _question(summary, active, mentioned) if category == "Уточнить" else "",
    }


def process_file(path: str | Path) -> dict:
    result = {"requests": [], "totals": dict.fromkeys(CATEGORIES, 0), "errors": []}
    try:
        with open(path, "rb") as source:
            for line_number, raw_line in enumerate(source, 1):
                try:
                    line = raw_line.decode("utf-8-sig" if line_number == 1 else "utf-8")
                    if not line.strip():
                        continue
                    record = json.loads(line)
                except (UnicodeError, ValueError, RecursionError):
                    result["errors"].append({"line": line_number, "message": "Некорректный JSON или кодировка UTF-8."})
                    continue
                if (not isinstance(record, dict)
                        or not isinstance(record.get("text"), str)
                        or not isinstance(record.get("id"), (str, int))
                        or isinstance(record.get("id"), bool)):
                    result["errors"].append({"line": line_number, "message": "Ожидается объект с id (строка или целое число) и text (строка)."})
                    continue
                try:
                    record["text"].encode("utf-8")
                    str(record["id"]).encode("utf-8")
                except UnicodeError:
                    result["errors"].append({"line": line_number, "message": "Некорректные символы Unicode."})
                    continue
                request = process_request(record["id"], record["text"])
                result["requests"].append(request)
                result["totals"][request["category"]] += 1
    except (OSError, ValueError):
        result["errors"].append({"line": None, "message": "Не удалось прочитать входной файл."})
    return result


def main(argv=None) -> int:
    class SafeParser(argparse.ArgumentParser):
        def error(self, message):
            # argparse обычно цитирует аргументы; там могут находиться контакты.
            self.exit(2, "Ошибка аргументов. Справка: triage.py --help\n")

    parser = SafeParser(prog="triage.py", description="Локальный разбор JSONL без внешних сервисов.")
    parser.add_argument("--input", required=True, metavar="FILE", help="входной JSONL в UTF-8")
    parser.add_argument("--output", metavar="FILE", help="выходной JSON; без параметра — stdout")
    args = parser.parse_args(argv)

    def fail(message):
        sys.stderr.write(json.dumps({"error": message}, ensure_ascii=True) + "\n")
        return 2

    if args.output is not None:
        try:
            source, target = Path(args.input), Path(args.output)
            if source.resolve() == target.resolve() or (target.exists() and source.samefile(target)):
                return fail("Входной файл и файл результата должны различаться.")
        except (OSError, ValueError, RuntimeError):
            return fail("Не удалось проверить пути файлов.")

    result = process_file(args.input)
    payload = json.dumps(result, ensure_ascii=False, indent=2) + "\n"
    try:
        if args.output is None:
            sys.stdout.write(payload)
        else:
            Path(args.output).write_text(payload, encoding="utf-8")
    except (OSError, UnicodeError, ValueError):
        return fail("Не удалось записать результат.")
    return 1 if result["errors"] else 0


if __name__ == "__main__":
    raise SystemExit(main())
