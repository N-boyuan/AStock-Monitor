"""调用项目数据层更新指数、市场与行业快照。依赖见根目录 requirements.txt。"""
from __future__ import annotations

import argparse
import json
import os
import sys
import tempfile
import traceback
from contextlib import ExitStack, redirect_stdout
from datetime import date, datetime, timedelta
from pathlib import Path

# 支持从网站目录直接运行、Windows 计划任务和项目根目录的模块调用。
if not __package__:
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from src.data import csindex, index_fundamentals
from src.data.storage import CN, WORKSPACE, atomic
from src.data.market_panel import continuous_days

TARGET = Path(__file__).resolve().with_name("data.js")
PREFIX = "window.PE_DATA="
INDICES = {"000001": "上证指数", "000300": "沪深300", "000985": "中证全指",
           "000016": "上证50", "000905": "中证500", "000852": "中证1000",
           "000688": "科创50", "000922": "中证红利", "932000": "中证2000"}
PANEL = TARGET.with_name("market.js")
PANEL_PREFIX = "window.MARKET_DATA="
BOARDS = TARGET.with_name("boards.js")
BOARD_PREFIX = "window.BOARD_DATA="


def refresh_boards(series, rebuild=False):
    """单独刷新发布方板块指数。仅传递日期，不依赖本地全市场个股缓存。"""
    from src.data.board_indices import refresh
    days = [row[0] for row in series["000001"][-146:]]
    old = snapshot(BOARDS, BOARD_PREFIX) if BOARDS.exists() else {}
    if old.get("asOf","") > days[-1]:
        raise ValueError("拒绝回退板块指数日期")
    groups = old.get("groups",{})
    if not rebuild and len(groups)==4 and all(group["days"][-1]==days[-1] for group in groups.values()):
        return
    updated = refresh(days,groups)
    if updated:
        write_js(BOARDS, BOARD_PREFIX, dict(old, asOf=max(g["days"][-1] for g in updated.values()),groups=updated))


def refresh_stock_views(offline=False):
    from website.stock_views import build, split, stock_names
    panel = snapshot(PANEL, PANEL_PREFIX)
    boards = snapshot(BOARDS, BOARD_PREFIX)
    prior = boards.get("book", {})
    panel["names"] = stock_names(panel, prior)
    prior.pop("names", None)
    boards["book"] = build(panel, boards["groups"], prior, offline=offline)
    write_js(PANEL, PANEL_PREFIX, panel)
    write_js(BOARDS, BOARD_PREFIX, boards)
    split(BOARDS.parent)


def years_ago(day, n):
    return day.replace(year=day.year - n, day=28 if (day.month, day.day) == (2, 29) else day.day)


def chart_rows(code, end):
    """以多只宽基的共同基日为起点。较晚发布的指数仅保留其真实历史。"""
    points = csindex.valuation_history(code, date(2004, 12, 31), end, allow_missing_pe=True)
    days = [p.day for p in points]
    # 早期估值发布不连续，保留空值。连续发布后仍严格检查缺报。
    first_pe = next((i for i, p in enumerate(points) if p.pe_ttm is not None), None)
    if first_pe is None or any(p.pe_ttm is None and p.day > date(2012, 9, 3) for p in points[first_pe:]):
        raise ValueError(f"{code} 缺失滚动市盈率，保留原快照")
    if (len(days) < 1150 or days[0] >= years_ago(days[-1], 5)
            or (end - days[-1]).days > 14
            or any((b - a).days > 14 for a, b in zip(days, days[1:]))):
        raise ValueError(f"{code} 行情滞后或不足五年，保留原快照")
    return [[p.day.isoformat(), p.pe_ttm, p.close] for p in points]


def refresh_fundamentals(series, previous):
    """各指数独立更新，接口暂不可用时仍能发布其他指数和行情。"""
    result = {}
    for code, name in INDICES.items():
        days = {p[0] for p in series[code]}
        try:
            item = index_fundamentals.history(code, days, previous.get(code))
        except (OSError, ValueError, KeyError, TypeError, OverflowError) as exc:
            print(f"{name} 市净率和净资产收益率暂未更新，沿用已有记录。{exc}", flush=True)
            if code not in previous:
                raise
            item = dict(previous[code], rows=[r for r in previous[code]["rows"] if r[0] in days])
            if not item["rows"]:
                raise
        result[code] = item
        print(f"{name} 估值 {len(item['rows'])} 条，最新 {item['rows'][-1][0]}", flush=True)
    return result


