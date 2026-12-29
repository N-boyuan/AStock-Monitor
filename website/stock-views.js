"use strict";
// 连板梯队、排名表和个股详情共用同一份成分索引。弹窗内部切换，保留外层图表和筛选。
(() => {
  const dialog=$("stockDialog"), content=$("stockContent"), preview=$("stockPreview");
  const stack=[];
  const esc=escapeText;
  const money=n=>n==null?"—":fixed(n/100);
  const rate=n=>n==null?"—":signed(n)+"%";
  const {directory,getStock,getKline,label}=StockStore;
  let timer, owner, version=0;

  function navigation(book,key){
    const {path,children}=StockStore.relatives(book,key);
    if(!path.length&&!children.length)return "";
    const button=k=>'<button data-board="'+esc(k)+'"><small>'+label(book,k)+'</small>'+esc(book.boards[k].name)+'</button>';
    return '<nav class="stockTags stockTree" aria-label="申万行业层级">'+
      path.map(k=>button(k)+'<span aria-hidden="true">›</span>').join("")+
      '<strong aria-current="true">'+esc(book.boards[key].name)+'</strong></nav>'+
      (children.length?'<div class="stockTags stockChildren">'+children.map(button).join("")+'</div>':"");
  }

  function tags(book,code,mini){
    const keys=StockStore.groups(code);
    if(!keys.length)return '<span class="stockMeta">暂无已收录板块</span>';
    const shown=mini?keys.slice(0,5):keys;
    return shown.map(k=>{
      const group=book.boards[k];
      const caption='<small>'+label(book,k)+'</small>'+esc(group.name);
      return mini?'<span>'+caption+'</span>':'<button data-board="'+esc(k)+'" title="名单日期 '+esc(group.day)+'">'+caption+'</button>';
    }).join("")+(shown.length<keys.length?'<span>另有 '+(keys.length-shown.length)+' 个</span>':"");
  }

  function quote(book,code,day,row){
    const change=day===book.day?book.last[code]?.[1]:null;
    return '<div class="stockQuote"><strong class="'+color(change)+'">'+money(row[4])+'</strong> 元'+
      (change==null?"":' <b class="'+color(change)+'">'+rate(change)+'</b>')+
      '<span>'+row[0]+(row[0]<day?" · 最近成交":"")+'</span></div>';
  }

  // 真实开高低收，按有效交易日等距排列。红涨绿跌，平盘和一字板仍可见。
  function draw(host,rows,mini){
    const width=Math.max(200,host.clientWidth),height=mini?112:Math.min(310,Math.max(190,width*.42));
    const left=mini?2:54,right=width-5,top=mini?5:14,bottom=height-(mini?5:28);
    const hi=Math.max(...rows.map(r=>r[2])),lo=Math.min(...rows.map(r=>r[3]));
    const pad=Math.max(1,(hi-lo)*.06),high=hi+pad,low=lo-pad;
    const y=p=>top+(high-p)/(high-low)*(bottom-top);
    const step=(right-left)/rows.length, body=Math.max(1,Math.min(16,step*.67));
    const x=i=>left+step*(i+.5);
    let svg='<svg viewBox="0 0 '+width+' '+height+'" role="img" aria-label="日 K 线，红涨绿跌，价格单位元">';
    for(let j=0;j<=4;j++){
      const p=high-(high-low)*j/4;
      svg+='<path d="M'+left+' '+y(p)+'H'+right+'" stroke="var(--line)" stroke-dasharray="3 4"/>';
      if(!mini)svg+='<text x="'+(left-7)+'" y="'+(y(p)+4)+'" text-anchor="end">'+money(p)+'</text>';
    }
    rows.forEach(([d,o,h,l,c],i)=>{
      // 同开同收时参考前一根收盘价，避免连续一字涨停全部显示成灰线。
      const base=o===c&&i>0?rows[i-1][4]:o;
      const col=base===c?"var(--soft)":c>base?"var(--up)":"var(--down)";
      svg+='<path d="M'+x(i)+' '+y(h)+'V'+y(l)+'" stroke="'+col+'"/>'+
        '<rect x="'+(x(i)-body/2)+'" y="'+Math.min(y(o),y(c))+'" width="'+body+'" height="'+
        Math.max(h===l?2:1.35,Math.abs(y(o)-y(c)))+'" fill="'+col+'"/>';
    });
    if(!mini){
      svg+='<text x="'+left+'" y="'+(height-5)+'">'+rows[0][0]+'</text>'+
        '<text x="'+right+'" y="'+(height-5)+'" text-anchor="end">'+rows.at(-1)[0]+'</text>'+
        '<path class="kCursor" stroke="var(--blue)" stroke-dasharray="3 3" />';
    }
    host.innerHTML=svg+"</svg>";
    if(mini)return;
    const info=host.previousElementSibling;
    function inspect(i){
      const [date,o,h,l,c]=rows[i];
      info.innerHTML='<b>'+date+'</b>'+["开","高","低","收"].map((v,k)=>
        '<span>'+v+' <strong>'+money([o,h,l,c][k])+'</strong></span>').join("");
      host.querySelector(".kCursor").setAttribute("d","M"+x(i)+" "+top+"V"+bottom);
      host.dataset.index=i;
    }
    host.onpointerdown=host.onpointermove=e=>inspect(clamp(Math.floor((e.clientX-host.getBoundingClientRect().left-left)/step),0,rows.length-1));
    host.onpointerleave=e=>{if(e.pointerType==="mouse")inspect(rows.length-1)};
    host.onkeydown=e=>{
      if(!["ArrowLeft","ArrowRight"].includes(e.key))return;
      e.preventDefault();
      inspect(clamp(+host.dataset.index+(e.key==="ArrowLeft"?-1:1),0,rows.length-1));
    };
    inspect(rows.length-1);
  }

  function hide(){
    clearTimeout(timer);
    owner?.removeAttribute("aria-describedby");
    owner=null;
    preview.hidden=true;
  }
  function hover(button){
    if(dialog.open||button===owner)return;
    hide();
    owner=button;
    timer=setTimeout(async()=>{
      const {stock:code,day}=button.dataset;
      let book,rows;
      try{
        sectorAssets.warmQuote(code);
        book=await directory();
        if(button!==owner||!button.isConnected||dialog.open)return;
        rows=await getKline(code,day);
      }catch{return}
      if(button!==owner||!button.isConnected||dialog.open)return;
      preview.innerHTML='<b>'+esc(getStock(code).name)+'　'+code+'</b>'+
        (rows.length?quote(book,code,day,rows.at(-1))+'<div class="kPlot"></div>':'<p>暂无日 K</p>')+
        '<div class="stockMeta">最新所属板块</div><div class="stockTags">'+tags(book,code,true)+'</div>';
      preview.hidden=false;
      if(rows.length)draw(preview.querySelector(".kPlot"),rows.slice(-30),true);
      button.setAttribute("aria-describedby",preview.id);
      const rect=button.getBoundingClientRect(), h=preview.offsetHeight;
      preview.style.left=clamp(rect.left,8,innerWidth-preview.offsetWidth-8)+"px";
      preview.style.top=clamp(rect.bottom+8+h>innerHeight?rect.top-h-8:rect.bottom+8,8,innerHeight-h-8)+"px";
    },145);
  }

  function list(book,state){
    const board=book.boards[state.board];
    if(!board)throw Error("本次未取得完整成分名单，暂不展示。");
    $("stockTitle").textContent=board.name+" · 成分股";
    content.innerHTML='<div class="stockMeta">'+label(book,state.board)+' · 名单 '+board.day+' · 行情 '+book.day+
      (state.board.startsWith("csrc/")?" · 名单含停牌股，排名仅计有效交易股票":"")+'</div>'+
      navigation(book,state.board)+
      '<div class="stockFilter"><input type="search" placeholder="搜索股票名称或代码" aria-label="搜索成分股"><b></b></div>'+
      '<div class="memberList"><table><thead><tr><th>股票</th><th>收盘（元）</th><th>涨跌幅</th></tr></thead><tbody></tbody></table></div>';
    const input=content.querySelector("input"),box=content.querySelector(".memberList");
    const get=c=>book.last[c]?.[1]??-Infinity;
    const codes=board.codes.map(getStock).sort((a,b)=>get(b.code)-get(a.code)||a.code.localeCompare(b.code));
    function filter(){
      state.search=input.value;
      const word=input.value.trim().toUpperCase();
      const shown=codes.filter(({code,name})=>(code+name).toUpperCase().includes(word));
      content.querySelector(".stockFilter b").textContent=shown.length+" / "+codes.length+" 家";
      box.querySelector("tbody").innerHTML=shown.map(({code:c,name})=>{
        const [close,change]=book.last[c]||[];
        return '<tr><td><button class="memberLink" data-stock="'+c+'">'+esc(name)+' <small>'+c+
          '</small></button></td><td>'+money(close)+'</td><td class="'+color(change)+'">'+rate(change)+'</td></tr>';
      }).join("")||'<tr><td colspan="3">没有匹配的股票</td></tr>';
      box.scrollTop=0;
    }
    input.value=state.search||"";
    input.oninput=filter;
    filter();
    box.scrollTop=state.scroll||0;
  }

  const observer=new ResizeObserver(()=>stack.at(-1)?.redraw?.());
  async function render(){
    const id=++version,state=stack.at(-1);
    observer.disconnect();
    $("stockBack").hidden=stack.length<2;
    $("stockTitle").textContent=state.stock?"个股日 K":"板块成分股";
    content.innerHTML='<p role="status">正在加载…</p>';
    content.scrollTop=0;
    try{
      if(state.stock)sectorAssets.warmQuote(state.stock);
      const book=await directory();
      if(id!==version)return;
      if(state.board)return list(book,state);
      const code=state.stock,day=state.day||book.day;
      $("stockTitle").textContent=(getStock(code).name)+"　"+code;
      content.innerHTML='<div class="kBlock" role="status">正在加载日 K…</div>'+
        '<div class="stockMeta">最新所属板块 · 点击查看成分股</div><div class="stockTags">'+tags(book,code,false)+'</div>';
      const box=content.querySelector(".kBlock");
      const rows=await getKline(code,day);
      if(id!==version)return;
      if(!rows.length){box.textContent="截至 "+day+" 暂无可用日 K";return}
      box.innerHTML=quote(book,code,day,rows.at(-1))+
        '<div class="stockMeta">日 K · 不复权 · '+(code.startsWith("92")?"新浪财经":"BaoStock")+
        ' · 元</div><div class="kPeriods"></div><div class="kReadout"></div>'+
        '<div tabindex="0" class="kPlot" aria-label="使用左右方向键逐日查看开高低收"></div>';
      const plot=box.querySelector(".kPlot");
      state.period??=60;
      state.redraw=()=>draw(plot,rows.slice(-state.period),false);
      if(rows.length>20){
        const period=box.querySelector(".kPeriods");
        for(const n of [20,60]){
          const btn=document.createElement("button");
          btn.textContent="近 "+n+" 日";
          btn.setAttribute("aria-pressed",n===state.period);
          btn.onclick=()=>{
            state.period=n;
            for(const b of period.children)b.setAttribute("aria-pressed",b===btn);
            state.redraw();
          };
          period.append(btn);
        }
      }
      observer.observe(plot);
      state.redraw();
    }catch(e){
      if(id!==version)return;
      const target=content.querySelector(".kBlock")||content;
      target.textContent=e.message+" ";
      const retry=document.createElement("button");
      retry.textContent="重新加载";
      retry.onclick=render;
      target.append(retry);
    }
  }

  document.addEventListener("click",e=>{
    const button=e.target.closest("button[data-stock],button[data-board]");
    if(!button)return;
    hide();
    if(stack.length){
      stack.at(-1).scroll=content.querySelector(".memberList")?.scrollTop;
      delete stack.at(-1).redraw;
    }
    stack.push({...button.dataset});
    if(!dialog.open)dialog.showModal();
    render();
    $("stockClose").focus({preventScroll:true});
  });
  $("stockBack").onclick=()=>{if(stack.length>1){stack.pop();render()}};
  $("stockClose").onclick=()=>dialog.close();
  dialog.addEventListener("click",e=>{
    if(e.target!==dialog)return;
    const r=dialog.getBoundingClientRect();
    if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dialog.close();
  });
  dialog.onclose=()=>{version++;observer.disconnect();stack.length=0;content.replaceChildren();hide()};
  document.addEventListener("pointerover",e=>{
    const b=e.target.closest(".ladderStock");
    if(b&&e.pointerType==="mouse")hover(b);
  });
  document.addEventListener("pointerout",e=>{if(e.target===owner)hide()});
  document.addEventListener("focusin",e=>{if(e.target.matches(".ladderStock:focus-visible"))hover(e.target)});
  document.addEventListener("focusout",e=>{if(e.target===owner)hide()});
  document.addEventListener("keydown",e=>{if(e.key==="Escape")hide()});
  // 刚切换页签时，滚动事件可能晚于鼠标进入。仍停在目标上的待加载预览应继续。
  window.addEventListener("scroll",()=>{
    if(!preview.hidden||!owner?.matches(":hover"))hide();
  },true);
  window.addEventListener("resize",hide);
  window.addEventListener("hashchange",()=>{hide();dialog.close()});
})();
