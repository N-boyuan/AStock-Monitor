"use strict";

// A 股个股使用六位代码关联。指数和板块使用各自的命名空间，不进入股票目录。
// 首屏只读公共行情中的简称，查询归属时加载名单，查询日 K 时再读对应分片。
const StockStore=(()=>{
  const stocks=new Map(), memberships=new Map(), children=new Map();
  const labels={sw1:"申万一级",sw2:"申万二级",sw3:"申万三级",concept:"概念"};
  let indexed=false;

  function getStock(symbol){
    const code=symbol.slice(-6);
    if(!/^\d{6}$/.test(code))throw Error("无效的股票代码");
    if(!stocks.has(code)){
      const exchange=code.startsWith("6")?"sh":/^[03]/.test(code)?"sz":"bj";
      const id=exchange+"."+code;
      const names=window.MARKET_DATA.names;
      const title=names[code]||names[id];
      const name=title&&title!==code?title:"暂无简称";
      stocks.set(code,Object.freeze({code,id,exchange,name}));
    }
    return stocks.get(code);
  }

  async function directory(){
    const book=await sectorAssets.part("members");
    if(indexed)return book;
    // 直接打开尚未生成分片的本地旧快照时，分类标签从板块行情补齐。
    if(!book.levels){
      book.levels={};
      for(const id of Object.keys(labels)){
        for(const item of window.BOARD_DATA?.groups[id]?.items||[])book.levels[item.code]=id;
      }
    }
    for(const [child,parent] of Object.entries(book.parents||{})){
      if(!children.has(parent))children.set(parent,[]);
      children.get(parent).push(child);
    }
    const order=[...Object.keys(labels),"csrc"];
    const rank=k=>order.indexOf(book.levels[k]||"csrc");
    const keys=Object.keys(book.boards).sort((a,b)=>rank(a)-rank(b));
    for(const key of keys){
      for(const code of book.boards[key].codes){
        if(!memberships.has(code))memberships.set(code,[]);
        memberships.get(code).push(key);
      }
    }
    indexed=true;
    return book;
  }

  const label=(book,k)=>k.startsWith("csrc/")?"证监会":labels[book.levels[k]]||"板块";
  const groups=code=>memberships.get(code)||[];
  function relatives(book,key){
    const path=[];
    for(let p=book.parents?.[key];p;p=book.parents[p])path.unshift(p);
    return {path,children:children.get(key)||[]};
  }

  async function getKline(symbol,day){
    const {code}=getStock(symbol);
    const book=await directory();
    day=day||book.day;
    // 历史仅保存复盘窗口，不能用更早的零散记录补足停牌期间的交易日。
    const days=window.MARKET_DATA.rows.filter(r=>r.day<=day);
    const start=days.slice(-60)[0]?.day||day;
    if(book.bars){
      return Object.entries(book.bars).filter(([d,quotes])=>d>=start&&d<=day&&quotes[code])
        .map(([d,quotes])=>[d,...quotes[code]]).slice(-60);
    }
    if(!book.shards.includes(code.slice(-2)))return [];
    const series=await sectorAssets.quotes(code);
    return series.filter(r=>r[0]>=start&&r[0]<=day).slice(-60);
  }

  async function getBoards(symbol){
    const book=await directory();
    return groups(getStock(symbol).code).map(key=>({
      key,level:book.levels[key]||"csrc",name:book.boards[key].name,day:book.boards[key].day
    }));
  }
  async function getBoardMembers(key){
    const book=await directory();
    return book.boards[key]?.codes.map(getStock)??[];
  }
  function getIndustryChains(symbol){
    const {code}=getStock(symbol);
    return Object.values(industryTopics).flatMap(t=>t.nodes.filter(n=>n.firms.some(f=>f.code===code))
      .map(n=>({topic:t.title,node:n.name})));
  }
  return {getStock,directory,label,groups,relatives,getKline,getBoards,getBoardMembers,getIndustryChains,
    getIndustry:async s=>(await getBoards(s)).filter(b=>b.level.startsWith("sw")),
    getConcepts:async s=>(await getBoards(s)).filter(b=>b.level==="concept")};
})();
