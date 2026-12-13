/*
 * core.js — シフト帳の「中身のルール」（給料の計算・締め日・給料日・共有用の書き出し）
 *
 * このファイルは 2 か所で同じものが使われます。
 *   1. 画面（index.html から読み込み）
 *   2. GAS（clasp push で Apps Script にも送られる）
 * そのため、画面（document など）にも GAS（SpreadsheetApp など）にも依存しない処理だけを書きます。
 * GAS でも読み込めるよう、トップレベルは var と function だけで書いています。
 *
 * データはグローバル変数 S に入っています。
 *   S.entries  = [ 記録, ... ]   （日付順）
 *   S.settings = { workplaces: [ 勤務先, ... ] }
 *
 * 勤務先（workplace）の形：
 *   { id, name, color, type:"shift"|"sales",
 *     close:  締め日（1〜31。0 = 末日）,
 *     payMonth: 給料日（入金日）の月（0 = 締めた月, 1 = 翌月, 2 = 翌々月）,
 *     payDay:   給料日（入金日）の日（1〜31。0 = 末日）,
 *     wages:  [ {from:"" or "yyyy-MM-dd", wage:円} ]   … シフト制だけ。from="" は「はじめから」
 *     night:  true/false                               … シフト制だけ。深夜手当（22時〜翌5時は25%増し）
 *   }
 * 記録（entry）の形：
 *   シフト： { id, wp, kind:"shift", date:"yyyy-MM-dd", start:"HH:mm", end:"HH:mm", brk:休憩(分), memo }
 *            end が start 以下なら、翌日の end まで（日付をまたぐ）
 *   売上：   { id, wp, kind:"sales", date:"yyyy-MM-dd", sales:円, expense:円, memo }
 *
 * 時刻はすべて「日付の文字列」と「HH:mm」で持つので、タイムゾーンの影響を受けません。
 */

var DAY = 1440;   // 1 日 = 1440 分
var NIGHT_FROM = 22 * 60, NIGHT_TO = 29 * 60;   // 深夜：22:00〜翌5:00
var NIGHT_RATE = 0.25;

/** 勤務先の色の候補（見分けやすさを確かめた 8 色。この順で使う） */
var WP_COLORS = ["#257DE0","#F47230","#00B894","#F2A600","#EE7FAC","#008A17","#6A4CE2","#EC4647"];

var S = { entries: [], settings: { workplaces: [] } };

/* ---------- 日付まわり（日付の文字列だけで計算する） ---------- */
function pad(n){ return String(n).padStart(2,"0"); }
function ymd(y,m,d){ var t=new Date(Date.UTC(y,m-1,d)); return t.getUTCFullYear()+"-"+pad(t.getUTCMonth()+1)+"-"+pad(t.getUTCDate()); }
function parseKey(k){ var p=String(k).split("-").map(Number); return {y:p[0], m:p[1], d:p[2]}; }
function isKey(k){ return /^\d{4}-\d{2}-\d{2}$/.test(String(k)); }
function dayNum(k){ var p=parseKey(k); return Math.round(Date.UTC(p.y,p.m-1,p.d)/86400000); }
function addDays(k,n){ var p=parseKey(k); return ymd(p.y,p.m,p.d+n); }
function weekday(k){ var p=parseKey(k); return new Date(Date.UTC(p.y,p.m-1,p.d)).getUTCDay(); }
function daysInMonth(y,m){ return new Date(Date.UTC(y,m,0)).getUTCDate(); }
/** 端末の時計（日本時間）での日付と、0 時からの分 */
function localKey(ms){ var d=new Date(ms); return d.getFullYear()+"-"+pad(d.getMonth()+1)+"-"+pad(d.getDate()); }
function localMin(ms){ var d=new Date(ms); return d.getHours()*60+d.getMinutes(); }
function nowInfo(ms){ return {key:localKey(ms), min:localMin(ms)}; }

function isHM(v){ return /^([01]\d|2[0-3]):[0-5]\d$/.test(String(v)); }
function toMin(v){ var p=String(v).split(":"); return Number(p[0])*60+Number(p[1]); }
function minToHM(m){ m=((m%DAY)+DAY)%DAY; return pad(Math.floor(m/60))+":"+pad(m%60); }

