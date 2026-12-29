"use strict";
// 每行依次为交易日、指标值和可选指数收盘点位。日期仅按日历运算。
const $ = id => document.getElementById(id);
const all = selector => [...document.querySelectorAll(selector)];
const fixed = n => n.toFixed(2);
const signed = n => (n > 0 ? "+" : "") + fixed(n);
const color = d => d > 0 ? "up" : d < 0 ? "down" : "";
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const stamp = d => Date.parse(d+"T00:00:00Z");
const dayMs = 86400000;
function monthsAgo(day, n) {
  const d = new Date(stamp(day)), date = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth()-n);
  const next = new Date(d);
  next.setUTCMonth(d.getUTCMonth()+1, 0);
  d.setUTCDate(Math.min(date, next.getUTCDate()));
  return d.toISOString().slice(0,10);
}
const text=(id,value)=>$(id).textContent=value;
const escapeText=s=>String(s).replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;");
const valid=arr=>arr.filter(p=>p[1]!=null);
function setSource(name,stock){
  $("source").hidden=false;
  $("sources").hidden=true;
  text("source",name+" ↗");
  $("source").href=name.startsWith("中证")?"https://www.csindex.com.cn/zh-CN/indices/index-detail/"+stock:
    name==="东方财富"?"https://data.eastmoney.com/zjlx/dpzjlx.html":"https://www.baostock.com/";
}
function download(name,lines){
  const a=document.createElement("a");
  a.href=URL.createObjectURL(new Blob(["\ufeff"+lines.join("\r\n")],{type:"text/csv;charset=utf-8"}));
  a.download=name.replaceAll("/","-")+".csv";
  a.click();setTimeout(()=>URL.revokeObjectURL(a.href),2000);
}
function theme(dark){
  document.documentElement.classList.toggle("dark",dark);
  $("theme").querySelector("use").setAttribute("href",dark?"#sun":"#moon");
}
try{theme(localStorage.getItem("pe-theme")==="dark")}catch{}
$("theme").onclick=()=>{
  const dark=!document.documentElement.classList.contains("dark");
  theme(dark);
  try{localStorage.setItem("pe-theme",dark?"dark":"light")}catch{}
};
function tableOf(headers,body){
  return '<div class="scroll"><table><thead><tr>'+headers.map(v=>"<th>"+v+"</th>").join("")+
    "</tr></thead><tbody>"+body.map(cells=>"<tr>"+cells.map(v=>"<td>"+v+"</td>").join("")+"</tr>").join("")+"</tbody></table></div>";
}
function helpButton(name){
  return '<button class="icon" data-guide="'+escapeText(name)+'" title="指标说明" aria-label="'+escapeText(name)+'指标说明" aria-haspopup="dialog"><svg><use href="#info"/></svg></button>';
}
function showGuide(name,summary,groups,current){
  const dialog=$("about"),body=$("definitions");
  text("guideTitle",name+" · 指标说明");
  text("guideSummary",summary);
  const entries=Object.entries(groups);
  body.innerHTML=entries.map(([group,items])=>{
    const list="<ul>"+items.map(({label,desc,key})=>
      '<li'+(current && key===current.key?' aria-current="true"':'')+'><strong>'+escapeText(label)+'</strong>：'+escapeText(desc)+'</li>'
    ).join("")+"</ul>";
    if(entries.length===1)return list;
    // 分组较多时只展开当前组，减少小屏幕上的滚动距离。
    const open=entries.length<=3 || group===current?.group;
    return '<details'+(open?' open':'')+'><summary>'+escapeText(group)+'</summary>'+list+'</details>';
  }).join("");
  dialog.showModal();
  body.scrollTop=0;
  const active=body.querySelector('[aria-current="true"]');
  if(active && active.getBoundingClientRect().bottom>body.getBoundingClientRect().bottom){
    active.scrollIntoView({block:"center"});
  }
}
// 附表在日期切换和窗口缩放时会重新生成。
document.addEventListener("click",event=>{
  const button=event.target.closest("[data-guide]");
  if(!button)return;
  const name=button.dataset.guide,{summary,fields}=supplementGuides[name];
  showGuide(name,summary,{fields:fields.map(([label,desc])=>({label,desc}))});
});
function panel(name,content,aside=""){
  return '<section class="panel supplement"><div class="section-title"><h2>'+name+helpButton(name)+'</h2>'+aside+'</div>'+content+'</section>';
}
function pct(v){
  return v==null?"—":'<span class="'+color(v)+'">'+signed(v)+'%</span>';
}

