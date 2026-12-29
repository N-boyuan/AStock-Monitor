"""网站、回测和选股共享行情。先查 DuckDB，导入已有日报快照，联网模式只补缺失数据。"""
from contextlib import ExitStack
from datetime import date, timedelta
from pathlib import Path

from .baostock_api import query, session
from .quote_cache import QuoteCache, BAR_TYPES
from .storage import DB_DIR, MARKET, market_data, read

CACHE = DB_DIR  # 保留现有脚本导入的数据库目录接口。
FIELDS = ",".join([*BAR_TYPES, "adjustflag"])


class Quotes:
    """同一命令复用连接与登录状态。自定义根目录使用隔离的原始数据和数据库。"""

    def __init__(self, stack: ExitStack, root: Path = MARKET, offline=False, progress=None):
        self.root, self.stack, self.offline = root, stack, offline
        self.progress = progress
        self._bs = None
        self.folder = CACHE if root == MARKET else root / "cache"
        self.store = QuoteCache(stack, self.folder / "market.duckdb")

    def _legacy(self, name):
        """兼容尚未迁移的工作区，也支持从随库保存的旧文件重建。"""
        saved = self.folder / "legacy" / name
        return saved if saved.is_dir() else self.root / name

    @property
    def bs(self):
        if self.offline:
            raise ValueError("离线缓存不足，请先去掉 --offline 联网运行同一命令")
        if self._bs is None:
            self._bs = self.stack.enter_context(session())
        return self._bs

    def _year(self, first, last):
        expected = (last - first).days + 1
        known = self.store.calendar(first, last)
        if len(known) == expected:
            return [d for d, trading in known if trading]
        folder = self._legacy("calendar") / str(first.year)
        rows = read(folder, "days") if (folder / "days.json.gz").exists() else []
        if not rows or rows[-1]["calendar_date"] < str(last):
            if self.offline:
                raise ValueError(f"离线日历未覆盖至 {last}，请去掉 --offline 联网补齐")
            rows = query(self.bs.query_trade_dates(str(first), str(last)))
        if len(rows) < expected or any(r["is_trading_day"] not in ("0","1")
                or r["calendar_date"] != str(first + timedelta(days=i)) for i,r in enumerate(rows)):
            raise ValueError(f"{first.year} 交易日历缺行、错序或状态异常")
        self.store.save_calendar(rows)
        return [date.fromisoformat(r["calendar_date"]) for r in rows[:expected] if r["is_trading_day"]=="1"]

    def calendar(self, end: date, warmup: int, start=None, days=None):
        """返回含预热的交易日及收益起点索引。向前逐年找齐交易日。"""
        if start and (start > end or days is not None):
            raise ValueError("起始日期须不晚于结束日期，且不能同时指定 --days")
        days = 120 if days is None else days
        if days < 1 or warmup < 0:
            raise ValueError("交易日数必须为正")
        sessions = []
        for year in range(end.year, 1989, -1):
            sessions = self._year(date(year,1,1), min(end,date(year,12,31))) + sessions
            if start and start.year < year:
                continue
            n = sum(d >= start for d in sessions) if start else days
            if not n:
                raise ValueError("所选区间内没有交易日")
            if len(sessions) >= n + warmup:
                return tuple(sessions[-(n + warmup):]), warmup
        raise ValueError("交易日历不足，无法覆盖区间和预热期")

    def _sync(self, dates, kind, *, required):
        """共享原始文件有更新时重导。单股已缓存的行不能代替全市场日快照。"""
        known = self.store.snapshots(kind, dates[0], dates[-1])
        for day in dates:
            folder = market_data(self.root) / str(day)
            path = folder / f"{kind}.json.gz"
            if path.is_file():
                stamp = path.stat().st_mtime_ns
                if known.get(day) == stamp:
                    continue
                rows = read(folder, kind)
            elif day in known or not required:
                continue
            else:
                if self.offline:
                    raise ValueError(f"缺少 {day} 的 {kind} 全市场缓存，请先联网补齐")
                if self.progress:
                    self.progress(f"正在从 BaoStock 补取 {day} {kind}")
                stamp = 0
                rows = query(self.bs.query_daily_history_k_AStock(str(day)) if kind == "bars"
                             else self.bs.query_all_stock(day=str(day)))
            self.store.save(rows, day=day, kind=kind, mtime=stamp)

    def market_names(self, end, *, require_latest=True):
        """名称只用于展示。历史名称优先按截止日查询，不参与策略判断。"""
        days = sorted(date.fromisoformat(p.parent.name)
                      for p in market_data(self.root).glob("*/universe.json.gz") if p.parent.name <= str(end))
        if days:
            self._sync(days, "universe", required=False)
        if require_latest and not self.offline:
            self._sync([end], "universe", required=True)
        return self.store.names(end)

    def stock_names(self, codes, end):
        if not codes:
            return {}
        names = self.market_names(end, require_latest=False)
        if not self.offline and set(codes) - names.keys():
            self._sync([end], "universe", required=True)
            names = self.store.names(end)
        return {c:names[c] for c in codes if c in names}

    def prepare_market(self, dates):
        """按需补齐并校验整日快照，供回测和市场统计共用。"""
        self._sync(dates, "bars", required=True)
        self.store.check_market(dates)

    def prepare_universe(self, dates):
        """补齐指定日期的股票名单，供整段行情核验覆盖和停牌状态。"""
        self._sync(dates, "universe", required=True)

    def histories(self, dates):
        """逐日导入市场日线，按股票代码返回完整窗口，不用期末名单回填历史。"""
        self.prepare_market(dates)
        yield from self.store.histories(dates)

    def market(self, dates):
        """单日筛选兼容接口。保留目标日有记录的股票，包括停牌股。"""
        names = self.market_names(dates[-1])
        for code, bars in self.histories(dates):
            if bars[-1] is not None:
                yield code, names.get(code,"NA"), bars

    def single(self, dates, code):
        """单股历史优先复用本地市场日线。只在需要时补取个股，不能冒充全市场快照。"""
        self._sync(dates, "bars", required=False)
        def lookup():
            return next(self.store.histories(dates, code), (code, (None,)*len(dates)))[1]
        bars = lookup()
        if None not in bars:
            return bars
        full = self.store.snapshots("bars", dates[0], dates[-1])
        if all(b or d in full for d,b in zip(dates,bars)):
            return bars
        for path in sorted((self._legacy("history")/code).glob("*/from_*.json.gz")):
            if path.parent.name >= str(dates[0]) and path.name[5:15] <= str(dates[-1]):
                self.store.save(read(path.parent, path.name.removesuffix(".json.gz")), code=code)
        bars = lookup()
        if any(not b and d not in full for d,b in zip(dates,bars)):
            rows = query(self.bs.query_history_k_data_plus(
                code, FIELDS, str(dates[0]), str(dates[-1]), frequency="d", adjustflag="3"))
            self.store.save(rows, code=code)
            bars = lookup()
        return bars
