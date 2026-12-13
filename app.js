/*
 * app.js — シフト帳の画面
 *   シフト（カレンダー）／給料 の 2 つのタブと、右上の歯車から開く設定。
 *   計算はすべて core.js。保存は GAS（api.js）に送る。
 */
(function(){
"use strict";

const CONFIG_KEY="shiftcho-config", CACHE_KEY="shiftcho-cache";
const WD=["日","月","火","水","木","金","土"];
const BRK_CHOICES=[0,30,45,60,90];

const UI={
  tab:"cal", view:"main",          // view: main / settings
  calI:null, sel:null,             // カレンダーの月（月の通し番号）と選んだ日
  payI:null, barSel:null, year:null
};
const modalRoot=document.getElementById("modal");

/* ---------- 小道具 ---------- */
function esc(s){ return String(s==null? "" : s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])); }
function yen(n){ return "¥"+Math.round(n||0).toLocaleString("ja-JP"); }
function fmtWork(min){ const h=Math.floor(min/60), m=min%60; return h ? h+"時間"+(m? m+"分" : "") : m+"分"; }
function hmShort(v){ return String(v).replace(/^0(\d)/,"$1"); }
function now(){ return nowInfo(Date.now()); }
function today(){ return localKey(Date.now()); }
function dayLabel(k){ const p=parseKey(k); return p.m+"月"+p.d+"日（"+WD[weekday(k)]+"）"; }
function mdLabel(k){ const p=parseKey(k); return p.m+"/"+p.d; }
function ymdLabel(k){ const p=parseKey(k); return p.y+"年"+p.m+"月"+p.d+"日（"+WD[weekday(k)]+"）"; }
function closeLabel(c){ return c===0 ? "末日" : c+"日"; }
function payLabel(w){ return ["当月","翌月","翌々月"][w.payMonth]+(w.payDay===0? "末日" : w.payDay+"日"); }
function workplaces(type){ return S.settings.workplaces.filter(w=>!type || w.type===type); }
function curWage(w){ const ws=w.wages||[]; return ws.length? ws[ws.length-1].wage : 0; }
function hasEntries(wpId){ return S.entries.some(e=>e.wp===wpId); }
function shiftTimeText(e){
  const sp=shiftSpan(e);
  return hmShort(e.start)+"〜"+(sp.e>DAY? "翌" : "")+hmShort(e.end);
}

const ICON={
  gear:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z"/></svg>',
  cal:'<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/><path d="M7.5 14h3M13.5 14h3M7.5 17h3"/></svg>',
  yen:'<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M8.5 7.5 12 12l3.5-4.5M12 12v5.5M9 12.5h6M9 15h6"/></svg>',
  prev:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m14.5 6-6 6 6 6"/></svg>',
  next:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9.5 6 6 6-6 6"/></svg>',
  plus:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
  close:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>'
};

/* ---------- 端末への一時保存 ---------- */
const LS={
  get(k){ try{ return localStorage.getItem(k); }catch(e){ return null; } },
  set(k,v){ try{ if(v==null) localStorage.removeItem(k); else localStorage.setItem(k,v); }catch(e){} }
};
function entryMap(list){ const m={}; list.forEach(e=>{ const c=cleanEntry(e); m[c.id]=JSON.stringify(c); }); return m; }

/*
 * 保存のしくみ（timelog と同じ）：
 *   commit() で端末に一時保存 → 前回サーバーで確定した状態との差分だけを sync で送る。
 *   30 秒ごと・画面に戻ったときに all で取り直す。初回の取得前は何も送らない（初期値で上書きしないため）。
 */
