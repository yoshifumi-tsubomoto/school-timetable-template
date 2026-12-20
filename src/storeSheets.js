// スプレッドシート版の「保存の係」（v8_8_1）
// App.jsx の STORE と同じ約束で、Apps Script（gas/Code.gs）を google.script.run で呼ぶ。
// 設計：docs/スプレッドシート版_設計.md（3〜4 章・12-1）
//
// 画面の中のデータ（{base, changes, teachers, …}）と、シートの行の対応：
//   ・id を持つものの配列（基本時間割・日課変更・先生・学級・会議）… 1つのもの＝1行。並び順も持つ
//   ・それ以外（学校名・教科・日課パターン・期間・先生の日付ごとの勤務 など）… 設定シートに、キーごとに1行（JSON）
// 保存は、前に保存（読み込み）したときと比べて、変わった行だけを送る。どの行にも rev（最後に書いた通し番号）があり、
// Apps Script が「読み込んだときの rev」と比べて、ほかの人が先に変えていたら、まとめて書かずに返す（全部書くか、全部書かないか）。

export const ROW_COLLS = { base: '基本時間割', changes: '日課変更', teachers: '先生', classes: '学級', meetings: '会議' };
export const SETTINGS = '設定';
// 【v8_8_5】並び順に意味があるのは、学級と先生だけ（▲▼で並べ替える）。ほかは並び順を 0 にする。
//   以前はどれも「配列の何番目か」を並び順にしていたため、1つ消すと後ろの行の並び順が全部ずれて、全部を送り直していた
//   （授業を1つ待機に移しただけで 82件。別々の授業を消した2人が、並び順の書き換えでぶつかることもあった）
export const ORDERED = new Set(['学級', '先生']);

// 1つの配列を、行として扱えるか（全部に id があり、重なっていない）
const rowable = (arr) => {
  if (!Array.isArray(arr)) return false;
  const seen = new Set();
  for (const it of arr) {
    if (!it || typeof it !== 'object' || it.id === undefined || it.id === null) return false;
    const k = String(it.id);
    if (seen.has(k)) return false;
    seen.add(k);
  }
  return true;
};

// 画面のデータ → {シート名: {id: {json, ord}}}（比べるための形）
export function toRows(data) {
  const out = {};
  for (const [key, sheet] of Object.entries(ROW_COLLS)) {
    const arr = data[key];
    if (arr === undefined) continue;
    if (!rowable(arr)) continue; // id の無いものが混じっていたら、設定として丸ごと保存する
    const m = {};
    arr.forEach((it, i) => { m[String(it.id)] = { json: JSON.stringify(it), ord: ORDERED.has(sheet) ? i : 0 }; });
    out[sheet] = m;
  }
  const st = {};
  for (const [key, v] of Object.entries(data)) {
    if (v === undefined) continue;
    if (ROW_COLLS[key] && rowable(v)) continue;
    st[key] = { json: JSON.stringify(v), ord: 0 };
  }
  out[SETTINGS] = st;
  return out;
}

// シートから読んだ行 → 画面のデータ
// rows: {シート名: [{id, rev, ord, data}]}（data は JSON の文字）
export function fromRows(rows) {
  const data = {};
  for (const [key, sheet] of Object.entries(ROW_COLLS)) {
    const list = rows[sheet];
    if (!Array.isArray(list)) continue; // シートがあれば、空でも空の配列にする
    data[key] = [...list].sort((a, b) => a.ord - b.ord).map((r) => JSON.parse(r.data));
  }
  for (const r of rows[SETTINGS] || []) data[r.id] = JSON.parse(r.data);
  return data;
}

// 前の形（prev）と今の形（cur）を比べて、送る操作を作る。revs：{シート名:{id:rev}}
export function diffOps(prev, cur, revs) {
  const ops = [];
  const sheets = new Set([...Object.keys(prev), ...Object.keys(cur)]);
  for (const sheet of sheets) {
    const p = prev[sheet] || {}, c = cur[sheet] || {}, r = revs[sheet] || {};
    for (const [id, v] of Object.entries(c)) {
      const o = p[id];
      if (!o || o.json !== v.json || o.ord !== v.ord) ops.push({ coll: sheet, id, data: v.json, ord: v.ord, baseRev: r[id] || 0 });
    }
    for (const id of Object.keys(p)) if (!c[id]) ops.push({ coll: sheet, id, del: true, baseRev: r[id] || 0 });
  }
  return ops;
}

