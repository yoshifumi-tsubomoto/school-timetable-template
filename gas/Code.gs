/**
 * コマナビ スプレッドシート版 ― Apps Script（v8_8_1）
 *
 * 設計：docs/スプレッドシート版_設計.md
 * 画面（app.html）は、同じ App.jsx をスプレッドシート版として作ったもの（gas/build.mjs）。
 * 画面の「保存の係」（src/storeSheets.js）が、google.script.run でここの関数を呼ぶ。
 *
 * 公開（デプロイ）は1つ：「次のユーザーとして実行：自分」「アクセスできるユーザー：学校のドメイン内の全員」
 *   （保護者にも見せる学校は「全員」。学校の設定で許されている場合だけ）
 * 書き込みの関数は、どれも「スプレッドシートの編集者か」をここで調べる（editorOnly_）。
 */

// 画面のファイル：Apps Script の HTML ファイル「app」に貼る。ドライブに置くときは、そのファイル ID をここに入れる
const APP_HTML_FILE_ID = '';

const SH = {
  '基本時間割': ['曜日', '時限', '教科', '学級', '先生'],
  '日課変更': ['日付', '時限', '教科', '学級', '先生', 'メモ'],
  '先生': ['氏名'],
  '学級': ['学級名'],
  '会議': ['名前', '曜日', '時限'],
  '設定': [],
};
const HEAD = ['id', 'rev', '並び順', '削除', '更新者', '更新日時']; // このあとに、人が読むための列（SH）、そのあとに中身（JSON）を 45,000 字ずつ
const PART = 45000;
const LOG = '記録', PUB = '公開', BAK = 'バックアップ', TOK = '閲覧URL', EXTRA_EDITORS = '編集できる人';
const KEEP_BACKUPS = 30;

// ── 画面 ──────────────────────────────────────────
function doGet(e) {
  const p = (e && e.parameter) || {};
  const email = Session.getActiveUser().getEmail() || '';
  const boot = {
    t: p.t || '', cls: p['class'] || '', mode: p.mode || '',
    email: email, canEdit: isEditor_(email),
    url: ScriptApp.getService().getUrl(),
    school: SpreadsheetApp.getActive().getName(),
  };
  let html = APP_HTML_FILE_ID
    ? DriveApp.getFileById(APP_HTML_FILE_ID).getBlob().getDataAsString('UTF-8')
    : HtmlService.createHtmlOutputFromFile('app').getContent();
  const i = html.indexOf('<head>') + 6;
  html = html.slice(0, i) + '<script>window.__KOMANAVI_BOOT__=' + JSON.stringify(boot).replace(/</g, '\\u003c') + ';</script>' + html.slice(i);
  return HtmlService.createHtmlOutput(html).setTitle('コマナビ').addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT);
}

// ── 編集できる人 ─────────────────────────────────────
// スプレッドシートの持ち主と編集者。共有ドライブで、メンバーが一覧に出ないときは、「編集できる人」シートの A 列にアドレスを書く
function editors_() {
  const c = CacheService.getScriptCache();
  const hit = c.get('editors'); if (hit) return JSON.parse(hit);
  const ss = SpreadsheetApp.getActive();
  const set = {};
  try { ss.getEditors().forEach((u) => { set[u.getEmail().toLowerCase()] = true; }); } catch (err) {}
  try { const o = ss.getOwner(); if (o) set[o.getEmail().toLowerCase()] = true; } catch (err) {}
  const ex = ss.getSheetByName(EXTRA_EDITORS);
  if (ex && ex.getLastRow() > 0) ex.getRange(1, 1, ex.getLastRow(), 1).getValues().forEach((r) => { const m = String(r[0]).trim().toLowerCase(); if (m.indexOf('@') > 0) set[m] = true; });
  const list = Object.keys(set).sort();
  c.put('editors', JSON.stringify(list), 300);
  return list;
}
function isEditor_(email) { return !!email && editors_().indexOf(String(email).toLowerCase()) >= 0; }
function editorOnly_() {
  const email = Session.getActiveUser().getEmail() || '';
  if (!isEditor_(email)) throw new Error('編集の権限がありません（スプレッドシートの編集者に追加してもらってください）');
  return email;
}
function listEditors() { editorOnly_(); return JSON.stringify(editors_().map((e) => ({ email: e }))); }