def save(series, target=TARGET, *, fundamentals=None):
    # 跨指数对齐，尚未全部发布时不混用不同截止日。
    dates = [p[0] for p in series["000001"]]
    if any([p[0] for p in series[code]] != dates[-len(series[code]):] for code in INDICES):
        raise ValueError("指数交易日不一致，请稍后重试")
    if target.exists():
        old = json.loads(target.read_text(encoding="utf-8").removeprefix(PREFIX).rstrip(";\n"))
        if old["asOf"] > dates[-1]:
            raise ValueError("拒绝用较旧行情覆盖已有快照")
        for code, rows in old["series"].items():
            current = {d: pe for d, pe, _ in series[code]}
            if any(d not in current or (pe is not None and current[d] is None) for d, pe, _ in rows):
                raise ValueError(f"{code} 本次缺少已记录的行情，保留原快照")
    payload = dict(asOf=dates[-1], series=series)
    if fundamentals is not None:
        payload["fundamentals"] = fundamentals
    write_js(target, PREFIX, payload)


def write_js(target, prefix, payload):
    content = prefix + json.dumps(payload, separators=(",", ":"), allow_nan=False) + ";\n"
    if target.exists() and content == target.read_text(encoding="utf-8"):
        print("行情未变化")
        return
    with tempfile.NamedTemporaryFile(dir=target.parent, mode="w", encoding="utf-8", delete=False) as f:
        path = Path(f.name)
        f.write(content)
    try:
        path.chmod(0o644)
        os.replace(path, target)
    finally:
        path.unlink(missing_ok=True)


def snapshot(path, prefix):
    return json.loads(path.read_text(encoding="utf-8").removeprefix(prefix).rstrip(";\n"))


def status_report(indices, panel, boards):
    """列出各来源的实际观测日。对照指数快照，不推测当日是否开市。"""
    from src.data.board_indices import LEVELS

    reference = indices["asOf"]
    lines = ["## 网站快照覆盖日期", "", f"对照日为指数快照末日 {reference}。各来源可能独立沿用旧数据。",
             "", "| 数据 | 观测频率 | 最新观测日 | 与对照日比较 |", "| --- | --- | --- | --- |"]

    def row(name, day, weekly=False):
        if not day:
            state = "缺少记录"
        elif weekly:
            state = "按来源采样"
        else:
            state = "同日" if day == reference else "较早" if day < reference else "较新"
        cadence = "以周为主" if weekly else "交易日"
        lines.append(f"| {name} | {cadence} | {day or '—'} | {state} |")

    row("九个指数收盘及滚动市盈率", reference)
    for code, label in (("399001", "深证成指"), ("399006", "创业板指")):
        rows = panel.get("sz", {}).get(code, [])
        row(label, rows[-1][0] if rows else None)
    row("市场广度、成交统计与短线情绪", panel["asOf"])
    row("分单资金", max(panel.get("flow", {}), default=None))
    row("证监会行业", panel.get("sectorDay"))
    for key, label in LEVELS.items():
        days = boards["groups"].get(key, {}).get("days", [])
        row("申万" + label, days[-1] if days else None)
    days = boards["groups"].get("concept", {}).get("days", [])
    row("概念样本", days[-1] if days else None)
    if boards.get("book"):
        row("个股日 K", boards["book"]["day"])
    for code, name in INDICES.items():
        rows = indices.get("fundamentals", {}).get(code, {}).get("rows", [])
        row(name + " 市净率与净资产收益率", rows[-1][0] if rows else None,
            weekly=code in index_fundamentals.FUND_CODES)
    if panel.get("warnings"):
        lines.extend(["", "市场面板提示　" + "、".join(panel["warnings"])])
    lines.extend(["", "产业链专题由人工维护。季报披露后复核公司数据，重大公告随时复核。"])
    if panel.get("rows"):
        lines.extend(["", "### 可回看区间", "", "| 指标 | 起点 | 末日 | 有效观测数 |", "| --- | --- | --- | --- |"])

        def coverage(label, days):
            if days:
                lines.append(f"| {label} | {days[0]} | {days[-1]} | {len(days)} |")
            else:
                lines.append(f"| {label} | — | — | 0 |")

        for key, label in (("up_pct", "上涨比例"), ("trin", "阿姆斯指标"), ("ma20", "MA20 以上占比"),
                           ("mco", "麦克莱伦震荡值"), ("ma250", "MA250 以上占比"),
                           ("amount", "市场成交额"), ("amount_ma20", "成交额 MA20"),
                           ("limit_up", "涨停家数"), ("temperature", "短线温度")):
            coverage(label, [r["day"] for r in panel["rows"] if r.get(key) is not None])
        coverage("分单资金", sorted(panel.get("flow", {})))
        for code, rows in indices.get("series", {}).items():
            coverage(INDICES[code] + " 收盘", [r[0] for r in rows])
            coverage(INDICES[code] + " 滚动市盈率", [r[0] for r in rows if r[1] is not None])
            samples = indices.get("fundamentals", {}).get(code, {}).get("rows", [])
            coverage(INDICES[code] + " 市净率与净资产收益率", [r[0] for r in samples])
        for code, label in (("399001", "深证成指"), ("399006", "创业板指")):
            coverage(label + " 收盘", [r[0] for r in panel.get("sz", {}).get(code, [])])
    return "\n".join(lines)


