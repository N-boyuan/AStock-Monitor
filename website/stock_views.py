"""构建板块成分索引。直接运行生成本地分片，传入发布目录则生成 Pages 资源。"""
from collections import defaultdict
from contextlib import ExitStack
from datetime import date
from hashlib import sha256
import json
from pathlib import Path
import sys

if not __package__:
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from src.data.storage import atomic


def stock_names(panel, book):
    """迁移旧快照。股票按六位代码关联，带交易所前缀的梯队历史保持原样。"""
    names = dict(book.get("names", {}))
    names.update({key[-6:]: name for key, name in panel.get("names", {}).items() if name})
    return names


def industry_parents(boards, levels):
    """只关联同日且有唯一上级的完整名单。跨期、归属冲突或缺失时保留平级查询。"""
    parents = {}
    for lower, upper in (("sw3", "sw2"), ("sw2", "sw1")):
        owners = {}
        for key, info in boards.items():
            if levels.get(key) == upper:
                for code in info["codes"]:
                    owners[code] = key if code not in owners else None
        for key, info in boards.items():
            if levels.get(key) != lower or not info["codes"]:
                continue
            parent = owners.get(info["codes"][0])
            if (parent and boards[parent]["day"] == info["day"]
                    and all(owners.get(c) == parent for c in info["codes"])):
                parents[key] = parent
    return parents


def build(panel, groups, prior, *, offline=False):
    # 发布作业只需拆分 JSON，不依赖 DuckDB 或行情服务。
    from src.data import board_members, market_panel
    from src.data.stock_days import Quotes

    days = [r["day"] for r in panel["rows"]]
    day = days[-1]
    with ExitStack() as stack:
        quotes = Quotes(stack, offline=offline)
        # 本地分批补库时，不能用残缺的日期范围覆盖完整快照。
        known = quotes.store.snapshots("bars", date.fromisoformat(days[0]), date.fromisoformat(day))
        if not all(date.fromisoformat(d) in known for d in days):
            if prior.get("bars"):
                print("市场日线尚未补齐，保留现有个股快照。请先运行 website/update.py --warm-cache。")
                return prior
            raise ValueError("市场日线尚未补齐，请先运行 website/update.py --warm-cache")
        names, bars, changes = board_members.local_prices(quotes, days, panel["ladder"])
        try:
            classes = market_panel.industries(quotes, date.fromisoformat(panel["sectorDay"]))
        except (OSError, ValueError, RuntimeError) as exc:
            classes = {}
            print(f"沿用已保存的证监会行业名单。{exc}")

    old = prior.get("boards", {})
    titles = stock_names(panel, prior)
    previous = {key:dict(name=item["name"], day=item["day"],
                         members={c:titles.get(c, c) for c in item["codes"]})
                for key,item in old.items() if not key.startswith("csrc/")}
    boards = {}
    for key, info in board_members.latest(groups, previous, offline=offline).items():
        for symbol, name in info["members"].items():
            names.setdefault(symbol, name)
        boards[key] = dict(name=info["name"], day=info["day"], codes=sorted(info["members"]))
    for item in panel["industries"]:
        key = "csrc/" + item["name"]
        codes = sorted(c[-6:] for c, name in classes.items() if name == item["name"])
        if codes:
            boards[key] = dict(name=item["name"], day=panel["sectorDay"], codes=codes)
        elif key in old:
            boards[key] = old[key]

    # 概念名单可能有北交所、尚未上市或已停牌的证券。保留成员，行情独立判断。
    members = {code for item in boards.values() for code in item["codes"]}
    north = {c for c in members if c.startswith("92")}
    for code, series in board_members.beijing_bars(north, days[-60:], offline=offline).items():
        for d in days[-60:]:
            row = series.get(d) or prior.get("bars", {}).get(d, {}).get(code)
            if row:
                bars[d][code] = row
    ladder = {s[-6:] for stocks in panel["ladder"].values() for s in stocks}
    codes = members | ladder | set(bars[day]) | set(titles)
    # 名称只在公共行情维护一份，成分和日线只引用代码。历史标的退市后仍可查。
    directory = {c:names.get(c) or titles.get(c) or c for c in sorted(codes)}
    panel["names"] = directory
    last = {c:[row[3], changes.get(c)] for c, row in sorted(bars[day].items())}
    print(f"个股视图 {day}，{len(boards)} 个板块，{len(directory)} 只股票，"
          f"当日有报价 {len(last)} 只", flush=True)
    return dict(day=day, boards=boards, last=last, bars=bars)


