// テストの実行：node tests/run.js  （または npm test）
// core.js の給料の計算・締め日と、api.js（GASの窓口）の保存処理を、にせものの GAS で確かめます。
const assert = require("assert");
const { loadGas } = require("./gas-mock");

let pass = 0;
function test(name, fn){ try{ fn(); pass++; console.log("  ok  "+name); }catch(e){ console.log("  NG  "+name+"\n      "+e.message); process.exitCode=1; } }

const g = loadGas();
const C = g.ctx;

/* ---------- 給料の計算 ---------- */
const wp = (o) => C.cleanWorkplace(Object.assign({id:"w", name:"カフェ", wages:[{from:"", wage:1000}], night:true, close:0, payMonth:1, payDay:25}, o||{}));
const sh = (start, end, brk, date) => C.cleanEntry({id:"x", wp:"w", kind:"shift", date:date||"2026-12-10", start, end, brk:brk||0});
const calc = (e, w) => C.shiftCalc(e, w||wp());

console.log("給料の計算");
test("9:00〜17:00 休憩60分 時給1000円 → 7時間で 7,000円", () => {
  const c=calc(sh("09:00","17:00",60)); assert.equal(c.work, 420); assert.equal(c.night, 0); assert.equal(c.pay, 7000);
});
test("18:00〜23:00 → 22時からの1時間が25%増し（5,250円）", () => {
  const c=calc(sh("18:00","23:00")); assert.equal(c.night, 60); assert.equal(c.pay, 5250);
});
test("深夜をまたぐ 22:00〜翌6:00 休憩60分 時給1200円 → 10,500円", () => {
  // 休憩は深夜ではない時間（5:00〜6:00）からとる → 深夜は 22:00〜5:00 の7時間がまるごと残る
  const c=calc(sh("22:00","06:00",60), wp({wages:[{from:"",wage:1200}]}));
  assert.equal(c.overnight, true); assert.equal(c.work, 420); assert.equal(c.night, 420); assert.equal(c.pay, 10500);
});
test("早朝 3:00〜8:00 → 5時までの2時間が深夜（5,500円）", () => {
  const c=calc(sh("03:00","08:00")); assert.equal(c.night, 120); assert.equal(c.pay, 5500);
});
test("休憩は深夜ではない時間から引く：17:00〜23:00 休憩60分 → 深夜1時間はそのまま（5,250円）", () => {
  const c=calc(sh("17:00","23:00",60)); assert.equal(c.work, 300); assert.equal(c.night, 60); assert.equal(c.pay, 5250);
});
test("深夜ではない時間が休憩より短いとき：21:30〜23:30 休憩60分 → 残りの30分は深夜から引く", () => {
  const c=calc(sh("21:30","23:30",60)); assert.equal(c.work, 60); assert.equal(c.night, 60); assert.equal(c.pay, 1250);
});
test("全部が深夜のシフト：23:00〜翌4:00 休憩60分 → 勤務4時間がすべて深夜（5,000円）", () => {
  const c=calc(sh("23:00","04:00",60)); assert.equal(c.work, 240); assert.equal(c.night, 240); assert.equal(c.pay, 5000);
});
test("深夜手当をオフにすると、25%増しにならない", () => {
  assert.equal(calc(sh("22:00","06:00",60), wp({night:false})).pay, 7000);
});
test("休憩がシフトより長くても、マイナスにならない", () => {
  const c=calc(sh("09:00","10:00",90)); assert.equal(c.work, 0); assert.equal(c.pay, 0);
});
test("1円未満は切り捨て（時給1001円 × 10分 = 166.8円 → 166円）", () => {
  assert.equal(calc(sh("09:00","09:10"), wp({wages:[{from:"",wage:1001}]})).pay, 166);
});
test("時給を変えた日から新しい時給になる", () => {
  const w=wp({wages:[{from:"",wage:1000},{from:"2026-12-01",wage:1100}]});
  assert.equal(calc(sh("09:00","10:00",0,"2026-11-30"), w).pay, 1000);
  assert.equal(calc(sh("09:00","10:00",0,"2026-12-01"), w).pay, 1100);
});