/** 月の通し番号（2026年12月 → 2026*12+11）。締め日の期間は「締める月」の番号で呼ぶ */
function mi(y,m){ return y*12+(m-1); }
function miY(i){ return Math.floor(i/12); }
function miM(i){ return i - Math.floor(i/12)*12 + 1; }

function newId(){ return Date.now().toString(36)+Math.random().toString(36).slice(2,7); }
function clampInt(v, lo, hi, def){
  var n=Math.round(Number(v));
  if(v===""||v==null||!isFinite(n)) return def;
  return Math.min(hi, Math.max(lo, n));
}

/* ---------- データの出し入れ ---------- */
function cleanWorkplace(w, i){
  w=w||{};
  var type = w.type==="sales" ? "sales" : "shift";
  var o = {
    id: String(w.id||newId()),
    name: String(w.name==null||w.name==="" ? "勤務先" : w.name).slice(0,30),
    color: /^#[0-9A-Fa-f]{6}$/.test(String(w.color)) ? String(w.color).toUpperCase() : WP_COLORS[(i||0)%WP_COLORS.length],
    type: type,
    close: clampInt(w.close,0,31,0),
    payMonth: clampInt(w.payMonth,0,2,1),
    payDay: clampInt(w.payDay,0,31,25)
  };
  if(type==="shift"){
    var byFrom={};
    (Array.isArray(w.wages)?w.wages:[]).forEach(function(x){
      if(!x) return;
      var f=isKey(x.from)? String(x.from) : "";
      byFrom[f]=clampInt(x.wage,0,100000,0);
    });
    var froms=Object.keys(byFrom).sort();   // "" がいちばん先
    var wages=froms.map(function(f){ return {from:f, wage:byFrom[f]}; });
    if(!wages.length || wages[0].from!=="") wages.unshift({from:"", wage: clampInt(w.wage,0,100000, wages.length? wages[0].wage : 0)});
    o.wages=wages;
    o.night = w.night!==false;
  }
  return o;
}
function cleanSettings(s){
  s=s||{};
  var list=Array.isArray(s.workplaces)? s.workplaces : [];
  var seen={};
  return { workplaces: list.map(function(w,i){ return cleanWorkplace(w,i); }).filter(function(w){ if(seen[w.id]) return false; seen[w.id]=1; return true; }) };
}
function cleanEntry(e){
  e=e||{};
  var o={ id:String(e.id==null?"":e.id), wp:String(e.wp==null?"":e.wp), kind: e.kind==="sales" ? "sales" : "shift", date: isKey(e.date)? String(e.date) : "" };
  if(o.kind==="shift"){
    o.start=isHM(e.start)? String(e.start) : "09:00";
    o.end=isHM(e.end)? String(e.end) : "17:00";
    o.brk=clampInt(e.brk,0,DAY,0);
  }else{
    o.sales=clampInt(e.sales,0,1e9,0);
    o.expense=clampInt(e.expense,0,1e9,0);
  }
  o.memo=String(e.memo==null? "" : e.memo).slice(0,200);
  return o;
}
function entryOrder(a,b){
  if(a.date!==b.date) return a.date<b.date? -1 : 1;
  var sa=a.kind==="shift"? toMin(a.start) : DAY, sb=b.kind==="shift"? toMin(b.start) : DAY;
  if(sa!==sb) return sa-sb;
  return a.id<b.id? -1 : a.id>b.id? 1 : 0;
}
function setEntries(list){
  S.entries=(list||[]).map(cleanEntry).filter(function(e){ return e.id && e.date; }).sort(entryOrder);
}
function allEntries(){ return S.entries.slice(); }
function wpOf(id){
  var w=S.settings.workplaces.filter(function(x){ return x.id===id; })[0];
  return w || null;
}
function entriesOn(date){ return S.entries.filter(function(e){ return e.date===date; }); }

/* ---------- 1 回のシフトの計算 ---------- */
/** 開始・終了を、その日の 0 時からの分で返す（終了 ≦ 開始なら翌日） */
function shiftSpan(e){
  var s=toMin(e.start), en=toMin(e.end);
  if(en<=s) en+=DAY;
  return {s:s, e:en};
}
/**
 * 実際に働いた時間帯（分の区間の配列）。
 * 休憩は「シフトのちょうど真ん中」に置く：休憩の前と後の勤務時間が同じになるようにする
 * （分が割り切れないときは、休憩の前を 1 分短くする）。
 */
