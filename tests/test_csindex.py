"""中证指数接口离线测试，覆盖日期边界、源字段映射和异常响应。"""
import io
import json
import unittest
from datetime import date
from unittest.mock import patch

from src.data import csindex


class IndexHistoryTests(unittest.TestCase):
    start = date(2026, 12, 17)
    end = date(2026, 12, 18)
    row = dict(indexCode="000001", tradeDate="20261218", peg="14.55", close=3619.74)

    def test_history(self):
        rows = [self.row, dict(self.row, tradeDate="20261216"),
                dict(self.row, tradeDate="20261217", peg=14.52)]
        response = io.BytesIO(json.dumps(dict(data=rows)).encode())
        with patch.object(csindex, "urlopen", side_effect=[OSError(), response]) as fetch, \
                patch.object(csindex.time, "sleep"):
            result = csindex.valuation_history("000001", self.start, self.end)
        self.assertEqual(fetch.call_count, 2)
        self.assertEqual([r.day for r in result], [self.start, self.end])
        self.assertEqual(result[1].pe_ttm, 14.55)
        self.assertEqual(result[1].close, 3619.74)

    def test_optional_valuation(self):
        with patch.object(csindex, "_fetch", return_value=[dict(self.row, peg=None)]):
            with self.assertRaises(ValueError):
                csindex.valuation_history("000001", self.start, self.end)
            row, = csindex.valuation_history("000001", self.start, self.end, allow_missing_pe=True)
            self.assertIsNone(row.pe_ttm)
            self.assertEqual(row.close, self.row["close"])

    def test_bad_rows(self):
        for rows in ([self.row, self.row], [dict(self.row, peg=0)], [dict(self.row, close="nan")],
                     [dict(self.row, indexCode="000300")], [dict(self.row, tradeDate="20261219")]):
            with self.subTest(rows=rows), patch.object(csindex, "_fetch", return_value=rows):
                with self.assertRaises(ValueError):
                    csindex.valuation_history("000001", self.start, self.end)
