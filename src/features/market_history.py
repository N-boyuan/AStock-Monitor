"""交易日横截面统计。只依赖日期升序的 StockDay 集合，不联网。"""
from collections import defaultdict
from math import prod
from statistics import fmean, median, pstdev

from .breadth import report_breadth
from .limits import limits


def percent(n, d):
    return 100*n/d if d else None


def med(values):
    data = list(values)
    return median(data) if data else None


def sentiment(window):
    """实验性短线温度。对当日及此前 59 日的六个指标分别求中秩分位，风险项反向。"""
    if len(window) != 60:
        return None
    scores = []
    for key in ("up_pct", "ma20", "net_limit", "sealed_close", "fall7", "trin"):
        values = [row.get(key) for row in window]
        if None in values:
            return None
        last = values[-1]
        rank = (sum(v < last for v in values) + values.count(last)/2) / len(values)
        scores.append(1-rank if key in ("fall7","trin") else rank)
    return 100*fmean(scores)


def cohort_stats(today, prior):
    """前日选组，今日有报价且可交易的同一批代码等权统计。"""
    result = {}
    for name, codes in prior.items():
        sample = [today[c] for c in codes if c in today]
        result[name+"_n"] = len(sample)
        if sample:
            result[name+"_open"] = fmean(p["gap"] for p in sample)
            result[name+"_close"] = fmean(p["change_pct"] for p in sample)
            result[name+"_intra"] = fmean(p["intra"] for p in sample)
            result[name+"_win"] = percent(sum(p["change_pct"] > 0 for p in sample), len(sample))
            result[name+"_loss"] = percent(sum(p["change_pct"] <= -7 for p in sample), len(sample))
            if name in ("first","second","third"):
                result[name+"_next"] = percent(sum(p["level"] > 0 for p in sample), len(sample))
    return result


