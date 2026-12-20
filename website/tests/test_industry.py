"""离线验证手工专题的关系、披露依据和发布清单。"""

import json
from datetime import date
from pathlib import Path
import unittest


SITE = Path(__file__).resolve().parents[1]


class IndustryTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        script = (SITE / "industry-data.js").read_text(encoding="utf-8")
        cls.data = json.loads(script.split("=", 1)[1].strip().removesuffix(";"))

    def test_graph(self):
        nodes = self.data["nodes"]
        by_id = {n["id"]: n for n in nodes}
        self.assertEqual(len(by_id), len(nodes))
        last = len(self.data["stages"]) - 1
        self.assertEqual({n["stage"] for n in nodes}, set(range(last + 1)))
        for n in nodes:
            with self.subTest(node=n["id"]):
                self.assertRegex(n["id"], r"^[a-z][a-z0-9-]*$")
                self.assertTrue(all(n[k] for k in ("name", "role", "bottleneck", "confirm", "reject", "watch", "firms")))
                self.assertEqual(bool(n["to"]), n["stage"] < last)
                # 钻针等加工耗材可以在中途加入，不能强制每个环节在图中都有上游。
                self.assertEqual(len(n["to"]), len(set(n["to"])))
                for key in n["to"]:
                    self.assertEqual(by_id[key]["stage"], n["stage"] + 1)

    def test_disclosures(self):
        names = {}
        for n in self.data["nodes"]:
            self.assertLessEqual(sum("case" in f for f in n["firms"]), 1)
            for firm in n["firms"]:
                with self.subTest(company=firm["name"]):
                    code = firm["code"]
                    self.assertRegex(code, r"^[0-9]{6}$")
                    self.assertEqual(names.setdefault(code, firm["name"]), firm["name"])
                    self.assertTrue(all(firm[k] for k in ("tag", "fact", "limit", "sources")))
                    for title, url in firm["sources"]:
                        self.assertTrue(title)
                        self.assertRegex(url, r"^https://static\.cninfo\.com\.cn/finalpage/\d{4}-\d\d-\d\d/\d+\.PDF#page=[1-9]\d*$")
                        date.fromisoformat(url.split("/")[4])
                    if "case" in firm:
                        case = firm["case"]
                        self.assertGreater(case["volumeWanM"], 0)
                        self.assertGreater(case["revenueYi"], 0)
                        self.assertLessEqual(case["revenueYi"], case["groupRevenueYi"])
                        self.assertGreater(case["volumeGrowthPct"], -100)
                        self.assertGreater(case["revenueGrowthPct"], -100)

    def test_release_files(self):
        index = (SITE / "index.html").read_text(encoding="utf-8")
        workflow = (SITE.parent / ".github/workflows/pages.yml").read_text(encoding="utf-8")
        for name in ("industry.js", "industry-data.js", "industry.css"):
            self.assertTrue((SITE / name).is_file())
            self.assertIn(name, index)
            self.assertIn(name, workflow)
        self.assertLess(index.index("industry.js"), index.index("app.js"))
        self.assertLess(index.index("industry-data.js"), index.index("app.js"))
