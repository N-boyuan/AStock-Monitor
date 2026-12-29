"""离线验证手工专题的关系、披露依据和发布清单。"""

import json
from datetime import date
from pathlib import Path
import unittest


SITE = Path(__file__).resolve().parents[1]
TOPICS = {"pcb": "industry-data.js", "embodied": "industry-embodied.js", "space": "industry-space.js"}


class IndustryTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.topics = {}
        for key, filename in TOPICS.items():
            script = (SITE / filename).read_text(encoding="utf-8")
            data = script.removeprefix(f"industryTopics.{key} = ")
            cls.topics[key] = json.loads(data.strip().removesuffix(";"))

    def test_topics(self):
        self.assertEqual([t["title"] for t in self.topics.values()],
                         ["AI 服务器与高速 PCB", "具身智能", "商业航天"])
        for t in self.topics.values():
            self.assertTrue(all(t[k] for k in ("question", "overview", "nodes", "stages")))

    def test_graph(self):
        for key, data in self.topics.items():
            with self.subTest(topic=key):
                self.check_graph(data)

    def check_graph(self, data):
        nodes = data["nodes"]
        by_id = {n["id"]: n for n in nodes}
        self.assertEqual(len(by_id), len(nodes))
        last = len(data["stages"]) - 1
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
        for n in (node for topic in self.topics.values() for node in topic["nodes"]):
            # 同一代码可跨环节，单个环节内只保留一条汇集证据的记录。
            codes = [f["code"] for f in n["firms"]]
            self.assertEqual(len(codes), len(set(codes)), n["name"])
            self.assertLessEqual(sum("case" in f for f in n["firms"]), 1)
            for firm in n["firms"]:
                with self.subTest(company=firm["code"]):
                    code = firm["code"]
                    self.assertRegex(code, r"^[0-9]{6}$")
                    self.assertNotIn("name", firm, "简称由 StockStore 统一提供")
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
        for name in ("industry.js", "industry.css", *TOPICS.values()):
            self.assertTrue((SITE / name).is_file())
            self.assertIn(name, index)
            self.assertIn(name, workflow)
        for filename in TOPICS.values():
            self.assertLess(index.index("industry.js"), index.index(filename))
            self.assertLess(index.index(filename), index.index("app.js"))