// シート名 → 画面のデータの名前
export const KEY_OF = Object.fromEntries(Object.entries(ROW_COLLS).map(([k, v]) => [v, k]));

// 【v8_8_2】サーバーから来た行（相手の内容）を、画面のデータに入れる。ほかのものはそのまま
// rows: [{coll, id, del, data}]（data は JSON の文字）
export function applyRemote(data, rows) {
  const out = { ...data };
  for (const r of rows) {
    if (r.coll === SETTINGS) { if (r.del) delete out[r.id]; else out[r.id] = JSON.parse(r.data); continue; }
    const key = KEY_OF[r.coll]; if (!key) continue;
    const arr = Array.isArray(out[key]) ? [...out[key]] : [];
    const i = arr.findIndex((it) => String(it.id) === String(r.id));
    if (r.del) { if (i >= 0) arr.splice(i, 1); }
    else { const o = JSON.parse(r.data); if (i >= 0) arr[i] = o; else arr.push(o); }
    out[key] = arr;
  }
  return out;
}

// google.script.run を Promise で呼ぶ
export const gasRun = (fn, ...args) => new Promise((ok, ng) => {
  const g = typeof window !== 'undefined' && window.google && window.google.script && window.google.script.run;
  if (!g) { ng(new Error('Apps Script の外では動きません')); return; }
  g.withSuccessHandler(ok).withFailureHandler(ng)[fn](...args);
});