function workSegments(e){
  var sp=shiftSpan(e), len=sp.e-sp.s;
  var b=Math.min(Math.max(0, e.brk||0), len);
  if(!b) return [[sp.s, sp.e]];
  var bs=sp.s+Math.floor((len-b)/2), be=bs+b;
  return [[sp.s,bs],[be,sp.e]].filter(function(x){ return x[1]>x[0]; });
}
/** 深夜（22:00〜翌5:00）にかかる分数 */
function nightMinutes(segs){
  var total=0;
  segs.forEach(function(g){
    for(var k=-1;k<=2;k++){
      var a=Math.max(g[0], k*DAY+NIGHT_FROM), b=Math.min(g[1], k*DAY+NIGHT_TO);
      if(b>a) total+=b-a;
    }
  });
  return total;
}
/** その日に使う時給（時給を変えた日があれば、その日から新しい時給） */
function wageOn(wp, date){
  var w=0;
  (wp && wp.wages || []).forEach(function(x){ if(x.from==="" || x.from<=date) w=x.wage; });
  return w;
}
/**
 * シフトの給料。
 *   給料 = 時給 ×（勤務時間 − 休憩）＋ 時給 × 25% × 深夜の時間（深夜手当がオンのとき）
 *   1 回のシフトごとに計算し、1 円未満は切り捨て。
 */
function shiftCalc(e, wp){
  var segs=workSegments(e);
  var sp=shiftSpan(e);
  var work=0; segs.forEach(function(g){ work+=g[1]-g[0]; });
  var night=nightMinutes(segs);
  var wage=wageOn(wp, e.date);
  var useNight=!!(wp && wp.night);
  // 小数のずれを避けるため、整数で計算してから割る（4 = 1 ÷ 25%）
  var pay=Math.floor((wage*work*4 + (useNight? wage*night : 0)) / 240);
  return {span:sp.e-sp.s, brk:sp.e-sp.s-work, work:work, night:night, wage:wage, pay:pay, overnight:sp.e>DAY};
}
/** 記録 1 件の金額（シフト制＝給料、売上型＝売上） */
function entryAmount(e){
  if(e.kind==="sales") return e.sales;
  return shiftCalc(e, wpOf(e.wp)).pay;
}
/** その日の見込み（シフトの給料＋売上） */
function dayTotal(date){
  var t=0; entriesOn(date).forEach(function(e){ t+=entryAmount(e); });
  return t;
}
/** 終わったかどうか（シフトは終了時刻を過ぎたら、売上はその日になったら） */
function entryDone(e, now){
  if(e.kind==="sales") return e.date<=now.key;
  return dayNum(e.date)*DAY + shiftSpan(e).e <= dayNum(now.key)*DAY + now.min;
}

/* ---------- 締め日・給料日 ---------- */
/** その月の締め日（日にち）。末日（0）や、その月にない日（2月30日など）は月末にする */
function closeDay(wp, y, m){
  var dim=daysInMonth(y,m), c=wp.close||0;
  return (c===0 || c>=dim) ? dim : c;
}
/** 日付が入る期間（締める月の番号） */
function periodOfDate(wp, date){
  var p=parseKey(date);
  return p.d<=closeDay(wp,p.y,p.m) ? mi(p.y,p.m) : mi(p.y,p.m)+1;
}
/** 期間 i の最初と最後の日（前の締め日の翌日〜その月の締め日） */
function periodRange(wp, i){
  var y=miY(i), m=miM(i), py=miY(i-1), pm=miM(i-1);
  return { start: addDays(ymd(py,pm,closeDay(wp,py,pm)),1), end: ymd(y,m,closeDay(wp,y,m)) };
}
/** 期間 i の給料日（入金日） */
function payDate(wp, i){
  var j=i+(wp.payMonth||0), y=miY(j), m=miM(j), dim=daysInMonth(y,m);
  var d=(!wp.payDay || wp.payDay>=dim) ? dim : wp.payDay;
  return ymd(y,m,d);
}

