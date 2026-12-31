// スプレッドシート版の保存の係（src/storeSheets.js）の試験。
// Apps Script（gas/Code.gs）と同じ決まりで動く「まねのサーバー」を作って確かめる。
// 走らせ方：node --test tests/storesheets.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeSheetsStore, toRows, fromRows, applyRemote } from '../src/storeSheets.js';

// まねのサーバー：シートごとに {id: {rev, ord, del, data}}、通し番号 seq
function fakeServer() {
  const sheets = {}; let seq = 0; const calls = []; const log = [];
  const run = async (fn, ...a) => {
    calls.push(fn);
    if (fn === 'getAll') {
      const rows = { '基本時間割': [], '日課変更': [], '先生': [], '学級': [], '会議': [], '設定': [] };
      for (const [name, m] of Object.entries(sheets)) rows[name] = Object.entries(m).filter(([, r]) => !r.del).map(([id, r]) => ({ id, rev: r.rev, ord: r.ord, data: r.data }));
      return JSON.stringify({ seq, rows });
    }
    if (fn === 'saveBatch') {
      const ops = a[0]; const conflicts = [];
      for (const op of ops) {
        const cur = (sheets[op.coll] || {})[op.id];
        const curRev = cur ? cur.rev : 0;
        if (cur && cur.del && !op.del && (op.baseRev || 0) === 0) continue;
        if ((op.baseRev || 0) !== curRev) conflicts.push({ coll: op.coll, id: op.id });
      }
      if (conflicts.length) {
        for (const c of conflicts) { const cur = (sheets[c.coll] || {})[c.id]; if (cur) Object.assign(c, { rev: cur.rev, ord: cur.ord, del: cur.del, data: cur.data, user: 'ほかの人' }); else c.rev = 0; }
        return JSON.stringify({ ok: false, conflicts });
      }
      seq++;
      for (const op of ops) { (sheets[op.coll] = sheets[op.coll] || {})[op.id] = { rev: seq, ord: op.ord || 0, del: !!op.del, data: op.del ? '' : op.data }; log.push([seq, op.coll, op.id]); }
      return JSON.stringify({ ok: true, seq });
    }
    if (fn === 'pull') {
      const since = a[0] || 0; const rows = [];
      const want = new Set(log.filter((l) => l[0] > since).map((l) => l[1] + '|' + l[2]));
      for (const k of want) { const [coll, id] = k.split('|'); const r = sheets[coll][id]; rows.push({ coll, id, rev: r.rev, ord: r.ord, del: r.del, data: r.data }); }
      return JSON.stringify({ seq, rows });
    }
    throw new Error('知らない関数 ' + fn);
  };
  return { run, calls, sheets };
}

const sample = () => ({
  schoolName: '試し中学校',
  subjects: ['国語', '数学'],
  classes: [{ id: 'c1', name: '1年A組' }, { id: 'c2', name: '1年B組' }],
  teachers: [{ id: 'T1', name: 'やつはし' }, { id: 'T2', name: 'こしあん' }],
  base: [{ id: 1, day: '月', period: 1, subject: '国語', classIds: ['c1'], teacherIds: ['T1'] }],
  changes: [{ id: 100, date: '2026-12-01', period: 2, subject: '数学', classIds: ['c2'], teacherIds: ['T2'] }],
  meetings: [],
  teacherDateOverrides: [{ teacherId: 'T1', date: '2026-12-02', period: null }], // id が無い → 設定として保存
});

test('toRows と fromRows で元にもどる', () => {
  const d = sample();
  const rows = toRows(d);
  const back = {};
  for (const [sheet, m] of Object.entries(rows)) back[sheet] = Object.entries(m).map(([id, v]) => ({ id, rev: 1, ord: v.ord, data: v.json }));
  assert.deepEqual(fromRows(back), d);
});