def market(series, *, offline=False, rebuild=False, batch=30):
    """市场截面与指数分开更新。主数据缺失保留旧面板，附加数据按实际日期展示。"""
    old = snapshot(PANEL, PANEL_PREFIX) if PANEL.exists() else {}
    day = date.fromisoformat(series["000001"][-1][0])
    if old.get("asOf", "") > str(day):
        raise ValueError("拒绝回退市场面板日期")
    from src.data.stock_days import Quotes
    from src.data import market_panel as source
    from src.features.market_history import market_history

    with ExitStack() as stack:
        quotes = Quotes(stack, offline=offline, progress=lambda msg: print(msg, flush=True))
        dates = [date.fromisoformat(row[0]) for row in series["000001"]]
        previous = old.get("rows", [])
        required = sum(str(d) >= previous[0]["day"] for d in dates) if previous else 0
        dates = continuous_days(quotes, dates, batch, required=max(146, required))
        if len(dates)<146 or (previous and str(dates[0])>previous[0]["day"]):
            print(f"仅有 {len(dates)} 个连续交易日，暂不覆盖已发布的市场面板。")
            return
        if (not rebuild and old.get("sectorDays") and old.get("industries")
                and all("history" in item for item in old["industries"])
                and old.get("asOf")==str(day) and not old.get("warnings")
                and len(dates)==len(previous)):
            print("市场面板已更新至", day)
            return
        print(f"核验并计算 {dates[0]} 至 {day}，共 {len(dates)} 个交易日", flush=True)
        # 旧面板覆盖期和最新交易日必须通过校验。更早的试补数据失败不影响当日发布。
        start = previous[0]["day"] if previous else str(dates[-146])
        split = next(i for i, d in enumerate(dates) if str(d) >= start)
        source.prepare(quotes, dates[split:])
        if split:
            try:
                source.prepare(quotes, dates[:split])
            except (OSError, RuntimeError, ValueError) as exc:
                print(f"较早的全市场记录未通过校验，暂沿用原起点。{exc}", flush=True)
                dates = dates[split:]
        warnings = []

        def optional(label, fn, default):
            try:
                return fn()
            except (OSError, RuntimeError, ValueError, KeyError, TypeError) as exc:
                print(f"{label} 更新失败，保留已有数据。{exc}")
                warnings.append(label)
                return default

        sector_start = (old.get("sectorDays") or [str(dates[-146])])[0]
        sector_dates = [d for d in dates if str(d) >= sector_start]
        classes = optional("行业", lambda:source.industry_history(quotes, sector_dates), None)
        names = optional("简称", lambda:quotes.market_names(day), old.get("names", {}))
        result = market_history(source.daily_batches(quotes, dates),
                                classes[day] if classes else {}, classifications=classes, previous=old)
        if [r["day"] for r in result["rows"]] != list(map(str,dates)):
            raise ValueError("市场交易日期不齐")
        result["asOf"] = str(day)
        result["sectorDay"] = str(day)
        if not classes:
            result["industries"] = old.get("industries", [])
            result["sectorDays"] = old.get("sectorDays", [])
            result["sectorDay"] = old.get("sectorDay")
        # 保留旧标的，避免退市、停牌或部分数据源暂缺时丢失历史简称。
        from website.stock_views import stock_names
        result["names"] = stock_names(old, {})
        result["names"].update({c[-6:]:names[c] for levels in result["ladder"].values()
                                for c in levels if c in names})
        result["sz"] = {}
        for code in ("399001","399006"):
            prior = old.get("sz", {}).get(code, [])

            def sz_history():
                rows = source.shenzhen(quotes, "sz."+code, day)
                if not rows:
                    raise ValueError(f"{code} 深市行情为空")
                # 云端缓存可能只覆盖最近数年，保留手动快照中更早的连续历史。
                rows = [r for r in prior if r[0] < rows[0][0]] + rows
                expected = [r[0] for r in series["000001"] if r[0] >= rows[0][0]]
                if [p[0] for p in rows] != expected:
                    raise ValueError(f"{code} 深市交易日不完整")
                return rows

            result["sz"][code] = optional(code, sz_history, prior)
        flow = optional("分单资金", lambda:source.flow(dates, offline), {})
        result["flow"] = {**old.get("flow",{}), **flow}
        if str(day) not in flow:
            warnings.append("分单行情未覆盖当日")
        result["warnings"] = warnings
        # 个股估值分布仍可供其他报告使用，网站只发布指数估值。
        for row in result["rows"]:
            for field in ("positive_pe_median","ps","pb","broken_pb","loss_pe",
                          "pe0","pe10","pe20","pe30","pe50","pe100"):
                row.pop(field, None)
        write_js(PANEL, PANEL_PREFIX, result)
        print(f"全市场 {dates[0]} 至 {day}，共 {len(dates)} 个交易日")