/* ---------- 集計 ---------- */
/**
 * 期間 i（「〇月分」）の勤務先ごとの集計。
 * 勤務先ごとに自分の締め日で期間を決める。
 * amount は シフト制＝給料、売上型＝売上。done は今日（now）までに終わった分。
 */
function periodSummary(i, now){
  var items=S.settings.workplaces.map(function(wp){
    var r=periodRange(wp,i);
    var it={wp:wp, start:r.start, end:r.end, payDate:payDate(wp,i), count:0, work:0, night:0, amount:0, done:0, sales:0, expense:0};
    S.entries.forEach(function(e){
      if(e.wp!==wp.id || e.date<r.start || e.date>r.end) return;
      it.count++;
      var fin=entryDone(e, now);
      if(e.kind==="sales"){
        it.sales+=e.sales; it.expense+=e.expense;
        it.amount+=e.sales; if(fin) it.done+=e.sales;
      }else{
        var c=shiftCalc(e, wp);
        it.work+=c.work; it.night+=c.night;
        it.amount+=c.pay; if(fin) it.done+=c.pay;
      }
    });
    it.profit=it.sales-it.expense;
    return it;
  });
  var total=0, done=0;
  items.forEach(function(x){ total+=x.amount; done+=x.done; });
  return {i:i, items:items, total:total, done:done};
}
/** 期間 i0〜i1 の合計（棒グラフ用） */
function periodTotals(i0, i1, now){
  var out=[];
  for(var i=i0;i<=i1;i++){ var s=periodSummary(i, now); out.push({i:i, total:s.total, done:s.done}); }
  return out;
}
/**
 * 1 年間（1月〜12月）の合計。
 *   シフト制：給料日がその年に入るもの（年収の数え方に合わせる）
 *   売上型：日付がその年のもの
 */
function yearSummary(year){
  var y0=year+"-01-01", y1=year+"-12-31";
  var items=S.settings.workplaces.map(function(wp){
    var it={wp:wp, count:0, work:0, pay:0, sales:0, expense:0, profit:0};
    S.entries.forEach(function(e){
      if(e.wp!==wp.id) return;
      if(e.kind==="sales"){
        if(e.date<y0 || e.date>y1) return;
        it.count++; it.sales+=e.sales; it.expense+=e.expense;
      }else{
        var pd=payDate(wp, periodOfDate(wp, e.date));
        if(pd<y0 || pd>y1) return;
        var c=shiftCalc(e, wp);
        it.count++; it.work+=c.work; it.pay+=c.pay;
      }
    });
    it.profit=it.sales-it.expense;
    return it;
  });
  var pay=0, sales=0, expense=0;
  items.forEach(function(x){ pay+=x.pay; sales+=x.sales; expense+=x.expense; });
  return {year:year, items:items, pay:pay, sales:sales, expense:expense, profit:sales-expense};
}

/* ---------- 履歴から追加 ---------- */
/** 前に入れた時間帯（勤務先・開始・終了・休憩が同じものは 1 つにまとめ、新しい順） */
function shiftHistory(limit){
  var seen={}, out=[];
  var list=S.entries.filter(function(e){ return e.kind==="shift" && wpOf(e.wp) && wpOf(e.wp).type==="shift"; });
  list.sort(function(a,b){ return entryOrder(b,a); });
  list.forEach(function(e){
    var k=e.wp+"|"+e.start+"|"+e.end+"|"+e.brk;
    if(seen[k]) return; seen[k]=1;
    out.push({wp:e.wp, start:e.start, end:e.end, brk:e.brk});
  });
  return out.slice(0, limit||8);
}

/* ---------- ふたり日記との共有用 ---------- */
var SHARE_HEADER = ["日付","開始","終了","勤務先","メモ"];
/** 「共有用」シートに書く行（シフト制のシフトだけ。時給・給料・売上は入れない） */
function shareRows(){
  var rows=[];
  S.entries.forEach(function(e){
    if(e.kind!=="shift") return;
    var wp=wpOf(e.wp); if(!wp || wp.type!=="shift") return;
    rows.push([e.date, e.start, e.end, wp.name, e.memo||""]);
  });
  return rows;
}
