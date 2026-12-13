/*
 * api.js — Google Apps Script（GAS）側。シフトと設定をスプレッドシートに保存する窓口です。
 *
 * 中身のルール（給料の計算・共有用の行）は core.js にあり、GAS にも一緒に送られます。
 * 最初に 1 回だけ、Apps Script のエディタで setup を実行してください（README 参照）。
 *
 * 呼び出し方（すべて token が必要）
 *   GET  ?action=all                                   … 設定と全記録を返す
 *   POST {action:"sync", upserts, deletes, settings}   … 画面での変更を保存
 *   POST {action:"import", data:{settings, entries}}   … バックアップから丸ごと入れ直す
 *
 * シート
 *   「記録」   1 行 = 1 記録（シフト or 売上）
 *   「設定」   勤務先の設定（JSON）
 *   「共有用」 ふたり日記が読むシート。シフト制のシフトだけ（日付｜開始｜終了｜勤務先｜メモ）。
 *              保存のたびに作り直す。時給・給料・売上は書かない。
 */

// 公開した画面の URL（設定用リンクを作るときに使います）
var PAGES_URL = "https://oesyota-spec.github.io/shift-app/";

var SHEET_ENTRIES = "記録";
var SHEET_SETTINGS = "設定";
var SHEET_SHARE = "共有用";
var HEADER = ["日付","種類","勤務先","開始","終了","休憩(分)","売上","経費","メモ","id","wp_id"];
var COL = { date:0, kind:1, wpName:2, start:3, end:4, brk:5, sales:6, expense:7, memo:8, id:9, wp:10 };

/* ===================== 最初の準備（エディタから実行） ===================== */

/** 保存用のスプレッドシートと合言葉（token）を作ります。何度実行しても大丈夫です */
function setup(){
  var props=PropertiesService.getScriptProperties();
  var id=props.getProperty("SHEET_ID");
  var ss=null;
  if(id){ try{ ss=SpreadsheetApp.openById(id); }catch(e){ ss=null; } }
  if(!ss){
    ss=SpreadsheetApp.create("シフト帳（記録）");
    props.setProperty("SHEET_ID", ss.getId());
  }
  prepareSheets_(ss);
  if(!props.getProperty("TOKEN")) props.setProperty("TOKEN", Utilities.getUuid().replace(/-/g,""));
  Logger.log("スプレッドシート: "+ss.getUrl());
  Logger.log("スプレッドシートID（ふたり日記の SHIFT_SHEET_ID に入れる）: "+ss.getId());
  Logger.log("合言葉（token）: "+props.getProperty("TOKEN"));
  Logger.log("このあと、スクリプト プロパティに DEPLOYMENT_ID を入れて showSetupLink を実行してください。");
}

/**
 * 画面の初期設定用リンクを表示します（ウェブアプリとして公開したあとに実行）
 * スクリプト プロパティ DEPLOYMENT_ID（公開用のデプロイ ID）から URL を組み立てます。
 */
function showSetupLink(){
  var props=PropertiesService.getScriptProperties();
  var url=publicUrl_(props.getProperty("DEPLOYMENT_ID"));
  var token=props.getProperty("TOKEN");
  if(!url){
    Logger.log("公開用のデプロイ ID（DEPLOYMENT_ID）がまだ設定されていません。次の手順で設定してから、もう一度実行してください。");
    Logger.log("1. 左の歯車「プロジェクトの設定」→ いちばん下の「スクリプト プロパティ」→「スクリプト プロパティを追加」");
    Logger.log("2. プロパティに DEPLOYMENT_ID、値にデプロイ ID（AKfycb… で始まる長い文字）を入れて「保存」");
    return;
  }
  var payload=Utilities.base64EncodeWebSafe(JSON.stringify({api:url, token:token}));
  Logger.log("ウェブアプリのURL: "+url);
  Logger.log("スプレッドシートID（ふたり日記の SHIFT_SHEET_ID に入れる）: "+props.getProperty("SHEET_ID"));
  Logger.log("▼ iPhone（と使うなら Mac）で、一度だけこのリンクを開いてください");
  Logger.log(PAGES_URL+"#setup="+payload);
}

