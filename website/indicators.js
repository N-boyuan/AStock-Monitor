"use strict";
// 按日期对齐序列，缺少值保留 null。只做已发布快照的派生计算，不访问外部服务。
const market = window.MARKET_DATA;
const benchmarks = {...window.PE_DATA.series, ...market.sz};
const benchmarkNames = {"000001":"上证指数","000300":"沪深300","000985":"中证全指","000016":"上证50",
  "000905":"中证500","000852":"中证1000","932000":"中证2000","000688":"科创50","000922":"中证红利","399001":"深证成指","399006":"创业板指"};
const tabs = {market:"大盘分析", mood:"短线情绪", sector:"板块分析", industry:"产业分析"};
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
  const ret=prices.map((p,i)=>i?100*(p/prices[i-1]-1):null);
  const dif=ema(prices,12), slow=ema(prices,26);
  const spread=dif.map((v,i)=>v-slow[i]), dea=ema(spread,9);
  const indicators={price:prices, ret, macd:spread.map((v,i)=>2*(v-dea[i])),
    vol:[null,...moving(ret.slice(1),20,arr=>{
      const avg=meanOf(arr);
      return Math.sqrt(arr.reduce((s,v)=>s+(v-avg)**2,0)*250/19);
    })],
    rsi:[null,...moving(ret.slice(1),14,arr=>{
      const total=arr.reduce((a,b)=>a+Math.abs(b),0);
      return total?100*arr.reduce((a,b)=>a+Math.max(0,b),0)/total:null;
    })],
    peak:moving(prices,250,arr=>100*(arr.at(-1)/Math.max(...arr)-1))};
  for(const n of [5,10,20,60,120,250])indicators["avg"+n]=moving(prices,n);
  indicators.bias=prices.map((v,i)=>indicators.avg20[i]?100*(v/indicators.avg20[i]-1):null);
  indicators.slope=indicators.avg20.map((v,i)=>i>=24?100*(v/indicators.avg20[i-5]-1):null);
  return indicators;
}
const guideSummary={
  index:"指数分析从价格走势、波动和估值三个角度，观察同一指数的市场表现和成分公司盈利能力。",
  breadth:"市场广度反映有多少股票参与行情，帮助判断涨跌是普遍现象，还是集中在少数股票。",
  money:"资金活跃展示市场成交规模、交易集中度和各类订单的资金流向。",
  mood:"短线情绪用涨跌停、连板和昨日各组股票今天的表现，观察短线热度能否延续。",
  style:"市场风格用两个指数的点位比值，比较大盘与小盘、成长与价值等不同风格的相对强弱。"
};
const marketNote="统计沪深 A 股，剔除停牌、无成交或前收无效的股票。";
const boardNote="沪深非 ST 股按主板 10%、创业板及科创板 20% 估算涨跌停，剔除首次出现的前五日。";
const catalogData = {};
function collect(tab,group,key,label,unit,desc,values,source="BaoStock",info="",note=""){
  (catalogData[tab]??={})[key]={group,key,label,unit,desc,values,source,info,note};
}
function daily(tab, group, specs, note=marketNote){
  for(const [key,label,unit,desc] of specs){
    const points=market.rows.map(r=>[r.day,r[key]??null]);
    if(points.some(p=>p[1]!=null))collect(tab,group,key,label,unit,desc,points,"BaoStock","",note);
  }
}
function addBenchmark(code){
  const p=benchmarks[code], src=code.startsWith("39")?"BaoStock":"中证指数";
  const cols=indexFeatures(p);
  // 每次换指数都从该指数的实际数据生成菜单，避免沿用上一只指数的估值。
  catalogData.index={};
  const specs=[
    ["price","指数收盘","点","每日收盘点位。"],["ret","指数涨跌幅","%","相对前一交易日收盘点位的变化。"],
    ["bias","20 日乖离率","%","收盘价相对 20 日均线的偏离。"],["slope","MA20 五日变化率","%","20 日均线相对五个交易日前的变化。"],
    ["vol","20 日年化波动率","%","把近 20 个交易日的涨跌波动折算到一年。数值越大，近期波动越剧烈。"],
    ["peak","距 250 日高点","%","相对近 250 个交易日最高收盘点位的回撤，含当日。"],
    ["macd","MACD 柱","点","显示快慢均线之差相对其信号线的变化。正柱变长表示上行动能增强，负柱变长表示下行动能增强。"],
    ["rsi","14 日相对强弱","%","近 14 日上涨幅度之和占全部涨跌幅绝对值之和的比例。越接近 100%，上涨越占优势。"],
    ...[5,10,20,60,120,250].map(n=>["avg"+n,"MA"+n,"点","最近 "+n+" 个交易日收盘点位均值。"])
  ];
  const byKey=new Map(specs.map(spec=>[spec[0],spec]));
  function addGroup(category,keys){
    for(const key of keys){
      const [k,l,u,d]=byKey.get(key);
      collect("index",category,k,l,u,d,p.map(([day,pe,c],i)=>[day,cols[k][i],c]),src,code);
    }
  }
  // 下拉菜单和指标说明都按注册顺序展示，无估值数据的指数自动跳过该组。
  addGroup("行情走势",["price","ret"]);
  if(p.some(row=>row[1]!=null)){
    collect("index","估值与盈利","pe","滚动市盈率","倍","衡量指数价格相当于成分公司过去十二个月盈利的多少倍。",p,src,code);
  }
  const data=window.PE_DATA.fundamentals?.[code];
  if(data?.rows.length){
    const direct=data.provider==="danjuan";
    const provider=direct?"雪球基金":"海龟投资";
    const dates=data.rows;
    const sample=direct?"历史以周度采样为主。":"按交易日更新。";
    const roeNote="衡量成分公司每单位净资产能赚取多少利润。"+
      (direct?"采用数据源公布的指数值。":"用同一来源的市净率除以滚动市盈率估算。");
    collect("index","估值与盈利","pb","市净率","倍","衡量成分股市值相当于账面净资产的多少倍。",
      dates.map(([d,pb])=>[d,pb]),provider,code,sample);
    collect("index","估值与盈利","roe","净资产收益率","%",roeNote,
      dates.map(([d,pb,roe,pe])=>[d,roe,pb,pe]),provider,code,sample+(direct?"":"估算所用市盈率与页面展示值的来源不同。"));
  }
  addGroup("趋势判断",["avg5","avg10","avg20","avg60","avg120","avg250","slope"]);
  addGroup("技术指标",["bias","macd","rsi"]);
  addGroup("波动风险",["vol","peak"]);
}
daily("breadth","涨跌分布",[
 ["up_pct","上涨比例","%","上涨家数除以全部有效交易家数，分母含平盘。"],["median_pct","涨跌幅中位数","%","把股票按涨跌幅排序，取中间水平，比平均值更少受极端涨跌影响。"],
 ["up","上涨家数","家","收盘价高于前收盘价的股票数量。"],["down","下跌家数","家","收盘价低于前收盘价的股票数量。"],["flat","平盘家数","家","收盘价与前收盘价相同的股票数量。"],
 ["n","有效交易家数","家","参与统计的股票总数，包括上涨、下跌和平盘股。"],["mean","平均涨跌幅","%","所有有效交易股票涨跌幅的平均值，每只股票权重相同。"],
 ["dispersion","涨跌幅离散度","%","当日个股涨跌幅的标准差。数值越大，个股表现分化越明显。"],["adr","涨跌家数比","倍","上涨家数除以下跌家数。"],
 ["adl","腾落线 ADL","家","逐日累加上涨家数与下跌家数之差。曲线上行表示上涨家数累计占优。"],
 ["mco","麦克莱伦震荡值","家","用涨跌家数差的 19 日指数均线减去 39 日指数均线。正值表示近期市场广度强于较长期水平。"]
]);
daily("breadth","均线与突破",[
 ...[5,20,60,250].map(n=>["ma"+n,"MA"+n+" 以上占比","%","连续有效交易满 "+n+" 日的股票中收盘高于相应均线的比例。"]),
 ...[20,250].flatMap(n=>[["high"+n,"创 "+n+" 日新高","家","最高价严格突破此前 "+n+" 日最高价。"],["low"+n,"创 "+n+" 日新低","家","最低价严格跌破此前 "+n+" 日最低价。"]])
],"以前收价衔接除权缺口，缺失窗口不纳入。");
daily("breadth","阿姆斯指标",[
 ["trin","TRIN 成交量","倍","下跌股平均成交量除以上涨股平均成交量。大于 1 表示下跌股平均成交量更大。"],
 ["trin_amount","TRIN 成交额","倍","下跌股平均成交额除以上涨股平均成交额。小于 1 表示上涨股平均成交额更大。"],
 ["trin5","TRIN 五日均值","倍","成交量版 TRIN 近 5 个交易日的平均值。"],["trin10","TRIN 十日均值","倍","成交量版 TRIN 近 10 个交易日的平均值。"]
]);
daily("mood","涨跌停与连板",[
 ["limit_up","涨停家数","家","收盘封住估算涨停价。"],["limit_down","跌停家数","家","收盘封住估算跌停价。"],
 ["broken_rate","炸板率","%","触板未封家数除以当日触板家数。"],["height","最高连板","板","当日连续收盘涨停的最高天数。"],
 ["broken","炸板家数","家","最高价触及涨停、收盘未封住。"],["locked","一字涨停","家","日内最高价和最低价均为涨停价。"],
 ["net_limit","涨跌停家数差","家","涨停减跌停。"],["chain","连板家数","家","连续至少两个交易日收盘涨停。"],
 ...["首板","二板","三板","四板及以上"].map((s,i)=>[["board1","board2","board3","four"][i],s+"家数","家","连续收盘涨停"+(i===3?"至少 4": "恰好 "+(i+1))+" 个交易日的股票数量。"]),
 ["lost","断板家数","家","昨日二板及以上，今日可交易但未继续封板。"],["reversal","昨涨停今跌停","家","昨日收盘涨停且今日收盘跌停。"],
 ...["首板","二板","三板"].map((s,i)=>[["first","second","third"][i]+"_next",s+"晋级率","%","昨日"+s+"且今日可交易的股票中，今日继续封板的比例。"])
],boardNote);
daily("mood","情绪温度",[
 ["temperature","短线温度（实验）","分","综合市场广度、涨跌停和昨日涨停股表现等六项指标，按近 60 日相对水平打分。分数越接近 100，短线越活跃。"]
],boardNote);
daily("mood","波动与风险",[
 ...[5,7].flatMap(n=>[["rise"+n,"上涨 ≥ "+n+"%","家","收盘较前收上涨至少 "+n+"% 的股票数量。"],["fall"+n,"下跌 ≥ "+n+"%","家","收盘较前收下跌至少 "+n+"% 的股票数量。"]]),
 ["gapup","高开 ≥ 3%","家","开盘价相对当日前收高开至少 3%。"],["gapdown","低开 ≥ 3%","家","开盘价相对当日前收低开至少 3%。"],
 ["fade","冲高回落","家","盘中涨幅达到 5%，收盘未上涨。"],["bounce","探底回升","家","盘中跌幅达到 5%，收盘未下跌。"]
]);
const cohorts={sealed:"涨停",first:"首板",second:"二板",multi:"连板",leaders:"三板及以上",failed:"炸板",lost:"断板",floor:"跌停",rise:"涨幅前百",value:"成交额前百",hot:"换手前百"};
const windows={open:"开盘溢价",intra:"日内收益",close:"收盘涨幅",win:"上涨比例",loss:"大跌比例",n:"样本数"};
const windowNotes={
  open:"今日开盘价相对前收盘价的平均涨跌幅，反映隔夜表现。",
  intra:"从今日开盘到收盘的平均涨跌幅，反映开盘后的走势。",
  close:"今日收盘价相对前收盘价的平均涨跌幅，包含跳空影响。",
  win:"今日收盘价高于前收盘价的股票占比。",
  loss:"今日收盘较前收下跌至少 7% 的股票占比。",
  n:"昨日入选该组且今日有有效交易数据的股票数量。"
};
// 附表说明与表头共用名称，避免新增或调整列时两处显示不一致。
// 行业菜单、单位、图下注释和帮助说明共用同一份定义。
const sectorMetrics={
  index:{label:"行业指数点位",unit:"点",desc:"自建等权指数，基日收盘设为 1000 点，之后按行业日均涨跌幅逐日复利计算。切换区间不改变点位。"},
  daily:{label:"累计涨跌幅",unit:"%",desc:"从所选区间首日起，按行业内有效交易股票的日均涨跌幅逐日复利计算，包含首日涨跌。"},
  amount:{label:"行业成交额",unit:"亿元",desc:"行业内所有有效交易股票当天的成交金额合计。"},
  share:{label:"行业成交额占比",unit:"%",desc:"行业成交额占沪深 A 股当日有效成交总额的比例。筛选行业不会改变分母。"},
  up:{label:"行业上涨家数占比",unit:"%",desc:"行业内收盘价高于前收盘价的股票占全部有效交易股票的比例，含平盘股。"},
  ma20:{label:"行业站上MA20占比",unit:"%",desc:"行业内连续有效交易满 20 日的股票中，收盘价高于自身 20 日均价的比例。没有合格样本的日期留空。"}
};
const supplementGuides={
  "昨日强势股今日表现":{
    summary:"对比昨日各组股票今天的表现，区分隔夜涨跌和开盘后的走势。",
    fields:[
      ["昨日分组","按上一交易日的涨跌停、连板或交易排名分组，同一只股票可进入多组。"],
      ["样本数",windowNotes.n],["开盘溢价",windowNotes.open],["日内收益",windowNotes.intra],
      ["收盘涨幅",windowNotes.close],["上涨占比",windowNotes.win],["跌幅 ≥ 7%",windowNotes.loss]
    ]
  },
  "连板梯队":{
    summary:"按连续涨停天数查看各档股票，了解连板高度和每档股票数量。",
    fields:[
      ["板","截至所选日连续收盘涨停的天数。1 板代表本轮首次涨停。"],
      ["家","达到该连板天数的股票数量。展开可查看股票简称和代码。"]
    ]
  },
  "指数走势对比":{
    summary:"把各指数放在同一起点，比较所选区间内的相对表现。",
    fields:[
      ["曲线数值","以区间首日收盘点位为 100。数值为 105 表示较起点上涨 5%。"],
      ["图例数值","各指数在区间末日的曲线数值，越高表示区间表现越好。"]
    ]
  },
  "宽基与风格对比":{
    summary:"对比各指数的估值和不同时间跨度的涨跌幅，观察领先风格是否延续。",
    fields:[
      ["指数","代表不同市场、规模或投资风格的一组股票。"],
      ["收盘点位","指数在所选日期的收盘值。"],
      ["PE（倍）","指数价格相当于成分公司过去十二个月盈利的倍数。"],
      ["当日","所选日收盘点位相对前一交易日的涨跌幅。"],
      ...[5,20,60,250].map(n=>[n+" 日","所选日收盘点位相对 "+n+" 个交易日前的涨跌幅。"])
    ]
  },
  "行业走势":{
    summary:"比较各行业的价格趋势、交易热度和上涨覆盖面，观察板块走势有多少个股参与。",
    fields:Object.values(sectorMetrics).map(m=>[m.label,m.desc])
  },
  "行业排名":{
    summary:"对比各行业的涨跌、交易热度和估值，判断行业上涨有多少股票参与。",
    fields:[
      ["证监会行业","按证监会行业分类归集股票。"],
      ["当日","行业内有效交易股票当日涨跌幅的等权平均值。"],
      ...[5,10,20,60].map(n=>[n+" 日","最近 "+n+" 个交易日行业日涨跌幅的复利累计值。"]),
      ["样本数","当日行业内有有效交易数据的股票数量。"],
      ["成交额（亿元）","行业内股票当日成交金额合计。"],
      ["换手率","行业内个股当日换手率的中位数，反映交易活跃程度。"],
      ["上涨占比","行业内收盘上涨的股票占当日有效样本的比例。"],
      ["涨停（家）","行业内收盘封住估算涨停价的股票数量。"],
      ["PE（倍）","行业内滚动市盈率为正的股票的市盈率中位数。"],
      ["PB（倍）","行业内市净率为正的股票的市净率中位数。"]
    ]
  }
};
for(const [k,v] of Object.entries(cohorts)){
 daily("mood","昨日"+v+"股",Object.entries(windows).map(([w,n])=>[k+"_"+w,"昨"+v+" · "+n,w==="n"?"家":"%",
 windowNotes[w]]),["rise","hot","value"].includes(k)?marketNote:boardNote);
}
daily("money","交易活跃度",[
 ["amount","市场成交额","亿元","全部有效股票成交额合计。"],["volume_ratio","成交额量比","倍","当日成交额除以前五日平均成交额。"],
 ["turn","换手率中位数","%","把股票按换手率排序，取中间水平，反映普通股票的交易活跃程度。"],["up_amount_all_pct","上涨股成交额占比","%","上涨组成交额除以全市场成交额。"],
 ...[5,20].map(n=>["amount_ma"+n,"成交额 MA"+n,"亿元","含当日的 "+n+" 日平均成交额。"]),
 ...[10,50,100].map(n=>["amount"+n,"成交额 ≥ "+n+" 亿","家","当日成交额至少为 "+n+" 亿元的股票数量。"])
]);
daily("money","成交集中度",[10,20,50,100,"top"].map(n=>["cr"+n,n==="top"?"前 10% 成交占比":"CR"+n,"%","当日成交额排名前 "+(n==="top"?"10%":n+" 只")+" 股票的成交额占全市场的比例。"]));
for(const [k,l] of Object.entries({main:"主力",super_large:"超大单",large:"大单",medium:"中单",small:"小单"})){
 const pts=Object.keys(market.flow).sort().map(d=>[d,market.flow[d][k]]);
 if(pts.length)collect("money","分单资金",k,l+"净额","亿元",(k==="main"?"大单和超大单净额之和。":l+"买入额减去卖出额。")+"正值表示该类订单净流入。",pts,"东方财富","","按订单大小分类，无法识别投资者身份。");
}
for(const [a,b] of [["000300","000852"],["000852","932000"],["000016","000905"],["399006","000300"],["000688","000300"],["000922","000300"],["000905","000300"]]){
 if(!benchmarks[a]?.length || !benchmarks[b]?.length)continue;
 const other=new Map(benchmarks[b].map(p=>[p[0],p[2]]));
 const values=benchmarks[a].filter(p=>other.has(p[0])).map(([d,v,c])=>[d,c/other.get(d)]);
 collect("style","相对强度",a+b,benchmarkNames[a]+" / "+benchmarkNames[b],"倍","两指数同日收盘点位之比。曲线上行表示"+benchmarkNames[a]+"跑赢"+benchmarkNames[b]+"。",values,a.startsWith("39")?"中证指数及 BaoStock":"中证指数",a);
}