// ── シートの用意 ─────────────────────────────────────
function sheet_(name, head) {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName(name);
  if (!sh) { sh = ss.insertSheet(name); sh.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight('bold'); sh.setFrozenRows(1); }
  return sh;
}
function dataSheet_(name) { return sheet_(name, HEAD.concat(SH[name], ['中身（JSON）'])); }
function dataCol_(name) { return HEAD.length + SH[name].length + 1; } // 中身が始まる列（1 から数える）
function split_(s) { const out = []; for (let i = 0; i < s.length; i += PART) out.push(s.slice(i, i + PART)); return out.length ? out : ['']; }
function join_(row, from) { let s = ''; for (let i = from; i < row.length; i++) s += row[i] == null ? '' : String(row[i]); return s; }
// 【v8_8_3】文字として書く（頭に「'」）。スプレッドシートは「1-2」を日付、「2e5」を数などに勝手に変えるため。読むときは「'」は付かない
function T_(v) { return v === '' || v == null ? '' : "'" + String(v); }
function curSeq_() { return Number(PropertiesService.getScriptProperties().getProperty('seq') || 0); }

// 人が読むための列
function readable_(name, o) {
  const j = (a) => (Array.isArray(a) ? a.join(',') : '');
  switch (name) {
    case '基本時間割': return [o.day || '', o.period || '', o.subject || '', j(o.classIds), j(o.teacherIds)];
    case '日課変更': return [o.date || '', o.period || '', o.subject || '', j(o.classIds), j(o.teacherIds), o.note || o.memo || ''];
    case '先生': return [o.name || ''];
    case '学級': return [o.name || ''];
    case '会議': return [o.name || '', o.day || '', o.period || ''];
    default: return [];
  }
}

// ── 全部を読む ─────────────────────────────────────
// 返すもの：{seq, rows:{シート名:[{id, rev, ord, data}]}}（data は JSON の文字のまま。ほどくのは画面）
function getAll() {
  editorOnly_();
  const seq = curSeq_();
  const cached = cacheGet_('all', seq); if (cached) return cached;
  const rows = {};
  for (const name of Object.keys(SH)) {
    const sh = dataSheet_(name); const last = sh.getLastRow();
    rows[name] = [];
    if (last < 2) continue;
    const from = dataCol_(name) - 1;
    sh.getRange(2, 1, last - 1, sh.getLastColumn()).getValues().forEach((r) => {
      if (r[3] === true || r[0] === '') return;
      rows[name].push({ id: String(r[0]), rev: Number(r[1]), ord: Number(r[2]) || 0, data: join_(r, from) });
    });
  }
  const json = JSON.stringify({ seq: seq, rows: rows });
  cachePut_('all', seq, json);
  return json;
}

