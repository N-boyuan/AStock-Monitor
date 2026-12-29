"""中证指数日频估值。按指定日期区间读取，不依赖网站或第三方库。"""
from __future__ import annotations

import json
import math
import time
from datetime import date, datetime, timedelta
from typing import NamedTuple
from urllib.parse import urlencode
from urllib.request import Request, urlopen


ENDPOINT = "https://www.csindex.com.cn/csindex-home/perf/index-perf"


class IndexValuation(NamedTuple):
    day: date
    pe_ttm: float | None  # 指数滚动市盈率，单位为倍
    close: float   # 指数收盘点位


def _fetch(code: str, start: date, end: date) -> list[dict]:
    query = urlencode(dict(indexCode=code, startDate=start.strftime("%Y%m%d"),
                           endDate=end.strftime("%Y%m%d")))
    request = Request(f"{ENDPOINT}?{query}", headers={"Accept": "application/json"})
    for attempt in range(3):
        try:
            with urlopen(request, timeout=30) as response:
                rows = json.load(response)["data"]
            if not isinstance(rows, list) or not rows:
                raise ValueError(f"{code} 无有效行情")
            return rows
        except (OSError, ValueError, KeyError, TypeError):
            if attempt == 2:
                raise
            time.sleep(2 ** (attempt + 1))


def valuation_history(code: str, start: date, end: date, *, allow_missing_pe=False) -> list[IndexValuation]:
    """返回闭区间内按日期升序的指数估值。代码保留前导零，休市日不补值。"""
    if start > end:
        raise ValueError("起始日期不能晚于结束日期")
    # 查询起点若遇休市，接口可能将首条行情标为查询起日。向前多取后裁掉边界。
    points = {}
    for row in _fetch(code, start - timedelta(days=27), end):
        day = datetime.strptime(str(row["tradeDate"]), "%Y%m%d").date()
        if day < start:
            continue
        # 部分指数在端午休市日多出一条零成交占位记录（上证公告〔2018〕21号）。
        if day == date(2018, 6, 18) and row.get("tradingVol") == row.get("tradingValue") == 0:
            continue
        # 中证该端点以 peg 表示滚动市盈率，与个股的 PEG 增长估值指标无关。
        pe = None if row["peg"] is None else float(row["peg"])
        close = float(row["close"])
        if (row["indexCode"] != code or day > end or day.weekday() >= 5 or day in points
                or not (math.isfinite(close) and close > 0)
                or (pe is None and not allow_missing_pe)
                or (pe is not None and not (math.isfinite(pe) and pe > 0))):
            raise ValueError(f"{code} {day} 日线校验失败")
        points[day] = IndexValuation(day, pe, close)
    return [points[day] for day in sorted(points)]