const Store={
  cfg:null, base:{entries:{}, settings:""}, flushing:false, again:false, fetching:false, offlineNoted:false, error:"", loaded:false, mode:"setup",

  init(){
    this.readSetupHash();
    try{ this.cfg=JSON.parse(LS.get(CONFIG_KEY)||"null"); }catch(e){ this.cfg=null; }
    try{
      const c=JSON.parse(LS.get(CACHE_KEY)||"null");
      if(c && c.server){
        this.base={entries:c.server.entries||{}, settings:c.server.settings||""};
        setEntries(c.local ? c.local.entries : Object.values(this.base.entries).map(j=>JSON.parse(j)));
        S.settings=cleanSettings(c.local ? c.local.settings : JSON.parse(this.base.settings||"null"));
        this.loaded=true;
      }
    }catch(e){}
    if(!this.cfg || !this.cfg.api || !this.cfg.token){ this.mode="setup"; render(); return; }
    this.mode="cloud";
    render();
    this.flush().then(()=>this.fetchAll());
  },

  /** 設定用リンク（…#setup=xxxx）を開いたとき、接続先を保存する */
  readSetupHash(){
    const h=(location.hash||"").replace(/^#/,"");
    if(!/^setup=/.test(h)) return false;
    try{
      let b=h.slice(6).replace(/-/g,"+").replace(/_/g,"/"); while(b.length%4) b+="=";
      const json=decodeURIComponent(Array.prototype.map.call(atob(b),c=>"%"+("00"+c.charCodeAt(0).toString(16)).slice(-2)).join(""));
      const v=JSON.parse(json);
      if(v.api && v.token){ this.saveConfig(v.api, v.token); setTimeout(()=>toast("接続先を設定しました"),300); }
    }catch(e){ setTimeout(()=>toast("設定用リンクを読み取れませんでした"),300); }
    try{ history.replaceState(null,"",location.pathname+location.search); }catch(e){ location.hash=""; }
    return true;
  },
  saveConfig(api, token){
    this.cfg={api:String(api).trim(), token:String(token).trim()};
    LS.set(CONFIG_KEY, JSON.stringify(this.cfg));
  },

  async request(method, payload){
    if(!this.cfg) throw {code:"not_setup", message:"接続先が設定されていません"};
    let res;
    try{
      if(method==="GET"){
        const q=new URLSearchParams(Object.assign({token:this.cfg.token}, payload));
        res=await fetch(this.cfg.api+"?"+q.toString(), {method:"GET", redirect:"follow"});
      }else{
        // text/plain で送ると、GAS でも追加の確認（プリフライト）なしで受け取れる
        res=await fetch(this.cfg.api, {method:"POST", redirect:"follow", headers:{"Content-Type":"text/plain;charset=utf-8"}, body:JSON.stringify(Object.assign({token:this.cfg.token}, payload))});
      }
    }catch(e){
      const offline=typeof navigator!=="undefined" && navigator.onLine===false;
      throw {code:"network", message: offline ? "インターネットにつながっていません" : "保存先（GAS）に届きませんでした。接続の設定のURLを確かめてください"};
    }
    let body=null;
    try{ body=await res.json(); }catch(e){ throw {code:"bad_response", message:"窓口から正しい返事がありませんでした（URLやデプロイを確かめてください）"}; }
    if(!body || body.ok===false) throw {code:(body&&body.code)||"error", message:(body&&body.message)||"保存先でエラーが起きました"};
    return body;
  },

  unsent(){
    if(!this.base.settings) return {upserts:[], deletes:[], settings:null, empty:true};
    const cur=entryMap(allEntries()), base=this.base.entries;
    const upserts=[], deletes=[];
    Object.keys(cur).forEach(id=>{ if(base[id]!==cur[id]) upserts.push(JSON.parse(cur[id])); });
    Object.keys(base).forEach(id=>{ if(!(id in cur)) deletes.push(id); });
    const st=JSON.stringify(cleanSettings(S.settings));
    return {upserts, deletes, settings: st!==this.base.settings ? JSON.parse(st) : null,
            empty: !upserts.length && !deletes.length && st===this.base.settings};
  },
  applyServer(state, pending){
    this.base={entries:entryMap(state.entries||[]), settings:JSON.stringify(cleanSettings(state.settings))};
    const byId={}; (state.entries||[]).forEach(e=>{ const c=cleanEntry(e); byId[c.id]=c; });
    let settings=cleanSettings(state.settings);
    if(pending){
      pending.deletes.forEach(id=>{ delete byId[id]; });
      pending.upserts.forEach(e=>{ byId[e.id]=e; });
      if(pending.settings) settings=pending.settings;
    }
    setEntries(Object.values(byId));
    S.settings=settings;
    this.loaded=true;
    this.saveCache();
  },
  saveCache(){
    LS.set(CACHE_KEY, JSON.stringify({server:this.base, local:{entries:allEntries(), settings:S.settings}}));
  },

  async fetchAll(){
    if(this.mode!=="cloud" || this.fetching || this.flushing) return;
    this.fetching=true;
    try{
      const st=await this.request("GET", {action:"all"});
      if(this.flushing) return;
      this.applyServer(st, this.unsent());
      this.ok();
      if(!this.unsent().empty) this.flush();
    }catch(e){ this.fail(e); }
    finally{ this.fetching=false; if(!modalRoot.innerHTML) render(); else renderFooterOnly(); }
  },

  async flush(){
    if(this.mode!=="cloud") return;
    if(this.flushing){ this.again=true; return; }
    const u=this.unsent();
    if(u.empty) return;
    this.flushing=true;
    renderFooterOnly();
    const sentEntries=entryMap(allEntries()), sentSettings=JSON.stringify(cleanSettings(S.settings));
    try{
      const st=await this.request("POST", {action:"sync", upserts:u.upserts, deletes:u.deletes, settings:u.settings});
      const cur=entryMap(allEntries());
      const newer={upserts:[], deletes:[], settings:null};
      Object.keys(cur).forEach(id=>{ if(sentEntries[id]!==cur[id]) newer.upserts.push(JSON.parse(cur[id])); });
      Object.keys(sentEntries).forEach(id=>{ if(!(id in cur)) newer.deletes.push(id); });
      const cs=JSON.stringify(cleanSettings(S.settings)); if(cs!==sentSettings) newer.settings=JSON.parse(cs);
      this.applyServer(st, newer);
      this.ok();
      if(newer.upserts.length || newer.deletes.length || newer.settings) this.again=true;
    }catch(e){ this.fail(e); }
    finally{
      this.flushing=false;
      if(!modalRoot.innerHTML) render(); else renderFooterOnly();
      if(this.again && !this.error){ this.again=false; this.flush(); }
    }
  },

  ok(){ this.error=""; this.offlineNoted=false; },
  fail(e){
    const code=e && e.code;
    if(code==="bad_token" || code==="not_setup"){ this.error=e.message; this.mode="setup"; render(); return; }
    this.error=(e && e.message) || "通信できませんでした";
    if(!this.offlineNoted){ this.offlineNoted=true; toast("保存先に届きませんでした。つながったら自動で送ります"); }
  },

  async importAll(data){
    const st=await this.request("POST", {action:"import", data:{settings:data.settings, entries:data.entries}});
    this.applyServer(st, null);
    render();
  }
};
function commit(){
  S.entries.sort(entryOrder);
  Store.saveCache();
  render();
  Store.flush();
}
function syncText(){
  if(Store.error) return {cls:"off", text:(Store.unsent().empty ? "保存先とつながっていません" : "まだ送れていない変更があります")};
  if(Store.flushing || !Store.unsent().empty) return {cls:"", text:"保存しています…"};
  return {cls:"ok", text:"保存済み"};
}

/* ---------- 画面 ---------- */
function render(){
  const app=document.getElementById("app");
  if(Store.mode==="setup"){ app.innerHTML=renderSetup(); return; }
  // 一度もサーバーから受け取っていないうちは操作させない（初期値で上書きしないため）
  if(!Store.loaded){ app.innerHTML='<div class="loading">'+(Store.error? esc(Store.error) : "読み込んでいます…")+'</div>'; return; }
  if(UI.view==="settings"){ app.innerHTML=renderSettings(); return; }
  const body = UI.tab==="pay" ? renderPay() : renderCal();
  app.innerHTML=body+tabBar();
}
function renderFooterOnly(){
  const el=document.getElementById("syncState"); if(!el) return;
  const s=syncText(); el.className="sync "+s.cls; el.textContent=s.text;
}
function topBar(center, right){
  return '<header class="top"><div class="top-in">'+center+'<div class="top-right">'+(right||"")+
    '<button class="icon-btn" data-action="settings" aria-label="設定">'+ICON.gear+'</button></div></div></header>';
}
function tabBar(){
  const t=(id,label,ic)=>'<button data-tab="'+id+'" aria-pressed="'+(UI.tab===id)+'">'+ic+'<span>'+label+'</span></button>';
  return '<nav class="tabbar" aria-label="タブ">'+t("cal","シフト",ICON.cal)+t("pay","給料",ICON.yen)+'</nav>';
}

/* ---------- シフト（カレンダー） ---------- */
function renderCal(){
  const td=today(), tp=parseKey(td);
  if(UI.calI==null) UI.calI=mi(tp.y,tp.m);
  if(!UI.sel) UI.sel=td;
  const y=miY(UI.calI), m=miM(UI.calI);
  const first=ymd(y,m,1), off=weekday(first), dim=daysInMonth(y,m);
  const weeks=Math.ceil((off+dim)/7);
  const start=addDays(first,-off);
  const byDate={}; S.entries.forEach(e=>{ (byDate[e.date]=byDate[e.date]||[]).push(e); });
  let cells="";
  for(let i=0;i<weeks*7;i++){
    const k=addDays(start,i), p=parseKey(k), wd=i%7;
    const list=byDate[k]||[];
    let marks="";
    list.slice(0,3).forEach(e=>{
      const w=wpOf(e.wp), c=w? w.color : "#9AA3AE";
      marks+='<span class="mk" style="--c:'+c+'">'+(e.kind==="sales" ? esc(yen(e.sales)) : esc(hmShort(e.start)))+'</span>';
    });
    if(list.length>3) marks+='<span class="mk more">+'+(list.length-3)+'</span>';
    const cls=["cell", p.m!==m?"out":"", k===td?"today":"", k===UI.sel?"sel":"", wd===0?"sun":"", wd===6?"sat":""].filter(Boolean).join(" ");
    cells+='<button class="'+cls+'" data-day="'+k+'" aria-label="'+esc(dayLabel(k))+(list.length? "、"+list.length+"件" : "")+'"><span class="dn">'+p.d+'</span><span class="mks">'+marks+'</span></button>';
  }
  const isNow=UI.calI===mi(tp.y,tp.m);
  const head='<div class="month-nav"><button class="icon-btn ghost" data-action="cal-prev" aria-label="前の月">'+ICON.prev+'</button>'+
    '<h1 class="title">'+y+'年'+m+'月</h1>'+
    '<button class="icon-btn ghost" data-action="cal-next" aria-label="次の月">'+ICON.next+'</button></div>';
  const right=isNow? "" : '<button class="pill" data-action="cal-today">今日</button>';
  return topBar(head, right)+
    '<main class="main cal-main">'+
      '<div class="cal" id="cal">'+
        '<div class="wk">'+WD.map((d,i)=>'<span class="'+(i===0?"sun":i===6?"sat":"")+'">'+d+'</span>').join("")+'</div>'+
        '<div class="grid">'+cells+'</div>'+
      '</div>'+
      dayPanel()+
    '</main>';
}
function dayPanel(){
  const k=UI.sel, list=entriesOn(k);
  const total=dayTotal(k);
  if(!workplaces().length){
    return '<section class="day"><div class="empty-card"><p>まず、働いている勤務先を登録しましょう。</p>'+
      '<button class="btn primary big" data-action="wp-new">＋ 勤務先を登録する</button></div></section>';
  }
  let items="";
  list.forEach(e=>{
    const w=wpOf(e.wp), c=w? w.color : "#9AA3AE", name=w? w.name : "（消した勤務先）";
    if(e.kind==="sales"){
      items+='<button class="shift-card" data-entry="'+esc(e.id)+'" style="--c:'+c+'"><span class="bar"></span>'+
        '<span class="sc-main"><b>'+esc(name)+'</b><span class="sc-sub">売上 '+yen(e.sales)+(e.expense? '・経費 '+yen(e.expense) : '')+(e.memo? '・'+esc(e.memo) : '')+'</span></span>'+
        '<span class="sc-amt num">'+yen(e.sales-e.expense)+'<small>もうけ</small></span></button>';
    }else{
      const r=shiftCalc(e, w);
      items+='<button class="shift-card" data-entry="'+esc(e.id)+'" style="--c:'+c+'"><span class="bar"></span>'+
        '<span class="sc-main"><b>'+esc(name)+'</b><span class="sc-sub num">'+esc(shiftTimeText(e))+(e.brk? '（休憩'+e.brk+'分）' : '')+(e.memo? '・'+esc(e.memo) : '')+'</span></span>'+
        '<span class="sc-amt num">'+yen(r.pay)+'<small>'+fmtWork(r.work)+'</small></span></button>';
    }
  });
  const hasSales=workplaces("sales").length>0, hasShift=workplaces("shift").length>0;
  return '<section class="day">'+
    '<div class="day-head"><h2>'+esc(dayLabel(k))+'</h2>'+
      (list.length? '<div class="day-total"><span>この日の見込み</span><b class="num">'+yen(total)+'</b></div>' : '')+'</div>'+
    (items ? '<div class="cards">'+items+'</div>' : '<p class="muted center">この日の予定はありません</p>')+
    '<div class="add-row">'+
      (hasShift? '<button class="btn primary big" data-action="add-shift">＋ シフトを追加</button>' : '')+
      (hasSales? '<button class="btn big'+(hasShift? "" : " primary")+'" data-action="add-sales">＋ 売上を入れる</button>' : '')+
    '</div>'+
  '</section>';
}

/* ---------- 給料 ---------- */
function currentPeriod(){
  const td=today(), p=parseKey(td);
  const w=workplaces("shift")[0] || workplaces()[0];
  return w ? periodOfDate(w, td) : mi(p.y,p.m);
}
function renderPay(){
  if(UI.payI==null) UI.payI=currentPeriod();
  const i=UI.payI, n=now();
  const sum=periodSummary(i, n);
  const head='<div class="month-nav"><button class="icon-btn ghost" data-action="pay-prev" aria-label="前の期間">'+ICON.prev+'</button>'+
    '<h1 class="title">'+miY(i)+'年'+miM(i)+'月分</h1>'+
    '<button class="icon-btn ghost" data-action="pay-next" aria-label="次の期間">'+ICON.next+'</button></div>';
  const right=i===currentPeriod()? "" : '<button class="pill" data-action="pay-now">今月</button>';
  if(!workplaces().length){
    return topBar(head, right)+'<main class="main"><div class="empty-card"><p>勤務先を登録すると、ここに給料が出ます。</p><button class="btn primary big" data-action="wp-new">＋ 勤務先を登録する</button></div></main>';
  }
  // 期間の表示（締め日が全部同じなら 1 つにまとめる）
  const ranges=[...new Set(sum.items.map(x=>x.start+"|"+x.end))];
  const rangeText= ranges.length===1 ? mdLabel(sum.items[0].start)+"〜"+mdLabel(sum.items[0].end) : "勤務先ごとの締め日で数えています";
  return topBar(head, right)+
    '<main class="main pay-main">'+
      '<p class="range muted center num">'+esc(rangeText)+'</p>'+
      donutHTML(sum)+
      '<section class="sec"><h2 class="h2">勤務先ごと</h2><div class="bd">'+sum.items.map(breakdownHTML).join("")+'</div></section>'+
      barsHTML(i, n)+
      yearHTML()+
    '</main>';
}
function donutHTML(sum){
  const R=84, SW=20, C=2*Math.PI*R, GAP=sum.items.filter(x=>x.amount>0).length>1 ? 3 : 0;
  let arcs="", pos=0;
  if(sum.total>0){
    sum.items.forEach(x=>{
      if(x.amount<=0) return;
      const parts=[[x.done,1],[x.amount-x.done,0.32]];
      parts.forEach(([v,op],j)=>{
        if(v<=0) return;
        const len=C*v/sum.total;
        const isLast= j===1 || x.done===x.amount;
        const draw=Math.max(0.5, len-(isLast? GAP : 0));
        arcs+='<circle cx="100" cy="100" r="'+R+'" fill="none" stroke="'+x.wp.color+'" stroke-opacity="'+op+'" stroke-width="'+SW+'" stroke-dasharray="'+draw.toFixed(2)+' '+C.toFixed(2)+'" stroke-dashoffset="'+(-pos).toFixed(2)+'" transform="rotate(-90 100 100)"/>';
        pos+=len;
      });
    });
  }
  return '<div class="donut" role="img" aria-label="今日までの給料 '+yen(sum.done)+'、給料見込み '+yen(sum.total)+'">'+
    '<svg viewBox="0 0 200 200" aria-hidden="true"><circle cx="100" cy="100" r="'+R+'" fill="none" stroke="var(--soft)" stroke-width="'+SW+'"/>'+arcs+'</svg>'+
    '<div class="donut-c"><span class="dl">今日までの給料</span><b class="dv num">'+yen(sum.done)+'</b>'+
    '<span class="dl2">給料見込み <b class="num">'+yen(sum.total)+'</b></span></div></div>'+
    '<p class="legend-note muted center">濃い色＝今日までの分　うすい色＝これからの予定</p>';
}
function breakdownHTML(x){
  const w=x.wp;
  const head='<div class="bd-head"><span class="dot" style="--c:'+w.color+'"></span><b>'+esc(w.name)+'</b><span class="bd-amt num">'+yen(x.amount)+'</span></div>';
  const range='<span>'+esc(mdLabel(x.start)+"〜"+mdLabel(x.end))+'</span>';
  if(w.type==="sales"){
    return '<div class="bd-item'+(x.count? "" : " zero")+'">'+head+
      '<div class="bd-rows num"><span>売上 '+yen(x.sales)+'</span><span>経費 '+yen(x.expense)+'</span><span><b>もうけ '+yen(x.profit)+'</b></span></div>'+
      '<div class="bd-rows muted num">'+range+'<span>入金日 '+esc(dayLabel(x.payDate))+'</span></div></div>';
  }
  return '<div class="bd-item'+(x.count? "" : " zero")+'">'+head+
    '<div class="bd-rows num"><span>今日まで '+yen(x.done)+'</span><span>勤務 '+fmtWork(x.work)+(x.night? '（深夜 '+fmtWork(x.night)+'）' : '')+'</span></div>'+
    '<div class="bd-rows muted num">'+range+'<span>給料日 '+esc(dayLabel(x.payDate))+'</span></div></div>';
}
function barsHTML(i, n){
  const N=6, data=periodTotals(i-N+1, i, n);
  const max=Math.max(1, ...data.map(d=>d.total));
  if(UI.barSel==null || UI.barSel<i-N+1 || UI.barSel>i) UI.barSel=i;
  const W=320, H=170, top=26, base=140, slot=W/N, bw=30;
  let g='<line x1="0" x2="'+W+'" y1="'+base+'" y2="'+base+'" class="axis"/>';
  data.forEach((d,j)=>{
    const h=d.total>0 ? Math.max(3,(base-top)*d.total/max) : 0;
    const x=slot*j+(slot-bw)/2, sel=d.i===UI.barSel;
    if(h>0){
      const r=Math.min(4,h);
      g+='<path class="bar'+(sel? " on" : "")+'" d="M'+x+' '+base+'V'+(base-h+r)+'q0 -'+r+' '+r+' -'+r+'h'+(bw-2*r)+'q'+r+' 0 '+r+' '+r+'V'+base+'Z"/>';
    }
    g+='<text x="'+(slot*j+slot/2)+'" y="'+(base+20)+'" class="bl'+(sel? " on" : "")+'">'+miM(d.i)+'月</text>';
    if(sel) g+='<text x="'+Math.min(W-34, Math.max(34, slot*j+slot/2))+'" y="'+Math.max(14, base-h-8)+'" class="bv">'+yen(d.total)+'</text>';
    g+='<rect x="'+slot*j+'" y="0" width="'+slot+'" height="'+H+'" fill="transparent" data-bar="'+d.i+'"><title>'+miY(d.i)+'年'+miM(d.i)+'月分 '+yen(d.total)+'</title></rect>';
  });
  return '<section class="sec"><h2 class="h2">これまでの給料</h2>'+
    '<div class="card"><svg class="bars" viewBox="0 0 '+W+' '+H+'" role="img" aria-label="過去'+N+'か月分の給料">'+g+'</svg>'+
    '<p class="muted small center">棒を押すと金額が出ます（売上型は売上で数えています）</p></div></section>';
}
function yearHTML(){
  if(UI.year==null) UI.year=parseKey(today()).y;
  const ys=yearSummary(UI.year);
  const rows=ys.items.map(x=>{
    const w=x.wp;
    const name='<span class="dot" style="--c:'+w.color+'"></span><b>'+esc(w.name)+'</b>';
    if(w.type==="sales"){
      return '<div class="yr-item"><div class="yr-head">'+name+'<span class="yr-amt num">'+yen(x.profit)+'<small>もうけ</small></span></div>'+
        '<div class="bd-rows muted num"><span>売上 '+yen(x.sales)+'</span><span>経費 '+yen(x.expense)+'</span></div></div>';
    }
    return '<div class="yr-item"><div class="yr-head">'+name+'<span class="yr-amt num">'+yen(x.pay)+'<small>バイト代</small></span></div>'+
      '<div class="bd-rows muted num"><span>勤務 '+fmtWork(x.work)+'</span></div></div>';
  }).join("");
  const hasShift=workplaces("shift").length>0, hasSales=workplaces("sales").length>0;
  const tot='<div class="yr-total">'+
    (hasShift? '<div><span>バイト代の合計</span><b class="num">'+yen(ys.pay)+'</b></div>' : '')+
    (hasSales? '<div><span>売上の合計</span><b class="num">'+yen(ys.sales)+'</b></div><div><span>経費の合計</span><b class="num">'+yen(ys.expense)+'</b></div><div><span>もうけの合計</span><b class="num">'+yen(ys.profit)+'</b></div>' : '')+
    '</div>';
  return '<section class="sec"><div class="sec-head"><h2 class="h2">1年間の合計</h2>'+
    '<div class="mini-nav"><button class="icon-btn ghost sm" data-action="year-prev" aria-label="前の年">'+ICON.prev+'</button><b class="num">'+UI.year+'年</b>'+
    '<button class="icon-btn ghost sm" data-action="year-next" aria-label="次の年">'+ICON.next+'</button></div></div>'+
    '<div class="card">'+rows+tot+
    '<p class="muted small">バイト代は給料日が'+UI.year+'年のもの、売上型は日付が'+UI.year+'年のものを数えています（1月〜12月）。</p></div></section>';
}

/* ---------- 設定 ---------- */
function renderSettings(){
  const s=syncText();
  const list=workplaces().map(w=>'<button class="wp-row" data-wp="'+esc(w.id)+'"><span class="dot" style="--c:'+w.color+'"></span>'+
    '<span class="wp-main"><b>'+esc(w.name)+'</b><span class="muted small">'+(w.type==="sales"
      ? '売上型・'+closeLabel(w.close)+'締め・入金 '+payLabel(w)
      : '時給 '+yen(curWage(w))+'・'+closeLabel(w.close)+'締め・'+payLabel(w)+'払い'+(w.night? '' : '・深夜手当なし'))+'</span></span>'+
    '<span class="chev">'+ICON.next+'</span></button>').join("");
  return '<header class="top"><div class="top-in"><button class="back" data-action="settings-close">'+ICON.prev+'<span>戻る</span></button><h1 class="title">設定</h1><span class="top-right"></span></div></header>'+
    '<main class="main set-main">'+
      '<section class="sec"><h2 class="h2">勤務先</h2><div class="card list">'+(list || '<p class="muted pad">まだありません</p>')+'</div>'+
        '<button class="btn big wide" data-action="wp-new">＋ 勤務先を追加</button></section>'+
      '<section class="sec"><h2 class="h2">保存</h2><div class="card pad">'+
        '<p class="row-between"><span>状態</span><span id="syncState" class="sync '+s.cls+'">'+esc(s.text)+'</span></p>'+
        (Store.error? '<p class="err small">'+esc(Store.error)+'</p>' : '')+
        '<div class="btns"><button class="btn" data-action="reload">いま取り直す</button><button class="btn" data-action="setup">接続の設定</button></div></div></section>'+
      '<section class="sec"><h2 class="h2">バックアップ</h2><div class="card pad">'+
        '<p class="muted small">記録はすべて Google スプレッドシートに入っています。念のため、ファイルにも書き出せます。</p>'+
        '<div class="btns"><button class="btn" data-action="export">書き出す</button><button class="btn" data-action="import">ファイルから読み込む</button></div></div></section>'+
      '<section class="sec"><h2 class="h2">給料の計算のしかた</h2><div class="card pad small rules">'+
        '<p>給料 ＝ 時給 ×（勤務時間 − 休憩）。22時〜翌5時に働いた時間は、時給が25%増しになります（勤務先ごとにオン・オフできます）。</p>'+
        '<p>休憩は、すべて<b>深夜ではない時間</b>にとったことにして計算します（深夜の時間は減らしません。シフトがほぼ深夜だけで足りないときは、残りを深夜から引きます）。</p>'+
        '<p>1回のシフトごとに計算し、1円未満は切り捨てます。日付をまたぐシフトは、始まった日のシフトとして数えます。</p>'+
      '</div></section>'+
      '<p class="muted small center">シフト帳</p>'+
    '</main>';
}
function renderSetup(){
  const c=Store.cfg||{};
  return '<main class="main setup"><h1 class="title big-title">シフト帳</h1>'+
    '<section class="card pad"><h2 class="h2">保存先（GAS）とつなぐ</h2>'+
    (Store.error ? '<p class="err">'+esc(Store.error)+'</p>' : '')+
    '<p class="muted small">GAS のエディタで <b>showSetupLink</b> を実行すると出てくる「設定用リンク」をこの端末で開くと、自動で入ります。手で入れる場合は、ウェブアプリの URL と合言葉（token）を貼り付けてください。</p>'+
    '<label class="field"><span>ウェブアプリの URL</span><input id="cfg-api" type="url" autocomplete="off" autocapitalize="off" placeholder="https://script.google.com/macros/s/…/exec" value="'+esc(c.api||"")+'"></label>'+
    '<label class="field"><span>合言葉（token）</span><input id="cfg-token" type="text" autocomplete="off" autocapitalize="off" value="'+esc(c.token||"")+'"></label>'+
    '<div class="btns"><button class="btn primary big" data-action="cfg-save">つなぐ</button>'+
    (c.api && c.token ? '<button class="btn big" data-action="setup-cancel">やめる</button>' : '')+'</div></section></main>';
}
function saveSetupForm(){
  const api=document.getElementById("cfg-api").value.trim(), token=document.getElementById("cfg-token").value.trim();
  if(!/^https:\/\/script\.google(usercontent)?\.com\//.test(api) || !token){ toast("URL と合言葉を入れてください"); return; }
  Store.saveConfig(api, token);
  Store.error=""; Store.mode="cloud";
  render();
  Store.flush().then(()=>Store.fetchAll());
}

/* ---------- 下から出る画面（シート） ---------- */
let modalOnSave=null;
function openSheet(title, body, foot){
  modalRoot.innerHTML='<div class="backdrop" data-action="close"></div>'+
    '<div class="sheet" role="dialog" aria-modal="true" aria-label="'+esc(title)+'">'+
      '<div class="sheet-head"><h2>'+esc(title)+'</h2><button class="icon-btn ghost" data-action="close" aria-label="閉じる">'+ICON.close+'</button></div>'+
      '<div class="sheet-body">'+body+'</div>'+(foot? '<div class="sheet-foot">'+foot+'</div>' : '')+
    '</div>';
  document.documentElement.classList.add("modal-open");
}
function closeSheet(){
  modalRoot.innerHTML=""; modalOnSave=null;
  document.documentElement.classList.remove("modal-open");
  render();
}
function wpChips(type, selId){
  return '<div class="chips" id="f-wps" role="radiogroup" aria-label="勤務先">'+workplaces(type).map(w=>
    '<button type="button" class="chip" role="radio" data-pick="'+esc(w.id)+'" aria-checked="'+(w.id===selId)+'" style="--c:'+w.color+'"><span class="dot"></span>'+esc(w.name)+'</button>').join("")+'</div>';
}
function pickedWp(){ const b=modalRoot.querySelector('#f-wps [aria-checked="true"]'); return b ? b.dataset.pick : ""; }
function val(id){ const el=document.getElementById(id); return el ? el.value : ""; }

/** シフトの追加・直す */
function shiftForm(entry, date){
  const editing=!!entry;
  const ws=workplaces("shift");
  const hist=editing ? [] : shiftHistory(8).filter(h=>wpOf(h.wp));
  const e=entry || (()=>{
    const wpId=(hist[0] && hist[0].wp) || (ws[0] && ws[0].id) || "";
    const h=hist.find(x=>x.wp===wpId);
    return {wp:wpId, date:date, start:h? h.start : "09:00", end:h? h.end : "17:00", brk:h? h.brk : 0, memo:""};
  })();
  let histHTML="";
  if(hist.length){
    histHTML='<div class="hist"><p class="label">履歴から追加（押すとすぐ登録）</p><div class="hist-list">'+hist.map((h,j)=>{
      const w=wpOf(h.wp);
      return '<button type="button" class="hist-btn" data-hist="'+j+'" style="--c:'+w.color+'"><span class="dot"></span><span><b>'+esc(w.name)+'</b><span class="num">'+esc(shiftTimeText(h))+(h.brk? '・休憩'+h.brk+'分' : '')+'</span></span></button>';
    }).join("")+'</div></div><p class="label or">または、時間を入れて追加</p>';
  }
  const body=histHTML+
    '<div class="field"><span>勤務先</span>'+wpChips("shift", e.wp)+'</div>'+
    '<label class="field"><span>日付</span><input id="f-date" type="date" value="'+esc(e.date)+'"></label>'+
    '<div class="two"><label class="field"><span>開始</span><input id="f-start" type="time" value="'+esc(e.start)+'"></label>'+
    '<label class="field"><span>終了 <small id="f-next" class="muted"></small></span><input id="f-end" type="time" value="'+esc(e.end)+'"></label></div>'+
    '<div class="field"><span>休憩（分）</span><div class="brk-row"><input id="f-brk" type="number" inputmode="numeric" min="0" step="5" value="'+esc(e.brk)+'">'+
      '<div class="chips small">'+BRK_CHOICES.map(b=>'<button type="button" class="chip" data-brk="'+b+'">'+b+'</button>').join("")+'</div></div></div>'+
    '<label class="field"><span>メモ</span><input id="f-memo" type="text" maxlength="200" value="'+esc(e.memo||"")+'" placeholder="（なくてもよい）"></label>'+
    '<div class="preview" id="f-pv"></div>';
  const foot='<button class="btn primary big wide" data-action="save">'+(editing? "保存する" : "追加する")+'</button>';
  openSheet(editing? "シフトを直す" : "シフトを追加", body, foot);
  const recalc=()=>{
    const x=readShift(entry); const pv=document.getElementById("f-pv"), nx=document.getElementById("f-next");
    if(nx) nx.textContent = x && toMin(x.end)<=toMin(x.start) ? "（翌日）" : "";
    if(!pv) return;
    if(!x || !x.wp){ pv.innerHTML='<span class="muted">勤務先を選んでください</span>'; return; }
    const r=shiftCalc(x, wpOf(x.wp));
    pv.innerHTML='<div><span>勤務</span><b class="num">'+fmtWork(r.work)+'</b></div>'+
      (r.night? '<div><span>深夜</span><b class="num">'+fmtWork(r.night)+'</b></div>' : '')+
      '<div class="pv-pay"><span>この日の給料の見込み</span><b class="num">'+yen(r.pay)+'</b></div>';
  };
  modalOnSave={kind:"shift", entry, hist, recalc, save:()=>{
    const x=readShift(entry);
    if(!x || !x.wp){ toast("勤務先を選んでください"); return; }
    if(!x.date){ toast("日付を入れてください"); return; }
    saveEntry(x, editing);
  }};
  recalc();
}
function readShift(entry){
  const st=val("f-start"), en=val("f-end");
  if(!isHM(st) || !isHM(en)) return null;
  return cleanEntry({id: entry? entry.id : newId(), wp:pickedWp(), kind:"shift", date:val("f-date"), start:st, end:en, brk:val("f-brk")||0, memo:val("f-memo").trim()});
}
/** 売上の追加・直す */
function salesForm(entry, date){
  const editing=!!entry;
  const ws=workplaces("sales");
  const e=entry || {wp:(ws[0]||{}).id||"", date:date, sales:"", expense:"", memo:""};
  const body='<div class="field"><span>勤務先</span>'+wpChips("sales", e.wp)+'</div>'+
    '<label class="field"><span>日付</span><input id="f-date" type="date" value="'+esc(e.date)+'"></label>'+
    '<div class="two"><label class="field"><span>売上（円）</span><input id="f-sales" type="number" inputmode="numeric" min="0" value="'+esc(e.sales)+'" placeholder="0"></label>'+
    '<label class="field"><span>経費（円）</span><input id="f-exp" type="number" inputmode="numeric" min="0" value="'+esc(e.expense)+'" placeholder="0"></label></div>'+
    '<label class="field"><span>メモ</span><input id="f-memo" type="text" maxlength="200" value="'+esc(e.memo||"")+'" placeholder="（なくてもよい）"></label>'+
    '<div class="preview" id="f-pv"></div>';
  openSheet(editing? "売上を直す" : "売上を入れる", body, '<button class="btn primary big wide" data-action="save">'+(editing? "保存する" : "追加する")+'</button>');
  const read=()=>cleanEntry({id: entry? entry.id : newId(), wp:pickedWp(), kind:"sales", date:val("f-date"), sales:val("f-sales")||0, expense:val("f-exp")||0, memo:val("f-memo").trim()});
  const recalc=()=>{ const x=read(); document.getElementById("f-pv").innerHTML='<div class="pv-pay"><span>この日のもうけ（売上−経費）</span><b class="num">'+yen(x.sales-x.expense)+'</b></div>'; };
  modalOnSave={kind:"sales", recalc, save:()=>{
    const x=read();
    if(!x.wp){ toast("勤務先を選んでください"); return; }
    if(!x.date){ toast("日付を入れてください"); return; }
    saveEntry(x, editing);
  }};
  recalc();
}
function saveEntry(x, editing){
  S.entries=S.entries.filter(e=>e.id!==x.id).concat([x]);
  UI.sel=x.date;
  const p=parseKey(x.date); UI.calI=mi(p.y,p.m);
  modalRoot.innerHTML=""; modalOnSave=null; document.documentElement.classList.remove("modal-open");
  commit();
  toast((editing? "保存しました" : "追加しました")+"（この日の見込み "+yen(dayTotal(x.date))+"）");
}
/** シフトを押したときの詳細 */
function entryDetail(id){
  const e=S.entries.find(x=>x.id===id); if(!e) return;
  const w=wpOf(e.wp);
  const row=(k,v)=>'<div class="dt-row"><span>'+k+'</span><b class="num">'+v+'</b></div>';
  let body='<div class="dt-wp" style="--c:'+(w? w.color : "#9AA3AE")+'"><span class="dot"></span><b>'+esc(w? w.name : "（消した勤務先）")+'</b></div>'+row("日付", esc(ymdLabel(e.date)));
  if(e.kind==="sales"){
    body+=row("売上", yen(e.sales))+row("経費", yen(e.expense))+row("もうけ", yen(e.sales-e.expense));
  }else{
    const r=shiftCalc(e, w);
    body+=row("時間", esc(shiftTimeText(e)))+row("休憩", r.brk+"分")+row("勤務時間", fmtWork(r.work))+
      (r.night? row("うち深夜", fmtWork(r.night)+(w && w.night? "（25%増し）" : "（手当なし）")) : "")+
      row("時給", yen(r.wage))+'<div class="dt-row big"><span>給料の見込み</span><b class="num">'+yen(r.pay)+'</b></div>';
  }
  if(e.memo) body+='<p class="dt-memo">'+esc(e.memo)+'</p>';
  openSheet(e.kind==="sales" ? "売上" : "シフト", body,
    '<div class="btns"><button class="btn danger big" data-action="del" data-id="'+esc(e.id)+'">削除</button><button class="btn primary big grow" data-action="edit" data-id="'+esc(e.id)+'">直す</button></div>');
}
function addFromHistory(h){
  const date=UI.sel || today();
  const x=cleanEntry({id:newId(), wp:h.wp, kind:"shift", date:date, start:h.start, end:h.end, brk:h.brk, memo:""});
  saveEntry(x, false);
}

/** 勤務先の追加・直す */
function wpForm(id){
  const w=id ? wpOf(id) : cleanWorkplace({id:newId(), name:"", type:"shift", wages:[{from:"",wage:1100}], night:true, close:0, payMonth:1, payDay:25}, workplaces().length);
  const used=id && hasEntries(id);
  const dayOpts=(sel)=>{ let o=""; for(let d=1; d<=30; d++) o+='<option value="'+d+'"'+(sel===d?" selected":"")+'>'+d+'日</option>'; return o+'<option value="0"'+(sel===0?" selected":"")+'>末日</option>'; };
  const monOpts=(sel)=>["当月","翌月","翌々月"].map((t,i)=>'<option value="'+i+'"'+(sel===i?" selected":"")+'>'+t+'</option>').join("");
  const wageRows=(w.wages||[{from:"",wage:1100}]).map((x,j)=>wageRowHTML(x,j===0)).join("");
  const body='<label class="field"><span>名前</span><input id="w-name" type="text" maxlength="30" value="'+esc(w.name==="勤務先" && !id ? "" : w.name)+'" placeholder="例：カフェ、Uber Eats"></label>'+
    '<div class="field"><span>色</span><div class="swatches" id="w-color">'+WP_COLORS.map(c=>'<button type="button" class="sw" data-color="'+c+'" style="--c:'+c+'" aria-label="色 '+c+'" aria-pressed="'+(c===w.color)+'"></button>').join("")+'</div></div>'+
    '<div class="field"><span>種類</span><div class="seg" id="w-type">'+
      '<button type="button" data-type="shift" aria-pressed="'+(w.type==="shift")+'"'+(used?" disabled":"")+'>シフト制</button>'+
      '<button type="button" data-type="sales" aria-pressed="'+(w.type==="sales")+'"'+(used?" disabled":"")+'>売上型</button></div>'+
      (used? '<small class="muted">記録があるので、種類は変えられません</small>' : '<small class="muted">売上型：Uber Eats のように、日ごとに売上と経費を入れる勤務先</small>')+'</div>'+
    '<div class="only-shift"'+(w.type==="shift"?"":" hidden")+'>'+
      '<div class="field"><span>時給</span><div id="w-wages">'+wageRows+'</div>'+
      '<button type="button" class="btn small-btn" data-action="wage-add">＋ 時給が変わった日を追加</button></div>'+
      '<label class="switch-row"><span><b>深夜手当</b><small class="muted">22時〜翌5時は時給の25%増し</small></span><input id="w-night" type="checkbox" role="switch"'+(w.night!==false?" checked":"")+'></label>'+
    '</div>'+
    '<div class="two"><label class="field"><span>締め日</span><select id="w-close">'+dayOpts(w.close)+'</select></label>'+
    '<div class="field"><span id="w-paylabel">'+(w.type==="sales"? "入金日" : "給料日")+'</span><div class="two tight"><select id="w-pm">'+monOpts(w.payMonth)+'</select><select id="w-pd">'+dayOpts(w.payDay)+'</select></div></div></div>';
  const foot=(id? '<button class="btn danger big" data-action="wp-del" data-id="'+esc(id)+'">削除</button>' : '')+
    '<button class="btn primary big grow" data-action="save">'+(id? "保存する" : "追加する")+'</button>';
  openSheet(id? "勤務先を直す" : "勤務先を追加", body, '<div class="btns">'+foot+'</div>');
  modalOnSave={kind:"wp", save:()=>{
    const name=val("w-name").trim();
    if(!name){ toast("名前を入れてください"); return; }
    const typeBtn=modalRoot.querySelector('#w-type [aria-pressed="true"]');
    const colorBtn=modalRoot.querySelector('#w-color [aria-pressed="true"]');
    const wages=[...modalRoot.querySelectorAll(".wage-row")].map(r=>({from:r.querySelector(".wg-from") ? r.querySelector(".wg-from").value : "", wage:r.querySelector(".wg-wage").value}))
      .filter((x,j)=>j===0 || isKey(x.from));
    const nw=cleanWorkplace({id:w.id, name, color:colorBtn? colorBtn.dataset.color : w.color, type:typeBtn? typeBtn.dataset.type : w.type,
      wages, night:document.getElementById("w-night").checked, close:val("w-close"), payMonth:val("w-pm"), payDay:val("w-pd")});
    const list=workplaces();
    const at=list.findIndex(x=>x.id===nw.id);
    if(at>=0) list[at]=nw; else list.push(nw);
    S.settings={workplaces:list};
    modalRoot.innerHTML=""; modalOnSave=null; document.documentElement.classList.remove("modal-open");
    commit();
    toast(id? "保存しました" : "勤務先を追加しました");
  }};
}
function wageRowHTML(x, isBase){
  return '<div class="wage-row">'+(isBase ? '<span class="wg-label">はじめから</span>' :
    '<input class="wg-from" type="date" value="'+esc(x.from)+'" aria-label="この日から">')+
    '<span class="wg-in"><input class="wg-wage" type="number" inputmode="numeric" min="0" value="'+esc(x.wage)+'" aria-label="時給"><span>円</span></span>'+
    (isBase? '' : '<button type="button" class="icon-btn ghost sm" data-action="wage-del" aria-label="この時給を消す">'+ICON.close+'</button>')+'</div>';
}

/* ---------- バックアップ ---------- */
function exportJSON(){
  const data={app:"shift-app", exportedAt:new Date().toISOString(), settings:S.settings, entries:allEntries()};
  const blob=new Blob([JSON.stringify(data,null,1)],{type:"application/json"});
  const a=document.createElement("a"); a.href=URL.createObjectURL(blob); a.download="shift-backup-"+today()+".json";
  document.body.appendChild(a); a.click(); setTimeout(()=>{ URL.revokeObjectURL(a.href); a.remove(); },1000);
}
function importJSON(){
  const inp=document.createElement("input"); inp.type="file"; inp.accept=".json,application/json";
  inp.onchange=()=>{
    const f=inp.files[0]; if(!f) return;
    const r=new FileReader();
    r.onload=async()=>{
      let data=null; try{ data=JSON.parse(r.result); }catch(e){}
      if(!data || !Array.isArray(data.entries) || !data.settings){ toast("このファイルは読み込めません"); return; }
      if(!confirm("今の記録をすべて消して、このファイルの記録（"+data.entries.length+"件）に置き換えます。よろしいですか？")) return;
      try{ await Store.importAll(data); toast("読み込みました"); }catch(e){ toast(e.message||"読み込めませんでした"); }
    };
    r.readAsText(f);
  };
  inp.click();
}

/* ---------- toast ---------- */
let toastTimer=null;
function toast(msg){
  const t=document.getElementById("toast"); t.textContent=msg; t.hidden=false;
  clearTimeout(toastTimer); toastTimer=setTimeout(()=>{ t.hidden=true; },2600);
}

/* ---------- 押したとき ---------- */
document.body.addEventListener("click",e=>{
  const bar=e.target.closest("[data-bar]");
  if(bar){ UI.barSel=+bar.dataset.bar; render(); return; }
  const b=e.target.closest("button, .backdrop"); if(!b) return;
  const d=b.dataset;
  if(d.tab){ UI.tab=d.tab; if(d.tab==="pay"){ UI.payI=null; UI.barSel=null; } render(); window.scrollTo(0,0); return; }
  if(d.day){
    UI.sel=d.day;
    const p=parseKey(d.day), i=mi(p.y,p.m);
    if(i!==UI.calI) UI.calI=i;
    render(); return;
  }
  if(d.entry){ entryDetail(d.entry); return; }
  if(d.wp){ wpForm(d.wp); return; }
  if(d.pick){ b.parentNode.querySelectorAll("[data-pick]").forEach(x=>x.setAttribute("aria-checked", String(x===b))); if(modalOnSave && modalOnSave.recalc) modalOnSave.recalc(); return; }
  if(d.brk!=null){ document.getElementById("f-brk").value=d.brk; modalOnSave && modalOnSave.recalc && modalOnSave.recalc(); return; }
  if(d.hist!=null && modalOnSave && modalOnSave.hist){ addFromHistory(modalOnSave.hist[+d.hist]); return; }
  if(d.color){ b.parentNode.querySelectorAll("[data-color]").forEach(x=>x.setAttribute("aria-pressed", String(x===b))); return; }
  if(d.type){
    b.parentNode.querySelectorAll("[data-type]").forEach(x=>x.setAttribute("aria-pressed", String(x===b)));
    modalRoot.querySelector(".only-shift").hidden = d.type!=="shift";
    document.getElementById("w-paylabel").textContent = d.type==="sales" ? "入金日" : "給料日";
    return;
  }
  switch(d.action){
    case "close": closeSheet(); break;
    case "save": modalOnSave && modalOnSave.save(); break;
    case "settings": UI.view="settings"; render(); window.scrollTo(0,0); break;
    case "settings-close": UI.view="main"; render(); window.scrollTo(0,0); break;
    case "cal-prev": UI.calI--; render(); break;
    case "cal-next": UI.calI++; render(); break;
    case "cal-today": { const p=parseKey(today()); UI.calI=mi(p.y,p.m); UI.sel=today(); render(); break; }
    case "pay-prev": UI.payI--; UI.barSel=UI.payI; render(); break;
    case "pay-next": UI.payI++; UI.barSel=UI.payI; render(); break;
    case "pay-now": UI.payI=currentPeriod(); UI.barSel=UI.payI; render(); break;
    case "year-prev": UI.year--; render(); break;
    case "year-next": UI.year++; render(); break;
    case "add-shift": shiftForm(null, UI.sel||today()); break;
    case "add-sales": salesForm(null, UI.sel||today()); break;
    case "edit": { const x=S.entries.find(y=>y.id===d.id); if(!x) break; if(x.kind==="sales") salesForm(x); else shiftForm(x); break; }
    case "del": {
      const x=S.entries.find(y=>y.id===d.id); if(!x) break;
      if(!confirm("この"+(x.kind==="sales"? "売上" : "シフト")+"を削除しますか？")) break;
      S.entries=S.entries.filter(y=>y.id!==d.id);
      modalRoot.innerHTML=""; modalOnSave=null; document.documentElement.classList.remove("modal-open");
      commit(); toast("削除しました"); break;
    }
    case "wp-new": UI.view="settings"; render(); wpForm(null); break;
    case "wp-del": {
      const w=wpOf(d.id); if(!w) break;
      const n=S.entries.filter(x=>x.wp===w.id).length;
      if(!confirm("「"+w.name+"」を削除しますか？"+(n? "\nこの勤務先の記録 "+n+" 件も一緒に消えます。" : ""))) break;
      S.entries=S.entries.filter(x=>x.wp!==w.id);
      S.settings={workplaces:workplaces().filter(x=>x.id!==w.id)};
      modalRoot.innerHTML=""; modalOnSave=null; document.documentElement.classList.remove("modal-open");
      commit(); toast("削除しました"); break;
    }
    case "wage-add": {
      const box=document.getElementById("w-wages");
      const base=box.querySelector(".wg-wage");
      box.insertAdjacentHTML("beforeend", wageRowHTML({from:today(), wage:base? base.value : ""}, false));
      break;
    }
    case "wage-del": b.closest(".wage-row").remove(); break;
    case "reload": Store.flush().then(()=>Store.fetchAll()); toast("取り直しています"); break;
    case "setup": Store.mode="setup"; render(); window.scrollTo(0,0); break;
    case "setup-cancel": Store.mode="cloud"; render(); Store.fetchAll(); break;
    case "cfg-save": saveSetupForm(); break;
    case "export": exportJSON(); break;
    case "import": importJSON(); break;
  }
});
modalRoot.addEventListener("input",()=>{ if(modalOnSave && modalOnSave.recalc) modalOnSave.recalc(); });
modalRoot.addEventListener("change",()=>{ if(modalOnSave && modalOnSave.recalc) modalOnSave.recalc(); });
document.addEventListener("keydown",e=>{ if(e.key==="Escape" && modalRoot.innerHTML) closeSheet(); });

/* カレンダーを左右にすべらせて月を変える */
let sw=null;
document.getElementById("app").addEventListener("touchstart",e=>{
  if(!e.target.closest("#cal") || e.touches.length!==1) { sw=null; return; }
  sw={x:e.touches[0].clientX, y:e.touches[0].clientY, t:Date.now()};
},{passive:true});
document.getElementById("app").addEventListener("touchend",e=>{
  if(!sw) return;
  const dx=e.changedTouches[0].clientX-sw.x, dy=e.changedTouches[0].clientY-sw.y;
  const fast=Date.now()-sw.t<600; sw=null;
  if(fast && Math.abs(dx)>50 && Math.abs(dx)>Math.abs(dy)*1.5){ UI.calI += dx<0 ? 1 : -1; render(); }
},{passive:true});

/* ---------- ほかの端末の変更を取りに行く・日付が変わったら描き直す ---------- */
function idleEnough(){
  const a=document.activeElement;
  return !document.hidden && !modalRoot.innerHTML && !(a && (a.tagName==="INPUT"||a.tagName==="SELECT"));
}
setInterval(()=>{ if(Store.mode==="cloud" && idleEnough()){ if(Store.unsent().empty) Store.fetchAll(); else Store.flush(); } },30000);
setInterval(()=>{ if(idleEnough() && Store.loaded) render(); },60000);
document.addEventListener("visibilitychange",()=>{ if(!document.hidden && Store.mode==="cloud"){ Store.flush().then(()=>Store.fetchAll()); } });
window.addEventListener("online",()=>{ Store.flush(); });
window.addEventListener("pageshow",e=>{ if(e.persisted && Store.mode==="cloud") Store.fetchAll(); });
window.addEventListener("hashchange",()=>{ if(Store.readSetupHash()){ Store.mode="cloud"; Store.error=""; render(); Store.fetchAll(); } });

Store.init();
})();
