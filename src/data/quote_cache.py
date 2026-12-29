"""回测专用 DuckDB 缓存。数据按日事务提交，单股历史绝不标记为完整市场快照。"""
from contextlib import contextmanager
import json
from pathlib import Path

import duckdb

from src.contracts import StockDay
from .base import A_SHARE

# 只用固定的字段映射生成 SQL。from_json 一次转换一批数据，空的可选数值存 NULL。
BAR_TYPES = {
    "date": "DATE", "open": "DECIMAL(18,6)", "close": "DECIMAL(18,6)", "code": "VARCHAR",
    "high": "DECIMAL(18,6)", "low": "DECIMAL(18,6)", "preclose": "DECIMAL(18,6)",
    "volume": "BIGINT", "tradestatus": "BOOLEAN", "isST": "BOOLEAN",
    "amount": "DECIMAL(24,6)", **dict.fromkeys(
        ("pctChg", "turn", "peTTM", "pbMRQ", "psTTM", "pcfNcfTTM"), "DECIMAL(24,8)"),
}
BAR_COLUMNS = ", ".join(f'"{k}" {v}' for k, v in BAR_TYPES.items())
JSON_ROWS = "SELECT unnest(from_json(?, ?), recursive := true)"


class QuoteCache:
    def __init__(self, stack, path: Path):
        path.parent.mkdir(parents=True, exist_ok=True)
        self.db = stack.enter_context(duckdb.connect(str(path)))
        self.db.execute(f"""
            CREATE TABLE IF NOT EXISTS daily_bars (
                {BAR_COLUMNS}, PRIMARY KEY (date, code),
                CHECK (open > 0 AND close > 0 AND low > 0 AND low <= least(open,close)
                    AND high >= greatest(open,close) AND volume >= 0 AND preclose >= 0));
            CREATE TABLE IF NOT EXISTS trade_calendar (day DATE PRIMARY KEY, trading BOOLEAN NOT NULL);
            CREATE TABLE IF NOT EXISTS stock_names (
                day DATE, code VARCHAR, name VARCHAR, trading BOOLEAN, PRIMARY KEY(day, code));
            CREATE TABLE IF NOT EXISTS snapshots (
                day DATE, kind VARCHAR, records INTEGER, file_mtime BIGINT, PRIMARY KEY(day,kind));
        """)

    @contextmanager
    def transaction(self):
        self.db.begin()
        try:
            yield
            self.db.commit()
        except BaseException:
            self.db.rollback()
            raise

    def calendar(self, first, last):
        return self.db.execute("SELECT day,trading FROM trade_calendar WHERE day BETWEEN ? AND ? ORDER BY day",
                               [first,last]).fetchall()

    def save_calendar(self, rows):
        self.db.execute("INSERT OR REPLACE INTO trade_calendar " + JSON_ROWS,
                        [json.dumps(rows), '[{"calendar_date":"DATE","is_trading_day":"BOOLEAN"}]'])

    def snapshots(self, kind, first, last):
        return dict(self.db.execute(
            "SELECT day,file_mtime FROM snapshots WHERE kind=? AND day BETWEEN ? AND ?",
            [kind,first,last]).fetchall())

    def save(self, rows, *, day=None, code=None, kind="bars", mtime=0):
        """day 代表全市场快照，code 代表单股补缺。两者共享日线，整日快照优先。"""
        if (day is None) == (code is None):
            raise ValueError("请指定交易日或股票代码之一")
        seen = set()
        payload = []
        for r in rows:
            if not A_SHARE.fullmatch(r["code"]):
                continue
            key = (r.get("date"),r["code"])
            if key in seen or (code and r["code"] != code):
                raise ValueError(f"行情重复或代码不匹配 {key}")
            seen.add(key)
            if kind == "bars":
                if ((day and r["date"] != str(day)) or r["adjustflag"] != "3"
                        or r["tradestatus"] not in ("0","1") or r["isST"] not in ("0","1")):
                    raise ValueError(f"日期、复权或状态错误 {key}")
                payload.append(r)
            else:
                if r["tradeStatus"] not in ("0","1"):
                    raise ValueError(f"股票状态错误 {key}")
                payload.append(r)
        if not payload:
            raise ValueError(f"{day or code} {kind} 无数据，检查交易日、股票代码或稍后重试")
        with self.transaction():
            if kind == "bars":
                self.db.execute("CREATE OR REPLACE TEMP TABLE incoming AS " + JSON_ROWS,
                                [json.dumps(payload), json.dumps([BAR_TYPES])])
                bad = self.db.execute("""
                    SELECT code FROM incoming WHERE date IS NULL OR close IS NULL OR
                        (tradestatus AND (open IS NULL OR low IS NULL OR high IS NULL))
                    LIMIT 1""").fetchone()
                if bad:
                    raise ValueError(f"原价缺失 {day} {bad[0]}")
                if day:
                    self.db.execute("DELETE FROM daily_bars WHERE date=?", [day])
                # 停牌只保留估值，交易状态仍为 false。前收缺失不能用于产生新订单。
                self.db.execute("""
                    INSERT INTO daily_bars
                    SELECT * REPLACE (IF(tradestatus,open,close) AS open,
                        IF(tradestatus,high,close) AS high, IF(tradestatus,low,close) AS low,
                        coalesce(volume,0) AS volume, coalesce(preclose,0) AS preclose)
                    FROM incoming
                    WHERE date NOT IN (SELECT day FROM snapshots WHERE kind='bars') OR ?
                    ON CONFLICT DO NOTHING""", [day is not None])
                self.db.execute("DROP TABLE incoming")
            else:
                self.db.execute("DELETE FROM stock_names WHERE day=?", [day])
                self.db.execute("INSERT INTO stock_names SELECT ?,* FROM (" + JSON_ROWS + ")",
                                [day,json.dumps(payload, ensure_ascii=False),
                                 '[{"code":"VARCHAR","code_name":"VARCHAR","tradeStatus":"BOOLEAN"}]'])
            if day:
                self.db.execute("INSERT OR REPLACE INTO snapshots VALUES (?,?,?,?)",
                                [day,kind,len(payload),mtime])

    def names(self, end):
        return dict(self.db.execute("""
            SELECT code,arg_max(name, day) FROM stock_names WHERE day<=? GROUP BY code""",
            [end]).fetchall())

    def check_market(self, dates):
        """防止单股缓存混入市场横截面。有当日名单时，额外核验股票池和停牌状态。"""
        snapshots = self.db.execute("""
            SELECT s.day, s.records, count(b.code)
            FROM snapshots s LEFT JOIN daily_bars b ON b.date=s.day
            WHERE s.kind='bars' AND s.day BETWEEN ? AND ? GROUP BY s.day,s.records
        """, [dates[0], dates[-1]]).fetchall()
        if {day for day,n,actual in snapshots if n == actual} != set(dates):
            raise ValueError("全市场缓存日期或记录数与快照不一致")
        mismatch = self.db.execute("""
            SELECT s.day,s.code FROM stock_names s
            LEFT JOIN daily_bars b ON s.day=b.date AND s.code=b.code
            WHERE s.day BETWEEN ? AND ? AND (b.code IS NULL OR b.tradestatus<>s.trading)
            LIMIT 1""", [dates[0],dates[-1]]).fetchone()
        if mismatch:
            raise ValueError(f"{mismatch[0]} 股票池与行情不一致 {mismatch[1]}")

    def histories(self, dates, code=None):
        """以股票为单位流式返回，避免把多年全市场日线全部实例化成 Python 对象。"""
        params = [dates[0], dates[-1]]
        where = "date BETWEEN ? AND ?"
        if code:
            where += " AND code=?"
            params.append(code)
        else:
            where += " AND date IN (SELECT day FROM snapshots WHERE kind='bars')"
        offsets = {d:i for i,d in enumerate(dates)}
        cur = self.db.execute(f"SELECT * FROM daily_bars WHERE {where} ORDER BY code,date", params)
        current, bars = None, None
        while batch := cur.fetchmany(4096):
            for row in batch:
                if row[0] not in offsets:
                    raise ValueError(f"行情不在交易日历中 {row[0]}")
                if current != row[3]:
                    if current is not None:
                        yield current, tuple(bars)
                    current, bars = row[3], [None]*len(dates)
                bars[offsets[row[0]]] = StockDay(*row)
        if current is not None:
            yield current, tuple(bars)
