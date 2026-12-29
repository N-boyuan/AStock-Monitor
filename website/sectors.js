"use strict";
// 分类行情、名单和日 K 共用请求。数据保存在各自的对象中，失败不缓存。
const sectorAssets=(()=>{
  const version=document.currentScript.dataset.snapshot;
  const pending=new Map();
  window.sectorParts={};
  window.stockBars={};
  function request(file,priority){
    if(!pending.has(file)){
      const script=document.createElement("script");
      script.src=file+".js?v="+version;
      script.fetchPriority=priority;
      const promise=new Promise((resolve,reject)=>{
        script.onload=()=>resolve();
        script.onerror=()=>reject(Error("加载失败，请重试。"));
        document.head.append(script);
      }).finally(()=>{script.remove();pending.delete(file)});
      pending.set(file,promise);
    }
    return pending.get(file);
  }

  async function part(key,priority="high"){
    // 源目录中的 market.js 已含证监会行业，发布目录则单独按需读取。
    if(key==="csrc"&&window.MARKET_DATA?.industries){
      return {days:MARKET_DATA.sectorDays,items:MARKET_DATA.industries};
    }
    if(!(key in sectorParts)&&!window.BOARD_DATA){
      try{await request("boards/"+key,priority)}
      catch(err){
        // 新检出的本地仓库可能尚未生成分片。线上请求失败绝不转去下载整份快照。
        if(version!=="local")throw err;
        if(!window.BOARD_DATA)await request("boards",priority);
      }
    }
    const value=sectorParts[key]??(key==="members"?window.BOARD_DATA?.book:window.BOARD_DATA?.groups[key]);
    if(!value)throw Error("暂无此项数据，请稍后重试。");
    return value;
  }

  async function quotes(code){
    const key=code.slice(-2);
    if(!stockBars[key])await request("quotes/"+key,"high");
    if(!stockBars[key])throw Error("日 K 数据未就绪，请重试。");
    return stockBars[key][code]||[];
  }
  // 从连板梯队直接看股票时可并行取两份数据，避免先等名单再发日 K 请求。
  function warmQuote(code){
    if(version!=="local"&&!sectorParts.members)quotes(code).catch(()=>{});
  }
  return {part,quotes,warmQuote};
})();

const boardChoices={sw1:"申万一级",sw2:"申万二级",sw3:"申万三级",concept:"概念示例",csrc:"证监会行业"};
function allowBoardWarmup(){
  const net=navigator.connection;
  return matchMedia("(hover:hover) and (pointer:fine)").matches&&!net?.saveData&&
    !["slow-2g","2g"].includes(net?.effectiveType);
}
function warmBoard(key){
  if(allowBoardWarmup())sectorAssets.part(key,"low").catch(()=>{});
}

// 直达时与公共行情并行。普通桌面访问仅空闲预取默认分类，手机等点击后加载。
if(location.hash==="#sector")sectorAssets.part("sw2").catch(()=>{});
else window.addEventListener("load",()=>{
  if(!allowBoardWarmup())return;
  const warmup=()=>{if(location.hash!=="#sector")warmBoard("sw2")};
  if(window.requestIdleCallback)window.requestIdleCallback(warmup);
  else setTimeout(warmup,500);
},{once:true});
document.addEventListener("pointerover",e=>{
  if(e.pointerType!=="mouse")return;
  if(e.target.closest('#tabs a[href="#sector"]'))warmBoard("sw2");
  else if(e.target.closest("#sectorRows [data-board]"))warmBoard("members");
});