// ── 保存（行ごとの確認。全部書くか、全部書かないか）──────
// ops：[{coll, id, data, ord, baseRev, del}]
function saveBatch(ops) {
  const user = editorOnly_();
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const byColl = {};
    ops.forEach((op) => { if (!SH[op.coll]) throw new Error('知らないシート：' + op.coll); (byColl[op.coll] = byColl[op.coll] || []).push(op); });
    const idx = {}; const conflicts = [];
    for (const coll in byColl) {
      const sh = dataSheet_(coll); const last = sh.getLastRow();
      const v = last > 1 ? sh.getRange(2, 1, last - 1, 4).getValues() : [];
      const map = {}; v.forEach((r, i) => { map[String(r[0])] = { row: i + 2, rev: Number(r[1]), del: r[3] === true }; });
      idx[coll] = { sh: sh, map: map, next: last + 1 };
      byColl[coll].forEach((op) => {
        const cur = map[String(op.id)];
        const curRev = cur ? cur.rev : 0;
        // 消した行を、同じ id でもう一度足す（取消で戻すなど）ときは、競合にしない
        if (cur && cur.del && !op.del && Number(op.baseRev || 0) === 0) return;
        if (Number(op.baseRev || 0) !== curRev) conflicts.push({ coll: coll, id: op.id, baseRev: op.baseRev || 0, rev: curRev });
      });
    }
    if (conflicts.length) {
      // 【v8_8_2】競合した行の、今の中身・だれ・いつも返す（画面で「相手の内容」を見せて選んでもらうため）
      conflicts.forEach((c) => {
        const cur = idx[c.coll].map[String(c.id)]; if (!cur) return;
        const sh = idx[c.coll].sh;
        const r = sh.getRange(cur.row, 1, 1, sh.getLastColumn()).getValues()[0];
        c.ord = Number(r[2]) || 0; c.del = r[3] === true; c.user = r[4]; c.at = r[5] instanceof Date ? r[5].toISOString() : String(r[5]);
        c.data = c.del ? '' : join_(r, dataCol_(c.coll) - 1);
      });
      return JSON.stringify({ ok: false, conflicts: conflicts });
    }
    const seq = curSeq_() + 1;
    const now = new Date();
    const log = [];
    for (const coll in byColl) {
      const it = idx[coll]; const sh = it.sh;
      const from = dataCol_(coll);
      byColl[coll].forEach((op) => {
        const cur = it.map[String(op.id)];
        const rowNo = cur ? cur.row : it.next++;
        let parts = [''], read = SH[coll].map(() => '');
        if (!op.del) { parts = split_(op.data).map(T_); try { read = readable_(coll, JSON.parse(op.data)).map(T_); } catch (err) {} }
        const width = Math.max(from - 1 + parts.length, sh.getLastColumn());
        const row = [T_(op.id), seq, op.ord || 0, !!op.del, user, now].concat(read, parts);
        while (row.length < width) row.push('');
        sh.getRange(rowNo, 1, 1, row.length).setValues([row]);
        log.push([seq, coll, T_(op.id), op.del ? '削除' : (cur ? '変更' : '追加'), user, now]);
      });
    }
    const lg = sheet_(LOG, ['seq', 'シート', 'id', '操作', '更新者', '更新日時']);
    lg.getRange(lg.getLastRow() + 1, 1, log.length, log[0].length).setValues(log);
    SpreadsheetApp.flush(); // ロックを放す前に、書き終える
    PropertiesService.getScriptProperties().setProperty('seq', String(seq));
    return JSON.stringify({ ok: true, seq: seq });
  } finally {
    lock.releaseLock();
  }
}

// ── データを全部読み込む（Supabase 版から移すとき）【v8_8_6】─────────────
// json：{シート名: [{id, ord, data}]}（data は JSON の文字）。データのシートの中身を、シートごとに1回でまとめて置き換える
// （1行ずつ書くと、日課変更が1,000件あるときに時間がかかりすぎるため）。ほかの先生は、読み込んだあとに開き直す
function importAll(json) {
  const user = editorOnly_();
  const all = JSON.parse(json);
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const seq = curSeq_() + 1;
    const now = new Date();
    const log = [];
    Object.keys(SH).forEach((name) => {
      const list = all[name] || [];
      const sh = dataSheet_(name);
      const last = sh.getLastRow();
      if (last > 1) sh.getRange(2, 1, last - 1, sh.getLastColumn()).clearContent();
      if (!list.length) return;
      const from = dataCol_(name);
      const rows = list.map((r) => {
        let read = SH[name].map(() => '');
        try { read = readable_(name, JSON.parse(r.data)).map(T_); } catch (err) {}
        return [T_(r.id), seq, r.ord || 0, false, user, now].concat(read, split_(r.data).map(T_));
      });
      const width = Math.max.apply(null, rows.map((r) => r.length).concat([from]));
      rows.forEach((r) => { while (r.length < width) r.push(''); });
      sh.getRange(2, 1, rows.length, width).setValues(rows);
      log.push([seq, name, T_('（全部）'), '読み込み ' + rows.length + '行', user, now]);
    });
    const lg = sheet_(LOG, ['seq', 'シート', 'id', '操作', '更新者', '更新日時']);
    if (log.length) lg.getRange(lg.getLastRow() + 1, 1, log.length, log[0].length).setValues(log);
    SpreadsheetApp.flush();
    PropertiesService.getScriptProperties().setProperty('seq', String(seq));
    CacheService.getScriptCache().remove('all_meta');
    return JSON.stringify({ ok: true, seq: seq });
  } finally {
    lock.releaseLock();
  }
}

