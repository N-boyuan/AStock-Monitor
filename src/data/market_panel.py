"""研究看板行情读取。仅访问已核对的沪深全市场快照，不把单股补录当作全市场。"""
from datetime import date

from src.contracts import StockDay
from . import eastmoney
from .baostock_api import query
from .storage import MARKET_ARCHIVE, cache, market_data, read


def prepare(quotes, days):
    """复用回测缓存、数据校验和增量拉取，首次建库才需要大批下载。"""
    quotes.prepare_market(days)
    db = quotes.store.db
    # 早年沪深上市公司不足 4000 家，使用当日名单复核，不能套用今天的市场规模。
    small = [d for d, in db.execute("""
        SELECT day FROM snapshots WHERE kind='bars' AND day BETWEEN ? AND ? AND records<4000
        ORDER BY day""", [days[0],days[-1]]).fetchall()]
    if small:
        quotes.prepare_universe(small)
        quotes.store.check_market(days)
    missing = db.execute("""
        SELECT date FROM daily_bars WHERE date BETWEEN ? AND ?
        GROUP BY date HAVING count(*) FILTER (WHERE tradestatus AND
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
            folder = market_data(quotes.root) / str(day)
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
    folder = market_data(quotes.root) / str(day)
    key = "history_full_" + code
    if quotes.offline and not (folder / f"{key}.json.gz").exists():
        key = "history5_" + code
    elif not quotes.offline:
        def fetch():
            rows = query(quotes.bs.query_history_k_data_plus(
                code, "date,code,close,pctChg,volume,tradestatus", "2004-12-31",
                str(day), frequency="d", adjustflag="3"))
            days = [r["date"] for r in rows if r["code"] == code and r["tradestatus"] == "1"]
            if not days or days[-1] != str(day) or days != sorted(set(days)):
                raise ValueError(f"{code} 行情未覆盖截止日或交易日异常")
            return rows
        cache(folder, key, fetch, False)
    return [[r["date"], None, float(r["close"])] for r in read(folder,key)
            if r["code"] == code and r["tradestatus"] == "1"]


def flow(days, offline):
    """合并已有分单快照。各日只在有源值时返回，缺口不当零处理。"""
    sessions = list(map(str, days))
    folder = MARKET_ARCHIVE / sessions[-1]
    if not offline and not (folder/"eastmoney_flow.json.gz").exists():
        eastmoney.load_flow(folder, sessions, offline=False)
    rows = {}
    for d in sessions:
        folder = MARKET_ARCHIVE / d
        if (folder/"eastmoney_flow.json.gz").exists():
            rows.update(eastmoney.load_flow(folder, sessions, offline=True)["rows"])
    return {d: {k: round(v/1e8, 4) for k,v in rows[d].items()} for d in sessions if d in rows}


def continuous_days(quotes, dates, batch, *, required=0):
    """从最近交易日向前补缺。已下载的整日快照不占联网额度，不跨过缺口。"""
    known = quotes.store.snapshots("bars", dates[0], dates[-1])
    # 已发布区间和首屏最短窗口必须先补齐，batch 仅限制额外历史扩展。
    if required and not quotes.offline:
        missing = [d for d in dates[-required:] if d not in known and
                   not (market_data(quotes.root) / str(d) / "bars.json.gz").is_file()]
        batch = max(batch, len(missing))
    available = []
    for d in reversed(dates):
        if d not in known and not (market_data(quotes.root) / str(d) / "bars.json.gz").is_file():
            if quotes.offline or batch <= 0:
                break
            try:
                quotes.prepare_market([d])
            except (OSError, RuntimeError, ValueError) as exc:
                print(f"{d} 补取中断，下次从此日继续。{exc}", flush=True)
                break
            batch -= 1
        available.append(d)
    return tuple(reversed(available))


def warm(quotes, days, sectors):
    """补齐已发布交易日。附加来源失败不撤销已入库日线。"""
    day = days[-1]
    known = quotes.store.snapshots("bars", days[0], day)
    print(f"检查已发布日线 {days[0]} 至 {day}，共 {len(days)} 日，"
          f"DuckDB 缺 {sum(d not in known for d in days)} 日", flush=True)
    # 按日事务落库。先复用已有整日快照和原始文件，再向数据源请求缺口。
    prepare(quotes, days)
    # 在耗时的行业分类查询前，将已提交日线写入主库。
    quotes.store.db.execute("CHECKPOINT")
    print(f"已校验全市场日线 {len(days)} 日", flush=True)
    # 附加来源可单独缺报，不能因为它们暂不可用而丢掉已补齐的日线。
    extras = [("简称", lambda: quotes.market_names(day)),
              ("分单资金", lambda: flow(days, False))]
    if sectors:
        extras.append(("行业", lambda: industry_history(quotes, sectors)))
    for code in ("399001", "399006"):
        extras.append((code, lambda c=code: shenzhen(quotes, "sz." + c, day)))
    for name, fetch in extras:
        try:
            fetch()
        except (OSError, RuntimeError, ValueError, KeyError, TypeError) as exc:
            print(f"{name} 缓存暂未补齐，将沿用快照。{exc}", flush=True)


def ensure_prices(quotes, days):
    """按实际展示日期补齐整日行情，供独立行情视图复用。"""
    dates = tuple(map(date.fromisoformat, days))
    quotes.prepare_market(dates)
    quotes.market_names(dates[-1])