function showSectors(){
  const host=$("sectorPage");
  host.innerHTML='<div id="boardGroups" role="group" aria-label="板块分类">'+
    Object.entries(boardChoices).map(([k,v])=>'<button data-group="'+k+'">'+v+'</button>').join("")+
    '</div><div id="boardBody"></div>';
  const body=$("boardBody"),buttons=all("#boardGroups button");
  let version=0,dispose,selected;
  async function mount(key){
    if(selected===key)return;
    selected=key;
    const id=++version;
    dispose?.();
    dispose=null;
    buttons.forEach(b=>b.setAttribute("aria-pressed",b.dataset.group===key));
    body.innerHTML='<p role="status">正在加载'+boardChoices[key]+'行情…</p>';
    text("asOf","正在加载行情");
    let data;
    try{
      data=await sectorAssets.part(key);
      if(!data.days?.length||!data.items?.length)throw Error("暂无完整数据。");
    }catch(err){
      if(id!==version)return;
      selected=null;
      text("asOf","行情未加载");
      body.innerHTML='<p role="alert">'+boardChoices[key]+'行情加载失败。<button>点击重试</button></p>';
      body.querySelector("button").onclick=()=>mount(key);
      return;
    }
    // 慢请求完成时，用户可能已切换分类或离开页签。
    if(id===version)dispose=renderBoards(key,data,body);
  }
  buttons.forEach(b=>b.onclick=()=>mount(b.dataset.group));
  mount("sw2");
  return ()=>{version++;dispose?.()};
}

// 申万和概念直接使用发布方点位。申万偶有整日报表缺失，跨缺口只比较两端点位。
function boardReturns(item,first,last){
  const prices=item.history.index;
  const change=item.starts[first];
  const start=prices[first-1]??(prices[first]!=null&&change!=null?prices[first]/(1+change/100):null);
  return prices.slice(first,last+1).map(v=>v!=null&&start>0?100*(v/start-1):null);
}

