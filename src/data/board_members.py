"""板块最新成分。指数行情和成分分开取数，不能从指数曲线反推个股。"""
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime
from http.client import HTTPException
import json
import re
import time
from threading import Lock
from urllib.parse import urlencode
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from .storage import CN, MARKET_ARCHIVE, WORKSPACE, atomic

SW = "https://www.swsresearch.com/institute-sw/api/index_publish/details/component_stocks/"
EM = "https://datacenter-web.eastmoney.com/api/data/v1/get"


def fetch(url, params):
    request = Request(url + "?" + urlencode(params), headers={"User-Agent": "Mozilla/5.0"})
    with urlopen(request, timeout=12) as response:
        return json.load(response)


def constituents(code, name, read=fetch):
    """发布方返回的总数必须与去重后的证券数量相同，分页缺失时整组拒收。"""
    concept = code.startswith("BK")
    members = {}
    for page in range(1, 51):
        if concept:
            result = read(EM, dict(reportName="RPT_F10_CORETHEME_BOARDTYPE",
                          columns="SECUCODE,SECURITY_CODE,SECURITY_NAME_ABBR,NEW_BOARD_CODE,BOARD_NAME",
                          filter=f'(NEW_BOARD_CODE="{code}")', pageSize=5000, pageNumber=page,
                          sortColumns="SECURITY_CODE", sortTypes="1"))["result"]
            rows = result["data"]
        else:
            result = read(SW, dict(swindexcode=code, page=page, page_size=5000))["data"]
            rows = result["results"]
        for row in rows:
            if concept and (row["NEW_BOARD_CODE"] != code or row["BOARD_NAME"] != name):
                raise ValueError("概念代码或名称不一致")
            symbol, title = ((row["SECURITY_CODE"], row["SECURITY_NAME_ABBR"]) if concept
                             else (row["stockcode"], row["stockname"]))
            if not re.fullmatch(r"[0-9]{6}", symbol) or not title or symbol in members:
                raise ValueError("证券重复或格式异常")
            members[symbol] = title
        if members and len(members) == int(result["count"]):
            return members
        if not rows or (page >= result["pages"] if concept else not result["next"]):
            break
    raise ValueError("成分名单为空或不完整")


def latest(groups, previous=None, *, offline=False):
    """按采集日复用名单，部分接口不可用时保持同代码、同名板块的上次完整记录。"""
    today = datetime.now(CN).date().isoformat()
    folder = MARKET_ARCHIVE / today / "members"
    previous = previous or {}
    failures = {SW: 0, EM: 0}
    lock = Lock()

    def load(item):
        code, name = item["code"], item["name"]
        if not re.fullmatch(r"(?:BK[0-9]{4}|[0-9]{6})", code):
            raise ValueError("板块代码异常")
        path = folder / (code + ".json")
        old = previous.get(code)
        if old and old["name"] != name:
            old = None
        if path.exists():
            cached = json.loads(path.read_bytes())
            if cached["name"] == name and cached["day"] == today:
                return code, cached
        # 申万全量约 500 次查询，已有名单每周滚动刷新；概念每天刷新。
        if old and not code.startswith("BK") and (date.fromisoformat(today) - date.fromisoformat(old["day"])).days < 7:
            return code, old
        if offline or (old and old["day"] >= today):
            return code, old
        # 某一来源持续限流时，避免数百次超时拖垮网站的每日更新。
        source = EM if code.startswith("BK") else SW
        with lock:
            if failures[source] >= 4:
                return code, old
        for attempt in range(2):
            try:
                time.sleep(0.75)
                packet = dict(name=name, day=today, members=constituents(code, name))
                atomic(path, json.dumps(packet, ensure_ascii=False).encode())
                with lock:
                    failures[source] = 0
                return code, packet
            except (OSError, HTTPException, ValueError, KeyError, TypeError) as exc:
                if isinstance(exc, HTTPError) and exc.code in (403, 429):
                    time.sleep(15)
                if attempt:
                    print(f"{code} {name} 成分暂未更新。{exc}", flush=True)
                else:
                    time.sleep(1)
        with lock:
            failures[source] += 1
            if failures[source] == 4:
                print(f"{source} 连续失败，暂停该来源，本次沿用已保存的完整名单。", flush=True)
        return code, old

    items = [item for group in groups.values() for item in group["items"]]
    with ThreadPoolExecutor(max_workers=2) as pool:
        return {k: v for k, v in pool.map(load, items) if v}


