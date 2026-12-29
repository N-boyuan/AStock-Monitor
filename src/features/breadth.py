"""纯函数。调用者传入已确定范围、日期、单位的横截面。"""
from statistics import median
from src.contracts import Row


def trin(up_count, down_count, up_total, down_total) -> float | None:
    """股数与金额共用同一公式。保留调用方的数值类型，最后才转成展示用浮点数。"""
    if not (up_count and down_count and up_total and down_total):
        return None
    return float(up_count * down_total / (down_count * up_total))


def breadth(rows: tuple[Row, ...]) -> dict:
    """上涨占比含平盘，TRIN 只比涨跌两组。结果中的 None 表示该项不可计算。"""
    up = [r for r in rows if r.change_pct > 0]
    down = [r for r in rows if r.change_pct < 0]

    def ratio(field: str) -> float | None:
        # (上涨家数 / 下跌家数) ÷ (上涨组总量 / 下跌组总量)。
        # 按股数计算为经典版；按人民币成交额计算为派生版，不能互换。
        if not up or not down or any(getattr(r, field) is None for r in up + down):
            return None
        a = sum(getattr(r, field) for r in up)
        b = sum(getattr(r, field) for r in down)
        return trin(len(up), len(down), a, b)

    return dict(n=len(rows), up=len(up), down=len(down), flat=len(rows)-len(up)-len(down),
                up_pct=100*len(up)/len(rows) if rows else None,
                trin_volume=ratio("volume_shares"), trin_amount=ratio("amount_cny"))


def report_breadth(rows):
    """对含估值和成交额的日报明细计算扩展广度，保留既有报表字段。"""
    ups = [r for r in rows if r["change_pct"] > 0]
    downs = [r for r in rows if r["change_pct"] < 0]
    uv = sum(r["volume"] for r in ups)
    dv = sum(r["volume"] for r in downs)
    pe = [r["pe_ttm"] for r in rows if (r["pe_ttm"] or 0) > 0]
    amounts = [r["amount"] for r in rows if r["amount"] is not None]
    # directional 指标排除平盘；下文的 *_all_pct 口径包含平盘。
    def share(up, down):
        return 100 * up / (up + down) if up + down else None

    count_share = share(len(ups), len(downs))
    vol_share = share(uv, dv)
    flow = dict(directional_up_pct=count_share, up_volume_pct=vol_share,
                volume_gap_pp=vol_share-count_share if vol_share is not None and count_share is not None else None,
                up_amount=None, down_amount=None, up_amount_pct=None, amount_gap_pp=None, trin_amount=None)
    if all(r["amount"] is not None and r["amount"] >= 0 for r in ups + downs):
        ua = sum(r["amount"] for r in ups)
        da = sum(r["amount"] for r in downs)
        amount_share = share(ua, da)
        flow.update(up_amount=ua, down_amount=da, up_amount_pct=amount_share,
                    amount_gap_pp=amount_share-count_share if amount_share is not None and count_share is not None else None,
                    trin_amount=trin(len(ups), len(downs), ua, da))
    total = sum(amounts) if len(amounts) == len(rows) and all(v >= 0 for v in amounts) else None
    breadth_pct = 100 * len(ups) / len(rows) if rows else None
    amount_pct = 100 * flow["up_amount"] / total if total else None
    return dict(**flow, n=len(rows), up=len(ups), down=len(downs), flat=len(rows)-len(ups)-len(downs),
                up_volume=uv, down_volume=dv, trin=trin(len(ups), len(downs), uv, dv),
                up_pct=breadth_pct, up_amount_all_pct=amount_pct,
                amount_gap_all_pp=amount_pct-breadth_pct if amount_pct is not None else None,
                median_pct=median(r["change_pct"] for r in rows) if rows else None,
                amount=total,
                positive_pe_median=median(pe) if pe else None)
