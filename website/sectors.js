"use strict";
// 每个行业只传一列日收益。图表在选定区间内重新计算累计涨跌幅，逐日等权再平衡。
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
        <button id="sectorExport">导出 CSV</button>
      </div>
    </div>
    <section class="panel sectorPlot">
      <div class="toolbar">
        <h2>累计涨跌幅 <small>（%）</small></h2>
        <div id="sectorPeriods">${[...periods,days.length].map(n=>
          '<button data-days="'+n+'">'+(n===days.length?'全部':n+' 日')+'</button>').join('')}</div>
      </div>
      <div id="sectorLegend"></div>
      <div id="sectorSurface" class="surface" aria-label="行业累计涨跌幅，指向曲线查看详情">
        <svg id="sectorGraph"></svg><div id="sectorTip" hidden></div>
      </div>
      <div class="caption"><span id="sectorDates"></span><span id="sectorCount"></span></div>
      <p>按各交易日生效的证监会行业分类，取行业内有效交易股票的平均涨跌幅，再逐日复利计算。区间首日涨跌幅计入累计值。缺少任一日数据的行业不参与该区间对比。</p>
    </section>
    <div class="section-title"><h2>行业排名</h2><span>点击列名排序 · 估值中位数仅计正值</span></div>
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
  const headers={name:"证监会行业",1:"当日",5:"5 日",10:"10 日",20:"20 日",60:"60 日",n:"样本数",amount:"成交额（亿元）",turn:"换手率",up:"上涨占比",boards:"涨停（家）",pe:"PE（倍）",pb:"PB（倍）"};
  const cols=["name","1","5","10","20","60","n","amount","turn","up","boards","pe","pb"];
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
  const graph=$("sectorGraph"),surface=$("sectorSurface"),tip=$("sectorTip");
  const palette=["#3979fb","#ee8d27","#12ab93","#975dda","#df526e","#14a2d8","#a78840","#da61b0"];
  function draw(){
    tip.hidden=true;
    const dates=days.slice(-period);
    const series=[];
    all("[data-days]").forEach(b=>b.setAttribute("aria-pressed",+b.dataset.days===period));
    for(const item of selected){
      const changes=item.daily.slice(-period);
      if(changes.some(v=>v==null)||changes.length!==period)continue;
      let wealth=1;
      const values=changes.map(p=>100*((wealth*=1+p/100)-1));
      series.push({name:item.name,values,end:values.at(-1)});
    }
    text("sectorDates",dates[0]+" 至 "+dates.at(-1));
    text("sectorCount","显示 "+series.length+" / "+selected.size+" 个行业");
    const legend=$("sectorLegend");
    if(!series.length){
      legend.textContent="该区间缺少完整数据，请缩短时间范围。";
      graph.replaceChildren();
      surface.onpointermove=surface.onpointerdown=null;
      return;
    }
    series.sort((a,b)=>b.end-a.end);
    const crowded=series.length>8;
    const featured=crowded?[...series.slice(0,3),series.at(-1)]:series;
    series.forEach((s,i)=>{
      const index=featured.indexOf(s);
      s.color=index<0?"hsl("+i*137.5%360+" 60% 55%)":palette[index];
      s.focus=index>=0;
    });
    legend.innerHTML=(crowded?"<span>区间前三与末位</span>":"")+featured.map(s=>
      '<span><i style="background:'+s.color+'"></i>'+escapeText(s.name)+" <b>"+signed(s.end)+"%</b></span>").join("");
    const w=surface.clientWidth,h=surface.clientHeight,left=52,right=w-19;
    const min=Math.min(0,...series.map(s=>Math.min(...s.values)));
    const max=Math.max(0,...series.map(s=>Math.max(...s.values)));
    const rough=(max-min||1)/5,mag=10**Math.floor(Math.log10(rough));
    const step=mag*[1,1.5,2,2.5,3,4,5,7.5,10].find(n=>n*mag>=rough);
    const lo=Math.floor(min/step)*step,hi=Math.ceil(max/step)*step;
    const x=i=>left+(right-left)*i/(period-1||1);
    const y=v=>16+(hi-v)*(h-55)/(hi-lo||1);
    let svg="";
    for(let i=0;i<=Math.round((hi-lo)/step);i++){
      const v=lo+i*step;
      svg+='<path stroke="'+(Math.abs(v)<1e-9?'var(--muted)':'var(--line)')+'" stroke-dasharray="4 4" d="M'+left+' '+y(v)+'H'+right+'"/><text x="0" y="'+(y(v)+4)+'">'+Number(v.toFixed(4))+'%</text>';
    }
    const ticks=Math.min(period-1,Math.max(2,Math.floor((right-left)/108)));
    for(let j=0;j<=ticks;j++){
      const i=Math.round(j*(period-1)/(ticks||1));
      svg+='<text text-anchor="'+(j===ticks?'end':'middle')+'" x="'+x(i)+'" y="'+(h-9)+'">'+dates[i].slice(5)+'</text>';
    }
    for(const s of [...series].reverse()){
      s.path=s.values.map((v,i)=>fixed(x(i))+","+fixed(y(v))).join(" ");
      svg+='<polyline points="'+s.path+'" fill="none" stroke="'+s.color+'" opacity="'+(s.focus?1:.36)+'" stroke-width="'+(s.focus?2:1.15)+'" stroke-linejoin="round"/>';
    }
    graph.innerHTML=svg+'<g id="focusSector"></g>';
    const overlay=$("focusSector");
    surface.onpointermove=surface.onpointerdown=e=>{
      const rect=surface.getBoundingClientRect();
      const i=clamp(Math.round((e.clientX-rect.left-left)*(period-1)/(right-left)),0,period-1);
      const dist=s=>Math.abs(y(s.values[i])-e.clientY+rect.top);
      const s=series.reduce((a,b)=>dist(a)<=dist(b)?a:b);
      overlay.innerHTML='<path stroke="var(--muted)" stroke-dasharray="4 4" d="M'+x(i)+' 14V'+(h-39)+'"/><polyline points="'+s.path+'" fill="none" stroke="'+s.color+'" stroke-width="3"/><circle cx="'+x(i)+'" cy="'+y(s.values[i])+'" r="5" fill="'+s.color+'" stroke="var(--paper)"/>';
      tip.innerHTML='<b>'+dates[i]+'</b><div>'+escapeText(s.name)+' '+pct(s.values[i])+'</div>';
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
