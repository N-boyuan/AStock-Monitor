"""研究看板行情读取。仅访问已核对的沪深全市场快照，不把单股补录当作全市场。"""
from datetime import date, timedelta

from src.contracts import StockDay
from . import eastmoney
from .baostock_api import query
from .storage import MARKET, cache, read


def prepare(quotes, days):
    """复用回测缓存、数据校验和增量拉取，首次建库才需要大批下载。"""
    quotes.prepare_market(days)
    db = quotes.store.db
    missing = db.execute("""
        SELECT date FROM daily_bars WHERE date BETWEEN ? AND ?
        GROUP BY date HAVING count(*) < 4000 OR count(*) FILTER (WHERE tradestatus AND
            (amount IS NULL OR turn IS NULL OR pctChg IS NULL OR peTTM IS NULL OR pbMRQ IS NULL))>0
        LIMIT 1""", [days[0], days[-1]]).fetchone()
    if missing:
        raise ValueError(f"{missing[0]} 全市场记录或关键字段缺失")


def daily_batches(quotes, days):
    """一次流式查询，按交易日提供全部证券，含停牌记录以识别新上市和连续性。"""
    db = quotes.store.db
    cur = db.execute("""
        SELECT date, open, close, code, high, low, preclose, volume, tradestatus, isST,
               amount, pctChg, turn, peTTM, pbMRQ, psTTM
        FROM daily_bars WHERE date BETWEEN ? AND ? AND date IN
            (SELECT day FROM snapshots WHERE kind='bars') ORDER BY date,code
        """, [days[0],days[-1]])
    day, batch = None, []
    while block := cur.fetchmany(8192):
        for row in block:
            if day != row[0] and batch:
                yield day, batch
                batch = []
            day = row[0]
            batch.append(StockDay(*row))
    if batch:
        yield day, batch


def industries(quotes, day):
    """保留单日查询入口，返回股票代码到行业名的映射。"""
    return industry_history(quotes, [day])[day]


def industry_history(quotes, days):
    """倒序按实际生效日取行业分类。同一版共享映射，不用最新名单回填之前的日期。"""
    result = {}
    effective = None
    for day in reversed(days):
        if effective is None or day < effective:
            folder = quotes.root / "data" / str(day)
            # SDK 翻页超时有时仅返回前几页。先核对当日交易股票覆盖率，合格后再写缓存。
            trading = {c for (c,) in quotes.store.db.execute(
                "SELECT code FROM daily_bars WHERE date=? AND tradestatus", [day]).fetchall()}

            def complete(rows):
                codes = {r["code"] for r in rows if r["industry"]}
                return (bool(trading) and len(trading & codes) >= len(trading)*.99
                        and all(r["updateDate"] <= str(day) for r in rows))

            def fetch():
                rows = query(quotes.bs.query_stock_industry(date=str(day)))
                if not complete(rows):
                    raise ValueError(f"{day} 行业分类覆盖不足或日期异常")
                return rows

            rows = read(folder, "industry") if (folder / "industry.json.gz").exists() else []
            if not complete(rows):
                if quotes.offline:
                    raise ValueError(f"{day} 缺少完整行业缓存")
                cache(folder, "industry", fetch, True)
                rows = read(folder, "industry")
            effective = max(date.fromisoformat(r["updateDate"]) for r in rows)
            sectors = {r["code"]: r["industry"] for r in rows if r["industry"]}
            if effective > day or not sectors:
                raise ValueError(f"{day} 行业分类无效")
            if quotes.progress:
                quotes.progress(f"{day} 行业分类生效日 {effective}")
        result[day] = sectors
    return result


def shenzhen(quotes, code, day):
    folder = MARKET / "data" / str(day)
    key = "history5_" + code
    if not quotes.offline:
        cache(folder, key, lambda: query(quotes.bs.query_history_k_data_plus(
            code, "date,code,close,pctChg,volume,tradestatus", str(day-timedelta(days=2310)),
            str(day), frequency="d", adjustflag="3")), False)
    return [[r["date"], None, float(r["close"])] for r in read(folder,key)
            if r["code"] == code and r["tradestatus"] == "1"]


def flow(days, offline):
    """合并已有分单快照。各日只在有源值时返回，缺口不当零处理。"""
    sessions = list(map(str, days))
    folder = MARKET/"data"/sessions[-1]
    if not offline and not (folder/"eastmoney_flow.json.gz").exists():
        eastmoney.load_flow(folder, sessions, offline=False)
    rows = {}
    for d in sessions:
        folder = MARKET/"data"/d
        if (folder/"eastmoney_flow.json.gz").exists():
            rows.update(eastmoney.load_flow(folder, sessions, offline=True)["rows"])
    return {d: {k: round(v/1e8, 4) for k,v in rows[d].items()} for d in sessions if d in rows}
