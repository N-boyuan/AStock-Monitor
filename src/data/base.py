"""两个离线来源共用的契约与校验。上层只依赖 Backend。"""
from abc import ABC, abstractmethod
import re
from datetime import date
from src.contracts import Row


# 快照、个股命令和回测使用相同的沪深 A 股代码范围。
A_SHARE = re.compile(r"(sh\.(60|68[89])\d+|sz\.(00|30)\d+)\Z")


def normalize_code(value: str) -> str:
    """沪深六位数字或带市场前缀的代码，统一成 BaoStock 格式。"""
    code = value.lower()
    if len(code) == 6 and code.isascii() and code.isdigit():
        code = ("sh." if code.startswith("6") else "sz.") + code
    if len(code) != 9 or not code[3:].isascii() or not A_SHARE.fullmatch(code):
        raise ValueError(f"无效沪深代码 {value}，示例 600519、sz.300750")
    return code


class Backend(ABC):
    @abstractmethod
    def cross_section(self, day: date) -> tuple[Row, ...]:
        """返回当日已筛选、去重的可比股票。失败时抛异常。"""


def validate(rows: tuple[Row, ...]) -> tuple[Row, ...]:
    """同一天一只股票只有一行。缺金额仍能算股数版 TRIN，负金额则是错误。"""
    if not rows or len({r.code for r in rows}) != len(rows):
        raise ValueError("EMPTY_OR_DUPLICATE")
    for r in rows:
        if not r.code or not r.change_pct.is_finite() or r.volume_shares <= 0:
            raise ValueError(f"BAD_QUOTE: {r.code}")
        if r.amount_cny is not None and (not r.amount_cny.is_finite() or r.amount_cny < 0):
            raise ValueError(f"BAD_AMOUNT: {r.code}")
    return rows
