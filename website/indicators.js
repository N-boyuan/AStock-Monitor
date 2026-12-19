"use strict";
// 按日期对齐序列，缺少值保留 null。只做已发布快照的派生计算，不访问外部服务。
const market = window.MARKET_DATA;
const benchmarks = {...window.PE_DATA.series, ...market.sz};
const benchmarkNames = {"000001":"上证指数","000300":"沪深300","000985":"中证全指","000016":"上证50",
  "000905":"中证500","000852":"中证1000","932000":"中证2000","000688":"科创50","000922":"中证红利","399001":"深证成指","399006":"创业板指"};
const tabs = {market:"市场概览", mood:"短线情绪", style:"指数风格", sector:"行业表现"};
const meanOf = arr => arr.reduce((a,b)=>a+b,0)/arr.length;
function moving(data,n,fn=meanOf){
  return data.map((v,i)=>i<n-1?null:fn(data.slice(i-n+1,i+1)));
}
function ema(values,n){
  let m=values[0];
  return values.map(x=>m+=(x-m)*2/(n+1));
}
function indexFeatures(points){
  const prices=points.map(p=>p[2]);
  const ret=prices.map((p,i)=>i?100*(p/prices[i-1]-1):0);
  const dif=ema(prices,12), slow=ema(prices,26);
  const spread=dif.map((v,i)=>v-slow[i]), dea=ema(spread,9);
  const indicators={price:prices, ret, macd:spread.map((v,i)=>2*(v-dea[i])),
    vol:moving(ret,20,arr=>{
      const avg=meanOf(arr);
      return Math.sqrt(arr.reduce((s,v)=>s+(v-avg)**2,0)*250/19);
    }),
    rsi:moving(ret,14,arr=>{
      const total=arr.reduce((a,b)=>a+Math.abs(b),0);
      return total?100*arr.reduce((a,b)=>a+Math.max(0,b),0)/total:null;
    }),
    peak:moving(prices,250,arr=>100*(arr.at(-1)/Math.max(...arr)-1))};
  for(const n of [5,10,20,60,120,250])indicators["avg"+n]=moving(prices,n);
  indicators.bias=prices.map((v,i)=>indicators.avg20[i]?100*(v/indicators.avg20[i]-1):null);
  indicators.slope=indicators.avg20.map((v,i)=>i>=24?100*(v/indicators.avg20[i-5]-1):null);
  return indicators;
}
const marketNote="沪深 A 股，剔除停牌、无成交或前收无效的记录。";
const boardNote="沪深非 ST，按普通主板 10%、创业板及科创板 20% 估算，排除初见前五日。特殊限价可能有误差。";
const catalogData = {};
function collect(tab,group,key,label,unit,desc,values,source="BaoStock",info=""){
  (catalogData[tab]??={})[key]={group,key,label,unit,desc,values,source,info};
}
function daily(tab, group, specs, note=marketNote){
  for(const [key,label,unit,desc] of specs){
    const points=market.rows.map(r=>[r.day,r[key]??null]);
    if(points.some(p=>p[1]!=null))collect(tab,group,key,label,unit,desc+" "+note,points);
  }
}
function addBenchmark(code){
  const p=benchmarks[code], src=code.startsWith("39")?"BaoStock":"中证指数";
  const cols=indexFeatures(p);
  for(const key of ["pe","pb","roe","price","ret","vol","macd","rsi","peak","bias","slope",...[5,10,20,60,120,250].map(n=>"avg"+n)]){
    delete catalogData.basic?.[key];
    delete catalogData.style?.[key];
  }
  if(p.some(row=>row[1]!=null)){
    collect("basic","指数估值","pe","滚动市盈率","倍","指数公司公布的 PE-TTM，采用最近十二个月盈利。",p,src,code);
    const data=window.PE_DATA.fundamentals?.[code];
    if(data?.rows.length){
      const direct=data.provider==="danjuan";
      const provider=direct?"雪球基金":"海龟投资";
      const dates=data.rows;
      const sample=direct?"历史以周度采样为主。":"按交易日更新。";
      const roeNote=direct?"取数据源公布的指数净资产收益率，反映成分公司整体盈利能力。":
        "估算值，按同日市净率除以同源滚动市盈率计算。页面的滚动市盈率来自中证指数，口径可能不同。估算结果受原始数值舍入影响。";
      collect("basic","指数估值","pb","市净率","倍","反映成分股市值相对账面净资产的水平。"+sample,
        dates.map(([d,pb])=>[d,pb]),provider,code);
      collect("basic","指数估值","roe","净资产收益率","%",roeNote+sample,
        dates.map(([d,pb,roe,pe])=>[d,roe,pb,pe]),provider,code);
    }
  }
  const specs=[
    ["price","指数收盘","点","每日收盘点位。"],["ret","指数涨跌幅","%","相对前一交易日收盘点位的变化。"],
    ["bias","20 日乖离率","%","收盘价相对 20 日均线的偏离。"],["slope","MA20 五日变化率","%","20 日均线相对五个交易日前的变化。"],
    ["vol","20 日年化波动率","%","20 日日收益率样本标准差乘以 √250。"],
    ["peak","距 250 日高点","%","相对近 250 个交易日最高收盘点位的回撤，含当日。"],
    ["macd","MACD 柱","点","两倍的 DIF 与 DEA 之差，EMA 参数为 12、26、9。"],
    ["rsi","14 日相对强弱","%","14 日正收益之和除以日收益绝对值之和，使用简单滚动口径。"],
    ...[5,10,20,60,120,250].map(n=>["avg"+n,"MA"+n,"点","最近 "+n+" 个交易日收盘点位均值。"])
  ];
  for(const [k,l,u,d] of specs)collect("style","指数趋势",k,l,u,d,p.map(([day,pe,c],i)=>[day,cols[k][i],c]),src,code);
}
addBenchmark("000001");
daily("breadth","涨跌分布",[
 ["up_pct","上涨比例","%","上涨家数除以全部有效交易家数，分母含平盘。"],["median_pct","涨跌幅中位数","%","按当日涨跌幅排序，取中位数。"],
 ["up","上涨家数","家","当日涨幅大于零。"],["down","下跌家数","家","当日涨幅小于零。"],["flat","平盘家数","家","当日涨幅为零。"],
 ["n","有效交易家数","家","参与广度统计的个股数量。"],["mean","平均涨跌幅","%","全部有效股票等权平均。"],
 ["dispersion","涨跌幅离散度","%","当日个股涨跌幅的总体标准差。"],["adr","涨跌家数比","倍","上涨家数除以下跌家数。"],
 ["adl","腾落线 ADL","家","从本期历史起点开始累加每日上涨与下跌家数之差。"],
 ["mco","麦克莱伦震荡值","家","每日涨跌家数差的 EMA19 减 EMA39，从零预热。"]
]);
daily("breadth","均线与突破",[
 ...[5,20,60,250].map(n=>["ma"+n,"MA"+n+" 以上占比","%","连续有效交易满 "+n+" 日的股票中收盘高于相应均线的比例。"]),
 ...[20,250].flatMap(n=>[["high"+n,"创 "+n+" 日新高","家","最高价严格突破此前 "+n+" 日最高价。"],["low"+n,"创 "+n+" 日新低","家","最低价严格跌破此前 "+n+" 日最低价。"]])
],"以前收价衔接除权缺口，缺失窗口不纳入。");
daily("breadth","阿姆斯指标",[
 ["trin","TRIN 成交量","倍","涨跌家数比除以上涨、下跌组的成交股数比。"],
 ["trin_amount","TRIN 成交额","倍","将经典 TRIN 的成交量替换为成交额。"],
 ["trin5","TRIN 五日均值","倍","成交量版 5 日均值。"],["trin10","TRIN 十日均值","倍","成交量版 10 日均值。"]
]);
daily("mood","涨跌停与连板",[
 ["limit_up","涨停家数","家","收盘封住估算涨停价。"],["limit_down","跌停家数","家","收盘封住估算跌停价。"],
 ["broken_rate","炸板率","%","触板未封家数除以当日触板家数。"],["height","最高连板","板","当日连续收盘涨停的最高天数。"],
 ["broken","炸板家数","家","最高价触及涨停、收盘未封住。"],["locked","一字涨停","家","日内最高价和最低价均为涨停价。"],
 ["net_limit","涨跌停家数差","家","涨停减跌停。"],["chain","连板家数","家","连续至少两个交易日收盘涨停。"],
 ...["首板","二板","三板","四板及以上"].map((s,i)=>[["board1","board2","board3","four"][i],s+"家数","家","按当日连续封板高度统计。"]),
 ["lost","断板家数","家","昨日二板及以上，今日可交易但未继续封板。"],["reversal","昨涨停今跌停","家","昨日收盘涨停且今日收盘跌停。"],
 ...["首板","二板","三板"].map((s,i)=>[["first","second","third"][i]+"_next",s+"晋级率","%","昨日"+s+"且今日可交易的股票中，今日继续封板的比例。"])
],boardNote);
daily("mood","情绪温度",[
 ["temperature","短线温度（实验）","分","上涨占比、MA20 以上占比、涨跌停家数差、昨涨停今日收盘涨幅、跌幅 ≥ 7% 家数及 TRIN，各取近 60 日中秩分位，后两项反向后等权平均。0–100 分，越高表示相对活跃，不代表买卖信号。"]
],boardNote);
daily("mood","波动与风险",[
 ...[5,7].flatMap(n=>[["rise"+n,"上涨 ≥ "+n+"%","家","收盘涨幅达到阈值。"],["fall"+n,"下跌 ≥ "+n+"%","家","收盘跌幅达到阈值。"]]),
 ["gapup","高开 ≥ 3%","家","开盘价相对当日前收高开至少 3%。"],["gapdown","低开 ≥ 3%","家","开盘价相对当日前收低开至少 3%。"],
 ["fade","冲高回落","家","盘中涨幅达到 5%，收盘未上涨。"],["bounce","探底回升","家","盘中跌幅达到 5%，收盘未下跌。"]
]);
const cohorts={sealed:"涨停",first:"首板",second:"二板",multi:"连板",leaders:"三板及以上",failed:"炸板",lost:"断板",floor:"跌停",rise:"涨幅前百",value:"成交额前百",hot:"换手前百"};
const windows={open:"开盘溢价",intra:"日内收益",close:"收盘涨幅",win:"上涨比例",loss:"大跌比例",n:"样本数"};
for(const [k,v] of Object.entries(cohorts)){
 daily("mood","昨日"+v+"股",Object.entries(windows).map(([w,n])=>[k+"_"+w,"昨"+v+" · "+n,w==="n"?"家":"%",
 "昨日选组，今日有效交易样本等权统计。开盘与收盘均相对前收，日内为开盘至收盘，大跌指跌幅 ≥ 7%。"]),["rise","hot","value"].includes(k)?marketNote:boardNote);
}
daily("money","交易活跃度",[
 ["amount","市场成交额","亿元","全部有效股票成交额合计。"],["volume_ratio","成交额量比","倍","当日成交额除以前五日平均成交额。"],
 ["turn","换手率中位数","%","有效交易股票的换手率中位数。"],["up_amount_all_pct","上涨股成交额占比","%","上涨组成交额除以全市场成交额。"],
 ...[5,20].map(n=>["amount_ma"+n,"成交额 MA"+n,"亿元","含当日的 "+n+" 日平均成交额。"]),
 ...[10,50,100].map(n=>["amount"+n,"成交额 ≥ "+n+" 亿","家","当日成交额达到阈值的股票数量。"])
]);
daily("money","成交集中度",[10,20,50,100,"top"].map(n=>["cr"+n,n==="top"?"前 10% 成交占比":"CR"+n,"%","当日成交额排名前 "+(n==="top"?"10%":n+" 只")+" 股票的成交额占比，无法据此判断资金净流向。"]));
for(const [k,l] of Object.entries({main:"主力",super_large:"超大单",large:"大单",medium:"中单",small:"小单"})){
 const pts=Object.keys(market.flow).sort().map(d=>[d,market.flow[d][k]]);
 if(pts.length)collect("money","分单资金",k,l+"净额","亿元","东方财富分单净额，正值代表该分类净流入。分单口径无法识别投资者身份。",pts,"东方财富");
}
for(const [a,b] of [["000300","000852"],["000852","932000"],["000016","000905"],["399006","000300"],["000688","000300"],["000922","000300"],["000905","000300"]]){
 if(!benchmarks[a]?.length || !benchmarks[b]?.length)continue;
 const other=new Map(benchmarks[b].map(p=>[p[0],p[2]]));
 const values=benchmarks[a].filter(p=>other.has(p[0])).map(([d,v,c])=>[d,c/other.get(d)]);
 collect("style","相对强度",a+b,benchmarkNames[a]+" / "+benchmarkNames[b],"倍","同日收盘点位相除。曲线上升表示前者相对更强，不代表绝对上涨。",values,a.startsWith("39")?"中证指数及 BaoStock":"中证指数",a);
}