test('保存して読み直すと同じ。変わったところだけ送る', async () => {
  const sv = fakeServer();
  const a = makeSheetsStore(sv.run);
  let { raw, version } = await a.loadData();
  assert.deepEqual(raw.base, []); assert.equal(raw.schoolName, undefined);
  const d = sample();
  let r = await a.saveData(d, version); assert.equal(r.ok, true);
  const b = makeSheetsStore(sv.run);
  ({ raw } = await b.loadData());
  assert.deepEqual(raw, d);
  // 1つだけ変える → 1行だけ送る
  const d2 = { ...d, changes: [{ ...d.changes[0], period: 3 }] };
  const before = sv.calls.length;
  r = await a.saveData(d2, r.version); assert.equal(r.ok, true);
  assert.equal(sv.calls.length, before + 1);
  // 変えていないときは送らない
  const n = sv.calls.length;
  r = await a.saveData(d2, r.version); assert.equal(r.ok, true); assert.equal(sv.calls.length, n);
});

test('並び順（学級の ▲▼）を保つ', async () => {
  const sv = fakeServer(); const a = makeSheetsStore(sv.run); await a.loadData();
  const d = sample(); let r = await a.saveData(d, 0);
  const d2 = { ...d, classes: [d.classes[1], d.classes[0]] };
  r = await a.saveData(d2, r.version); assert.equal(r.ok, true);
  const b = makeSheetsStore(sv.run); const { raw } = await b.loadData();
  assert.deepEqual(raw.classes.map((c) => c.id), ['c2', 'c1']);
});

test('消して、同じ id で足し直せる（取消で戻すとき）。読み直したあとでも', async () => {
  const sv = fakeServer(); const a = makeSheetsStore(sv.run); await a.loadData();
  const d = sample(); let r = await a.saveData(d, 0);
  const d2 = { ...d, changes: [] };
  r = await a.saveData(d2, r.version); assert.equal(r.ok, true);
  r = await a.saveData(d, r.version); assert.equal(r.ok, true, '同じ画面で足し直す');
  r = await a.saveData(d2, r.version); assert.equal(r.ok, true);
  const b = makeSheetsStore(sv.run); await b.loadData();
  r = await b.saveData(d, 0); assert.equal(r.ok, true, '読み直したあとで足し直す');
});

test('2人が別の行を変えたら、両方保存できる', async () => {
  const sv = fakeServer(); const a = makeSheetsStore(sv.run); await a.loadData();
  const d = sample(); await a.saveData(d, 0);
  const b = makeSheetsStore(sv.run); const { raw: rb } = await b.loadData();
  const ra = await a.saveData({ ...d, base: [{ ...d.base[0], period: 4 }] }, 1);
  const rb2 = await b.saveData({ ...rb, changes: [{ ...rb.changes[0], period: 5 }] }, 1);
  assert.equal(ra.ok, true); assert.equal(rb2.ok, true);
});

test('2人が同じ行を変えたら、あとの人は競合で止まり、何も書かれない', async () => {
  const sv = fakeServer(); const a = makeSheetsStore(sv.run); await a.loadData();
  const d = sample(); await a.saveData(d, 0);
  const b = makeSheetsStore(sv.run); const { raw: rb } = await b.loadData();
  await a.saveData({ ...d, changes: [{ ...d.changes[0], subject: '理科' }] }, 1);
  // b は同じ変更の行と、別の行（基本時間割）を同時に変える → 全部書かない
  const r = await b.saveData({ ...rb, base: [{ ...rb.base[0], period: 6 }], changes: [{ ...rb.changes[0], subject: '英語' }] }, 1);
  assert.equal(r.ok, false); assert.equal(r.reason, 'conflict');
  const c = makeSheetsStore(sv.run); const { raw } = await c.loadData();
  assert.equal(raw.changes[0].subject, '理科');
  assert.equal(raw.base[0].period, 1, '競合のときは、ほかの行も書かない');
});

test('設定（id の無いもの・学校名など）も保存できる', async () => {
  const sv = fakeServer(); const a = makeSheetsStore(sv.run); await a.loadData();
  const d = sample(); let r = await a.saveData(d, 0);
  r = await a.saveData({ ...d, schoolName: '新しい名前', teacherDateOverrides: [] }, r.version);
  assert.equal(r.ok, true);
  const b = makeSheetsStore(sv.run); const { raw } = await b.loadData();
  assert.equal(raw.schoolName, '新しい名前'); assert.deepEqual(raw.teacherDateOverrides, []);
});