const groups={index:"指数分析",breadth:"市场广度",money:"资金活跃",style:"市场风格"};
const defaults={index:"price",breadth:"up_pct",money:"amount",mood:"limit_up",style:"000300000852"};
let cleanups=[],currentPage;
$("marketNav").innerHTML=Object.entries(groups).map(([key,name])=>'<a href="#'+key+'">'+name+'</a>').join("");
const shortcuts=all("#marketNav a");
function highlightSection(){
  if(currentPage!=="market"||document.body.classList.contains("zoom"))return;
  const atEnd=window.scrollY+window.innerHeight>=document.documentElement.scrollHeight-1;
  const active=atEnd?shortcuts.at(-1):shortcuts.findLast(a=>$(a.hash.slice(1)).getBoundingClientRect().top<=80)||shortcuts[0];
  for(const a of shortcuts)a.setAttribute("aria-current",a===active?"location":"false");
}
window.addEventListener("scroll",highlightSection,{passive:true});
function jumpToSection(hash){
  // 兼容旧版基础估值链接。
  if(hash==="basic"){
    const select=$("index").querySelector('[data-ref="metric"]');
    if(select.querySelector('[value="pe"]')){
      select.value="pe";
      select.dispatchEvent(new Event("change"));
    }
    hash="index";
  }
  if(Object.hasOwn(groups,hash))$(hash).scrollIntoView();
  else window.scrollTo(0,0);
  highlightSection();
}
function navigate(){
  const hash=location.hash.slice(1);
  const page=hash.startsWith("industry/")?"industry":Object.hasOwn(tabs,hash)?hash:"market";
  const switchingTopic=currentPage==="industry"&&page==="industry";
  // 页内跳转不重建图表，保留用户在各个模块选择的指标和日期。
  if(page==="market"&&currentPage===page)return jumpToSection(hash);
  currentPage=page;
  cleanups.forEach(fn=>fn());
  cleanups=[];
  document.body.classList.remove("zoom");
  document.title=tabs[page]+" · 市场观察";
  all("#tabs a").forEach(a=>a.setAttribute("aria-current",a.hash==="#"+page?"page":"false"));
  $("marketNav").hidden=page!=="market";
  $("sectorPage").hidden=page!=="sector";
  $("analytics").hidden=page==="sector";
  $("sectorPage").replaceChildren();
  $("analytics").replaceChildren();
  window.scrollTo(0,0);
  if(page==="industry"){
    $("analytics").className="";
    cleanups.push(showIndustry(hash.slice("industry/".length)));
    if(switchingTopic)$("chainSelect").focus({preventScroll:true});
    return;
  }
  if(page==="sector"){
    cleanups.push(showSectors());
    return;
  }
  if(page==="market"){
    text("asOf","数据截至 "+PE_DATA.asOf);
    $("source").hidden=true;
    $("sources").hidden=false;
    $("analytics").className="overview";
    for(const key of Object.keys(groups))mountChart(key);
    jumpToSection(hash);
  }else{
    $("analytics").className="";
    mountChart(page);
  }
}
document.addEventListener("keydown",e=>{
  if(e.key==="Escape")document.querySelector('.enlarged [data-ref="expandChart"]')?.click();
});