// スプレッドシートの係を作る。run：Apps Script を呼ぶ関数（試験では、まねをしたものを渡す）
export function makeSheetsStore(run = gasRun, boot = {}) {
  const mySeqs = new Set(); // 【v8_8_3】このタブで保存したときの通し番号（取り込みの知らせで、自分の変更を除くため）
  let synced = {}; // 前に保存（読み込み）したときの形
  let revs = {};
  const setSynced = (rows) => {
    synced = {}; revs = {};
    for (const [sheet, list] of Object.entries(rows)) {
      synced[sheet] = {}; revs[sheet] = {};
      for (const r of list) { synced[sheet][String(r.id)] = { json: r.data, ord: r.ord }; revs[sheet][String(r.id)] = r.rev; }
    }
  };
  const parse = (x) => (typeof x === 'string' ? JSON.parse(x) : x);
  return {
    kind: 'sheets',
    sealsNames: false, // データは学校の Google の中に留まるので、氏名に鍵をかけない（設計 12 章の 1）
    boot,
    viewUrlBase: () => boot.url || '',
    loadData: async () => {
      const r = parse(await run('getAll'));
      setSynced(r.rows);
      // 設定の行は、比べるときに ord を 0 にそろえる
      return { raw: fromRows(r.rows), version: r.seq };
    },
    loadPublished: async (token) => {
      const r = parse(await run('getPublished', token));
      return { raw: r && r.data ? JSON.parse(r.data) : {}, publishedAt: r ? r.publishedAt : null };
    },
    saveData: async (data, version) => {
      const cur = toRows(data);
      const ops = diffOps(synced, cur, revs);
      if (!ops.length) return { ok: true, version };
      const r = parse(await run('saveBatch', ops));
      if (r.ok) {
        mySeqs.add(r.seq);
        for (const op of ops) {
          synced[op.coll] = synced[op.coll] || {}; revs[op.coll] = revs[op.coll] || {};
          if (op.del) { delete synced[op.coll][op.id]; revs[op.coll][op.id] = r.seq; } // 消した行の rev も覚える（同じ id で足し直すとき用）
          else { synced[op.coll][op.id] = { json: op.data, ord: op.ord }; revs[op.coll][op.id] = r.seq; }
        }
        return { ok: true, version: r.seq };
      }
      if (r.conflicts && r.conflicts.length) return { ok: false, reason: 'conflict', conflicts: r.conflicts };
      return { ok: false, reason: r.reason === 'auth' ? 'auth' : null };
    },
    // 【v8_8_2】ほかの人の変更
    // 送っていない変更があるか（あるあいだは、ほかの人の変更を取り込まない）
    // 【v8_8_5】保存できなかったときに、ブラウザに控えるもの（送る行と、読み込んだときの rev）
    pendingOps: (data) => diffOps(synced, toRows(data), revs),
    // 控えておいた行を、そのまま送る（次に開いたとき）。返す：{ok, seq} か {ok:false, conflicts}
    sendOps: async (ops) => parse(await run('saveBatch', ops)),
    // 【v8_8_6】Supabase 版から移すとき：データ全部を、シートごとに1回でまとめて書く（今の中身は置き換える）
    importAll: async (data) => {
      const rows = toRows(data);
      const out = {};
      for (const [sheet, m] of Object.entries(rows)) out[sheet] = Object.entries(m).map(([id, v]) => ({ id, ord: v.ord, data: v.json }));
      return parse(await run('importAll', JSON.stringify(out)));
    },
    isMine: (rev) => mySeqs.has(Number(rev)), // このタブで書いた行か
    hasPending: (data) => diffOps(synced, toRows(data), revs).length > 0,
    // version（通し番号）より新しい行を受け取り、覚えている形（synced）を新しくする。
    // 返す：{version, rows, data}。data は、変わったものだけを、覚えている形から作り直したもの（並び順も相手どおり）
    pull: async (version) => {
      const r = parse(await run('pull', version || 0));
      const touched = new Set();
      for (const row of r.rows) {
        synced[row.coll] = synced[row.coll] || {}; revs[row.coll] = revs[row.coll] || {};
        if (row.del) delete synced[row.coll][row.id]; else synced[row.coll][row.id] = { json: row.data, ord: row.ord };
        revs[row.coll][row.id] = row.rev;
        touched.add(row.coll === SETTINGS ? 'set:' + row.id : row.coll);
      }
      const data = {};
      for (const t of touched) {
        if (t.startsWith('set:')) { const id = t.slice(4); const v = synced[SETTINGS] && synced[SETTINGS][id]; data[id] = v ? JSON.parse(v.json) : undefined; continue; }
        const list = Object.entries(synced[t] || {}).map(([id, v]) => ({ id, ord: v.ord, data: v.json }));
        Object.assign(data, fromRows({ [t]: list }));
      }
      return { version: r.seq, rows: r.rows, data };
    },
    // 競合したとき：相手の内容にする（覚えている形も相手のものにする）。画面には applyRemote で入れる
    takeTheirs: (conflicts) => {
      for (const c of conflicts) {
        synced[c.coll] = synced[c.coll] || {}; revs[c.coll] = revs[c.coll] || {};
        if (c.del || c.rev === 0) delete synced[c.coll][c.id]; else synced[c.coll][c.id] = { json: c.data, ord: c.ord || 0 };
        revs[c.coll][c.id] = c.rev;
      }
    },
    // 競合したとき：自分の内容にする（相手の rev を「読み込んだときの rev」にして、次の保存で上書きする）
    keepMine: (conflicts) => {
      for (const c of conflicts) { revs[c.coll] = revs[c.coll] || {}; revs[c.coll][c.id] = c.rev; }
    },
    publish: (data) => run('publish', JSON.stringify(data)),
    saveBackup: (data, label) => run('saveBackup', JSON.stringify(data), label),
    listBackups: async () => parse(await run('listBackups')),
    restoreBackup: async (id) => { const s = await run('restoreBackup', id); return s ? JSON.parse(s) : null; },
    deleteBackup: (id) => run('deleteBackup', id),
    renameBackup: (id, label) => run('renameBackup', id, label),
    saveToken: (token, type, classId = null) => run('saveToken', token, type, classId),
    getToken: async (token) => parse(await run('getToken', token)),
    listTokens: async () => parse(await run('listTokens')),
    deleteToken: (token) => run('deleteToken', token),
    // 編集できる人＝スプレッドシートの編集者（設計 12 章の 2）。ここからは足したり消したりしない
    listAdmins: async () => parse(await run('listEditors')),
    addAdmin: async () => ({ ok: false, status: 400, sheetsOnly: true }),
    removeAdmin: async () => ({ ok: false, status: 400, sheetsOnly: true }),
  };
}