function renderBoards(keyGroup,data,host){
  const board=keyGroup!=="csrc";
  const concept=keyGroup==="concept",labelGroup=boardChoices[keyGroup];
  const source=board?(concept?"东方财富":"申万宏源研究"):"BaoStock";
  setSource(source);
  if(board)$("source").href=concept?"https://data.eastmoney.com/bkzj/gn.html":"https://www.swsresearch.com/institute_sw/allIndex/analysisIndex";
  const days=data.days,day=days.at(-1);
  text("asOf","数据截至 "+(day||"暂无"));
  const items=[...data.items].sort((a,b)=>a.name.localeCompare(b.name,"zh"));
  const periods=[5,10,20,60,120].filter(n=>n<days.length);
  const metrics=board?{
    daily:{label:"累计涨跌幅",unit:"%",desc:"相对区间首日前一个交易日的收盘点位计算，包含首日涨跌。缺少前收时采用首日公布的涨跌幅。"},
    index:{label:"板块指数点位",unit:"点",desc:"发布方公布的收盘点位。各指数基日和基点可能不同，比较涨跌请用累计涨跌幅。"},
    ...(concept?{amount:{label:"板块成交额",unit:"亿元",desc:"东方财富公布的板块当日成交额。不同概念可能包含同一股票，不宜相加。"}}:{
      share:{label:"成交额占比",unit:"%",desc:"申万指数日报公布的成交额占比，选择板块不会改变分母。"},
      pe:{label:"市盈率",unit:"倍",desc:"申万指数日报披露的行业市盈率。未披露的日期留空。"},
      pb:{label:"市净率",unit:"倍",desc:"申万指数日报披露的行业市净率，反映市场价格相对账面净资产的水平。"}
    }),
    turn:{label:"换手率",unit:"%",desc:"发布方披露的板块当日换手率，反映交易活跃程度。"}
  }:sectorMetrics;
  const cols=board?["name","1","5","10","20","60",...(concept?["amount","turn"]:["share","turn","pe","pb"])]:
    ["name","1","5","10","20","60","n","amount","turn","up","boards","pe","pb"];
  const fields=board?[
    [concept?"概念板块":"申万行业",labelGroup+"的指数名称。可在选择板块时搜索名称或代码。"],
    ["当日","发布方公布的当日涨跌幅。"],
    ...[5,10,20,60].map(n=>[n+" 日","最新收盘点位相对 "+n+" 个交易日前的涨跌幅。"]),
    ...cols.slice(6).map(k=>[metrics[k].label+(metrics[k].unit==="%"?"":"（"+metrics[k].unit+"）"),metrics[k].desc])
  ]:supplementGuides["行业排名"].fields;
  supplementGuides["板块走势"]={summary:board?"比较板块涨跌、交易热度和相对表现。多选时顶部统计以期末有数据的板块为样本。":supplementGuides["行业走势"].summary,
    fields:Object.values(metrics).map(m=>[m.label,m.desc])};
  supplementGuides["板块排名"]={summary:"按所选分类最新交易日排名，点击列名切换排序。",fields};
  const missing=days.filter((_,i)=>items.every(item=>item.history?.index?.[i]==null));
  const context=board?(concept?"已收录 "+items.length+" 个概念，成分股可能重叠。":"共 "+items.length+" 个行业，使用申万发布的指数行情。"):"按历史分类每日等权计算，基日收盘为 1000 点。";
  const note=(day<market.asOf?"更新滞后 · ":"")+source+" · "+context+
    (missing.length?" 缺报 "+missing.slice(0,3).join("、")+(missing.length>3?" 等 "+missing.length+" 日":"")+"，缺口留空。":"");
  const end=days.length-1;
  let first=periods.includes(60)?days.length-60:0,last=end,order="1",direction=-1;
  const selected=new Set(items);
  host.innerHTML=`
    <div class="heading"><h2>板块表现${helpButton("板块走势")}</h2>
      <div class="industry-actions">
        <button id="selectSectors" aria-haspopup="dialog"></button>
        <select id="sectorMetric" aria-label="切换板块指标">${Object.entries(metrics).map(([key,m])=>
          '<option value="'+key+'">'+m.label+'</option>').join("")}</select>
        <button id="sectorExport">导出 CSV</button>
      </div>
    </div>
    <div class="boardNote">${escapeText(note)}</div>
    <div id="sectorChart"></div>
    <div class="section-title"><h2>板块排名${helpButton("板块排名")}</h2><span>截至 ${escapeText(day)} · 点击板块查看成分股 · 点击列名排序${board?"":" · 估值中位数仅计正值"}</span></div>
    <section class="panel sectorTable"><div class="scroll"><table><thead><tr id="sort"></tr></thead>
      <tbody id="sectorRows"></tbody></table></div></section>
    <dialog id="sectorPicker">
      <div class="toolbar"><h2>选择板块 · ${labelGroup}</h2><button id="closePicker" aria-label="关闭">×</button></div>
      <input type="search" id="searchSectors" placeholder="搜索板块名称或代码" aria-label="搜索板块">
      <div class="toolbar"><div><button id="allSectors">全选</button> <button id="clearSectors">清空</button></div><span id="chosenCount"></span></div>
      <div id="sectorOptions"></div>
      <div class="pickerFoot"><button id="cancelPicker">取消</button><button id="applySectors">确定</button></div>
    </dialog>`;
  // 使用大盘分析的模板。行业图保留独立的多曲线图例及期末横向统计。
  const chart=$("chartTemplate").content.querySelector('[data-ref="chart"]').cloneNode(true);
  $("sectorChart").append(chart);
  const refs=Object.fromEntries([...chart.querySelectorAll("[data-ref]")].map(el=>[el.dataset.ref,el]));
  for(const [key,id] of Object.entries({periods:"sectorPeriods",surface:"sectorSurface",graph:"sectorGraph",
    tip:"sectorTip",range:"sectorDates",count:"sectorCount",description:"sectorNote"}))refs[key].id=id;
  refs.periods.innerHTML=[...periods,days.length].map(n=>
    '<button data-days="'+n+'">'+(n===days.length?'全部':n+' 日')+'</button>').join("");
  refs.surface.insertAdjacentHTML("beforebegin",'<div id="sectorLegend"></div>');
  const stats=chart.querySelector(".stats");
  const picker=$("sectorPicker");
  const options=$("sectorOptions");
  const search=$("searchSectors");
  options.innerHTML=items.map((r,i)=>'<label><input type="checkbox" value="'+i+'">'+escapeText(r.name+(r.code?" "+r.code:""))+'</label>').join("");
  const boxes=all("#sectorOptions input");
  function check(){
    const n=boxes.filter(b=>b.checked).length;
    text("chosenCount","已选 "+n+" / "+items.length);
    $("applySectors").disabled=!n;
  }
  $("selectSectors").onclick=()=>{
    boxes.forEach((b,i)=>{b.checked=selected.has(items[i]);b.parentNode.hidden=false});
    search.value="";
    check();
    picker.showModal();
    search.focus();
  };
  search.oninput=()=>{
    const q=search.value.trim().toLowerCase();
    boxes.forEach(b=>b.parentNode.hidden=!b.parentNode.textContent.toLowerCase().includes(q));
  };
  options.onchange=check;
  $("clearSectors").onclick=()=>{boxes.forEach(b=>b.checked=false);check()};
  $("allSectors").onclick=()=>{boxes.forEach(b=>b.checked=true);check()};
  $("cancelPicker").onclick=$("closePicker").onclick=()=>picker.close();
  $("applySectors").onclick=()=>{
    selected.clear();
    boxes.forEach((b,i)=>{if(b.checked)selected.add(items[i])});
    picker.close();
    refresh();
  };
  const headers=Object.fromEntries(cols.map((key,i)=>[key,fields[i][0]]));
  const rates=["1","5","10","20","60","turn","up","share"];
  const formatted=(v,k)=>v==null?"":(["name","n","boards"].includes(k)?v:fixed(v)+(rates.includes(k)?"%":""));
  let rows;
  function table(){
    rows=Array.from(selected).sort((a,b)=>{
      if(a[order]==null||b[order]==null)return Number(a[order]==null)-Number(b[order]==null);
      return direction*(order==="name"?a.name.localeCompare(b.name,"zh"):a[order]-b[order]);
    });
    $("sort").innerHTML=cols.map(c=>'<th><button data-sort="'+c+'">'+headers[c]+(order===c?(direction<0?" ↓":" ↑"):"")+'</button></th>').join("");
    all("[data-sort]").forEach(b=>b.onclick=()=>{
      direction=order===b.dataset.sort?-direction:-1;order=b.dataset.sort;table();
    });
    $("sectorRows").innerHTML=rows.map(r=>"<tr>"+cols.map(c=>{
      const v=r[c];
      if(v==null)return "<td>—</td>";
      if(c==="name")return '<td><button class="memberLink" aria-haspopup="dialog" data-board="'+
        escapeText(board?r.code:"csrc/"+r.name)+'">'+escapeText(v)+'</button></td>';
      if(/^\d+$/.test(c))return '<td style="background:color-mix(in srgb,var(--'+(v>=0?"up":"down")+') '+Math.min(22,Math.abs(v)*3)+'%,transparent)">'+pct(v)+'</td>';
      return "<td>"+escapeText(formatted(v,c))+"</td>";
    }).join("")+"</tr>").join("");
  }
  $("sectorExport").onclick=()=>download(labelGroup+"_"+day,[cols.map(c=>headers[c]).join(","),
    ...rows.map(r=>cols.map(c=>c==="name"?'"'+r.name.replaceAll('"','""')+'"':formatted(r[c],c)).join(","))]);
  function setRange(a,b){
    if(a===first&&b===last)return;
    first=a;last=b;draw();
  }
  all("[data-days]").forEach(b=>b.onclick=()=>setRange(days.length-Number(b.dataset.days),end));
  bindChartTools($("sectorChart"),refs,()=>({first,last,end}),ratio=>Math.round(end*ratio),
    setRange,()=>setRange(0,end));
  refs.median.onclick=()=>{
    refs.median.setAttribute("aria-pressed",refs.median.getAttribute("aria-pressed")!=="true");
    draw();
  };
  const metric=$("sectorMetric");
  if(!items.some(item=>item.history?.index))metric.value="daily";
  metric.onchange=()=>{preview=null;draw()};
  const graph=$("sectorGraph"),surface=$("sectorSurface"),tip=$("sectorTip");
  const palette=["#3979fb","#ee8d27","#12ab93","#975dda","#df526e","#14a2d8","#a78840","#da61b0"];
  function median(values){
    if(!values.length)return null;
    const ordered=values.slice().sort((a,b)=>a-b),n=ordered.length;
    return (ordered[Math.floor((n-1)/2)]+ordered[Math.floor(n/2)])/2;
  }
  // 缩略图始终基于全历史，拖动时只更新选区。多选取各日行业中位数。
  let preview=null;
  function drawPreview(key){
    if(!preview){
      const lines=[...selected].map(item=>{
        if(key!=="daily")return item.history?.[key]||[];
        if(board)return boardReturns(item,0,end);
        let wealth=1;
        return item.daily.map(v=>v==null?null:100*((wealth*=1+v/100)-1));
      });
      preview=days.map((_,i)=>median(lines.map(line=>line[i]).filter(v=>v!=null)));
    }
    const h=refs.navigator.clientHeight,w=refs.navigator.clientWidth;
    const available=preview.filter(v=>v!=null);
    const max=Math.max(...available),min=Math.min(...available);
    const path=preview.map((v,i)=>v==null?"":(preview[i-1]==null?"M":"L")+
      fixed(w*i/(end||1))+","+fixed(5+(max-v)/(max-min||1)*(h-10))).join("");
    refs.preview.innerHTML='<path d="'+path+'" stroke="var(--blue)" opacity=".6" stroke-width="1.3" fill="none"/>';
    const box=refs.navigator.querySelector(".selection");
    box.style.left=100*first/(end||1)+"%";
    box.style.right=100*(end-last)/(end||1)+"%";
    refs.left.title=days[first];refs.right.title=days[last];
    refs.navigator.title="全区间缩略图"+(selected.size>1?"（所选行业每日中位数）":"")+"，双击恢复全部日期";
  }
  function draw(){
    tip.hidden=true;
    const key=metric.value, {label,unit,desc}=metrics[key];
    const cumulative=key==="daily";
    const number=v=>cumulative?signed(v):key==="share"&&v<0.1?v.toFixed(4):fixed(v);
    const format=v=>v==null?"—":number(v)+unit;
    const baseDays=new Set([...selected].map(item=>item.baseDay));
    const base=!board&&key==="index"?(baseDays.size===1?"基日 "+[...baseDays][0]+"。":"各行业基日见悬浮提示。"):"";
    chart.querySelector(".solid").textContent=label+"（"+unit+"）";
    chart.setAttribute("aria-label",label);
    text("sectorNote",labelGroup+" · "+base+desc);
    surface.setAttribute("aria-label",label+"，指向曲线或使用左右键查看详情");
    drawPreview(key);
    const period=last-first+1;
    const series=[];
    all("[data-days]").forEach(b=>b.setAttribute("aria-pressed",last===end&&+b.dataset.days===period));
    for(const item of selected){
      let values;
      if(cumulative&&board){
        values=boardReturns(item,first,last);
        if(!values.some(v=>v!=null))continue;
      }else if(cumulative){
        const changes=item.daily.slice(first,last+1);
        if(changes.some(v=>v==null)||changes.length!==period)continue;
        let wealth=1;
        values=changes.map(p=>100*((wealth*=1+p/100)-1));
      }else{
        values=item.history?.[key]?.slice(first,last+1);
        if(values?.length!==period||!values.some(v=>v!=null))continue;
      }
      series.push({name:item.name,baseDay:item.baseDay,values,end:values.at(-1)});
    }
    // MA20 预热等共同空白期不占横轴；单一行业的缺口保持断线。
    const offset=series.length?Math.min(...series.map(s=>s.values.findIndex(v=>v!=null))):0;
    const dates=days.slice(first+offset,last+1),count=dates.length;
    for(const s of series)s.values=s.values.slice(offset);
    text("sectorDates",dates[0]+" 至 "+dates.at(-1));
    text("sectorCount","显示 "+series.length+" / "+selected.size+" 个板块");
    const legend=$("sectorLegend");
    stats.hidden=!series.length;
    refs.median.hidden=true;
    surface.onkeydown=null;
    if(!series.length){
      legend.textContent="所选区间暂无可用数据，请调整日期或板块。";
      graph.replaceChildren();
      surface.onpointermove=surface.onpointerdown=null;
      return;
    }
    series.sort((a,b)=>(b.end??-Infinity)-(a.end??-Infinity));
    const crowded=series.length>8;
    const ranked=series.filter(s=>s.end!=null);
    const single=selected.size===1;
    const samples=single?series[0].values.filter(v=>v!=null):ranked.map(s=>s.end);
    const middle=median(samples);
    const cells=[];
    if(single){
      const s=series[0],high=Math.max(...samples),low=Math.min(...samples);
      const rank=s.end==null?null:100*samples.filter(v=>v<=s.end).length/samples.length;
      cells.push([last===end?"最新值":"期末值",s.end],["区间分位",rank,null,"%"],
        ["区间最高",high,dates[s.values.indexOf(high)]],["区间最低",low,dates[s.values.indexOf(low)]]);
      refs.median.hidden=false;
      refs.median.querySelector("b").textContent=format(middle);
    }else{
      const mean=samples.length?samples.reduce((a,b)=>a+b,0)/samples.length:null;
      cells.push(["期末均值",mean],["期末中位数",middle],["期末最高",ranked[0]?.end,ranked[0]?.name],
        ["期末最低",ranked.at(-1)?.end,ranked.at(-1)?.name]);
    }
    stats.innerHTML=cells.map(([title,v,note,suffix])=>{
      const num=v==null?"—":suffix?fixed(v):number(v);
      return '<div><div class="label">'+title+'</div><div class="value"><strong>'+num+'</strong>'+
        (suffix||unit)+'</div><div class="sectorDetail">'+escapeText(note||"")+'</div></div>';
    }).join("");
    const featured=crowded?[...new Set([...ranked.slice(0,3),...ranked.slice(-1)])]:series;
    series.forEach((s,i)=>{
      const index=featured.indexOf(s);
      s.color=single?"var(--blue)":index<0?"hsl("+i*137.5%360+" 60% 55%)":palette[index];
      s.focus=index>=0;
    });
    legend.innerHTML=(crowded?"<span>期末前三与末位</span>":"")+featured.map(s=>
      '<span><i style="background:'+s.color+'"></i>'+escapeText(s.name)+" <b>"+format(s.end)+"</b></span>").join("");
    const w=surface.clientWidth,h=surface.clientHeight,left=52,right=w-19;
    const min=Math.min(...series.map(s=>Math.min(...s.values.filter(v=>v!=null))));
    const max=Math.max(...series.map(s=>Math.max(...s.values.filter(v=>v!=null))));
    const floor=cumulative?Math.min(0,min):min, ceiling=cumulative?Math.max(0,max):max;
    const rough=(ceiling-floor||1)/5,mag=10**Math.floor(Math.log10(rough));
    // 极窄区间的相邻刻度也要能用四位小数区分。
    const step=Math.max(.0001,mag*[1,1.5,2,2.5,3,4,5,7.5,10].find(n=>n*mag>=rough));
    const lo=Math.floor(floor/step)*step,hi=Math.max(lo+step,Math.ceil(ceiling/step)*step);
    const x=i=>count===1?(left+right)/2:left+(right-left)*i/(count-1);
    const y=v=>16+(hi-v)*(h-55)/(hi-lo||1);
    let svg="";
    for(let i=0;i<=Math.round((hi-lo)/step);i++){
      const v=lo+i*step;
      svg+='<path stroke="'+(Math.abs(v)<1e-9?'var(--muted)':'var(--line)')+'" stroke-dasharray="4 4" d="M'+left+' '+y(v)+'H'+right+'"/><text x="0" y="'+(y(v)+4)+'">'+Number(v.toFixed(4))+(unit==="%"?"%":"")+'</text>';
    }
    const ticks=Math.min(count-1,Math.max(2,Math.floor((right-left)/108)));
    for(let j=0;j<=ticks;j++){
      const i=Math.round(j*(count-1)/(ticks||1));
      svg+='<text text-anchor="'+(j===ticks?'end':'middle')+'" x="'+x(i)+'" y="'+(h-9)+'">'+(dates[0].slice(0,4)===dates.at(-1).slice(0,4)?dates[i].slice(5):dates[i])+'</text>';
    }
    if(single){
      const line=series[0];
      svg+='<defs><linearGradient id="sectorShade" x1="0" y1="0" x2="0" y2="1"><stop stop-color="var(--blue)" stop-opacity=".19"/><stop offset="1" stop-color="var(--blue)" stop-opacity=".008"/></linearGradient></defs>';
      let segment=[];
      line.values.forEach((v,i)=>{
        if(v==null)return;
        segment.push(fixed(x(i))+","+fixed(y(v)));
        if(line.values[i+1]==null){
          svg+='<polygon points="'+x(i-segment.length+1)+','+(h-39)+' '+segment.join(" ")+' '+x(i)+','+(h-39)+'" fill="url(#sectorShade)"/>';
          segment=[];
        }
      });
    }
    if(single&&refs.median.getAttribute("aria-pressed")==="true"){
      svg+='<path d="M'+left+' '+y(middle)+'H'+right+'" stroke="var(--gold)" stroke-width="1.5" stroke-dasharray="6 5"/>';
    }
    for(const s of [...series].reverse()){
      s.path=s.values.map((v,i)=>v==null?"":(s.values[i-1]==null?"M":"L")+fixed(x(i))+","+fixed(y(v))+
        (s.values[i-1]==null&&s.values[i+1]==null?"h0":"")).join("");
      svg+='<path d="'+s.path+'" fill="none" stroke="'+s.color+'" opacity="'+(s.focus?1:.36)+'" stroke-width="'+(s.focus?2:1.15)+'" stroke-linecap="round" stroke-linejoin="round"/>';
    }
    graph.innerHTML=svg+'<g id="focusSector"></g>';
    const overlay=$("focusSector");
    let hover=count-1,active=ranked[0]||series[0];
    function inspect(i,s){
      hover=i;
      if(!s){tip.hidden=true;overlay.replaceChildren();return}
      active=s;
      overlay.innerHTML='<path stroke="var(--muted)" stroke-dasharray="4 4" d="M'+x(i)+' 14V'+(h-39)+'"/><path d="'+s.path+'" fill="none" stroke="'+s.color+'" stroke-width="3"/><circle cx="'+x(i)+'" cy="'+y(s.values[i])+'" r="5" fill="'+s.color+'" stroke="var(--paper)"/>';
      tip.innerHTML='<b>'+dates[i]+'</b><div>'+escapeText(s.name)+' '+(cumulative?pct(s.values[i]):format(s.values[i]))+'</div>'+
        (key==="index"&&baseDays.size>1?"<div>基日 "+escapeText(s.baseDay)+"</div>":"");
      tip.hidden=false;
      tip.style.left=clamp(x(i)+tip.offsetWidth+14>w?x(i)-tip.offsetWidth-14:x(i)+14,0,w-tip.offsetWidth)+"px";
      tip.style.top=clamp(y(s.values[i])-58,0,h-tip.offsetHeight)+"px";
    }
    surface.onpointermove=surface.onpointerdown=e=>{
      const rect=surface.getBoundingClientRect();
      const i=clamp(Math.round((e.clientX-rect.left-left)*(count-1)/(right-left)),0,count-1);
      const dist=s=>Math.abs(y(s.values[i])-e.clientY+rect.top);
      inspect(i,series.reduce((a,b)=>b.values[i]==null?a:!a||dist(b)<dist(a)?b:a,null));
    };
    surface.onkeydown=e=>{
      if(!["ArrowLeft","ArrowRight"].includes(e.key))return;
      e.preventDefault();
      const i=clamp(hover+(e.key==="ArrowLeft"?-1:1),0,count-1);
      inspect(i,active.values[i]==null?null:active);
    };
    surface.onpointerleave=surface.onblur=()=>{tip.hidden=true;overlay.replaceChildren()};
  }
  function refresh(){
    text("selectSectors","选择板块 · "+(selected.size===items.length?"全部":selected.size)+" ▾");
    preview=null;
    table();draw();
  }
  refresh();
  const observer=new ResizeObserver(draw);
  observer.observe(surface);
  return ()=>observer.disconnect();
}