// 单条曲线和行业多曲线共用缩放、键盘和拖动行为。各图独立定义日期映射。
function bindChartTools(root, refs, range, indexAt, update, reset){
  const $=key=>refs[key];
  const nav=$("navigator");
  let drag;
  function navIndex(e){
    const rect=nav.getBoundingClientRect();
    return indexAt(clamp((e.clientX-rect.left)/rect.width,0,1));
  }
  function resize(edge,i){
    const {first,last,end}=range();
    if(end<1)return;
    const span=Math.min(last-first,5)||1;
    if(edge==="left")update(clamp(i,0,Math.max(0,last-span)),last);
    else update(first,clamp(i,Math.min(first+span,end),end));
  }
  nav.onpointerdown=e=>{
    if(e.button!==0)return;
    const {first,last}=range(),start=navIndex(e);
    const edge=e.target.dataset.ref==="left"||e.target.dataset.ref==="right"?e.target.dataset.ref:
      start<=first?"left":start>=last?"right":"move";
    drag={edge,start,first,last};
    nav.setPointerCapture(e.pointerId);
    if(edge!=="move"&&e.target.tagName!=="BUTTON")resize(edge,start);
  };
  nav.onpointermove=e=>{
    if(!drag)return;
    const i=navIndex(e);
    if(drag.edge!=="move")return resize(drag.edge,i);
    const delta=clamp(i-drag.start,-drag.first,range().end-drag.last);
    update(drag.first+delta,drag.last+delta);
  };
  nav.onlostpointercapture=()=>{drag=null};
  nav.ondblclick=reset;
  for(const edge of ["left","right"])$(edge).onkeydown=e=>{
    if(["ArrowLeft","ArrowRight"].includes(e.key)){
      e.preventDefault();
      const {first,last}=range();
      resize(edge,(edge==="left"?first:last)+(e.key==="ArrowLeft"?-1:1));
    }
  };
  $("expandChart").onclick=()=>{
    const big=root.classList.toggle("enlarged");
    document.body.classList.toggle("zoom",big);
    $("expandChart").querySelector("use").setAttribute("href",big?"#shrink":"#expand");
    $("expandChart").title=big?"还原图表":"放大图表";
    $("expandChart").setAttribute("aria-label",$("expandChart").title);
  };
}