/** 合言葉を作り直します（漏れたかもしれないとき）。作り直したら各端末で設定し直してください */
function resetToken(){
  var t=Utilities.getUuid().replace(/-/g,"");
  PropertiesService.getScriptProperties().setProperty("TOKEN", t);
  Logger.log("新しい合言葉（token）: "+t);
}

/** 「共有用」シートを作り直します（手で消してしまったとき用） */
function rebuildShare(){
  load_();
  writeShare_(sheet_());
  Logger.log("共有用シートを作り直しました");
}

/* ===================== 窓口 ===================== */

function doGet(e){
  var p=(e && e.parameter) || {};
  try{
    if(!p.action) return text_("シフト帳の窓口です");
    checkToken_(p.token);
    if(p.action==="all"){ load_(); return json_(stateResponse_()); }
    throw err_("bad_request", "知らない action です: "+p.action);
  }catch(ex){
    return json_(errBody_(ex));
  }
}

function doPost(e){
  try{
    var body=JSON.parse((e && e.postData && e.postData.contents) || "{}");
    checkToken_(body.token);
    if(body.action==="sync") return json_(withLock_(function(){ return sync_(body); }));
    if(body.action==="import") return json_(withLock_(function(){ return import_(body.data||{}); }));
    throw err_("bad_request", "知らない action です: "+body.action);
  }catch(ex){
    return json_(errBody_(ex));
  }
}

/* ===================== 処理 ===================== */

function sync_(body){
  load_();
  var byId={};
  allEntries().forEach(function(x){ byId[x.id]=x; });
  (body.deletes||[]).forEach(function(id){ delete byId[String(id)]; });
  (body.upserts||[]).forEach(function(x){ var c=cleanEntry(x); if(c.id && c.date) byId[c.id]=c; });
  setEntries(Object.keys(byId).map(function(k){ return byId[k]; }));
  if(body.settings) S.settings=cleanSettings(body.settings);
  save_();
  return stateResponse_();
}

function import_(data){
  S.settings=cleanSettings(data.settings);
  setEntries(data.entries||[]);
  save_();
  return stateResponse_();
}

function stateResponse_(){
  return {ok:true, settings:S.settings, entries:allEntries(), serverTime:Date.now()};
}

/* ===================== スプレッドシートとのやり取り ===================== */

function sheet_(){
  var id=PropertiesService.getScriptProperties().getProperty("SHEET_ID");
  if(!id) throw err_("not_setup", "まだ準備ができていません（setup を実行してください）");
  var ss=SpreadsheetApp.openById(id);
  prepareSheets_(ss);
  return ss;
}

function prepareSheets_(ss){
  var sh=ss.getSheetByName(SHEET_ENTRIES);
  if(!sh){
    sh=ss.getSheets()[0];
    if(sh.getLastRow()>0 || sh.getName()!=="シート1" && sh.getName()!=="Sheet1") sh=ss.insertSheet(SHEET_ENTRIES); else sh.setName(SHEET_ENTRIES);
    sh.getRange(1,1,1,HEADER.length).setValues([HEADER]).setFontWeight("bold");
    sh.setFrozenRows(1);
    sh.getRange("A:E").setNumberFormat("@");   // 日付・時刻が勝手に変換されないように文字として扱う
    sh.getRange("I:K").setNumberFormat("@");
  }
  var st=ss.getSheetByName(SHEET_SETTINGS);
  if(!st){
    st=ss.insertSheet(SHEET_SETTINGS);
    st.getRange("B:B").setNumberFormat("@");
    st.getRange(1,1,1,2).setValues([["settings", JSON.stringify(cleanSettings(null))]]);
  }
  var sp=ss.getSheetByName(SHEET_SHARE);
  if(!sp){
    sp=ss.insertSheet(SHEET_SHARE);
    sp.getRange("A:E").setNumberFormat("@");
    sp.getRange(1,1,1,SHARE_HEADER.length).setValues([SHARE_HEADER]).setFontWeight("bold");
    sp.setFrozenRows(1);
  }
}

