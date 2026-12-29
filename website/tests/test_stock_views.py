"""离线验证板块成分、连板梯队日 K 和 Pages 按需加载文件。"""
import json
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from src.data import board_members
from website import cloud, stock_views, update


class StockViewTests(unittest.TestCase):
    def test_industry_tree_requires_same_date_and_unique_parent(self):
        boards = {"P":dict(day="d", codes=["1","2"]), "Q":dict(day="d", codes=["3"]),
                  "A":dict(day="d", codes=["1","2"]), "B":dict(day="d", codes=["1"]),
                  "C":dict(day="old", codes=["2"]), "D":dict(day="d", codes=["1","3"])}
        levels = dict(P="sw1", Q="sw1", A="sw2", B="sw3", C="sw3", D="sw2")
        self.assertEqual(stock_views.industry_parents(boards, levels), {"A":"P"})
        del boards["D"]
        self.assertEqual(stock_views.industry_parents(boards, levels), {"A":"P", "B":"A"})

    def test_one_directory_handles_legacy_names(self):
        panel = {"names":{"sh.600001":"新简称"}}
        book = {"names":{"600001":"旧简称","000001":"甲"}}
        self.assertEqual(stock_views.stock_names(panel, book), {"600001":"新简称","000001":"甲"})

    def test_members_require_complete_and_unique_pages(self):
        def pages(second, count=2):
            def read(url, params):
                first = params["page"] == 1
                row = dict(stockcode="000001" if first else second, stockname="公司")
                return {"data": dict(count=count, next=first, results=[row])}
            return read

        read = board_members.constituents
        self.assertEqual(set(read("801010", "行业", pages("000002"))), {"000001", "000002"})
        for response in (pages("000001"), pages("000002", 3)):
            with self.assertRaises(ValueError):
                read("801010", "行业", response)

    def test_concept_mismatch_rejected(self):
        def read(url, params):
            return {"result": {"data": [{"NEW_BOARD_CODE": "BK0001", "BOARD_NAME": "甲"}]}}
        with self.assertRaises(ValueError):
            board_members.constituents("BK0001", "乙", read)

    def test_split_preserves_snapshot_and_sorts_candles(self):
        bars = {"2026-01-06": {"000001": [120, 140, 110, 130], "600001": [20]*4},
                "2026-01-05": {"000001": [110]*4, "000002": [120]*4}}
        day = max(bars)
        group = dict(days=[day], items=[dict(code="801181", name="行业", history={"index":[100]})])
        data = dict(asOf=day, groups={"sw2":group},
                    book=dict(day=day, bars=bars, names={"000001": "甲"}))
        packet = (update.BOARD_PREFIX + json.dumps(data) + ";").encode()
        legacy = (update.BOARD_PREFIX + json.dumps(dict(asOf=day)) + ";").encode()
        self.assertFalse(cloud.prefer_cloud("website/boards.js", legacy, packet))
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            path = root / "boards.js"
            path.write_bytes(packet)
            stock_views.split(root)
            self.assertEqual(path.read_bytes(), packet)
            self.assertEqual(update.snapshot(root / "boards/sw2.js", 'window.sectorParts["sw2"]='), group)
            index = update.snapshot(root / "boards/members.js", 'window.sectorParts["members"]=')
            self.assertNotIn("bars", index)
            self.assertEqual(index["levels"], {"801181":"sw2"})
            self.assertEqual(index["shards"], ["01","02"])
            self.assertNotIn("names", index)
            shard = update.snapshot(root / "quotes/01.js", 'window.stockBars["01"]=')
            self.assertEqual(set(shard), {"000001", "600001"})
            self.assertEqual(shard["000001"], [["2026-01-05", 110, 110, 110, 110],
                                                [day, 120, 140, 110, 130]])

    def test_pages_can_publish_legacy_groups_without_quotes(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            public = root / "public"
            group = {"items":[{"code":"801010"}], "days":["2026-01-05"]}
            payload = {"groups":{"sw1":group}}
            market = {"industries":[{"name":"农业"}], "sectorDays":group["days"], "rows":[]}
            (root / "boards.js").write_text(update.BOARD_PREFIX + json.dumps(payload), encoding="utf8")
            (root / "market.js").write_text(update.PANEL_PREFIX + json.dumps(market), encoding="utf8")
            (root / "data.js").write_text(update.PREFIX + "{}", encoding="utf8")
            (root / "index.html").write_bytes((stock_views.SITE / "index.html").read_bytes())
            stock_views.split(public, root)
            self.assertEqual(update.snapshot(root / "market.js", update.PANEL_PREFIX), market)
            self.assertNotIn("industries", update.snapshot(public / "market.js", update.PANEL_PREFIX))
            csrc = update.snapshot(public / "boards/csrc.js", 'window.sectorParts["csrc"]=')
            self.assertEqual(csrc["items"], market["industries"])
            self.assertEqual(update.snapshot(public / "boards/sw1.js", 'window.sectorParts["sw1"]='), group)
            self.assertFalse((public / "boards.js").exists())
            page = (public / "index.html").read_text(encoding="utf8")
            self.assertRegex(page, r'data-snapshot="[a-f0-9]{16}"')
            self.assertNotIn('data-snapshot="local"',page)
            self.assertRegex(page, r'src="data\.js\?v=[a-f0-9]{16}"')
            (root / "data.js").write_text(update.PREFIX + '{"asOf":"2026-01-06"}', encoding="utf8")
            stock_views.split(public, root)
            self.assertNotEqual(page, (public / "index.html").read_text(encoding="utf8"))

    def test_snapshot_member_and_price_integrity(self):
        book = update.snapshot(update.BOARDS, update.BOARD_PREFIX).get("book")
        if not book:
            self.skipTest("旧版快照没有个股数据")
        panel = update.snapshot(update.PANEL, update.PANEL_PREFIX)
        names = stock_views.stock_names(panel, book)
        for item in book["boards"].values():
            codes = item["codes"]
            self.assertTrue(codes and len(codes) == len(set(codes)))
            self.assertTrue(all(names.get(code) for code in codes))
        bars = book["bars"]
        self.assertEqual(max(bars), book["day"])
        self.assertTrue(all(0 < l <= min(o,c) <= max(o,c) <= h
                            for rows in bars.values() for o,h,l,c in rows.values()))
        for code, (price, _) in book["last"].items():
            self.assertEqual(price, bars[book["day"]][code][3])
        if book["day"] == panel["asOf"]:
            for day, stocks in panel["ladder"].items():
                self.assertFalse({s[-6:] for s in stocks} - bars.get(day, {}).keys(), day)


if __name__ == "__main__":
    unittest.main()
