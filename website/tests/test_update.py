"""使用内置快照，离线验证更新边界和异常数据保护。"""
import json
from math import prod
import sys
import tempfile
import unittest
from datetime import date
from pathlib import Path
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from website import cloud, update
from src.data import board_indices
from src.features.market_history import industry_index, industry_metrics


class SnapshotTests(unittest.TestCase):
    def test_backfill_contiguous_suffix(self):
        days = [date(2026, 4, d) for d in range(20, 25)]
        with tempfile.TemporaryDirectory() as folder:
            quotes = Mock(root=Path(folder), offline=True)
            quotes.store.snapshots.return_value = {days[0]: 0, days[-1]: 0}
            path = quotes.root / "data" / str(days[-2]) / "bars.json.gz"
            path.parent.mkdir(parents=True)
            path.touch()
            self.assertEqual(update.continuous_days(quotes, days, 5), tuple(days[-2:]))
            quotes.prepare_market.assert_not_called()
            quotes.offline = False
            self.assertEqual(update.continuous_days(quotes, days, 1), tuple(days[-3:]))
            quotes.prepare_market.assert_called_once_with([days[-3]])
            quotes.prepare_market.side_effect = [None, OSError("timeout")]
            self.assertEqual(update.continuous_days(quotes, days, 5), tuple(days[-3:]))

    def test_restore_longer_history(self):
        def packet(day, length):
            return b"window.MARKET_DATA=" + json.dumps(dict(asOf=day, rows=[{}]*length)).encode()
        local = packet("2026-12-18", 180)
        self.assertFalse(cloud.prefer_cloud("website/market.js", packet("2026-12-18", 146), local))
        self.assertTrue(cloud.prefer_cloud("website/market.js", packet("2026-12-21", 146), local))

    def test_status_counts_only_observed_values(self):
        indices = {"asOf": "2026-12-18"}
        panel = dict(asOf=indices["asOf"], rows=[
            dict(day="2026-12-16", mco=None), dict(day="2026-12-17", mco=0), dict(day="2026-12-18", mco=-1)])
        report = update.status_report(indices, panel, {"groups": {}})
        self.assertIn("麦克莱伦震荡值 | 2026-12-17 | 2026-12-18 | 2 |", report)
        self.assertIn("MA250 以上占比 | — | — | 0 |", report)

    def test_history_cannot_shrink(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "data.js"
            update.save(self.data, path)
            with self.assertRaises(ValueError):
                update.save({**self.data, "000300": self.data["000300"][1:]}, path)
            with self.assertRaises(ValueError):
                update.save({**self.data, "000300": [[d, None, c] for d, _, c in self.data["000300"]]}, path)

    def test_status_uses_actual_dates_per_source(self):
        indices = {"asOf": "2026-12-18", "fundamentals": {
            "000300": {"rows": [["2026-12-14", 1.1, 8, None]]}}}
        panel = {"asOf": "2026-12-18", "flow": {"2026-12-17": {}}, "warnings": ["分单缺报"]}
        boards = {"groups": {"sw2": {"days": ["2026-12-16"]}}}
        report = update.status_report(indices, panel, boards)
        self.assertIn("沪深300 市净率与净资产收益率 | 以周为主 | 2026-12-14 | 按来源采样", report)
        self.assertIn("分单资金 | 交易日 | 2026-12-17 | 较早", report)
        self.assertIn("申万二级行业 | 交易日 | 2026-12-16 | 较早", report)
        self.assertIn("概念样本 | 交易日 | — | 缺少记录", report)
        self.assertIn("分单缺报", report)

    def test_refresh_independent_sw_coverage(self):
        """一次刷新同时覆盖正常、缺报、改名退出的旧行业。"""
        days = ["2026-12-17", "2026-12-18"]
        previous = {"sw2": {"days": days[:1]}, "concept": {"days": days[:1], "items": []}}

        def sample(level, days, read):
            count = {"sw1": 31, "sw2": 131, "sw3": 336}[level]
            rows = {}
            for i in range(count):
                for day in days:
                    code = f"{i:06d}"
                    if level == "sw2" and day == days[0]:
                        code = f"{i+1000:06d}"  # 记录数足够，但当日名单缺少历史。
                    rows[code, day] = dict(name=code, index=100, change=0)
            return rows

        with patch.object(board_indices, "sw_rows", sample), patch.object(board_indices, "THEMES", {}):
            result = board_indices.refresh(days, previous)
        self.assertEqual(len(result["sw1"]["items"]), 31)
        self.assertEqual(len(result["sw3"]["items"]), 336)
        self.assertEqual(result["sw2"], previous["sw2"])
        self.assertEqual(result["concept"], previous["concept"])

    def test_board_series(self):
        boards = update.snapshot(update.BOARDS,update.BOARD_PREFIX)
        for key in (*board_indices.LEVELS,"concept"):
            group = boards["groups"][key]
            days = group["days"]
            self.assertEqual(days,sorted(set(days)))
            self.assertLessEqual(days[-1],boards["asOf"])
            self.assertTrue(group["items"])
            self.assertEqual(len({i["code"] for i in group["items"]}),len(group["items"]))
            for row in group["items"]:
                data = row["history"]
                for values in data.values():
                    self.assertEqual(len(values),len(days))
                self.assertGreater(data["index"][-1],0)
                for n in (5,10,20,60):
                    start = data["index"][-1-n]
                    expected = 100*(data["index"][-1]/start-1) if start else None
                    self.assertEqual(row[str(n)],expected)

    def test_board_gap_and_daily_units(self):
        days = ["2026-05-20","2026-05-21","2026-05-22"]
        def sample(url,params):
            return {"code":"BK1128","name":"CPO概念","klines":[
                day+",1,100,2,3,4,125000000,0,2.1,1,4.2" for day in (days[0],days[-1])]}
        rows = board_indices.concept_rows("BK1128",days,sample)
        item, = board_indices.snapshot(rows,days)["items"]
        self.assertEqual(item["history"]["amount"],[1.25,None,1.25])
        self.assertEqual(item["starts"],{"0":2.1,"2":2.1})
        self.assertEqual(item["turn"],4.2)
        with self.assertRaises(ValueError):
            board_indices.snapshot(rows,days[:-1])

    @classmethod
    def setUpClass(cls):
        payload = json.loads(update.TARGET.read_text(encoding="utf-8").removeprefix(update.PREFIX).rstrip(";\n"))
        cls.end = date.fromisoformat(payload["asOf"])
        cls.data = payload["series"]
        cls.fundamentals = payload["fundamentals"]
        cls.rows = {code: [update.csindex.IndexValuation(date.fromisoformat(d), pe, close)
                           for d, pe, close in points] for code, points in cls.data.items()}

    def test_dates_and_values(self):
        for code, points in self.data.items():
            with patch.object(update.csindex, "valuation_history", return_value=self.rows[code]):
                self.assertEqual(update.chart_rows(code, self.end), points)

    def test_fundamentals(self):
        self.assertEqual(set(self.fundamentals), set(self.data))
        for code, item in self.fundamentals.items():
            days = [p[0] for p in item["rows"]]
            self.assertTrue(days)
            self.assertEqual(days, sorted(set(days)))
            self.assertTrue(set(days) <= {p[0] for p in self.data[code]})
            for day, pb, roe, pe in item["rows"]:
                self.assertGreater(pb, 0)
                if item["provider"] == "danjuan":
                    self.assertIsNone(pe)
                else:
                    self.assertAlmostEqual(roe, pb*100/pe, places=5)

    def test_short_history_accumulates(self):
        src = update.index_fundamentals
        old = {"provider":"haigui","rows":[["2026-12-17",1,10,10]]}
        data = {"index":{"ts_code":"932000.CSI"},
                "history":[{"trade_date":"2026-12-18","pb":"2.2","pe_ttm":"20"}]}
        with patch.object(src, "_read", return_value=data):
            result = src.history("932000", {"2026-12-17","2026-12-18"}, old)
        self.assertEqual(result["rows"], old["rows"] + [["2026-12-18",2.2,11,20]])

    def test_match_sample_dates(self):
        src = update.index_fundamentals
        data = [{"data":{"index_eva_pb_growths":[{"ts":1797523200000,"pb":1.3683}]}},
                {"data":{"index_eva_roe_growths":[{"ts":1797436800000,"roe":.09},
                                                   {"ts":1797523200000,"roe":.1038}]}}]
        with patch.object(src, "_read", side_effect=data):
            result = src.history("000300", {"2026-12-17","2026-12-18"})
        self.assertEqual(result["rows"], [["2026-12-18",1.3683,10.38,None]])

    def test_bad_rows(self):
        rows = self.rows["000001"]
        for bad in ([], rows[:500], rows[:-15], rows[:20] + rows[40:]):
            with patch.object(update.csindex, "valuation_history", return_value=bad):
                with self.assertRaises(ValueError):
                    update.chart_rows("000001", self.end)

    def test_missing_pe_after_start(self):
        rows = self.rows["932000"][:]
        rows[-2] = rows[-2]._replace(pe_ttm=None)
        with patch.object(update.csindex, "valuation_history", return_value=rows):
            with self.assertRaises(ValueError):
                update.chart_rows("932000", self.end)

    def test_market_snapshot(self):
        panel = update.snapshot(update.PANEL, update.PANEL_PREFIX)
        days = [r["day"] for r in panel["rows"]]
        self.assertEqual(days, sorted(set(days)))
        self.assertEqual(days[-1], panel["asOf"])
        self.assertLessEqual(days[-1], self.end.isoformat())
        for r in panel["rows"]:
            self.assertEqual(r["up"] + r["flat"] + r["down"], r["n"])
            cr = [r[k] for k in ("cr10", "cr20", "cr50", "cr100", "crtop")]
            self.assertEqual(sorted(cr), cr)
            self.assertLessEqual(cr[-1], 100.00001)
            if "limit_up" in r:
                self.assertEqual(r["limit_up"], len(panel["ladder"][r["day"]]))
                self.assertEqual(r["limit_up"], r["board1"] + r["chain"])
            if r.get("temperature") is not None:
                self.assertTrue(0 <= r["temperature"] <= 100)
        self.assertNotIn("strategies", panel)
        self.assertNotIn("positive_pe_median", panel["rows"][-1])
        sector_days = panel["sectorDays"]
        self.assertTrue(sector_days)
        self.assertEqual(sector_days, sorted(set(sector_days)))
        self.assertEqual(sector_days[-1], panel["sectorDay"])
        self.assertTrue(panel["industries"])
        for industry in panel["industries"]:
            self.assertEqual(len(industry["daily"]), len(sector_days))
            for n in (1,5,10,20,60):
                values = industry["daily"][-n:]
                if None in values or len(values) < n:
                    self.assertIsNone(industry[str(n)])
                else:
                    self.assertAlmostEqual(industry[str(n)], 100*(prod(1+v/100 for v in values)-1))

    def test_sector_history(self):
        panel = update.snapshot(update.PANEL, update.PANEL_PREFIX)
        days = panel["sectorDays"]
        totals = {row["day"]:row["amount"] for row in panel["rows"]}
        for item in panel["industries"]:
            data = item["history"]
            for field in ("index","amount","share","up","ma20"):
                self.assertEqual(len(data[field]),len(days))
            self.assertAlmostEqual(data["amount"][-1],item["amount"],places=5)
            self.assertAlmostEqual(data["up"][-1],item["up"],places=5)
            for i,day in enumerate(days):
                for field in ("share","up","ma20"):
                    v = data[field][i]
                    self.assertTrue(v is None or 0 <= v <= 100)
                if day in totals and data["amount"][i] is not None:
                    self.assertAlmostEqual(data["share"][i],100*data["amount"][i]/totals[day],places=5)
                if day == item["baseDay"]:
                    self.assertEqual(data["index"][i],1000)
                if i and data["index"][i-1] is not None and item["daily"][i] is not None:
                    self.assertAlmostEqual(data["index"][i],data["index"][i-1]*(1+item["daily"][i]/100))

    def test_sector_rollover(self):
        days = ["2026-05-20","2026-05-21","2026-05-22"]
        base, levels = industry_index(days,[7,10,-10],[],{})
        self.assertEqual(levels,[1000,1100,990])
        prior = {"baseDay":base,"history":{"index":levels}}
        shifted, values = industry_index(days[1:]+["2026-05-25"],[10,-10,5],days,prior)
        self.assertEqual(shifted,base)
        self.assertEqual(values,[1100,990,1039.5])

    def test_sector_denominators(self):
        stocks = {"a":dict(change_pct=1, amount=2e8, above20=True),
                  "b":dict(change_pct=0, amount=1e8, above20=None),
                  "c":dict(change_pct=-1, amount=3e8, above20=False)}
        rows = industry_metrics(stocks,{"a":"甲","b":"甲"},6)
        self.assertEqual(rows["甲"],dict(daily=.5,amount=3,share=50,up=50,ma20=100))
        self.assertIsNone(industry_metrics(stocks,{"b":"乙"},6)["乙"]["ma20"])

    def test_atomic_save(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "data.js"
            update.save(self.data, path)
            original = path.read_bytes()
            for bad in (dict(self.data, **{"000300": self.data["000300"][:-1]}),
                        {k: v[:-1] for k,v in self.data.items()},
                        {k: v[:12]+v[13:] for k,v in self.data.items()}):
                with self.assertRaises(ValueError):
                    update.save(bad, path)
                self.assertEqual(path.read_bytes(), original)