/** シートの中身を S に読み込む */
function load_(){
  var ss=sheet_();
  var raw=ss.getSheetByName(SHEET_SETTINGS).getRange(1,2).getValue();
  try{ S.settings=cleanSettings(JSON.parse(raw)); }catch(e){ S.settings=cleanSettings(null); }
  var sh=ss.getSheetByName(SHEET_ENTRIES);
  var n=sh.getLastRow()-1;
  var list=[];
  if(n>0){
    sh.getRange(2,1,n,HEADER.length).getValues().forEach(function(r){
      var id=String(r[COL.id]||""); if(!id) return;
      var sales=r[COL.kind]==="売上";
      list.push({ id:id, wp:String(r[COL.wp]), kind: sales? "sales" : "shift", date:cellDate_(r[COL.date]),
        start:cellTime_(r[COL.start]), end:cellTime_(r[COL.end]), brk:r[COL.brk],
        sales:r[COL.sales], expense:r[COL.expense], memo:String(r[COL.memo]==null? "" : r[COL.memo]) });
    });
  }
  setEntries(list);
}

/** 手で直したときに日付・時刻の形に変わってしまっても読めるようにする */
function cellDate_(v){
  if(v instanceof Date) return Utilities.formatDate(v, "Asia/Tokyo", "yyyy-MM-dd");
  return String(v==null? "" : v).trim();
}
function cellTime_(v){
  if(v instanceof Date) return Utilities.formatDate(v, "Asia/Tokyo", "HH:mm");
  var s=String(v==null? "" : v).trim();
  var m=s.match(/^(\d{1,2}):(\d{2})/);
  return m ? pad(Number(m[1]))+":"+m[2] : s;
}

function rowOf_(e){
  var wp=wpOf(e.wp);
  var shift=e.kind==="shift";
  return [e.date, shift? "シフト" : "売上", wp? wp.name : "（消した勤務先）",
    shift? e.start : "", shift? e.end : "", shift? e.brk : "",
    shift? "" : e.sales, shift? "" : e.expense, e.memo||"", e.id, e.wp];
}

/** S の内容でシートを書き直す（記録・設定・共有用） */
function save_(){
  var ss=sheet_();
  var sh=ss.getSheetByName(SHEET_ENTRIES);
  var rows=allEntries().map(rowOf_);
  var last=sh.getLastRow();
  if(last>1) sh.getRange(2,1,last-1,HEADER.length).clearContent();
  if(rows.length) sh.getRange(2,1,rows.length,HEADER.length).setValues(rows);
  ss.getSheetByName(SHEET_SETTINGS).getRange(1,1,1,2).setValues([["settings", JSON.stringify(S.settings)]]);
  writeShare_(ss);
}

/** 「共有用」シートを作り直す（1 行目は見出し） */
function writeShare_(ss){
  var sp=ss.getSheetByName(SHEET_SHARE);
  var rows=shareRows();
  var last=sp.getLastRow();
  if(last>1) sp.getRange(2,1,last-1,SHARE_HEADER.length).clearContent();
  sp.getRange(1,1,1,SHARE_HEADER.length).setValues([SHARE_HEADER]);
  if(rows.length) sp.getRange(2,1,rows.length,SHARE_HEADER.length).setValues(rows);
}

/* ===================== 小道具 ===================== */

function checkToken_(token){
  var t=PropertiesService.getScriptProperties().getProperty("TOKEN");
  if(!t) throw err_("not_setup", "まだ準備ができていません（setup を実行してください）");
  if(String(token||"")!==t) throw err_("bad_token", "合言葉（token）が違います");
}
function withLock_(fn){
  var lock=LockService.getScriptLock();
  if(!lock.tryLock(20000)) throw err_("busy", "混み合っています。少し待ってからもう一度試してください");
  try{ return fn(); } finally { lock.releaseLock(); }
}
/** デプロイ ID から公開用（/exec）の URL を作る。URL をまるごと貼られても ID だけ取り出す */
function publicUrl_(id){
  var s=String(id||"").trim();
  var m=s.match(/\/macros\/s\/([^\/?#]+)/); if(m) s=m[1];
  if(!/^[A-Za-z0-9_-]{20,}$/.test(s)) return "";
  return "https://script.google.com/macros/s/"+s+"/exec";
}
function err_(code, msg){ var e=new Error(msg); e.code=code; e.userMessage=msg; return e; }
function errBody_(ex){ return {ok:false, code:ex.code||"error", message:ex.userMessage||String(ex && ex.message || ex)}; }
function json_(o){ return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
function text_(s){ return ContentService.createTextOutput(String(s)).setMimeType(ContentService.MimeType.TEXT); }