console.log("締め日・給料日");
test("15日締め：12/15 は12月分、12/16 は1月分", () => {
  const w=wp({close:15});
  assert.equal(C.periodOfDate(w,"2026-12-15"), C.mi(2026,12));
  assert.equal(C.periodOfDate(w,"2026-12-16"), C.mi(2027,1));
  assert.deepEqual(Object.assign({}, C.periodRange(w, C.mi(2027,1))), {start:"2026-12-16", end:"2027-01-15"});
});
test("末日締め：2月は 2/1〜2/28", () => {
  assert.deepEqual(Object.assign({}, C.periodRange(wp({close:0}), C.mi(2027,2))), {start:"2027-02-01", end:"2027-02-28"});
});
test("30日締め：2月は月末で締め、3月は 3/1〜3/30", () => {
  const w=wp({close:30});
  assert.equal(C.periodRange(w, C.mi(2027,2)).end, "2027-02-28");
  assert.deepEqual(Object.assign({}, C.periodRange(w, C.mi(2027,3))), {start:"2027-03-01", end:"2027-03-30"});
});
test("末日締め・翌月25日払い：12月分は 2027/1/25", () => {
  assert.equal(C.payDate(wp(), C.mi(2026,12)), "2027-01-25");
});
test("翌月末日払い：1月分は 2/28", () => {
  assert.equal(C.payDate(wp({payDay:0}), C.mi(2027,1)), "2027-02-28");
});

console.log("集計");
C.S.settings = C.cleanSettings({workplaces:[
  {id:"cafe", name:"カフェ", type:"shift", wages:[{from:"",wage:1000}], night:true, close:15, payMonth:1, payDay:10},
  {id:"uber", name:"Uber Eats", type:"sales", close:0, payMonth:0, payDay:0}
]});
C.setEntries([
  {id:"a", wp:"cafe", kind:"shift", date:"2026-11-16", start:"09:00", end:"17:00", brk:60},   // 12月分の最初の日
  {id:"b", wp:"cafe", kind:"shift", date:"2026-12-15", start:"22:00", end:"06:00", brk:60},   // 締め日に始まり翌日に終わる → 12月分
  {id:"c", wp:"cafe", kind:"shift", date:"2026-12-16", start:"09:00", end:"12:00", brk:0},    // 1月分
  {id:"d", wp:"uber", kind:"sales", date:"2026-12-05", sales:8000, expense:1500},
  {id:"e", wp:"uber", kind:"sales", date:"2026-12-20", sales:5000, expense:500}
]);
const now = {key:"2026-12-10", min:12*60};
test("締め日をまたぐ月：勤務先ごとの締め日で12月分を数える", () => {
  const s=C.periodSummary(C.mi(2026,12), now);
  const cafe=s.items.find(x=>x.wp.id==="cafe"), uber=s.items.find(x=>x.wp.id==="uber");
  assert.equal(cafe.start, "2026-11-16"); assert.equal(cafe.end, "2026-12-15");
  assert.equal(cafe.count, 2); assert.equal(cafe.amount, 7000+8750);   // b は 7h×1000 + 深夜7h×250 = 8,750円
});
test("深夜をまたぐシフト b の給料（時給1000円）は 8,750円", () => {
  assert.equal(C.entryAmount(C.S.entries.find(e=>e.id==="b")), 8750);
});
test("今日までの給料と、予定も含めた見込みが分かれる", () => {
  const s=C.periodSummary(C.mi(2026,12), now);
  const cafe=s.items.find(x=>x.wp.id==="cafe"), uber=s.items.find(x=>x.wp.id==="uber");
  assert.equal(cafe.done, 7000); assert.equal(cafe.amount, 15750);
  assert.equal(uber.done, 8000); assert.equal(uber.amount, 13000); assert.equal(uber.profit, 11000);
  assert.equal(s.total, 28750); assert.equal(s.done, 15000);
});
test("その日の見込み（シフトと売上の合計）", () => {
  assert.equal(C.dayTotal("2026-12-15"), 8750); assert.equal(C.dayTotal("2026-12-05"), 8000); assert.equal(C.dayTotal("2026-12-01"), 0);
});
test("1年間の合計：バイト代は給料日の年、売上は日付の年で数える", () => {
  const y26=C.yearSummary(2026), y27=C.yearSummary(2027);
  // カフェの12月分（a,b）の給料日は 2027/1/10、1月分（c）は 2027/2/10 → どちらも 2027年
  assert.equal(y26.items.find(x=>x.wp.id==="cafe").pay, 0);
  assert.equal(y27.items.find(x=>x.wp.id==="cafe").pay, 7000+8750+3000);
  const u=y26.items.find(x=>x.wp.id==="uber");
  assert.equal(u.sales, 13000); assert.equal(u.expense, 2000); assert.equal(u.profit, 11000);
});
test("履歴：同じ時間帯は 1 つにまとめ、新しい順", () => {
  C.setEntries(C.allEntries().concat([{id:"f", wp:"cafe", kind:"shift", date:"2026-12-20", start:"09:00", end:"17:00", brk:60}]));
  const h=C.shiftHistory(8);
  assert.equal(h.length, 3); assert.equal(h[0].start, "09:00"); assert.equal(h[0].brk, 60);
  assert.ok(h.every(x=>x.wp==="cafe"), "売上は履歴に出ない");
});
test("共有用の行：シフト制だけ、日付｜開始｜終了｜勤務先｜メモ", () => {
  const rows=C.shareRows();
  assert.equal(rows.length, 4);
  assert.deepEqual([...rows[1]], ["2026-12-15","22:00","06:00","カフェ",""]);
});