SITE = Path(__file__).resolve().parent
GROUPS = ("sw1", "sw2", "sw3", "concept")


def split(directory, source=None):
    """派生静态资源，不改三份源快照。传入独立的 Pages 目录时额外精简公共行情。"""
    directory = directory.resolve()
    source = (source or directory).resolve()
    publishing = directory != source
    digest = sha256(b"stock-directory-v1")

    def read(filename, prefix):
        raw = (source / filename).read_bytes()
        if publishing:
            digest.update(raw)
        return json.loads(raw.removeprefix(prefix.encode()).rstrip(b";\r\n"))

    def emit(filename, target, payload):
        path = directory / filename
        script = (target + "=" + json.dumps(payload, separators=(",", ":")) + ";\n").encode()
        if not path.exists() or path.read_bytes() != script:
            atomic(path, script)

    data = read("boards.js", "window.BOARD_DATA=")
    groups = data.get("groups", {})
    labels = {}
    for key in GROUPS:
        group = groups.get(key)
        emit(f"boards/{key}.js", f'window.sectorParts["{key}"]', group)
        if group:
            labels.update((item["code"], key) for item in group["items"])

    book = data.get("book")
    legacy_names = {}
    if book:
        legacy_names = book.pop("names", {})
        bars = book.pop("bars", {})
        # 从连板梯队反查所属板块时无需再加载任何分类曲线。
        book["levels"] = labels
        book["parents"] = industry_parents(book.get("boards", {}), labels)
        chunks = defaultdict(lambda: defaultdict(list))
        for day, rows in sorted(bars.items()):
            for code, values in rows.items():
                if len(code) != 6 or not code.isascii() or not code.isdigit():
                    raise ValueError("股票代码异常，停止生成日线文件")
                chunks[code[-2:]][code].append([day, *values])
        for key, chunk in chunks.items():
            emit(f"quotes/{key}.js", f'window.stockBars["{key}"]', chunk)
        book["shards"] = sorted(chunks)
    emit("boards/members.js", 'window.sectorParts["members"]', book)

    if publishing:
        # 本地直接打开时证监会数据已随 market.js 就绪。线上仅在切换分类时读取。
        market = read("market.js", "window.MARKET_DATA=")
        market["names"] = stock_names(market, {"names": legacy_names})
        csrc = dict(days=market.get("sectorDays", []), items=market.pop("industries", []))
        emit("boards/csrc.js", 'window.sectorParts["csrc"]', csrc)
        emit("market.js", "window.MARKET_DATA", market)
        # 版本随发布改变，直达板块页不必等 market.js 才能并行请求默认分类。
        version = digest.hexdigest()[:16]
        index = (source / "index.html").read_text(encoding="utf-8")
        index = index.replace('data-snapshot="local"', f'data-snapshot="{version}"')
        index = index.replace("market.js?v=local", f"market.js?v={version}")
        # 指数数据可单独变化，避免浏览器沿用上次发布的日期和点位。
        data_version = sha256((source / "data.js").read_bytes()).hexdigest()[:16]
        index = index.replace('src="data.js?v=local"', f'src="data.js?v={data_version}"')
        (directory / "index.html").write_text(index, encoding="utf-8")


if __name__ == "__main__":
    split(Path(sys.argv[1]) if len(sys.argv)>1 else SITE, SITE)