// ── 変わったところだけ読む【v8_8_2】───────────────────────
// since より新しい通し番号で書かれた行だけを返す。変わっていなければ、シートを開かずにすぐ返す
function pull(since) {
  editorOnly_();
  const seq = curSeq_();
  since = Number(since) || 0;
  if (seq <= since) return JSON.stringify({ seq: seq, rows: [] });
  const lg = SpreadsheetApp.getActive().getSheetByName(LOG);
  const want = {};
  if (lg && lg.getLastRow() > 1) {
    const v = lg.getRange(2, 1, lg.getLastRow() - 1, 3).getValues();
    for (let i = v.length - 1; i >= 0 && Number(v[i][0]) > since; i--) (want[v[i][1]] = want[v[i][1]] || {})[String(v[i][2])] = true;
  }
  const rows = [];
  for (const coll in want) {
    if (!SH[coll]) continue;
    const sh = dataSheet_(coll); const last = sh.getLastRow(); if (last < 2) continue;
    const from = dataCol_(coll) - 1;
    sh.getRange(2, 1, last - 1, sh.getLastColumn()).getValues().forEach((r) => {
      if (!want[coll][String(r[0])]) return;
      rows.push({ coll: coll, id: String(r[0]), rev: Number(r[1]), ord: Number(r[2]) || 0, del: r[3] === true, user: r[4], at: r[5] instanceof Date ? r[5].toISOString() : String(r[5]), data: r[3] === true ? '' : join_(r, from) });
    });
  }
  return JSON.stringify({ seq: seq, rows: rows });
}

// ── 公開 ───────────────────────────────────────────
function publish(json) {
  editorOnly_();
  const sh = sheet_(PUB, ['番号', '中身（JSON）']);
  if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, 2).clearContent();
  const parts = split_(json);
  sh.getRange(2, 1, parts.length, 2).setValues(parts.map((p, i) => [i, T_(p)]));
  const at = new Date().toISOString();
  PropertiesService.getScriptProperties().setProperty('pub_at', at);
  cachePut_('pub', at, json);
  return at;
}
function getPublished(token) {
  if (!tokenRow_(token)) return JSON.stringify(null);
  const at = PropertiesService.getScriptProperties().getProperty('pub_at') || '';
  let json = cacheGet_('pub', at);
  if (!json) {
    const sh = SpreadsheetApp.getActive().getSheetByName(PUB);
    if (!sh || sh.getLastRow() < 2) return JSON.stringify(null);
    json = sh.getRange(2, 2, sh.getLastRow() - 1, 1).getValues().map((r) => r[0]).join('');
    cachePut_('pub', at, json);
  }
  return JSON.stringify({ data: json, publishedAt: at });
}

// ── 閲覧 URL ───────────────────────────────────────
function tokSheet_() { return sheet_(TOK, ['トークン', '種類', '学級', '作った日時', '作った人']); }
function tokenRow_(token) {
  if (!token) return null;
  const sh = tokSheet_(); if (sh.getLastRow() < 2) return null;
  const v = sh.getRange(2, 1, sh.getLastRow() - 1, 4).getValues();
  for (let i = 0; i < v.length; i++) if (String(v[i][0]) === String(token)) return { row: i + 2, token: v[i][0], type: v[i][1], class_id: v[i][2] || null, created_at: v[i][3] };
  return null;
}
function saveToken(token, type, classId) { const u = editorOnly_(); tokSheet_().appendRow([T_(token), type, T_(classId || ''), new Date().toISOString(), u]); return true; }
function getToken(token) { const r = tokenRow_(token); return JSON.stringify(r ? { type: r.type, class_id: r.class_id } : null); }
function listTokens() {
  editorOnly_();
  const sh = tokSheet_(); if (sh.getLastRow() < 2) return JSON.stringify([]);
  return JSON.stringify(sh.getRange(2, 1, sh.getLastRow() - 1, 4).getValues().map((r) => ({ token: r[0], type: r[1], class_id: r[2] || null, created_at: r[3] })).reverse());
}
function deleteToken(token) { editorOnly_(); const r = tokenRow_(token); if (r) tokSheet_().deleteRow(r.row); return true; }