test('ほかの人の変更を受け取る（変わったものだけ、並び順も相手どおり）', async () => {
  const sv = fakeServer(); const a = makeSheetsStore(sv.run); await a.loadData();
  const d = sample(); let ra = await a.saveData(d, 0);
  const b = makeSheetsStore(sv.run); let { raw: rb, version: vb } = await b.loadData();
  ra = await a.saveData({ ...d, classes: [d.classes[1], d.classes[0]], changes: [{ ...d.changes[0], period: 6 }], schoolName: '変えた' }, ra.version);
  assert.equal(b.hasPending(rb), false);
  const p = await b.pull(vb);
  assert.equal(p.version, ra.version);
  assert.deepEqual(p.data.classes.map((c) => c.id), ['c2', 'c1']);
  assert.equal(p.data.changes[0].period, 6);
  assert.equal(p.data.schoolName, '変えた');
  assert.equal(p.data.base, undefined, '変わっていないものは返さない');
  const merged = { ...rb, ...p.data };
  assert.equal(b.hasPending(merged), false, '取り込んだあとは、送るものが無い');
  const again = await b.pull(p.version); assert.equal(again.rows.length, 0);
});

test('競合：相手の内容にする → 自分のほかの変更は保存される', async () => {
  const sv = fakeServer(); const a = makeSheetsStore(sv.run); await a.loadData();
  const d = sample(); await a.saveData(d, 0);
  const b = makeSheetsStore(sv.run); const { raw: rb } = await b.loadData();
  await a.saveData({ ...d, changes: [{ ...d.changes[0], subject: '理科' }] }, 1);
  const mine = { ...rb, base: [{ ...rb.base[0], period: 6 }], changes: [{ ...rb.changes[0], subject: '英語' }] };
  const r = await b.saveData(mine, 1); assert.equal(r.reason, 'conflict');
  b.takeTheirs(r.conflicts);
  const fixed = applyRemote(mine, r.conflicts);
  assert.equal(fixed.changes[0].subject, '理科');
  const r2 = await b.saveData(fixed, 0); assert.equal(r2.ok, true);
  const c = makeSheetsStore(sv.run); const { raw } = await c.loadData();
  assert.equal(raw.changes[0].subject, '理科'); assert.equal(raw.base[0].period, 6);
});

test('競合：自分の内容にする → 上書きされる', async () => {
  const sv = fakeServer(); const a = makeSheetsStore(sv.run); await a.loadData();
  const d = sample(); await a.saveData(d, 0);
  const b = makeSheetsStore(sv.run); const { raw: rb } = await b.loadData();
  await a.saveData({ ...d, changes: [{ ...d.changes[0], subject: '理科' }] }, 1);
  const mine = { ...rb, changes: [{ ...rb.changes[0], subject: '英語' }] };
  const r = await b.saveData(mine, 1); assert.equal(r.reason, 'conflict');
  b.keepMine(r.conflicts);
  const r2 = await b.saveData(mine, 0); assert.equal(r2.ok, true);
  const c = makeSheetsStore(sv.run); const { raw } = await c.loadData();
  assert.equal(raw.changes[0].subject, '英語');
});

test('授業を1つ消しても、送るのはその1行だけ（並び順で全部を送り直さない）', async () => {
  const sv = fakeServer(); const a = makeSheetsStore(sv.run); await a.loadData();
  const d = sample();
  d.base = Array.from({ length: 30 }, (_, i) => ({ id: i + 1, day: '月', period: 1, subject: '国語', classIds: ['c1'], teacherIds: ['T1'] }));
  let r = await a.saveData(d, 0);
  const ops = a.pendingOps({ ...d, base: d.base.slice(1) });
  assert.equal(ops.length, 1, '消した1行だけ');
  assert.equal(ops[0].del, true);
  // 2人が別々の授業を消しても、競合にならない
  const b = makeSheetsStore(sv.run); const { raw: rb } = await b.loadData();
  const ra = await a.saveData({ ...d, base: d.base.filter((x) => x.id !== 5) }, r.version);
  const rb2 = await b.saveData({ ...rb, base: rb.base.filter((x) => x.id !== 20) }, r.version);
  assert.equal(ra.ok, true); assert.equal(rb2.ok, true);
});
