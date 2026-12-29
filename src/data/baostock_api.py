"""BaoStock 的在线调用。离线读文件时不会加载 SDK、登录或补抓数据。"""
import socket
from contextlib import contextmanager
from datetime import date, timedelta
from pathlib import Path

from .storage import cache, market_data, read
from src.values import number


class _CheckedSocket:
    """BaoStock 0.9.3 等待报文结束标记时遇到 EOF 会空转，断开时应结束本次查询。"""

    def __init__(self, sock):
        self.sock = sock

    def __getattr__(self, name):
        return getattr(self.sock, name)

    def recv(self, *args):
        block = self.sock.recv(*args)
        if not block:
            raise ConnectionError("BaoStock 连接已关闭")
        return block


@contextmanager
def session():
    """登录失败不进入采集流程；无论查询是否抛错，都恢复原网络超时设置。"""
    try:
        import baostock as bs
    except ImportError as exc:
        raise RuntimeError("请在项目根目录运行 python -m pip install -r requirements.txt") from exc
    previous = socket.getdefaulttimeout()
    try:
        socket.setdefaulttimeout(90)
        if bs.login().error_code != "0":
            raise RuntimeError("BaoStock 登录失败")
        try:
            from baostock.common import context
            if getattr(context, "default_socket", None) is not None:
                context.default_socket = _CheckedSocket(context.default_socket)
            yield bs
        finally:
            bs.logout()
    finally:
        socket.setdefaulttimeout(previous)


def query(result):
    """把 SDK 游标转换为字典列表，并检查翻页后的错误码。"""
    if isinstance(result, list):
        return result
    rows = []
    while result.error_code == "0" and result.next():
        rows.append(dict(zip(result.fields, result.get_row_data(), strict=True)))
    if result.error_code != "0":
        raise RuntimeError(result.error_msg)
    return rows


def trading_days(bs, end: date) -> list[str]:
    """按截至日选择真实交易日。周末和节假日可以向前找，行情缺失不可回退。"""
    rows = query(bs.query_trade_dates(str(end - timedelta(days=30)), str(end)))
    days = sorted({r["calendar_date"] for r in rows
                   if r["is_trading_day"] == "1" and r["calendar_date"] <= end.isoformat()})
    if not days:
        raise ValueError(f"{end} 及此前 30 个自然日内没有可用交易日")
    return days


def history(bs, code: str, day: str):
    """前复权日线仅供价格趋势分析，不作为原价成交依据。"""
    start = str(date.fromisoformat(day) - timedelta(days=380))
    return query(bs.query_history_k_data_plus(
        code, "date,code,close,pctChg,volume,tradestatus", start, day, frequency="d", adjustflag="2"))


def capture_market(root: Path, end: date, indices, *, refresh=False, with_turnover=False) -> str:
    """抓取市场日报所需日线、名单、行业、指数成分和历史价格，返回实际交易日。"""
    with session() as bs:
        days = trading_days(bs, end)
        day = days[-1]
        data = market_data(root)
        folder = data / day
        for d in (days[-6:] if with_turnover else [day]):
            cache(data / d, "bars", lambda d=d: query(bs.query_daily_history_k_AStock(d)), refresh)
        cache(folder, "universe", lambda: query(bs.query_all_stock(day=day)), refresh)
        cache(folder, "industry", lambda: query(bs.query_stock_industry(date=day)), refresh)
        cache(folder, "hs300", lambda: query(bs.query_hs300_stocks(date=day)), refresh)
        cache(folder, "zz500", lambda: query(bs.query_zz500_stocks(date=day)), refresh)
        for code in indices:
            cache(folder, "history_" + code, lambda code=code: history(bs, code, day), refresh)
        return day


def filings(bs, code, end, count):
    """倒推指定数量的自然季度，过滤截至日尚未公开的报表。"""
    quarter = end.year * 4 + (end.month - 1) // 3
    rows = []
    for seq in range(quarter, quarter - count, -1):
        year, q = divmod(seq, 4)
        for category, api in (("profit", bs.query_profit_data), ("balance", bs.query_balance_data),
                              ("cashflow", bs.query_cash_flow_data), ("growth", bs.query_growth_data)):
            for r in query(api(code, year, q + 1)):
                if r["pubDate"] and r["pubDate"] <= end.isoformat():
                    rows.append(dict(category=category, **r))
    return rows


def snapshot(bs, code, day):
    """估值快照用不复权价格。停牌时返回空列表，财报仍可单独查看。"""
    info = query(bs.query_stock_basic(code=code))
    fields = "date,close,pctChg,volume,amount,turn,peTTM,pbMRQ,psTTM,isST,tradestatus"
    bars = query(bs.query_history_k_data_plus(code, fields, day, day, adjustflag="3"))
    classes = query(bs.query_stock_industry(code=code, date=day))
    if not bars or bars[0]["tradestatus"] != "1":
        return []
    r = bars[0]
    return [dict(code=code,name=info[0]["code_name"] if info else code,
                 industry=classes[0]["industry"] if classes else None, st=r["isST"],
                 **{out:number(r[src]) for out,src in (("close","close"),("change_pct","pctChg"),
                    ("volume","volume"),("amount","amount"),("turn_pct","turn"),("pe_ttm","peTTM"),
                    ("pb_mrq","pbMRQ"),("ps_ttm","psTTM"))})]


def capture_quotes(root: Path, end: date, codes, *, refresh=False) -> date:
    """只采集收盘估值，复用基本面快照，避免为报价拉取多季度报表和历史日线。"""
    with session() as bs:
        day = trading_days(bs, end)[-1]
        for code in codes:
            cache(root / "data" / day, "snapshot_" + code,
                  lambda c=code: snapshot(bs, c, day), refresh, required=False)
    return date.fromisoformat(day)


def capture_fundamentals(root: Path, end: date, codes, quarters: int, *, refresh=False) -> date:
    """对同一批股票只登录一次，缓存键包含窗口，避免不同季度数互相覆盖。"""
    with session() as bs:
        day = trading_days(bs, end)[-1]
        actual = date.fromisoformat(day)
        folder = root / "data" / day
        for code in codes:
            cache(folder, f"statements_{quarters}_{code}",
                  lambda c=code: filings(bs, c, actual, quarters), refresh, required=False)
            cache(folder, "snapshot_" + code, lambda c=code: snapshot(bs, c, day),
                  refresh, required=False)
            cache(folder, "history_" + code, lambda c=code: history(bs, c, day),
                  refresh, required=False)
        return actual

def index_sessions(root, day, code="sh.000300", *, offline=False):
    """读取指数交易日，独立运行资金分析时也能按需重建日期窗口。"""
    folder = market_data(root) / day
    key = "history_" + code
    if not (folder / f"{key}.json.gz").is_file() and not offline:
        with session() as bs:
            cache(folder, key, lambda: history(bs, code, day), False)
    days = sorted({r["date"] for r in read(folder, key) if r["date"] <= day})
    if not days or days[-1] != day:
        raise ValueError("缺少报告交易日的指数日线")
    return days