/* ---------- GAS の窓口 ---------- */
console.log("GASの窓口");
const g2 = loadGas();
const G = g2.ctx;
const get = p => JSON.parse(G.doGet({parameter:p}).body);
const post = b => JSON.parse(G.doPost({postData:{contents:JSON.stringify(b)}}).body);
G.setup();
const token = g2.props.TOKEN;
const settings = {workplaces:[
  {id:"cafe", name:"カフェ", type:"shift", wages:[{from:"",wage:1100}], night:true, close:0, payMonth:1, payDay:25},
  {id:"uber", name:"Uber Eats", type:"sales", close:0, payMonth:0, payDay:0}
]};

test("合言葉がないと断る", () => { assert.equal(get({action:"all"}).code, "bad_token"); });
test("最初は空っぽで、3つのシートができている", () => {
  const r=get({action:"all", token}); assert.equal(r.ok, true); assert.equal(r.entries.length, 0);
  ["記録","設定","共有用"].forEach(n => assert.ok(g2.sheet().getSheetByName(n), n+" がある"));
  assert.ok(g2.logs.some(l => /スプレッドシートID/.test(l)), "スプレッドシートIDがログに出る");
});
test("シフトと売上を保存すると、記録と共有用シートに書かれる", () => {
  const r=post({token, action:"sync", settings, deletes:[], upserts:[
    {id:"s1", wp:"cafe", kind:"shift", date:"2026-12-20", start:"18:00", end:"02:00", brk:30, memo:"締め作業"},
    {id:"s0", wp:"cafe", kind:"shift", date:"2026-12-18", start:"10:00", end:"15:00", brk:0, memo:""},
    {id:"u1", wp:"uber", kind:"sales", date:"2026-12-19", sales:6000, expense:800, memo:"雨"}
  ]});
  assert.equal(r.ok, true); assert.equal(r.entries.length, 3);
  const rec=g2.sheet().getSheetByName("記録").rows;
  assert.equal(rec.filter((x,i)=>i>0 && x[9]).length, 3);
  const share=g2.sheet().getSheetByName("共有用").rows.filter(x=>x.some(v=>v!==""));
  assert.deepEqual(share, [["日付","開始","終了","勤務先","メモ"], ["2026-12-18","10:00","15:00","カフェ",""], ["2026-12-20","18:00","02:00","カフェ","締め作業"]]);
});
test("共有用シートに時給・給料・売上が入らない", () => {
  const flat=JSON.stringify(g2.sheet().getSheetByName("共有用").rows);
  assert.doesNotMatch(flat, /1100|6000|800|Uber/);
});
test("直す・削除すると、共有用シートも作り直される", () => {
  const all=get({action:"all", token}).entries;
  const s1=all.find(e=>e.id==="s1");
  post({token, action:"sync", upserts:[Object.assign({}, s1, {start:"19:00"})], deletes:["s0"]});
  const share=g2.sheet().getSheetByName("共有用").rows.filter(x=>x.some(v=>v!==""));
  assert.equal(share.length, 2); assert.equal(share[1][1], "19:00");
  const r=get({action:"all", token});
  assert.equal(r.entries.length, 2); assert.equal(r.settings.workplaces.length, 2);
});
test("勤務先の名前を変えると、共有用シートの名前も変わる", () => {
  const s=JSON.parse(JSON.stringify(settings)); s.workplaces[0].name="喫茶店";
  post({token, action:"sync", upserts:[], deletes:[], settings:s});
  assert.equal(g2.sheet().getSheetByName("共有用").rows[1][3], "喫茶店");
});
test("バックアップから丸ごと入れ直せる", () => {
  const r=post({token, action:"import", data:{settings, entries:[{id:"z", wp:"cafe", kind:"shift", date:"2027-01-05", start:"09:00", end:"13:00", brk:0}]}});
  assert.equal(r.entries.length, 1);
  const share=g2.sheet().getSheetByName("共有用").rows.filter(x=>x.some(v=>v!==""));
  assert.equal(share.length, 2);
});

console.log("\n"+pass+" 件 OK"+(process.exitCode? "（NG あり）" : ""));
