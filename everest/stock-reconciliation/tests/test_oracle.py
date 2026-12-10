import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from oracle import reconcile

DATA = Path(__file__).resolve().parents[1] / 'data'


class OracleContract(unittest.TestCase):
    def test_provided_files_and_absence_versus_zero(self):
        result = reconcile(DATA / 'ka_stock.csv', DATA / 'wms_stock.csv')
        self.assertEqual((len(result['differences']), result['matches'], result['excluded']), (5, 1, 2))
        rows = {row['sku']: row for row in result['differences']}
        self.assertEqual(rows['00103'], dict(sku='00103', warehouse='MSK', ka=4, wms=None, delta=None, reason='Только КА'))
        self.assertEqual(rows['00104'], dict(sku='00104', warehouse='MSK', ka=None, wms=8, delta=None, reason='Только WMS'))
        self.assertEqual(rows['00107']['wms'], 0)
        self.assertEqual(rows['00107']['delta'], 9)
        self.assertEqual({(e['sku'], e['warehouse']) for e in result['errors']}, {('00105', 'MSK'), ('00106', 'SPB')})

    def test_strict_structure_and_encoding_abort_instead_of_missing_stock(self):
        for raw in (b'sku;warehouse;qty\n01;A;1\n',
                    b'\xef\xbb\xbfsku;warehouse;qty\n01;A;1;extra\n',
                    b'\xef\xbb\xbfwrong;warehouse;qty\n01;A;1\n',
                    b'\xef\xbb\xbfsku;warehouse;qty\n01;\xff;1\n'):
            with self.subTest(raw=raw), tempfile.TemporaryDirectory() as tmp:
                bad = Path(tmp) / 'bad.csv'
                bad.write_bytes(raw)
                result = reconcile(bad, DATA / 'wms_stock.csv')
                self.assertEqual(result['differences'], [])
                self.assertTrue(result['errors'])
                self.assertTrue(result['aborted'])

    def test_duplicate_and_bad_quantity_exclude_key_from_both_sides(self):
        with tempfile.TemporaryDirectory() as tmp:
            ka, wms = Path(tmp) / 'ka.csv', Path(tmp) / 'wms.csv'
            ka.write_text('sku;warehouse;qty\n0001;A;2\n0001;A;3\n0002;A;-1\n0003;A;1.5\n0004;A;\n0005;A;0\n', encoding='utf-8-sig')
            wms.write_text('sku;warehouse;qty\n0001;A;8\n0002;A;8\n0003;A;8\n0004;A;8\n0005;A;1\n', encoding='utf-8-sig')
            result = reconcile(ka, wms)
            self.assertEqual(result['excluded'], 4)
            self.assertEqual(len(result['errors']), 4)
            self.assertEqual(result['differences'], [dict(sku='0005', warehouse='A', ka=0, wms=1, delta=-1, reason='Количество различается')])
            self.assertEqual(result, reconcile(ka, wms))


if __name__ == '__main__':
    unittest.main()