def beijing_bars(codes, days, *, offline=False):
    """补充东方财富概念里的北交所成员，沪深行情仍使用项目 DuckDB。"""
    url = "https://quotes.sina.cn/cn/api/openapi.php/CN_MarketDataService.getKLineData"
    folder = MARKET_ARCHIVE / days[-1] / "bj"

    def load(code):
        path = folder / (code + ".json")
        if path.exists():
            return code, json.loads(path.read_bytes())
        if offline:
            return code, {}
        try:
            time.sleep(0.55)
            items = fetch(url, dict(symbol="bj"+code, scale=240, ma="no", datalen=len(days)+5))
            rows = {}
            for r in items["result"]["data"]:
                if r["day"] in days and float(r["volume"]) > 0:
                    o,h,l,c = (round(100 * float(r[k])) for k in ("open","high","low","close"))
                    if not 0 < l <= min(o,c) <= max(o,c) <= h:
                        raise ValueError("北交所日线异常")
                    rows[r["day"]] = [o,h,l,c]
            if days[-1] in rows:
                atomic(path, json.dumps(rows).encode())
            return code, rows
        except (OSError, HTTPException, ValueError, KeyError, TypeError) as exc:
            print(f"{code} 北交所日线暂不可用。{exc}", flush=True)
            return code, {}

    with ThreadPoolExecutor(max_workers=2) as pool:
        return dict(pool.map(load, sorted(codes)))


def local_prices(quotes, days, ladder):
    """按日保存开高低收（分）。最新窗口保留全市场，过去只保留复盘梯队所需的窗口。"""
    db = quotes.store.db
    names = {code[-6:]: name for code, name in db.execute("""
        SELECT code, arg_max(name, day) FROM stock_names WHERE day <= ?
        GROUP BY code ORDER BY code""", [days[-1]]).fetchall()}
    needed = {day: set() for day in days}
    for i, day in enumerate(days):
        if day in ladder:
            for d in days[max(0, i-59):i+1]:
                needed[d].update(ladder[day])
    prices, changes = {}, {}
    recent_start = days[-60:][0]
    # 逐日查询只取已经核验的市场日期，停牌日不填充虚拟蜡烛。
    for day in days:
        params = [day]
        where = ""
        if day < recent_start:
            if not needed[day]:
                continue
            where = " AND code IN (SELECT unnest(?))"
            params.append(sorted(needed[day]))
        rows = db.execute("""
            SELECT code, (open*100)::INTEGER, (high*100)::INTEGER, (low*100)::INTEGER,
                   (close*100)::INTEGER, pctChg::DOUBLE FROM daily_bars
            WHERE date=? AND tradestatus AND volume>0""" + where + " ORDER BY code", params).fetchall()
        prices[day] = {code[-6:]: [o,h,l,c] for code,o,h,l,c,_ in rows
                       if all((o,h,l,c)) and 0 < l <= min(o,c) <= max(o,c) <= h}
        if day == days[-1]:
            changes = {code[-6:]: round(change, 2) for code, *_, change in rows if change is not None}
    if not prices.get(days[-1]):
        raise ValueError("缺少市场末日行情")
    return names, prices, changes

def published_members(group, path=None):
    """读取已发布的指定分类及名单，不依赖网站更新程序或其运行环境。"""
    path = path or WORKSPACE.parent / "website" / "boards.js"
    packet = json.loads(path.read_text(encoding="utf-8").removeprefix("window.BOARD_DATA=").rstrip(";\n"))
    boards = packet.get("book", {}).get("boards", {})
    items = packet.get("groups", {}).get(group, {}).get("items", [])
    return {item["code"]: boards[item["code"]] for item in items
            if boards.get(item["code"], {}).get("codes")}
