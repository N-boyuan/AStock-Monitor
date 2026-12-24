"""本地漏更补跑和云端补缓存的离线测试。"""
import json
import importlib.util
import subprocess
import sys
import tempfile
import unittest
from datetime import date
from pathlib import Path
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from website import cloud, sync, update


def packets(day):
    def pack(prefix, **data):
        return (prefix + json.dumps(dict(asOf=day, **data)) + ";").encode()
    return {"website/data.js": pack(update.PREFIX),
            "website/market.js": pack(update.PANEL_PREFIX, flow={day: {}}),
            "website/boards.js": pack(update.BOARD_PREFIX, groups={"sw1": {"days": [day]}})}


class SyncTests(unittest.TestCase):
    def test_sync_preserves_remote_notification_and_ignores_local_edits(self):
        # 真实 Git 临时索引，不连接远端。模拟快照分支已安装通知后再次同步。
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            def git(*args, env=None):
                return subprocess.check_output(["git", *args], cwd=root, env=env)

            git("init", "-q")
            for name in (*cloud.FILES, cloud.NOTIFY):
                path = root / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes(b"original\n")
            git("add", ".")
            parent = git("write-tree").decode().strip()
            (root / cloud.NOTIFY).write_bytes(b"unpublished\n")
            (root / "website/app.js").write_bytes(b"unpublished\n")
            git("add", "website/app.js")
            for name in cloud.FILES:
                (root / name).write_bytes(b"updated\n")
            original = git("write-tree")
            with patch.object(cloud, "git", git):
                tree = cloud.snapshot_tree(parent, {*cloud.FILES, cloud.NOTIFY})
            self.assertEqual(set(git("diff", "--name-only", parent, tree).decode().splitlines()), set(cloud.FILES))
            self.assertEqual(git("write-tree"), original)

    def test_snapshot_guard(self):
        old = packets("2026-12-18")
        new = packets("2026-12-21")
        self.assertEqual(set(new), set(cloud.FILES))
        sync.validate(new, old)
        with self.assertRaises(ValueError):
            sync.validate(old, new)
        with self.assertRaises(ValueError):
            sync.validate({**new, "website/market.js": old["website/market.js"]}, old)
        with self.assertRaises(ValueError):
            sync.validate({**new, "website/boards.js": old["website/boards.js"]}, new)
        with self.assertRaises(ValueError):
            sync.validate({**new, "website/data.js": new["website/data.js"] + b"alert(1);"}, old)

    @unittest.skipUnless(importlib.util.find_spec("duckdb"), "仅发布网页时未安装 DuckDB")
    def test_same_day_warms_only_missing_bars(self):
        # 使用真实的缓存查询和写入逻辑。只替换网络请求及非日线来源。
        from tempfile import TemporaryDirectory
        from src.data import market_panel
        from src.data.stock_days import Quotes

        days = [date(2026, 12, n) for n in (17, 18, 21)]
        panel = dict(asOf=str(days[-1]), rows=[{"day": str(d)} for d in days])
        def bars(d):
            return [dict(date=str(d), code="sh.600000", open="10", high="10", low="10",
                         close="10", preclose="10", volume="5", tradestatus="1", isST="0",
                         amount="50", pctChg="0", turn="1", peTTM="10", pbMRQ="1", adjustflag="3")]

        bs = Mock()
        bs.query_daily_history_k_AStock.side_effect = bars
        with TemporaryDirectory() as tmp:
            def factory(stack, **kwargs):
                quotes = Quotes(stack, root=Path(tmp), **kwargs)
                quotes._bs = bs
                return quotes

            with update.ExitStack() as stack:
                q = factory(stack)
                for d in (days[0], days[-1]):
                    q.store.save(bars(d), day=d)
            with patch("src.data.stock_days.Quotes", side_effect=factory), \
                 patch.object(update, "snapshot", return_value=panel), \
                 patch.object(Quotes, "market_names"), patch.object(market_panel, "shenzhen"), \
                 patch.object(market_panel, "flow"), \
                 patch.object(market_panel, "prepare", side_effect=lambda q, ds: q.prepare_market(ds)):
                update.warm_published_cache()
                update.warm_published_cache()
            bs.query_daily_history_k_AStock.assert_called_once_with("2026-12-18")
