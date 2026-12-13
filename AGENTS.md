# AGENTS.md — このリポジトリで作業する AI（Cursor / Claude Code）へ

## 持ち主について
- 持ち主は IT の深い知見がない。説明・コミットメッセージ・画面の文言は、すべて**やさしい日本語**で書く。
- 作業の前に、何をするかを 1〜2 文で伝えてから進める。
- iPhone で使うのがいちばん大事。Mac は崩れない程度でよい。

## 構成（~/Desktop/timelog と同じ作り）
- 画面：`index.html` + `style.css` + `app.js`（GitHub Pages で公開。ビルドなしの素の JS）
- 中身のルール：`core.js`（**画面と GAS の両方で同じファイルを使う**）
- 保存の窓口：`api.js` + `appsscript.json`（Google Apps Script。clasp で push。`.claspignore` で 3 ファイルだけ送る）
- 保存先：Google スプレッドシート（「記録」「設定」「共有用」）
- アカウント：GitHub は `oesyota-spec`、clasp は `--user private`（どちらも個人。会社のアカウントは使わない）

## 守ること
1. `core.js` には、ブラウザ（`document`, `localStorage`, `fetch`）にも GAS（`SpreadsheetApp` など）にも依存するコードを書かない。トップレベルは `var` と `function` だけ。
2. データの形を変えない（変えるなら `cleanEntry` / `cleanWorkplace` / `cleanSettings` と api.js の読み書きを一緒に直す）。
   - 記録（シフト）：`{id, wp, kind:"shift", date:"yyyy-MM-dd", start:"HH:mm", end:"HH:mm", brk:分, memo}`（end ≦ start なら翌日まで）
   - 記録（売上）：`{id, wp, kind:"sales", date, sales, expense, memo}`
   - 設定：`{workplaces:[{id,name,color,type:"shift"|"sales",close,payMonth,payDay,wages?:[{from,wage}],night?}]}`
3. 「共有用」シートは**ふたり日記が読む**。列（日付｜開始｜終了｜勤務先｜メモ）と形式（yyyy-MM-dd / HH:mm）を変えない。時給・給料・売上型の記録を書かない。
4. 合言葉（token）や GAS の URL、自分の記録をリポジトリに入れない。`private/` は `.gitignore` 済み。リポジトリは公開されている。
5. `core.js` か `api.js` を変えたら：`npm test` → `clasp push --user private` → **同じデプロイ ID で** `clasp deploy --deploymentId … --user private` → `git push`。
6. 画面だけ変えたら `git push` だけでよい。`index.html` の `?v=` を上げる。
7. 休憩は「すべて深夜ではない時間にとった」として引く（`shiftCalc`）。給料の計算ルールを変えたら、README の「給料の計算のルール」と、画面の設定にある説明も直す。

## テスト
- `npm test`：`tests/gas-mock.js`（にせものの GAS）で api.js + core.js を動かす。計算や保存のルールを変えたら `tests/run.js` にテストを足す。
- 画面の確認：`npm run serve` → http://localhost:8080 （本番の GAS につながる）

## API（api.js）
- `GET ?action=all&token=…` → `{ok, settings, entries, serverTime}`
- `POST {token, action:"sync", upserts, deletes, settings}` → 保存して全体を返す（共有用シートも作り直す）
- `POST {token, action:"import", data:{settings, entries}}` → 丸ごと入れ直す