def overview(stocks):
    """价格、估值和成交统计使用同一有效交易股票池，涨跌停另行过滤。"""
    rows = list(stocks.values())
    n = len(rows)
    info = report_breadth(rows)
    r = {k:info[k] for k in ("n","up","flat","down","up_pct","median_pct","trin",
                             "trin_amount","positive_pe_median","up_amount_all_pct")}
    pe = [p["pe_ttm"] for p in rows]
    pb = [p["pb"] for p in rows]
    changes = [p["change_pct"] for p in rows]
    amounts = sorted((p["amount"]/1e8 for p in rows), reverse=True)
    total = sum(amounts)
    r.update(mean=fmean(changes),dispersion=pstdev(changes),amount=total,
             adr=r["up"]/r["down"] if r["down"] else None,
             pb=med(x for x in pb if x>0),ps=med(p["ps"] for p in rows if p["ps"] and p["ps"]>0),
             broken_pb=percent(sum(0<x<1 for x in pb),sum(x>0 for x in pb)),
             loss_pe=percent(sum(x<0 for x in pe),n),turn=median(p["turn"] for p in rows))
    for lo,hi in [(0,10),(10,20),(20,30),(30,50),(50,100),(100,float("inf"))]:
        r[f"pe{lo}"] = percent(sum(lo<x<=hi for x in pe), n)
    for size in (10,20,50,100):
        r[f"cr{size}"] = percent(sum(amounts[:size]),total)
    r["crtop"] = percent(sum(amounts[:(n+9)//10]),total)
    for size in (10,50,100):
        r[f"amount{size}"] = sum(x>=size for x in amounts)
    for size in (5,7):
        r[f"rise{size}"] = sum(x>=size for x in changes)
        r[f"fall{size}"] = sum(x<=-size for x in changes)
    r["gapup"] = sum(p["gap"]>=3 for p in rows)
    r["gapdown"] = sum(p["gap"]<=-3 for p in rows)
    r["fade"] = sum(p["fade"] for p in rows)
    r["bounce"] = sum(p["bounce"] for p in rows)
    return r


def industry_metrics(stocks, sectors, market_amount):
    """每日按生效分类分组。成交额占比分母含未分类的有效股票，金额统一为亿元。"""
    groups = defaultdict(list)
    for code, stock in stocks.items():
        if code in sectors:
            groups[sectors[code]].append(stock)
    result = {}
    for name, rows in groups.items():
        amount = sum(p["amount"] for p in rows)/1e8
        flags = [p["above20"] for p in rows if p["above20"] is not None]
        result[name] = dict(daily=fmean(p["change_pct"] for p in rows),
                            amount=amount, share=percent(amount, market_amount),
                            up=percent(sum(p["change_pct"]>0 for p in rows), len(rows)),
                            ma20=percent(sum(flags), len(flags)))
    return result


def industry_index(days, returns, previous_days, previous):
    """固定基日收盘为 1000 点。历史窗口滚动时用重叠日续算，不按显示范围重置。"""
    prior = dict(zip(previous_days, previous.get("history", {}).get("index", [])))
    base = previous.get("baseDay") or next(d for d, r in zip(days, returns) if r is not None)
    result = []
    level = None
    for day, change in zip(days, returns):
        if day < base or change is None:
            # 无行业行情时断开，未知收益不视为零。
            level = None
        elif day == base:
            level = 1000.0
        elif level is None:
            level = prior.get(day)
        else:
            level *= 1 + change/100
        result.append(level)
    return base, result


def industries_today(stocks, sectors, changes, days, previous):
    """最新截面与曲线使用同一套行业日收益。跨日按日再平衡复利计算。"""
    groups = defaultdict(list)
    for code in stocks:
        if code in sectors:
            groups[sectors[code]].append(code)
    result = []
    old = {item["name"]:item for item in previous.get("industries", [])}
    previous_days = previous.get("sectorDays", [])
    for name, codes in groups.items():
        rows = [stocks[c] for c in codes]
        out = dict(name=name, n=len(rows), amount=sum(p["amount"] for p in rows)/1e8,
                   pe=med(p["pe_ttm"] for p in rows if p["pe_ttm"]>0),
                   pb=med(p["pb"] for p in rows if p["pb"]>0),
                   up=percent(sum(p["change_pct"]>0 for p in rows),len(rows)),
                   boards=sum(p["level"]>0 for p in rows), turn=median(p["turn"] for p in rows))
        samples = [row.get(name, {}) for row in changes]
        out["daily"] = [row.get("daily") for row in samples]
        prior = old.get(name, {})
        base, levels = industry_index(days, out["daily"], previous_days, prior)
        history = {"index":levels}
        for key in ("amount","share","up","ma20"):
            values = [row.get(key) for row in samples]
            if key == "ma20":
                # 缓存滚动时，预热窗口内可沿用同日已计算的有效值。
                known = dict(zip(previous_days, prior.get("history", {}).get(key, [])))
                for i in range(min(19,len(days))):
                    if values[i] is None and samples[i]:
                        values[i] = known.get(days[i])
            history[key] = [round(v,6) if v is not None else None for v in values]
        out.update(baseDay=base, history=history)
        for n in (1,5,10,20,60):
            window = out["daily"][-n:]
            out[str(n)] = (100*(prod(1+p/100 for p in window)-1)
                           if len(window) == n and None not in window else None)
        result.append(out)
    return result


def market_history(batches, sectors, *, classifications=None, previous=None):
    """传入逐日分类时可生成行业趋势，仅有截止日分类时只计算最新截面。"""
    changes = []
    """逐日处理。价格跨除权时用今日前收衔接此前价格，仅为历史均线、新高低计算服务。"""
    history, age, streak = defaultdict(list), defaultdict(int), {}
    prior, data, ladder = {}, [], {}
    adl = fast = slow = 0
    for i,(day,bars) in enumerate(batches):
        stocks, levels, broken, lower, locked = {}, {}, set(), set(), set()
        above = {k:[] for k in (5,20,60,250)}
        extremes = {k:[] for k in (20,250)}
        for b in bars:
            c = b.code
            age[c] += 1
            if not b.trading or not b.volume or b.preclose<=0:
                history[c].clear()
                continue
            prices = history[c]
            close,high,low,op,pre = map(float,(b.close_raw,b.high,b.low,b.open_raw,b.preclose))
            if prices and prices[-1][0]!=pre:
                scale = pre/prices[-1][0]
                prices[:] = [(cl*scale,h*scale,l*scale) for cl,h,l in prices]
            for n, hits in extremes.items():
                if len(prices)>=n:
                    hits.append((high>max(p[1] for p in prices[-n:]),low<min(p[2] for p in prices[-n:])))
            prices.append((close,high,low))
            if len(prices)>251:
                del prices[0]
            above20 = None
            for n, flags in above.items():
                if len(prices)>=n:
                    flags.append(close*n>sum(p[0] for p in prices[-n:])+1e-8)
                    if n == 20:
                        above20 = flags[-1]

            # 排除风险警示、首次出现的前五日及超出常规限幅的特殊报价。
            if age[c]>5 and not b.st:
                floor, cap = limits(b)
                if b.high<=cap and b.low>=floor:
                    if b.close_raw==cap:
                        levels[c] = streak.get(c,0)+1
                        if b.high==b.low:
                            locked.add(c)
                    elif b.high==cap:
                        broken.add(c)
                    if b.close_raw==floor:
                        lower.add(c)
            stocks[c] = dict(change_pct=float(b.change_pct), amount=float(b.amount_cny),
                             volume=b.volume, turn=float(b.turnover_pct), pe_ttm=float(b.pe_ttm),
                             pb=float(b.pb_mrq), ps=float(b.ps_ttm) if b.ps_ttm else None,
                             gap=round(100*(op/pre-1),7), intra=100*(close/op-1),
                             fade=high>=pre*1.05 and close<=pre, bounce=low<=pre*.95 and close>=pre,
                             level=levels.get(c,0), above20=above20)
        if not stocks:
            raise ValueError(f"{day} 无有效交易行情")
        r = overview(stocks)
        # 大盘可以早于行业分类起点。分类开始后不能跳日，否则日期与行业序列错位。
        if classifications is not None and day in classifications:
            changes.append(industry_metrics(stocks, classifications[day], r["amount"]))
        elif changes:
            raise ValueError(f"{day} 行业分类不连续")
        diff = r["up"]-r["down"]
        adl += diff
        fast += (diff-fast)*.10
        slow += (diff-slow)*.05
        r.update(day=str(day),adl=adl)
        if i>=38:
            r["mco"] = fast-slow
        for n, flags in above.items():
            if flags:
                r[f"ma{n}"]=percent(sum(flags),len(flags))
        for n, hits in extremes.items():
            if hits:
                r[f"high{n}"]=sum(h for h,l in hits)
                r[f"low{n}"]=sum(l for h,l in hits)
        for n in (5,20):
            if i+1>=n:
                r[f"amount_ma{n}"]=fmean([p["amount"] for p in data[-n+1:]]+[r["amount"]])
                if n==5 and i>=5:
                    r["volume_ratio"]=r["amount"]/fmean(p["amount"] for p in data[-5:])
        for n in (5,10):
            trins=[p["trin"] for p in data[-n+1:]]+[r["trin"]]
            if len(trins)==n and None not in trins:
                r[f"trin{n}"]=fmean(trins)
        if i>=10:
            r.update(limit_up=len(levels),limit_down=len(lower),net_limit=len(levels)-len(lower),
                     broken=len(broken),broken_rate=percent(len(broken),len(broken)+len(levels)),
                     locked=len(locked),height=max(levels.values(),default=0),
                     chain=sum(v>=2 for v in levels.values()),lost=sum(
                         v>=2 and c in stocks and c not in levels for c,v in streak.items()),
                     reversal=len(streak.keys() & lower),four=sum(v>=4 for v in levels.values()))
            for n in (1,2,3):
                r[f"board{n}"]=sum(v==n for v in levels.values())
            ladder[str(day)] = levels
            r.update(cohort_stats(stocks, prior))
        prior = dict(sealed=list(levels),failed=sorted(broken),floor=sorted(lower),
                     lost=[c for c,v in streak.items() if v>=2 and c in stocks and c not in levels],
                     leaders=[c for c,v in levels.items() if v>=3],
                     multi=[c for c,v in levels.items() if v>=2])
        for n,key in enumerate(("first","second","third"),1):
            prior[key]=[c for c,v in levels.items() if v==n]
        for key,field in (("value","amount"),("hot","turn"),("rise","change_pct")):
            prior[key]=sorted(stocks,key=lambda c:stocks[c][field],reverse=True)[:100]
        streak=levels
        data.append(r)
        r["temperature"] = sentiment(data[-60:])
    if not changes:
        changes.append(industry_metrics(stocks, sectors, r["amount"]))
    days = [r["day"] for r in data[-len(changes):]]
    return dict(rows=data, ladder=ladder, industries=industries_today(stocks, sectors, changes, days, previous or {}),
                sectorDays=days)
