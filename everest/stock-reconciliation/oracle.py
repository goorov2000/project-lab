"""Independent Python CSV oracle. It does not build or execute the 1C application."""
import argparse
import json
from pathlib import Path


def _read(path, errors, excluded):
    path = Path(path)
    raw = path.read_bytes()
    if not raw.startswith(b'\xef\xbb\xbf'):
        raise ValueError('Требуется UTF-8 с BOM')
    text = raw.decode('utf-8-sig')
    lines = text.splitlines()
    if not lines or lines[0] != 'sku;warehouse;qty':
        raise ValueError('Ожидается заголовок sku;warehouse;qty')
    if any(len(line.split(';')) != 3 or not all(line.split(';')[:2]) for line in lines[1:]):
        raise ValueError('Ожидаются три поля и непустой ключ')
    rows = {}
    for line in text.splitlines()[1:]:
        sku, warehouse, qty = line.split(';')
        key = (sku, warehouse)
        reason = ''
        if key in rows:
            reason = 'Повтор ключа'
        elif not qty or any(ch not in '0123456789' for ch in qty):
            reason = 'Количество должно быть целым неотрицательным числом'
        if reason:
            errors.append(dict(file=path.name, sku=sku, warehouse=warehouse, reason=reason))
            excluded.add(key)
        rows[key] = int(qty) if not reason else 0
    return rows


def reconcile(ka_path, wms_path):
    errors, excluded = [], set()
    try:
        ka = _read(ka_path, errors, excluded)
        wms = _read(wms_path, errors, excluded)
    except (OSError, ValueError, UnicodeError):
        return dict(differences=[], matches=0, excluded=len(excluded), errors=errors + [dict(file=Path(ka_path).name + ' / ' + Path(wms_path).name, sku='', warehouse='', reason='Ошибка чтения, структуры или UTF-8 BOM')], aborted=True)
    differences, matches = [], 0
    for sku, warehouse in sorted(ka.keys() | wms.keys()):
        key = (sku, warehouse)
        if key in excluded:
            continue
        a, b = ka.get(key), wms.get(key)
        if a == b:
            matches += 1
        else:
            reason = 'Только WMS' if a is None else ('Только КА' if b is None else 'Количество различается')
            differences.append(dict(sku=sku, warehouse=warehouse, ka=a, wms=b,
                                    delta=None if a is None or b is None else a-b, reason=reason))
    return dict(differences=differences, matches=matches, excluded=len(excluded), errors=errors, aborted=False)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('ka')
    parser.add_argument('wms')
    args = parser.parse_args()
    print(json.dumps(reconcile(args.ka, args.wms), ensure_ascii=False, indent=2))
