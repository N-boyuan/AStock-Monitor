"""板块行情适配器。直接读发布方的历史指数，不用最新成分名单回填历史。"""
from __future__ import annotations

import json
import math
from http.client import HTTPException
import time
from urllib.parse import urlencode
from urllib.request import Request, urlopen


SW = "https://www.swsresearch.com/institute-sw/api/index_analysis/index_analysis_report/"
EM = "https://push2his.eastmoney.com/api/qt/stock/kline/get"
LEVELS = {"sw1":"一级行业", "sw2":"二级行业", "sw3":"三级行业"}
# 概念先提供一组观察样本。验证返回代码和名称，避免板块调整后静默错配。
THEMES = {
    "BK1128":"CPO概念", "BK1090":"机器人概念", "BK1166":"低空经济",
    "BK0800":"人工智能", "BK1134":"算力概念", "BK1137":"存储芯片",
    "BK1184":"人形机器人", "BK0963":"商业航天", "BK1106":"创新药",
    "BK0588":"光伏概念", "BK0989":"储能概念", "BK0968":"固态电池",
}


def _read(endpoint, params):
    url = endpoint + "?" + urlencode(params)
    request = Request(url, headers={"User-Agent":"Mozilla/5.0", "Accept":"application/json"})
    for attempt in range(2):
        try:
            with urlopen(request, timeout=20) as response:
                payload = json.load(response)
            if not isinstance(payload,dict) or not isinstance(payload.get("data"),dict):
                raise ValueError("板块行情为空")
            return payload["data"]
        except (OSError, ValueError, HTTPException):
            if attempt:
                raise
            time.sleep(1)


def _number(value):
    if value in (None, "", "-", "--"):
        return None
    result = float(value)
    if not math.isfinite(result):
        raise ValueError("无效指标值")
    return result


def sw_rows(level, days, read=_read):
    """申万指数分析日报。bargainamount 是成交量，不能作为成交额使用。"""
    rows, page = {}, 1
    while True:
        data = read(SW, dict(page=page,page_size=20000,index_type=LEVELS[level],
                             start_date=days[0],end_date=days[-1],type="DAY",swindexcode="all"))
        for row in data["results"]:
            code, day = row["swindexcode"], row["bargaindate"][:10]
            if day not in days or (code,day) in rows or len(code)!=6 or not code.isdigit():
                raise ValueError("申万日期或代码异常")
            rows[code,day] = dict(name=row["swindexname"],index=_number(row["closeindex"]),
                                 change=_number(row["markup"]),turn=_number(row["turnoverrate"]),
                                 share=_number(row["bargainsumrate"]),pe=_number(row["pe"]),pb=_number(row["pb"]))
        if len(rows)==int(data["count"]):
            break
        if not data["results"] or page>=20:
            raise ValueError("申万分页不完整")
        page += 1
    return rows


def concept_rows(code, days, read=_read):
    """东方财富概念板块日线，成交额从元换算到亿元。"""
    data = read(EM, dict(secid="90."+code,klt=101,fqt=0,beg=days[0].replace("-",""),
                         end=days[-1].replace("-",""),fields1="f1,f2,f3,f4,f5,f6",
                         fields2="f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61"))
    if data["code"]!=code or data["name"]!=THEMES[code]:
        raise ValueError("概念板块代码或名称变更")
    rows = {}
    for line in data["klines"]:
        fields = line.split(",")
        day = fields[0]
        if day not in days or (code,day) in rows:
            raise ValueError("概念板块日期异常")
        amount = _number(fields[6])
        rows[code,day] = dict(name=data["name"],index=_number(fields[2]),change=_number(fields[8]),
                             amount=None if amount is None else round(amount/1e8,6),turn=_number(fields[10]))
    return rows


def snapshot(rows, days):
    """以交易日对齐，保留空值。涨跌幅按真实收盘点位计算，避免累乘舍入后的日涨幅。"""
    latest = sorted(code for code,day in rows if day==days[-1])
    if not latest:
        raise ValueError(f"未覆盖最近交易日 {days[-1]}")
    items = []
    for code in latest:
        last = rows[code,days[-1]]
        samples = [rows.get((code,day),{}) for day in days]
        history = {k:[row.get(k) for row in samples] for k in last if k not in ("name","change")}
        close = history["index"]
        if not close[-1] or any(v is not None and v<=0 for v in close):
            raise ValueError(f"{code} 收盘点位异常")
        # 区间首日缺少前收时，仅用当日发布的涨跌幅确定收益基准。
        starts = {str(i):row.get("change") for i,row in enumerate(samples)
                  if row and (i==0 or close[i-1] is None)}
        item = dict(code=code,name=last["name"],history=history,starts=starts)
        item.update({k:v[-1] for k,v in history.items() if k!="index"})
        item["1"] = last["change"]
        for n in (5,10,20,60):
            prev = close[-1-n] if len(close)>n else None
            item[str(n)] = 100*(close[-1]/prev-1) if prev else None
        items.append(item)
    return dict(days=days,items=items)


def refresh(days, previous, read=_read):
    """各分类独立容错，失败时保留上次快照及真实日期，概念不混用不同日期的截面。"""
    result = dict(previous)
    errors = (ValueError, OSError, HTTPException, KeyError, IndexError, TypeError, ArithmeticError)
    for key,label in LEVELS.items():
        try:
            data = snapshot(sw_rows(key,days,read),days)
            if len(data["items"]) < {"sw1":30,"sw2":120,"sw3":300}[key]:
                raise ValueError("当日行业数不足")
            # 按本层级最新行业名单的有效点位计数，历史已退出的行业不能抵消缺报。
            valid = sum(value is not None for item in data["items"] for value in item["history"]["index"])
            coverage = valid / (len(days) * len(data["items"]))
            if coverage < .90:
                raise ValueError("行业历史区间覆盖不足")
            result[key] = data
        except errors as exc:
            print(f"申万{label}未更新，沿用原快照。{exc}")
    rows = {}
    for code,name in THEMES.items():
        try:
            part = concept_rows(code,days,read)
            snapshot(part,days)
            rows.update(part)
        except errors as exc:
            print(f"概念 {name} 未更新。{exc}")
    # 不以一只刚更新的概念替换整个旧列表，避免静默丢失已有样本。
    saved = {item["code"] for item in previous.get("concept",{}).get("items",[])}
    if rows and all((code,days[-1]) in rows for code in saved):
        result["concept"] = snapshot(rows,days)
    return result