// ── バックアップ ─────────────────────────────────────
function bakSheet_() { return sheet_(BAK, ['id', '名前', '作った日時', '作った人', '中身（JSON）']); }
function saveBackup(json, label) {
  const u = editorOnly_();
  const sh = bakSheet_();
  const row = [T_(Date.now()), T_(label || ''), new Date().toISOString(), u].concat(split_(json).map(T_));
  sh.getRange(sh.getLastRow() + 1, 1, 1, row.length).setValues([row]);
  // ピンの無いものは、新しい 30 件だけ残す
  const v = sh.getRange(2, 1, sh.getLastRow() - 1, 2).getValues();
  const plain = []; v.forEach((r, i) => { if (!String(r[1]).startsWith('📌')) plain.push(i + 2); });
  const drop = plain.slice(0, Math.max(0, plain.length - KEEP_BACKUPS));
  for (let k = drop.length - 1; k >= 0; k--) sh.deleteRow(drop[k]);
  return true;
}
function listBackups() {
  editorOnly_();
  const sh = bakSheet_(); if (sh.getLastRow() < 2) return JSON.stringify([]);
  return JSON.stringify(sh.getRange(2, 1, sh.getLastRow() - 1, 3).getValues().map((r) => ({ id: String(r[0]), label: r[1], created_at: r[2] })).reverse());
}
function bakRow_(id) {
  const sh = bakSheet_(); if (sh.getLastRow() < 2) return 0;
  const v = sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues();
  for (let i = 0; i < v.length; i++) if (String(v[i][0]) === String(id)) return i + 2;
  return 0;
}
function restoreBackup(id) {
  editorOnly_();
  const n = bakRow_(id); if (!n) return '';
  const sh = bakSheet_();
  return join_(sh.getRange(n, 1, 1, sh.getLastColumn()).getValues()[0], 4);
}
function deleteBackup(id) { editorOnly_(); const n = bakRow_(id); if (n) bakSheet_().deleteRow(n); return true; }
function renameBackup(id, label) { editorOnly_(); const n = bakRow_(id); if (n) bakSheet_().getRange(n, 2).setValue(T_(label)); return true; }

// ── データを消して作り直す（試しのとき・壊れたとき）【v8_8_3】──────────
// Apps Script の画面で、上の関数の欄から「resetData」を選んで「実行」する。
// データのシート・記録・公開・閲覧URL・通し番号・一時置き場を消す（バックアップと「編集できる人」は残す）。
// そのあと Web アプリを開くと、はじめのデータ（見本）で作り直される
function resetData() {
  const ss = SpreadsheetApp.getActive();
  if (!ss.getSheetByName('はじめに')) ss.insertSheet('はじめに').getRange(1, 1).setValue('コマナビのデータです。シートを直接書き換えないでください。'); // シートが1つも無くならないように
  Object.keys(SH).concat([LOG, PUB, TOK]).forEach((n) => { const sh = ss.getSheetByName(n); if (sh) ss.deleteSheet(sh); });
  PropertiesService.getScriptProperties().deleteProperty('seq');
  PropertiesService.getScriptProperties().deleteProperty('pub_at');
  CacheService.getScriptCache().removeAll(['all_meta', 'pub_meta', 'editors']);
  return '消しました。Web アプリを開き直してください';
}

// ── 一時置き場（CacheService は1つ 100KB まで。90KB ずつに分けて置く）──
function cachePut_(key, ver, text) {
  try {
    const parts = []; for (let i = 0; i < text.length; i += 90000) parts.push(text.slice(i, i + 90000));
    const kv = {}; kv[key + '_meta'] = JSON.stringify({ ver: ver, n: parts.length });
    parts.forEach((p, i) => { kv[key + '_' + i] = p; });
    CacheService.getScriptCache().putAll(kv, 21600);
  } catch (err) {}
}
function cacheGet_(key, ver) {
  const c = CacheService.getScriptCache();
  const meta = c.get(key + '_meta'); if (!meta) return null;
  const m = JSON.parse(meta); if (m.ver !== ver) return null;
  const keys = []; for (let i = 0; i < m.n; i++) keys.push(key + '_' + i);
  const got = c.getAll(keys); let s = '';
  for (const k of keys) { if (got[k] == null) return null; s += got[k]; }
  return s;
}
