"use strict";

// 各专题脚本按加载顺序注册，键同时用作分享链接中的稳定标识。
const industryTopics = {};

// 专题只使用随站发布的资料。切换环节时保留地图、键盘焦点与搜索框。
function showIndustry(topic){
  const host=$("analytics"), footer=document.querySelector("footer");
  const previousWarning=$("warning").hidden;
  $("warning").hidden=footer.hidden=true;
  text("asOf","专题资料 · 手动更新");
  const key=Object.hasOwn(industryTopics,topic)?topic:"pcb";
  const {title,question,overview,stages,nodes}=industryTopics[key];
  const h=escapeText;
  const companyName=f=>StockStore.getStock(f.code).name;
  // 同一家公司可以承担多种角色。公司只计一次，证据按环节保留。
  const companies=new Map();
  for(const n of nodes)for(const f of n.firms){
    if(!companies.has(f.code))companies.set(f.code,{name:companyName(f),roles:[]});
    companies.get(f.code).roles.push({node:n,tag:f.tag});
  }
  const byId=new Map(nodes.map(n=>[n.id,n]));
  const nodeButton=n=>`<button type="button" data-node="${n.id}" aria-controls="chainDetail">
    <strong>${h(n.name)}</strong><span>${n.firms.map(f=>h(companyName(f))).join(" · ")}</span></button>`;
  host.innerHTML=`<div class="industry">
    <div class="chainHeading">
      <div><h1 id="chainHeading">产业链地图</h1><p>${h(question)}</p></div>
      <div class="chainControls">
        <select id="chainSelect" aria-label="选择产业链">
          ${Object.entries(industryTopics).map(([id,t])=>
            `<option value="${h(id)}"${id===key?" selected":""}>${h(t.title)}</option>`).join("")}
        </select>
        <div class="chainLookup" role="search">
          <input type="search" id="chainSearch" aria-label="搜索当前产业链的环节、公司或股票代码" placeholder="搜索环节、公司或股票代码" autocomplete="off" aria-controls="chainMatches">
          <div id="chainMatches" hidden></div>
        </div>
      </div>
    </div>
    <section class="panel chainOverview" aria-labelledby="chainHeading">
      <div id="chainMap" style="--stages:${stages.length}">
        <svg aria-hidden="true"></svg>
        ${stages.map((stage,i)=>`<div class="chainStage">
          <div class="stageLabel"><span>0${i+1}</span>${h(stage)}</div>
          <div>${nodes.filter(n=>n.stage===i).map(nodeButton).join("")}</div>
        </div>`).join("")}
      </div>
      <div class="chainNote chainTitle"><span>点击环节查看研究判断与公司公告。上下游表示产品用途或加工关系，企业之间的供货关系需另行核实。</span>
        <span>${nodes.length} 个环节 · ${companies.size} 家 A 股公司</span></div>
      <div class="chainWatch"><b>研究重点</b> ${h(overview)}</div>
      <details class="chainIndex">
        <summary>标的汇总 <span>${companies.size} 家公司 · 点击环节查看披露依据</span></summary>
        <div>${Array.from(companies,([code,c])=>`
          <div><strong>${h(c.name)} <small>${h(code)}</small></strong>
          <div>${c.roles.map(({node,tag})=>`<button type="button" data-code="${h(code)}" data-node="${node.id}">${h(node.name)} · ${h(tag)}</button>`).join("")}</div></div>`).join("")}</div>
      </details>
    </section>
    <div id="chainDetail" aria-live="polite"></div>
    <p class="chainEnd">本专题按所列公告人工整理，样本有限。假设与情景仅供研究，未核实的订单和利润不作推算。</p>
  </div>`;

  document.title=title+" · 产业分析 · 市场观察";
  $("chainSelect").onchange=e=>{
    const next=e.target.value;
    location.hash=next==="pcb"?"industry":"industry/"+next;
  };
  const map=$("chainMap"), detail=$("chainDetail");
  const buttons=new Map(all("#chainMap [data-node]").map(b=>[b.dataset.node,b]));
  let selected;
  // 按按钮实际位置连线，窄屏改用分层排列，在详情中保留前后环节。
  function draw(){
    const svg=map.querySelector("svg");
    if(!svg.getClientRects().length)return;
    const rect=map.getBoundingClientRect();
    const edges=[];
    for(const n of nodes){
      const a=buttons.get(n.id).getBoundingClientRect();
      for(const id of n.to){
        const b=buttons.get(id).getBoundingClientRect();
        const x=a.right-rect.left, y=a.top+a.height/2-rect.top;
        const end=b.left-rect.left-4, target=b.top+b.height/2-rect.top, mid=(x+end)/2;
        const active=n.id===selected.id||id===selected.id;
        edges.push(`<path class="${active?"linked":""}" d="M${x} ${y} C${mid} ${y} ${mid} ${target} ${end} ${target} m-5 -4 5 4 -5 4"/>`);
      }
    }
    svg.innerHTML=edges.join("");
  }
  function evidence(f){
    const links=f.sources.map(([label,url])=>{
      const date=url.split("/")[4],page=url.split("#page=")[1];
      return `<a href="${h(url)}" target="_blank" rel="noopener">${h(label)} · 第 ${h(page)} 页 ↗ <time>${h(date)}</time></a>`;
    });
    return `<article class="panel chainFirm">
      <div class="chainTitle"><h3><button type="button" class="memberLink" aria-haspopup="dialog" data-stock="${h(f.code)}">${h(companyName(f))} <small>${h(f.code)}</small></button></h3><span>${h(f.tag)}</span></div>
      <p>${h(f.fact)}</p><p><b>还需核实</b>　${h(f.limit)}</p>
      <div class="chainLinks">${links.join("")}</div>
    </article>`;
  }
  function renderCase(f){
    const c=f.case;
    // 亿元 / 万米 × 10,000 = 元/米。产品结构变化也会改变每米收入。
    const unit=c.revenueYi*10000/c.volumeWanM;
    const mixChange=((100+c.revenueGrowthPct)/(100+c.volumeGrowthPct)-1)*100;
    return `<section class="panel chainCase">
      <div class="chainTitle"><h2>量价拆解 · ${h(companyName(f))}${h(c.product)}</h2><span>${h(c.period)}</span></div>
      <p>公司披露销量 ${c.volumeWanM.toLocaleString("zh-CN")} 万米，同比增长 ${c.volumeGrowthPct}%。收入 ${c.revenueYi} 亿元，同比增长 ${c.revenueGrowthPct}%。</p>
      <p>由此估算，每米收入约 <b>${fixed(unit)} 元</b>，同比增长约 <b>${fixed(mixChange)}%</b>。高规格产品占比提升也会拉高均值，单一品种的涨价幅度仍待核实。</p>
      <p>该业务占集团同期约 ${c.groupRevenueYi} 亿元营收的 <b>${fixed(100*c.revenueYi/c.groupRevenueYi)}%</b>。判断对集团利润的影响还需要这项业务的成本和毛利率。</p>
      <div class="chainCalc">
        <div><div class="chainTitle"><h3>同样长的报告期内，收入会如何变化？</h3><button id="chainReset">重置</button></div>
        ${[["qty","销量变化"],["unit","每米收入变化"]].map(([key,label])=>`
          <label>${label}<output id="${key}Value" for="${key}Shift"></output>
          <input type="range" id="${key}Shift" min="-50" max="50" value="0" step="1"></label>`).join("")}
        </div>
        <div class="caseOutput">情景收入<strong id="caseRevenue"></strong><span id="caseChange"></span></div>
      </div>
      <p class="chainNote">以披露期为基准，仅改变销量和每米收入。滑块为自选假设，结果不代表公司预测。</p>
    </section>`;
  }
  function bindCase(c){
    function update(){
      const qty=$("qtyShift").valueAsNumber, unit=$("unitShift").valueAsNumber;
      text("qtyValue",qty+"%");
      text("unitValue",unit+"%");
      const revenue=c.revenueYi*(1+qty/100)*(1+unit/100);
      text("caseRevenue",fixed(revenue)+" 亿元");
      text("caseChange","较基准 "+signed(revenue-c.revenueYi)+" 亿元");
    }
    $("qtyShift").oninput=$("unitShift").oninput=update;
    $("chainReset").onclick=()=>{
      $("qtyShift").value=$("unitShift").value=0;
      update();
    };
    update();
  }
  function choose(id,term=""){
    selected=byId.get(id);
    for(const [key,button] of buttons)button.setAttribute("aria-pressed",key===id);
    const n=selected, example=n.firms.find(f=>f.case);
    const matched=f=>term && (companyName(f).includes(term)||f.code.includes(term));
    const ordered=term?[...n.firms].sort((a,b)=>matched(b)-matched(a)):n.firms;
    const related=(label,list)=>list.length?`<div>${label} ${list.map(v=>
      `<button data-node="${v.id}">${h(v.name)}</button>`).join("")}</div>`:"";
    detail.innerHTML=`
      <section class="panel chainStudy">
        <div class="chainTitle"><h2>${h(n.name)}</h2><div class="chainRelated">
          ${related("上游",nodes.filter(v=>v.to.includes(id)))}
          ${related("下游",n.to.map(key=>byId.get(key)))}
        </div></div>
        <p>${h(n.role)}</p>
        <div class="chainTests">${[["瓶颈假设",n.bottleneck],["预期如何兑现",n.confirm],["何时推翻判断",n.reject]]
          .map(([label,body])=>`<div><h3>${label}</h3><p>${h(body)}</p></div>`).join("")}</div>
        <div class="chainWatch"><b>下一步跟踪</b> ${h(n.watch)}</div>
      </section>
      <h2 class="firmTitle">相关 A 股与披露依据</h2>
      <div class="chainFirms">${ordered.map(evidence).join("")}</div>
      ${example?renderCase(example):""}`;
    if(example)bindCase(example.case);
    draw();
  }
  const search=$("chainSearch"), matches=$("chainMatches");
  function lookup(){
    const term=search.value.trim().toLowerCase();
    const hits=nodes.filter(n=>[n.name,...n.firms.flatMap(f=>[companyName(f),f.code])].some(s=>s.toLowerCase().includes(term)));
    matches.hidden=!term;
    matches.innerHTML=hits.map(n=>`<button data-node="${n.id}">${h(n.name)}<span>${n.firms.map(f=>h(companyName(f)+" "+f.code)).join("、")}</span></button>`).join("")
      ||"<p>本专题未收录该环节或公司</p>";
  }
  search.oninput=search.onfocus=lookup;
  search.onkeydown=e=>{
    if(e.key==="Enter"&&!e.isComposing&&!matches.hidden){
      // 焦点即将移到地图，避免同一次回车又触发地图按钮。
      e.preventDefault();
      matches.querySelector("button")?.click();
    }
  };
  const root=host.firstElementChild;
  root.onkeydown=e=>{
    if(e.key==="Escape"&&!matches.hidden){search.focus();matches.hidden=true;}
  };
  root.onclick=e=>{
    const button=e.target.closest("[data-node]");
    if(!button)return;
    const fromMap=map.contains(button);
    const term=button.dataset.code||(matches.contains(button)?search.value.trim():"");
    search.value="";
    matches.hidden=true;
    const id=button.dataset.node;
    choose(id,term);
    if(!fromMap)buttons.get(id).focus({preventScroll:true});
    if(detail.getBoundingClientRect().top>window.innerHeight-170||!fromMap)
      detail.scrollIntoView({block:"start"});
  };
  const dismiss=e=>{if(!e.target.closest(".chainLookup"))matches.hidden=true;};
  document.addEventListener("pointerdown",dismiss);
  document.addEventListener("focusin",dismiss);
  choose(nodes[0].id);
  const observer=new ResizeObserver(draw);
  observer.observe(map);
  return ()=>{
    observer.disconnect();
    document.removeEventListener("pointerdown",dismiss);
    document.removeEventListener("focusin",dismiss);
    footer.hidden=false;
    $("warning").hidden=previousWarning;
  };
}
