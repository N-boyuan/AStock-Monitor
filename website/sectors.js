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
  const end=days.length-1;
  let first=periods.includes(60)?days.length-60:0,last=end,order="1",direction=-1;
  const selected=new Set(items);
  host.innerHTML=`
    <div class="heading"><h2>行业表现${helpButton("行业走势")}</h2>
      <div class="industry-actions">
        <button id="selectSectors" aria-haspopup="dialog"></button>
        <select id="sectorMetric" aria-label="切换行业指标">${Object.entries(sectorMetrics).map(([key,m])=>
          '<option value="'+key+'">'+m.label+'</option>').join("")}</select>
        <button id="sectorExport">导出 CSV</button>
      </div>
    </div>
    <div id="sectorChart"></div>
    <div class="section-title"><h2>行业排名${helpButton("行业排名")}</h2><span>截至 ${escapeText(market.sectorDay)} · 点击列名排序 · 估值中位数仅计正值</span></div>
    <section class="panel sectorTable"><div class="scroll"><table><thead><tr id="sort"></tr></thead>
      <tbody id="sectorRows"></tbody></table></div></section>
    <dialog id="sectorPicker">
      <div class="toolbar"><h2>选择行业</h2><button id="closePicker" aria-label="关闭">×</button></div>
      <input type="search" id="searchSectors" placeholder="搜索行业名称或代码" aria-label="搜索行业">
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
    const key=metric.value, {label,unit,desc}=sectorMetrics[key];
    const cumulative=key==="daily";
    const number=v=>cumulative?signed(v):key==="share"&&v<0.1?v.toFixed(4):fixed(v);
    const format=v=>v==null?"—":number(v)+unit;
    const baseDays=new Set([...selected].map(item=>item.baseDay));
    const base=key==="index"?(baseDays.size===1?"基日 "+[...baseDays][0]+"。":"各行业基日见悬浮提示。"):"";
    chart.querySelector(".solid").textContent=label+"（"+unit+"）";
    chart.setAttribute("aria-label",label);
    text("sectorNote","BaoStock · "+base+desc);
    surface.setAttribute("aria-label",label+"，指向曲线或使用左右键查看详情");
    drawPreview(key);
    const period=last-first+1;
    const series=[];
    all("[data-days]").forEach(b=>b.setAttribute("aria-pressed",last===end&&+b.dataset.days===period));
    for(const item of selected){
      let values;
      if(cumulative){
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
    text("sectorCount","显示 "+series.length+" / "+selected.size+" 个行业");
    const legend=$("sectorLegend");
    stats.hidden=!series.length;
    refs.median.hidden=true;
    surface.onkeydown=null;
    if(!series.length){
      legend.textContent="所选区间暂无可用数据，请调整日期或行业。";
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
    text("selectSectors","选择行业 · "+(selected.size===items.length?"全部":selected.size)+" ▾");
    preview=null;
    table();draw();
  }
  refresh();
  const observer=new ResizeObserver(draw);
  observer.observe(surface);
  return ()=>observer.disconnect();
}