// 每个图表独立维护指标、日期范围和悬浮状态。模板内的引用只在本图中查询。
function mountChart(tab){
  const root=document.createElement("section");
  root.id=tab;
  root.className="widget";
  root.setAttribute("aria-label",groups[tab]||tabs[tab]);
  root.append(document.getElementById("chartTemplate").content.cloneNode(true));
  document.getElementById("analytics").append(root);
  const refs=Object.fromEntries([...root.querySelectorAll("[data-ref]")].map(el=>[el.dataset.ref,el]));
  const $=id=>refs[id];
  const all=selector=>[...root.querySelectorAll(selector)];
  const text=(id,v)=>$(id).textContent=v;
  const groupTitle=groups[tab];
  let code="000001",metric,points,days,first,last,end,period,hover,scale,vals,hi,lo,median;
  // 记录用户原始选择。切到历史较短的指标时，临时裁剪不会覆盖该选择。
  let requested=null,closeByDay;
  const get=i=>points[i];
  const value=i=>get(i)?.[1]??null;
  const diff=i=>value(i)!=null&&value(i-1)!=null?value(i)-value(i-1):null;
  const change=i=>diff(i)!=null&&value(i-1)>0?diff(i)/value(i-1)*100:null;
  const dateRange=()=>get(first)[0]+" 至 "+get(last)[0];
  function fmt(v){
    if(!Number.isFinite(v))return "—";
    // 麦克莱伦震荡值是两条均线之差，虽以“家”为单位，也要固定显示两位小数。
    if(metric.key==="mco")return fixed(v);
    if(["笔","家","板"].includes(metric.unit)&&Number.isInteger(v))return String(v);
    const precise=metric.key==="pb"||(metric.key==="roe"&&metric.source==="海龟投资")||
      (metric.unit==="倍"&&Math.abs(v)<1);
    return precise?v.toFixed(4):fixed(v);
  }
  const sampled=()=>metric.key==="pb"||metric.key==="roe";
  const showClose=()=>!$("closeLine").hidden&&$("closeLine").getAttribute("aria-pressed")==="true";
  const prefix=()=>benchmarkNames[metric.info]&&metric.group!=="相对强度"?benchmarkNames[metric.info]:"";
  const title=()=>[prefix(),metric.label].filter(Boolean).join(" · ");
  const formatDiff=i=>diff(i)==null?"—":(diff(i)>0?"+":"")+fmt(diff(i));
  const dayChange=i=>diff(i)==null?"—":formatDiff(i)+(metric.unit==="%"?" 个百分点":metric.unit);
  function choose(key){
    const items=catalogData[tab];
    const options=$("metric").options;
    const available=k=>Array.from(options).some(o=>o.value===k);
    const fallback=available(defaults[tab])?defaults[tab]:options[0].value;
    metric=items[available(key)?key:fallback];
    $("metric").value=metric.key;
    $("indices").hidden=tab!=="index";
    $("closeLine").hidden=metric.group!=="估值与盈利";
    const data=metric.values;
    const to=data.at(-1)[0];
    const begin=data.findIndex(p=>p[1]!=null);
    points=data.slice(begin);
    days=points.map(p=>stamp(p[0]));
    end=days.length-1;
    first=0;last=end;period=0;
    let rangeNote="";
    // 初次打开按每条曲线的有效历史选一年、半年或全部。手动选择“全部”后不再自动缩短。
    const months=requested?.months??([12,6].find(n=>monthsAgo(to,n)>=points[0][0])??0);
    if(months>0){
      const start=stamp(monthsAgo(to,months));
      if(start>=days[0]){
        first=days.findIndex(d=>d>=start);
        period=months;
      }else rangeNote="历史较短，已显示全部可用数据。";
    }else if(months===-1){
      const a=days.findIndex(d=>d>=requested.start),b=days.findLastIndex(d=>d<=requested.stop);
      if(a>=0&&b>=a&&valid(points.slice(a,b+1)).length){
        first=a;last=b;period=-1;
      }else rangeNote="所选日期内无观测值，已显示全部可用数据。";
    }
    text("metricTitle",groupTitle||title());

    if(!groupTitle){
      document.getElementById("asOf").textContent="数据截至 "+to;
      setSource(metric.source,metric.info);
    }
    const note=(groupTitle?metric.source+" · ":"")+metric.desc+(metric.note||"")+" 数据覆盖 "+points[0][0]+" 至 "+to+"。"+
      (sampled()&&to<PE_DATA.asOf?" 本指标尚未更新至最新指数交易日。":"");
    text("rangeNote",rangeNote);
    text("description",note);
    $("surface").setAttribute("aria-label",title()+"，按左右键查看相邻观测值");
    $("chart").setAttribute("aria-label",title());
    all(".unit").forEach(el=>el.textContent=metric.unit);
    $("periods").innerHTML=[1,3,6,12,36,60,120,240].filter(n=>monthsAgo(to,n)>=points[0][0]).map(n=>
      '<button data-month="'+n+'">'+(n>=12?n/12+"年":n+"月")+'</button>').join("")+
      '<button data-month="0">全部</button>';
    all('[data-ref="periods"] button').forEach(b=>b.onclick=()=>setPeriod(+b.dataset.month));
    render();
  }
  function sections(key){
    const items=catalogData[tab], groups={};
    for(const m of Object.values(items)){
      if(m.values.some(p=>p[1]!=null))(groups[m.group]??=[]).push(m);
    }
    $("metric").innerHTML=Object.entries(groups).map(([g,ms])=>'<optgroup label="'+g+'">'+ms.map(m=>
      '<option value="'+m.key+'">'+m.label+'</option>').join("")+'</optgroup>').join("");
    $("help").onclick=()=>showGuide(groupTitle||tabs[tab],guideSummary[tab],groups,metric);
    choose(key);
  }

  function populate(){
    if(tab==="index"){
      $("indices").innerHTML=Object.entries(benchmarkNames).filter(([k])=>benchmarks[k]?.length)
        .map(([k,v])=>'<option value="'+k+'">'+v+'</option>').join("");
      function loadIndex(){
        addBenchmark(code);
        closeByDay=new Map(benchmarks[code].map(([day,,close])=>[day,close]));
      }
      $("indices").value=code;
      $("indices").onchange=()=>{
        code=$("indices").value;
        loadIndex();
        sections(metric.key);
      };
      loadIndex();
    }
    $("metric").onchange=()=>choose($("metric").value);
    sections(defaults[tab]);
  }
  function render(){
    hideTip();
    vals=points.slice(first,last+1).map(p=>p[1]);
    const sorted=vals.filter(v=>v!=null).sort((a,b)=>a-b), n=sorted.length;
    const latest=vals.findLastIndex(v=>v!=null)+first;
    median=n?(sorted[Math.floor(n/2)]+sorted[Math.floor((n-1)/2)])/2:null;
    const rank=n?100*sorted.filter(v=>v<=value(latest)).length/n:0;
    hi=first+vals.indexOf(sorted[n-1]);lo=first+vals.indexOf(sorted[0]);
    const estimate=metric.key==="roe"&&metric.source==="海龟投资";
    text("lastLabel",(n&&latest<last?"最近有效值 · "+get(latest)[0]:last===end?"最新值":"期末值")+
       (estimate?" · 估算":""));
    text("last",n?fmt(value(latest)):"—");
    const delta=diff(latest);
    $("delta").className=color(delta);
    text("delta",n&&delta!=null?(metric.key==="pe"?signed(change(latest))+"%":formatDiff(latest)+(metric.unit==="%"?" 个百分点":"")):"");
    $("delta").title=(sampled()?"较上次观测 ":"较前一交易日 ")+dayChange(latest);
    text("rankLabel",period===60?"五年分位":"区间分位");
    text("rank",n?fixed(rank):"—");
    root.querySelector(".meter i").style.width=rank+"%";
    for(const [name,i] of [["high",hi],["low",lo]]) {
      text(name,n?fmt(value(i)):"—");text(name+"Day",n?get(i)[0]:"");
    }
    root.querySelector(".solid").textContent=metric.label+"（"+metric.unit+"）";
    $("median").querySelector("b").textContent=fmt(median);
    text("range",dateRange());text("count",n.toLocaleString("en-US")+(sampled()?" 个观测值":" 个有效交易日"));
    all('[data-ref="periods"] button').forEach(b=>b.setAttribute("aria-pressed",+b.dataset.month===period));
    draw();supplement();
  }
  // 横轴为实际日期。缺失观测在曲线上断开，不能用零值替代。
  const ratio=i=>end?(days[i]-days[0])/(days[end]-days[0]):0;
  function draw(){
    if(!metric||!root.isConnected)return;
    hideTip();
    const w=$("surface").clientWidth,h=$("surface").clientHeight, narrow=w<570;
    const overlay=showClose();
    const badgeWidth=overlay?52:Math.max(narrow?46:62,fmt(value(last)).length*7+12);
    const x0=narrow?49:65,x1=w-badgeWidth-7,y0=20,y1=h-36;
    const min=median==null?0:value(lo),max=median==null?1:value(hi);
    const spread=Math.max(max-min,Math.abs(max)*.0001,.001);
    const mag=10**Math.floor(Math.log10(spread/6));
    const step=mag*[1,1.5,2,2.5,3,4,5,7.5,10].find(v=>v*mag>=spread/6);
    const base=Math.floor(min/step)*step;
    const top=Math.max(base+step,Math.ceil(max/step)*step);
    const x=i=>first===last?(x0+x1)/2:x0+(x1-x0)*(days[i]-days[first])/(days[last]-days[first]);
    const y=v=>y1-(v-base)/(top-base)*(y1-y0);
    scale={x,y,x0,x1};
    let svg='<defs><linearGradient id="shade-'+tab+'" x1="0" x2="0" y1="0" y2="1"><stop stop-color="var(--blue)" stop-opacity=".19"/><stop offset="1" stop-color="var(--blue)" stop-opacity=".008"/></linearGradient></defs>';
    for(let j=0;j<=Math.round((top-base)/step);j++){
      const v=base+j*step,yy=y(v);
      svg+='<path d="M'+x0+' '+yy+'H'+x1+'" stroke="var(--line)" stroke-dasharray="4 4"/>'+
        '<text x="0" y="'+(yy+4)+'">'+Number(v.toFixed(4))+'</text>';
    }
    const count=Math.min(last-first, Math.max(2,Math.floor((x1-x0)/(narrow?93:137))));
    const crossYear=get(first)[0].slice(0,4)!==get(last)[0].slice(0,4);
    for(let j=0;j<=count;j++){
      const i=first+Math.round((last-first)*j/(count||1));
      const label=crossYear?get(i)[0]:get(i)[0].slice(5);
      svg+='<text text-anchor="middle" x="'+x(i)+'" y="'+(h-9)+'">'+label+'</text>';
    }
    const segment=[];
    for(let i=first;i<=last;i++){
      if(value(i)!=null)segment.push(fixed(x(i))+","+fixed(y(value(i))));
      if(segment.length && (value(i+1)==null||i===last)){
        const line=segment.join(" ");
        svg+='<polygon points="'+x(i-segment.length+1)+','+y1+' '+line+' '+x(i)+','+y1+'" fill="url(#shade-'+tab+')"/>';
        svg+=segment.length===1?'<circle cx="'+x(i)+'" cy="'+y(value(i))+'" r="2" fill="var(--blue)"/>':
          '<polyline points="'+line+'" stroke="var(--blue)" stroke-width="'+(narrow?1.55:2)+'" stroke-linejoin="round" stroke-linecap="round" fill="none"/>';
        segment.length=0;
      }
    }
    // 估值可能只有周度样本。右轴独立使用同一区间的日线，不填充估值缺失日。
    if(overlay&&last>first){
      const quotes=benchmarks[code].filter(([day,,close])=>day>=get(first)[0]&&day<=get(last)[0]&&close!=null);
      const prices=quotes.map(row=>row[2]);
      if(prices.length>1){
        const minClose=Math.min(...prices),maxClose=Math.max(...prices);
        const pad=Math.max((maxClose-minClose)*.08,.1);
        const low=minClose-pad,high=maxClose+pad;
        const line=quotes.map(([day,,close])=>{
          const xx=x0+(x1-x0)*(stamp(day)-days[first])/(days[last]-days[first]);
          return fixed(xx)+","+fixed(y0+(high-close)/(high-low)*(y1-y0));
        });
        svg+='<polyline class="closeLine" points="'+line.join(" ")+'" fill="none" stroke="var(--close)" stroke-width="1.5" stroke-linejoin="round"/>';
        for(let i=0;i<=4;i++){
          const label=high-(high-low)*i/4;
          svg+='<text class="closeTick" x="'+(x1+7)+'" y="'+(y0+(y1-y0)*i/4+4)+'">'+label.toFixed(high-low<5?1:0)+'</text>';
        }
      }
    }
    if(median!=null&&$("median").getAttribute("aria-pressed")==="true"){
      svg+='<path d="M'+x0+' '+y(median)+'H'+x1+'" stroke="var(--gold)" stroke-width="1.5" stroke-dasharray="6 5"/>';
    }
    if(median==null)svg+='<text x="50%" y="50%" text-anchor="middle">所选区间暂无有效样本</text>';
    if(median!=null)for(const i of [hi,lo]) {
      if(hi===lo||Math.abs(x(i)-x1)<35)continue;
      svg+='<circle cx="'+x(i)+'" cy="'+y(value(i))+'" r="3.6" fill="var(--paper)" stroke="var(--blue)" stroke-width="2"/>'+
        '<text class="extreme" text-anchor="middle" x="'+x(i)+'" y="'+(y(value(i))+(i===hi?-10:19))+'" paint-order="stroke" stroke="var(--paper)" stroke-width="4">'+fmt(value(i))+'</text>';
    }
    if(value(last)!=null){
      const width=badgeWidth;
      svg+='<g transform="translate('+x1+','+y(value(last))+')"><circle r="7" fill="var(--blue)" opacity=".16"/><circle r="4" stroke="var(--paper)" stroke-width="1.5" fill="var(--blue)"/>'+
      (overlay?"":'<rect x="5" y="-11" width="'+width+'" height="22" rx="5" fill="var(--blue)"/><text class="badge" x="'+(5+width/2)+'" y="4" text-anchor="middle">'+fmt(value(last))+'</text>')+'</g>';
    }
    $("graph").innerHTML=svg;
    const nav=$("navigator"),nw=nav.clientWidth,nh=nav.clientHeight;
    const data=valid(points).map(p=>p[1]);
    const high=Math.max(...data),low=Math.min(...data);
    const mini=points.map((p,i)=>p[1]==null?"":fixed(ratio(i)*nw)+","+fixed(5+(high-p[1])/(high-low||1)*(nh-10))).join(" ");
    $("preview").innerHTML='<polygon points="0,'+nh+' '+mini+' '+nw+','+nh+'" fill="var(--blue)" opacity=".09"/><polyline points="'+mini+'" stroke="var(--blue)" opacity=".55" stroke-width="1.2" fill="none"/>';
    const s=nav.querySelector(".selection");
    s.style.left=100*ratio(first)+"%";s.style.right=100*(1-ratio(last))+"%";
    $("left").title=get(first)[0];$("right").title=get(last)[0];
  }
  function nearest(t,a,b){
    while(b-a>1) {
      const m=(a+b)>>1;
      if(days[m]<t)a=m;else b=m;
    }
    return Math.abs(days[a]-t)<=Math.abs(days[b]-t)?a:b;
  }
  function hideTip(){
    hover=null;
    $("cursor").hidden=$("tip").hidden=true;
  }
  function showTip(i){
    hover=i;
    const x=scale.x(i), y=value(i)==null?120:scale.y(value(i));
    const cursor=$("cursor"), tip=$("tip");
    cursor.hidden=tip.hidden=false;
    cursor.style.left=x+"px";
    cursor.firstChild.style.top=(y-20)+"px";
    cursor.firstChild.hidden=value(i)==null;
    tip.innerHTML="<b>"+get(i)[0]+"</b><div>"+metric.label+"<b>"+fmt(value(i))+" "+metric.unit+"</b></div><div>"+(sampled()?"较上次观测":"日变化")+"<b class='"+color(diff(i))+"'>"+dayChange(i)+"</b></div>"+
      (showClose()&&closeByDay.has(get(i)[0])?"<div>收盘点位<b>"+fixed(closeByDay.get(get(i)[0]))+"</b></div>":"")+
      (metric.key==="roe"&&get(i)[3]!=null?"<div>市净率<b>"+get(i)[2].toFixed(4)+" 倍</b></div><div>估算用滚动市盈率<b>"+get(i)[3].toFixed(4)+" 倍</b></div>":"");
    const w=tip.offsetWidth;
    tip.style.left=clamp(x+w+16<$("surface").clientWidth?x+16:x-w-16,0,$("surface").clientWidth-w)+"px";
    tip.style.top=clamp(y-60,0,$("surface").clientHeight-tip.offsetHeight-20)+"px";
  }
  function inspect(e){
    const r=(e.clientX-$("surface").getBoundingClientRect().left-scale.x0)/(scale.x1-scale.x0);
    showTip(nearest(days[first]+r*(days[last]-days[first]),first,last));
  }
  $("surface").onpointermove=$("surface").onpointerdown=inspect;
  $("surface").onpointerleave=$("surface").onblur=hideTip;
  $("surface").onkeydown=e=>{
    if(e.key==="ArrowLeft"||e.key==="ArrowRight"){
      e.preventDefault();
      showTip(clamp((hover??last)+(e.key==="ArrowLeft"?-1:1),first,last));
    }
  };
  function setPeriod(month){
    requested={months:month};
    text("rangeNote","");
    period=month;
    first=month?days.findIndex(d=>d>=stamp(monthsAgo(get(end)[0],month))):0;
    last=end;
    render();
  }
  $("median").onclick=()=>{
    $("median").setAttribute("aria-pressed",$("median").getAttribute("aria-pressed")!=="true");
    draw();
  };
  $("closeLine").onclick=()=>{
    $("closeLine").setAttribute("aria-pressed",!showClose());
    text("closeLine",showClose()?"指数收盘（右轴，点）":"＋ 叠加收盘线");
    draw();
  };
  bindChartTools(root,refs,()=>({first,last,end}),
    ratio=>nearest(days[0]+ratio*(days[end]-days[0]),0,end),
    (a,b)=>{
      first=a; last=b;
      period=first===0&&last===end?0:-1;
      requested={months:period,start:days[first],stop:days[last]};
      text("rangeNote","");
      render();
    },()=>setPeriod(0));
  // 成分和日期都由原快照提供。多指数图取交集，收益比较从同一天的 100 点开始。
  const compareKeys=["000985","000300","000905","000852"];
  const compareColors=["var(--blue)","#e19a2e","#18ab8b","#9466e4"];
  const comparePrices=tab==="style"?compareKeys.map(c=>new Map(benchmarks[c].map(([day,,close])=>[day,close]))):[];
  function comparison(){
    const start=get(first)[0], stop=get(last)[0];
    const dates=[...comparePrices[0].keys()].filter(day=>day>=start&&day<=stop&&comparePrices.every(p=>p.get(day)>0));
    const length=dates.length;
    if(length<2)return "";
    const series=comparePrices.map(p=>dates.map(day=>100*p.get(day)/p.get(dates[0])));
    const lower=Math.floor(Math.min(...series.flat())),upper=Math.ceil(Math.max(...series.flat()))+0.1;
    const width=Math.max($("surface").clientWidth,270),height=216;
    const x=i=>48+(width-61)*i/(length-1);
    const y=v=>12+(upper-v)/(upper-lower)*(height-44);
    let svg="";
    for(let i=0;i<=4;i++){
      const val=lower+(upper-lower)*i/4;
      svg+='<path stroke="var(--line)" d="M48 '+y(val)+' H'+width+'"/><text x="0" y="'+(y(val)+4)+'">'+val.toFixed(1)+'</text>';
    }
    const labels=[];
    series.forEach((vs,k)=>{
      svg+='<polyline stroke="'+compareColors[k]+'" fill="none" stroke-width="1.7" stroke-linejoin="round" points="'+vs.map((v,i)=>fixed(x(i))+","+fixed(y(v))).join(" ")+'"/>';
      labels.push('<span><i style="background:'+compareColors[k]+'"></i>'+benchmarkNames[compareKeys[k]]+' <b>'+fixed(vs.at(-1))+'</b></span>');
    });
    svg+='<text x="48" y="209">'+dates[0]+'</text><text x="'+(width-12)+'" y="209" text-anchor="end">'+dates.at(-1)+'</text>';
    return panel("指数走势对比",'<div class="compare"><div>'+labels.join("")+'</div><svg viewBox="0 0 '+width+' '+height+'">'+svg+'</svg></div>',
      "期初归一为 100，按收盘点位比较");
  }
  function supplement(){
    const day=get(last)[0];
    let html="";
    if(tab==="mood"){
      const date=market.rows.find(r=>r.day===day);
      const groups=Object.entries(cohorts).map(([k,v])=>[v,date[k+"_n"]??"—",...["open","intra","close","win","loss"].map((m,i)=>{
        const n=date[k+"_"+m];return n==null?"—":i<3?pct(n):fixed(n)+"%";
      })]);
      const levels=market.ladder[day]||{};
      const ladder=[...new Set(Object.values(levels))].sort((a,b)=>b-a).map(n=>{
        const names=Object.keys(levels).filter(c=>levels[c]===n);
        return '<details class="board" '+(n>=3?"open":"")+'><summary>'+n+' 板 · '+names.length+' 家</summary><div>'+
         names.map(c=>'<button class="ladderStock" aria-haspopup="dialog" data-stock="'+escapeText(c.slice(3))+'" data-day="'+day+'">'+
           escapeText(StockStore.getStock(c).name)+" "+escapeText(c.slice(3))+'</button>').join("")+'</div></details>';
      }).join("");
      html=panel("昨日强势股今日表现",tableOf(supplementGuides["昨日强势股今日表现"].fields.map(f=>f[0]),groups),day)
        +panel("连板梯队",ladder||'<p>该日期无可用涨停记录</p>',day+" · 简称按最新名单");
    }else if(tab==="style"){
      html=comparison();
      const rows=[];
      for(const [key,label] of Object.entries(benchmarkNames)){
        const p=benchmarks[key],i=p?.findIndex(t=>t[0]===day);
        if(!(i>=0))continue;
        rows.push([label,fixed(p[i][2]),p[i][1]?fixed(p[i][1]):"—",...[1,5,20,60,250].map(n=>
          i<n?"—":pct((p[i][2]/p[i-n][2]-1)*100))]);
      }
      html+=panel("宽基与风格对比",tableOf(supplementGuides["宽基与风格对比"].fields.map(f=>f[0]),rows),day);
    }
    $("extra").innerHTML=html;
  }


  populate();
  const observer=new ResizeObserver(()=>{draw();if(tab==="style")supplement()});
  observer.observe($("surface"));
  cleanups.push(()=>observer.disconnect());
}

$("tabs").innerHTML=Object.entries(tabs).map(([k,v])=>'<a href="#'+k+'">'+v+'</a>').join("");
if(market.asOf!==PE_DATA.asOf||market.warnings.length){
  $("warning").hidden=false;
  text("warning","指数截至 "+PE_DATA.asOf+"，沪深全市场截至 "+market.asOf+"。"+(market.warnings.length?"部分数据未同步："+market.warnings.join("、"):""));
}
window.addEventListener("hashchange",navigate);
navigate();