def warm_published_cache():
    """按已发布快照的实际日期补建云端行情缓存。同日快照不能代替数据库。"""
    from src.data import market_panel as source
    from src.data.stock_days import Quotes

    panel = snapshot(PANEL, PANEL_PREFIX)
    days = tuple(date.fromisoformat(row["day"]) for row in panel["rows"])
    if not days or list(days) != sorted(set(days)) or str(days[-1]) != panel["asOf"]:
        raise ValueError("已发布的市场日期异常，停止补缓存")
    day = days[-1]
    with ExitStack() as stack:
        quotes = Quotes(stack, progress=lambda msg: print(msg, flush=True))
        sectors = [date.fromisoformat(d) for d in panel.get("sectorDays", []) if str(days[0]) <= d <= str(day)]
        source.warm(quotes, days, sectors)


def main(args):
    now = datetime.now(CN)
    end = now.date() - timedelta(days=int(now.hour < 15))
    saved = WORKSPACE / "site-snapshot"
    # Actions 检出的是仓库中的初始数据。恢复已成功生成的较新快照，避免分批补数时倒退。
    if args.ci_cache:
        for path, prefix in [(TARGET,PREFIX), (PANEL,PANEL_PREFIX), (BOARDS,BOARD_PREFIX)]:
            cached = saved / path.name
            if not cached.exists():
                continue
            payload = snapshot(cached, prefix)
            # 兼容旧版 Actions 行情缓存，但不恢复缺少行业日线的旧版网站面板。
            if path == PANEL and not payload.get("sectorDays"):
                continue
            if payload["asOf"] > snapshot(path,prefix)["asOf"]:
                atomic(path, cached.read_bytes())
    if args.warm_cache:
        warm_published_cache()
        return
    if args.stocks_only:
        refresh_stock_views(args.offline)
        return
    if args.offline:
        series = snapshot(TARGET,PREFIX)["series"]
    else:
        series = {}
        for code, name in INDICES.items():
            rows = chart_rows(code, end)
            series[code] = rows
            print(f"{name}  {len(rows)} 条  最新 {rows[-1][0]}  PE-TTM {rows[-1][1]:.2f} 倍", flush=True)
        previous = snapshot(TARGET, PREFIX).get("fundamentals", {}) if TARGET.exists() else {}
        save(series, fundamentals=refresh_fundamentals(series, previous))
        refresh_boards(series, args.rebuild)
    market(series, offline=args.offline, rebuild=args.rebuild, batch=args.batch)
    refresh_stock_views(args.offline)
    if args.ci_cache:
        for path in (TARGET,PANEL,BOARDS):
            atomic(saved/path.name, path.read_bytes())


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="刷新指数和全市场指标")
    parser.add_argument("--status", action="store_true", help="只读三份快照，输出各来源覆盖日期，不联网更新")
    parser.add_argument("--warm-cache", action="store_true", help="只补齐已发布交易日的行情缓存，不改网页快照")
    parser.add_argument("--stocks-only", action="store_true", help="按需补齐日线并单独刷新板块名单及个股日 K")
    parser.add_argument("--offline", action="store_true", help="仅使用已保存指数及本地市场缓存")
    parser.add_argument("--rebuild", action="store_true", help="即使交易日未变也重算市场和行业")
    parser.add_argument("--batch", type=int, default=30, help="联网补取交易日预算，默认 30，必要覆盖区间优先补齐")
    parser.add_argument("--ci-cache", action="store_true", help="GitHub Actions 恢复和保存网页快照")
    parser.add_argument("--log", action="store_true", help="后台运行，写入最近一次执行日志")
    args = parser.parse_args()
    if args.status:
        print(status_report(snapshot(TARGET, PREFIX), snapshot(PANEL, PANEL_PREFIX), snapshot(BOARDS, BOARD_PREFIX)))
        raise SystemExit(0)
    if args.batch is not None and args.batch < 1:
        parser.error("--batch 必须为正整数")
    if args.log:
        with TARGET.with_name("update.log").open("w", encoding="utf-8") as log, redirect_stdout(log):
            print(datetime.now(CN).isoformat(timespec="seconds"))
            try:
                main(args)
            except Exception:
                traceback.print_exc(file=log)
                raise SystemExit(1)
    else:
        main(args)
