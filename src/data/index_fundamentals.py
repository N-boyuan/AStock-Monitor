"""指数市净率和净资产收益率。每行依次为日期、市净率（倍）、收益率（%）、估算用的滚动市盈率。"""
import json
import math
import time
from datetime import datetime
from urllib.request import Request, urlopen

from .storage import CN


FUND_CODES = {"000300", "000016", "000905", "000852", "000688", "000922"}
DAILY_CODES = {"000001": "000001.SH", "000985": "000985.CSI", "932000": "932000.CSI"}


def _read(url):
    request = Request(url, headers={"Accept": "application/json", "User-Agent": "Mozilla/5.0"})
    for attempt in range(2):
        try:
            with urlopen(request, timeout=15) as response:
                return json.load(response)
        except (OSError, ValueError):
            if attempt:
                raise
            time.sleep(1)


def _fund_history(code, sessions):
    """雪球基金全部历史以周度采样为主。按北京时间取交集，剔除非交易日。"""
    def values(field):
        url = f"https://danjuanfunds.com/djapi/index_eva/{field}_history/SH{code}?day=all"
        rows = _read(url)["data"][f"index_eva_{field}_growths"]
        result = {}
        for row in rows:
            day = datetime.fromtimestamp(row["ts"]/1000, CN).date().isoformat()
            if day in sessions and row[field] is not None:
                result[day] = float(row[field])
        return result

    pb, roe = values("pb"), values("roe")
    return [[d, pb[d], round(100*roe[d], 6), None] for d in sorted(pb.keys() & roe.keys())]


def _daily_history(code, sessions):
    """两项估值必须来自同一行。不同平台的成分股权重、亏损股处理可能不同。"""
    symbol = DAILY_CODES[code]
    data = _read(f"https://www.haiguitouzi.com/pages/api/index_dailybasic.php?ts_code={symbol}")
    if data["index"]["ts_code"] != symbol:
        raise ValueError(f"{code} 估值代码不匹配")
    rows = []
    for quote in data["history"]:
        day = quote["trade_date"]
        if day not in sessions or quote.get("pb") is None or quote.get("pe_ttm") is None:
            continue
        pb, pe = float(quote["pb"]), float(quote["pe_ttm"])
        if pe and math.isfinite(pe):
            rows.append([day, pb, round(100*pb/pe, 6), pe])
    return rows


def history(code, sessions, previous=None):
    """保留以前已核验的交易日，短历史接口随每日更新逐步积累。"""
    direct = code in FUND_CODES
    provider = "danjuan" if direct else "haigui"
    rows = (_fund_history if direct else _daily_history)(code, sessions)
    if not rows or len(set(r[0] for r in rows)) != len(rows):
        raise ValueError(f"{code} 估值为空或交易日重复")
    merged = {}
    if previous and previous["provider"] == provider:
        merged = {r[0]: r for r in previous["rows"] if r[0] in sessions}
    for row in rows:
        day, pb, roe, _ = row
        if not (math.isfinite(pb) and pb > 0 and math.isfinite(roe)):
            raise ValueError(f"{code} {day} 估值异常")
        merged[day] = row
    return dict(provider=provider, rows=[merged[d] for d in sorted(merged)])
