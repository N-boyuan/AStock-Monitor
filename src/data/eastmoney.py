"""东方财富分单资金流向、财报和机构盈利预测。"""
import gzip
import json
import shutil
import subprocess
from datetime import datetime
from http.client import RemoteDisconnected
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from .storage import CN, atomic
from src.values import number

URL = ("https://push2his.eastmoney.com/api/qt/stock/fflow/daykline/get?"
       "lmt=0&klt=101&secid=1.000001&secid2=0.399001&fields1=f1,f2,f3,f7&fields2=f51,f52,f53,f54,f55,f56")
FIELDS = ["main", "small", "medium", "large", "super_large"]


def _flow_response():
    """部分网络环境会在 urllib 接收响应前断开。此时用系统 curl 重试同一公开接口。"""
    referer = "https://data.eastmoney.com/zjlx/dpzjlx.html"
    headers = {"User-Agent": "Mozilla/5.0", "Referer": referer}
    try:
        with urlopen(Request(URL, headers=headers), timeout=20) as response:
            return json.load(response)
    except (RemoteDisconnected, ConnectionResetError):
        curl = shutil.which("curl")
        if not curl:
            raise
        try:
            raw = subprocess.check_output(
                [curl, "-q", "--fail", "--silent", "--show-error", "--max-time", "15",
                 "--referer", referer, "--user-agent", headers["User-Agent"], URL],
                stderr=subprocess.PIPE, timeout=18)
        except subprocess.SubprocessError as exc:
            raise OSError("东方财富资金接口重试失败") from exc
        return json.loads(raw)


def load_flow(folder, sessions, *, offline):
    """离线读取原始响应，在线接口覆盖不足时保留旧文件并报错。"""
    day = folder.name
    cache = folder / "eastmoney_flow.json.gz"
    if offline:
        packet = json.loads(gzip.decompress(cache.read_bytes()))
    else:
        lines = (_flow_response().get("data") or {}).get("klines") or []
        rows = {}
        for line in lines:
            d, *values = line.split(",")
            if d in sessions:
                if d in rows:
                    raise ValueError(f"数据日期重复 {d}")
                rows[d] = dict(zip(FIELDS, map(float, values), strict=True))
        if day not in rows:
            raise ValueError(f"东方财富可用区间未覆盖 {day}")
        packet = dict(source=URL, fetched_at=datetime.now(CN).isoformat(), rows=rows)
        atomic(cache, gzip.compress(json.dumps(packet, allow_nan=False).encode()))

    if day not in packet["rows"]:
        raise ValueError(f"资金流向缓存未覆盖 {day}")
    return packet


def _stock_rows(url, code, kind):
    """标准化财报与研报。供应商字段、金额单位和年度标志在此转换。"""
    request = Request(url, headers={"User-Agent": "Mozilla/5.0", "Referer": "https://emweb.securities.eastmoney.com/"})
    with urlopen(request, timeout=15) as response:
        raw = response.read()
    data = json.loads(gzip.decompress(raw) if raw.startswith(b"\x1f\x8b") else raw)
    rows = data["ycmx"] if kind == "forecasts" else data["result"]["data"]
    if not rows:
        raise ValueError(f"无可用记录 {kind}")
    result = []
    for row in rows:
        if row["SECURITY_CODE"] != code[3:]:
            raise ValueError("东方财富证券代码不匹配")
        if kind == "equity":
            # 股本变动可能在公告之后生效。保留两个日期供历史查询核验。
            if row.get("NOTICE_DATE") and row.get("END_DATE"):
                result.append(dict(published=row["NOTICE_DATE"][:10], effective=row["END_DATE"][:10],
                                   shares=number(row.get("TOTAL_SHARES"))))
            continue
        if kind == "financials":
            if row.get("NOTICE_DATE"):
                result.append(dict(period=row["REPORT_DATE"][:10], published=row["NOTICE_DATE"][:10],
                                   eps=number(row.get("EPSJB")), profit=number(row.get("PARENTNETPROFIT")),
                                   bps=number(row.get("BPS")), roe_pct=number(row.get("ROEJQ"))))
            continue
        org = row.get("ORG_CODE") or row.get("ORG_NAME_ABBR")
        if not org or org == "00000000" or not row.get("PUBLISH_DATE"):
            continue
        # ycmx 每条研报包含实际年度 A 和预测年度 E。净利润单位为元。
        for i in range(1, 5):
            year = row.get(f"YEAR{i}")
            mark = row.get(f"YEAR_MARK{i}")
            if year and mark in ("A", "E"):
                result.append(dict(org=org, published=row["PUBLISH_DATE"][:10], year=int(year),
                                   actual=mark == "A", eps=number(row.get(f"EPS{i}")),
                                   profit=number(row.get(f"PARENT_NETPROFIT{i}"))))
    if not result:
        raise ValueError("无有效日期或年度记录")
    return result


def stock_url(code, kind):
    """返回采集与报告溯源共用的地址。"""
    if kind in ("financials", "equity"):
        report, sort = ("RPT_F10_EH_EQUITY", "END_DATE") if kind == "equity" else (
            "RPT_F10_FINANCE_MAINFINADATA", "REPORT_DATE")
        params = dict(reportName=report, columns="ALL",
                      filter=f'(SECURITY_CODE="{code[3:]}")', pageSize=40,
                      sortColumns=sort, sortTypes=-1)
        return "https://datacenter-web.eastmoney.com/api/data/v1/get?" + urlencode(params)
    if kind == "forecasts":
        return "https://emweb.securities.eastmoney.com/PC_HSF10/ProfitForecast/PageAjax?code=" + code.replace(".", "").upper()
    raise ValueError(kind)


def stock_rows(folder, code, kind, *, offline=False, refresh=False):
    """缓存按交易日、股票和数据类型隔离。历史日期只保留当日已公开的记录。"""
    url = stock_url(code, kind)
    path = folder / f"eastmoney_{kind}_{code}.json.gz"
    if offline or (path.exists() and not refresh):
        packet = json.loads(gzip.decompress(path.read_bytes()))
        if packet["code"] != code or packet["as_of"] != folder.name or packet["source"] != url:
            raise ValueError("缓存的代码、日期或来源不符")
        return packet["rows"]
    rows = [r for r in _stock_rows(url, code, kind) if r["published"] <= folder.name]
    if not rows:
        raise ValueError(f"数据源未覆盖 {folder.name} 或之前的记录")
    packet = dict(code=code, source=url, as_of=folder.name, fetched_at=datetime.now(CN).isoformat(), rows=rows)
    atomic(path, gzip.compress(json.dumps(packet, allow_nan=False).encode()))
    return rows


def equity_as_of(folder, code, *, offline=False):
    """取行情日已披露且已生效的最近总股本，含限售股，单位为股。"""
    rows = stock_rows(folder, code, "equity", offline=offline)
    eligible = [r for r in rows if r["effective"] <= folder.name and r["published"] <= folder.name]
    return max(eligible, key=lambda r: (r["effective"], r["published"]), default=None)
