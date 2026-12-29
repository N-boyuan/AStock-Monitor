"""最小共享契约。不可变记录避免脚本无意改写输入。单标的回放不含公司行为。"""
from dataclasses import dataclass
from datetime import date
from decimal import Decimal
from typing import Literal, Protocol


@dataclass(frozen=True)
class Row:
    """一只可比较股票的一日记录。日期由外层查询统一指定，金额以人民币元计。"""

    code: str
    change_pct: Decimal  # 1.5 表示上涨 1.5%
    volume_shares: int
    amount_cny: Decimal | None


@dataclass(frozen=True)
class Daily:
    """单标的原始开收盘价，单位为元。无复权，调用者必须按交易日升序提供。"""

    day: date
    open_raw: Decimal
    close_raw: Decimal


@dataclass(frozen=True)
class StockDay(Daily):
    """沪深个股不复权日线。成交量单位股，成交额单位元，涨幅和换手率用百分数。"""

    code: str
    high: Decimal
    low: Decimal
    preclose: Decimal
    volume: int
    trading: bool
    st: bool
    amount_cny: Decimal | None = None
    change_pct: Decimal | None = None
    turnover_pct: Decimal | None = None
    pe_ttm: Decimal | None = None
    pb_mrq: Decimal | None = None
    ps_ttm: Decimal | None = None
    pcf_ncf_ttm: Decimal | None = None


@dataclass(frozen=True)
class Context:
    """当天盘后快照。closes 含今日收盘，held 是实际股数，未成交的意图不计入。"""

    day: date
    closes: tuple[Decimal, ...]
    held: int


@dataclass(frozen=True)
class Decision:
    """target 按比例调仓，0 清仓。hold 不动，skip 因证据不足跳过，后两者权重为空。"""

    action: Literal["hold", "target", "skip"]
    weight: Decimal | None
    reason: str

    def __post_init__(self):
        if self.action not in ("hold", "target", "skip") or not self.reason:
            raise ValueError("INVALID_DECISION")
        if self.action == "target":
            if not isinstance(self.weight, Decimal) or not self.weight.is_finite() or not 0 <= self.weight <= 1:
                raise ValueError("INVALID_WEIGHT")
        elif self.weight is not None:
            raise ValueError("UNEXPECTED_WEIGHT")


class Policy(Protocol):
    """任何符合此签名的普通函数都可传给引擎，不需要继承或注册。"""

    def __call__(self, ctx: Context) -> Decision: ...
