"""统一处理可选数值。空串和非有限数字归为缺失，避免用零代替未知值。"""
from math import isfinite


def number(value):
    try:
        n = float(value)
        return n if isfinite(n) else None
    except (ValueError, TypeError):
        return None
