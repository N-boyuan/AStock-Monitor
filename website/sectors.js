"use strict";
// 仅累计涨跌幅随区间起点重新计算，其余指标按真实日期截取已发布的序列。
function showSectors(){
  const host=$("sectorPage");
  setSource("BaoStock");
  text("asOf","数据截至 "+(market.sectorDay||"暂无"));
  const days=market.sectorDays||[];
  const items=[...market.industries].sort((a,b)=>a.name.localeCompare(b.name,"zh"));
  if(!days.length||!items.length){
    host.innerHTML="<p>暂无完整的行业数据，请更新市场快照。</p>";
    return ()=>{};
  }
  const periods=[5,10,20,60,120].filter(n=>n<days.length);
  let period=periods.includes(60)?60:days.length,order="1",direction=-1;
  const selected=new Set(items);
  host.innerHTML=`
    <div class="heading"><h1>行业表现</h1>
      <div class="industry-actions">
        <button id="selectSectors" aria-haspopup="dialog"></button>
        <select id="sectorMetric" aria-label="切换行业指标">${Object.entries(sectorMetrics).map(([key,m])=>
          '<option value="'+key+'">'+m.label+'</option>').join("")}</select>
        <button id="sectorExport">导出 CSV</button>
      </div>
    </div>
    <section class="panel sectorPlot">
      <div class="toolbar">
        <h2><span id="sectorLabel"></span><small id="sectorUnit"></small>${helpButton("行业走势")}</h2>
        <div id="sectorPeriods">${[...periods,days.length].map(n=>
          '<button data-days="'+n+'">'+(n===days.length?'全部':n+' 日')+'</button>').join('')}</div>
      </div>
      <div id="sectorLegend"></div>
      <div id="sectorSurface" class="surface">
        <svg id="sectorGraph"></svg><div id="sectorTip" hidden></div>
      </div>
      <div class="caption"><span id="sectorDates"></span><span id="sectorCount"></span></div>
      <p id="sectorNote"></p>
    </section>
    <div class="section-title"><h2>行业排名${helpButton("行业排名")}</h2><span>点击列名排序 · 估值中位数仅计正值</span></div>
    <section class="panel sectorTable"><div class="scroll"><table><thead><tr id="sort"></tr></thead>
      <tbody id="sectorRows"></tbody></table></div></section>
    <dialog id="sectorPicker">
      <div class="toolbar"><h2>选择行业</h2><button id="closePicker" aria-label="关闭">×</button></div>
      <input type="search" id="searchSectors" placeholder="搜索行业名称或代码" aria-label="搜索行业">
      <div class="toolbar"><div><button id="allSectors">全选</button> <button id="clearSectors">清空</button></div><span id="chosenCount"></span></div>
      <div id="sectorOptions"></div>
      <div class="pickerFoot"><button id="cancelPicker">取消</button><button id="applySectors">确定</button></div>
    </dialog>`;
  const picker=$("sectorPicker");
  const options=$("sectorOptions");
  const search=$("searchSectors");
  options.innerHTML=items.map((r,i)=>'<label><input type="checkbox" value="'+i+'">'+escapeText(r.name)+'</label>').join("");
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
    boxes.forEach((b,i)=>b.parentNode.hidden=!items[i].name.toLowerCase().includes(q));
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
  const cols=["name","1","5","10","20","60","n","amount","turn","up","boards","pe","pb"];
  const headers=Object.fromEntries(cols.map((key,i)=>[key,supplementGuides["行业排名"].fields[i][0]]));
  const rates=["1","5","10","20","60","turn","up"];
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
      if(/^\d+$/.test(c))return '<td style="background:color-mix(in srgb,var(--'+(v>=0?"up":"down")+') '+Math.min(22,Math.abs(v)*3)+'%,transparent)">'+pct(v)+'</td>';
      return "<td>"+escapeText(formatted(v,c))+"</td>";
    }).join("")+"</tr>").join("");
  }
  $("sectorExport").onclick=()=>download("行业表现_"+market.sectorDay,[cols.map(c=>headers[c]).join(","),
    ...rows.map(r=>cols.map(c=>c==="name"?'"'+r.name.replaceAll('"','""')+'"':formatted(r[c],c)).join(","))]);
  all("[data-days]").forEach(b=>b.onclick=()=>{period=+b.dataset.days;draw()});
  const metric=$("sectorMetric");
  if(!items.some(item=>item.history?.index))metric.value="daily";
  metric.onchange=()=>draw();
  const graph=$("sectorGraph"),surface=$("sectorSurface"),tip=$("sectorTip");
  const palette=["#3979fb","#ee8d27","#12ab93","#975dda","#df526e","#14a2d8","#a78840","#da61b0"];
  function draw(){
    tip.hidden=true;
    const key=metric.value, {label,unit,desc}=sectorMetrics[key];
    const cumulative=key==="daily";
    const format=v=>v==null?"—":(cumulative?signed(v):key==="share"&&v<0.1?v.toFixed(4):fixed(v))+unit;
    const baseDays=new Set([...selected].map(item=>item.baseDay));
    const base=key==="index"?(baseDays.size===1?"基日 "+[...baseDays][0]+"。":"各行业基日见悬浮提示。"):"";
    text("sectorLabel",label);
    text("sectorUnit","（"+unit+"）");
    text("sectorNote",base+desc);
    surface.setAttribute("aria-label",label+"，指向曲线查看详情");
    const series=[];
    all("[data-days]").forEach(b=>b.setAttribute("aria-pressed",+b.dataset.days===period));
    for(const item of selected){
      let values;
      if(cumulative){
        const changes=item.daily.slice(-period);
        if(changes.some(v=>v==null)||changes.length!==period)continue;
        let wealth=1;
        values=changes.map(p=>100*((wealth*=1+p/100)-1));
      }else{
        values=item.history?.[key]?.slice(-period);
        if(values?.length!==period||!values.some(v=>v!=null))continue;
      }
      series.push({name:item.name,baseDay:item.baseDay,values,end:values.at(-1)});
    }
    // MA20 预热等共同空白期不占横轴；单一行业的缺口保持断线。
    const offset=series.length?Math.min(...series.map(s=>s.values.findIndex(v=>v!=null))):0;
    const dates=days.slice(-period+offset),count=dates.length;
    for(const s of series)s.values=s.values.slice(offset);
    text("sectorDates",dates[0]+" 至 "+dates.at(-1));
    text("sectorCount","显示 "+series.length+" / "+selected.size+" 个行业");
    const legend=$("sectorLegend");
    if(!series.length){
      legend.textContent="所选区间暂无可用数据，请调整日期或行业。";
      graph.replaceChildren();
      surface.onpointermove=surface.onpointerdown=null;
      return;
    }
    series.sort((a,b)=>(b.end??-Infinity)-(a.end??-Infinity));
    const crowded=series.length>8;
    const ranked=series.filter(s=>s.end!=null);
    const featured=crowded?[...new Set([...ranked.slice(0,3),...ranked.slice(-1)])]:series;
    series.forEach((s,i)=>{
      const index=featured.indexOf(s);
      s.color=index<0?"hsl("+i*137.5%360+" 60% 55%)":palette[index];
      s.focus=index>=0;
    });
    legend.innerHTML=(crowded?"<span>期末前三与末位</span>":"")+featured.map(s=>
      '<span><i style="background:'+s.color+'"></i>'+escapeText(s.name)+" <b>"+format(s.end)+"</b></span>").join("");
    const w=surface.clientWidth,h=surface.clientHeight,left=52,right=w-19;
    const min=Math.min(...series.map(s=>Math.min(...s.values.filter(v=>v!=null))));
    const max=Math.max(...series.map(s=>Math.max(...s.values.filter(v=>v!=null))));
    const floor=cumulative?Math.min(0,min):min, ceiling=cumulative?Math.max(0,max):max;
    const rough=(ceiling-floor||1)/5,mag=10**Math.floor(Math.log10(rough));
    const step=mag*[1,1.5,2,2.5,3,4,5,7.5,10].find(n=>n*mag>=rough);
    const lo=Math.floor(floor/step)*step,hi=Math.max(lo+step,Math.ceil(ceiling/step)*step);
    const x=i=>count===1?(left+right)/2:left+(right-left)*i/(count-1);
    const y=v=>16+(hi-v)*(h-55)/(hi-lo||1);
    let svg="";
    for(let i=0;i<=Math.round((hi-lo)/step);i++){
      const v=lo+i*step;
      svg+='<path stroke="'+(Math.abs(v)<1e-9?'var(--muted)':'var(--line)')+'" stroke-dasharray="4 4" d="M'+left+' '+y(v)+'H'+right+'"/><text x="0" y="'+(y(v)+4)+'">'+Number(v.toFixed(6))+(unit==="%"?"%":"")+'</text>';
    }
    const ticks=Math.min(count-1,Math.max(2,Math.floor((right-left)/108)));
    for(let j=0;j<=ticks;j++){
      const i=Math.round(j*(count-1)/(ticks||1));
      svg+='<text text-anchor="'+(j===ticks?'end':'middle')+'" x="'+x(i)+'" y="'+(h-9)+'">'+(dates[0].slice(0,4)===dates.at(-1).slice(0,4)?dates[i].slice(5):dates[i])+'</text>';
    }
    for(const s of [...series].reverse()){
      s.path=s.values.map((v,i)=>v==null?"":(s.values[i-1]==null?"M":"L")+fixed(x(i))+","+fixed(y(v))+
        (s.values[i-1]==null&&s.values[i+1]==null?"h0":"")).join("");
      svg+='<path d="'+s.path+'" fill="none" stroke="'+s.color+'" opacity="'+(s.focus?1:.36)+'" stroke-width="'+(s.focus?2:1.15)+'" stroke-linecap="round" stroke-linejoin="round"/>';
    }
    graph.innerHTML=svg+'<g id="focusSector"></g>';
    const overlay=$("focusSector");
    surface.onpointermove=surface.onpointerdown=e=>{
      const rect=surface.getBoundingClientRect();
      const i=clamp(Math.round((e.clientX-rect.left-left)*(count-1)/(right-left)),0,count-1);
      const dist=s=>Math.abs(y(s.values[i])-e.clientY+rect.top);
      const s=series.reduce((a,b)=>b.values[i]==null?a:!a||dist(b)<dist(a)?b:a,null);
      if(!s){tip.hidden=true;overlay.replaceChildren();return}
      overlay.innerHTML='<path stroke="var(--muted)" stroke-dasharray="4 4" d="M'+x(i)+' 14V'+(h-39)+'"/><path d="'+s.path+'" fill="none" stroke="'+s.color+'" stroke-width="3"/><circle cx="'+x(i)+'" cy="'+y(s.values[i])+'" r="5" fill="'+s.color+'" stroke="var(--paper)"/>';
      tip.innerHTML='<b>'+dates[i]+'</b><div>'+escapeText(s.name)+' '+(cumulative?pct(s.values[i]):format(s.values[i]))+'</div>'+
        (key==="index"&&baseDays.size>1?"<div>基日 "+escapeText(s.baseDay)+"</div>":"");
      tip.hidden=false;
      tip.style.left=clamp(x(i)+tip.offsetWidth+14>w?x(i)-tip.offsetWidth-14:x(i)+14,0,w-tip.offsetWidth)+"px";
      tip.style.top=clamp(y(s.values[i])-58,0,h-tip.offsetHeight)+"px";
    };
    surface.onpointerleave=()=>{tip.hidden=true;overlay.replaceChildren()};
  }
  function refresh(){
    text("selectSectors","选择行业 · "+(selected.size===items.length?"全部":selected.size)+" ▾");
    table();draw();
  }
  refresh();
  const observer=new ResizeObserver(draw);
  observer.observe(surface);
  return ()=>observer.disconnect();
}
