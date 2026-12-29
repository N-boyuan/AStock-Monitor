"""普通沪深 A 股的日线限价估算，用于形态识别和保守的开盘过滤。"""
from datetime import date
from decimal import Decimal, ROUND_HALF_UP

from src.contracts import StockDay


def limits(b: StockDay) -> tuple[Decimal, Decimal]:
    """返回估算下限和上限。不覆盖上市初期、重上市等特殊交易制度。"""
    wide = b.code.startswith("sh.68") or (
        b.code.startswith("sz.30") and b.day >= date(2020, 8, 24))
    rate = Decimal("0.20" if wide else "0.10")
    tick = Decimal("0.01")
    delta = max(tick, b.preclose * rate)
    return ((b.preclose - delta).quantize(tick, rounding=ROUND_HALF_UP),
            (b.preclose + delta).quantize(tick, rounding=ROUND_HALF_UP))


def sealed(b: StockDay) -> bool:
    return b.close_raw == limits(b)[1]
