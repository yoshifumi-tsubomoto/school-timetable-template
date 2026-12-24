// 見る人の画面に出す授業の決め方（src/App.jsx の viewLessonAt）の試験。データはすべて架空。
// 使い方（リポジトリ直下で）：node --test tests/viewlesson.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
const code = src.match(/^function viewLessonAt\([\s\S]*?^}/m)[0];
// 書き出す HTML と同じく、文字にしてから動かす（外の変数を使っていないことも確かめられる）
const view = new Function(`return (${code})`)();

const L = (id, day, period, subject, t, c = '1-1', more = {}) => ({ id, day, period, subject, teacherIds: [].concat(t), classIds: [c], ...more });
const C = (id, date, period, subject, t, c = '1-1', more = {}) => ({ id, date, period, subject, teacherIds: [].concat(t), classIds: [c], ...more });
// 2030-04-08 は月曜、04-11 は木曜
const MON = '2030-04-08', THU = '2030-04-11', NEXT = '2030-04-15';
const base = [L(1, '月', 1, '国語', 'T1'), L(2, '月', 2, '数学', 'T2'), L(3, '木', 1, '理科', 'T3'), L(4, '木', 2, '英語', 'T4'),
  L(5, '月', 3, '音楽', 'T5', '1-1', { altWeek: 'A' }), L(6, '月', 3, '美術', 'T6', '1-1', { altWeek: 'B' })];
const sv = (o = {}) => ({ base, changes: [], dayPatterns: [], abWeekBase: '', ...o });
const cls = (s, d, p) => { const e = view(s, d, p, 'c', '1-1'); return e && (e.isBlocked ? '—' : e.subject) + (e._ch ? '*' : ''); };
const tch = (s, d, p, t) => { const e = view(s, d, p, 't', t); return e && (e.isBlocked ? '—' : e.subject) + (e._ch ? '*' : ''); };

test('ふだんの日は、基本時間割のとおり', () => { assert.equal(cls(sv(), MON, 1), '国語'); assert.equal(cls(sv(), '2030-04-13', 1), null); });

test('動かした授業の、もとのマスは空く。動かした先には出る', () => {
  const s = sv({ changes: [C(11, MON, 1, '', 'T1', '1-1', { _removed: true }), C(12, MON, 4, '国語', 'T1')] });
  assert.equal(cls(s, MON, 1), null); assert.equal(cls(s, MON, 4), '国語*'); assert.equal(tch(s, MON, 1, 'T1'), null);
});

test('入れかえた授業は、印の順番によらず、新しい授業が出る', () => {
  const a = C(11, MON, 1, '', 'T1', '1-1', { _removed: true }), b = C(12, MON, 1, '数学', 'T2');
  for (const changes of [[a, b], [b, a]]) assert.equal(cls(sv({ changes }), MON, 1), '数学*');
});

test('日課の振り替え：1日全部・1時限だけ', () => {
  assert.equal(cls(sv({ dayPatterns: [{ date: THU, useDay: '月' }] }), THU, 1), '国語*');
  const one = sv({ dayPatterns: [{ date: THU, useDay: '木', periods: { 1: { day: '月', period: 2 } } }] });
  assert.equal(cls(one, THU, 1), '数学*'); assert.equal(cls(one, THU, 2), '英語'); assert.equal(tch(one, THU, 1, 'T3'), null); assert.equal(tch(one, THU, 1, 'T2'), '数学*');
});

test('振り替えた日に入れた補欠も出る', () => {
  assert.equal(cls(sv({ dayPatterns: [{ date: THU, useDay: '月' }], changes: [C(11, THU, 1, '国語', 'T9', '1-1', { isSubst: true })] }), THU, 1), '国語*');
});

test('A週・B週：その週の授業だけが出る。木曜に見ても同じ週', () => {
  const s = sv({ abWeekBase: MON });
  assert.equal(cls(s, MON, 3), '音楽'); assert.equal(cls(s, NEXT, 3), '美術'); assert.equal(tch(s, NEXT, 3, 'T5'), null);
  assert.equal(cls({ ...s, dayPatterns: [{ date: '2030-04-18', useDay: '月' }] }, '2030-04-18', 3), '美術*');
});

test('行事・出張・補欠', () => {
  const ev = C(11, MON, 1, '', [], '1-1', { isBlocked: true, note: '行事' }), trip = C(12, MON, 1, '', 'T1', '1-1', { isBlocked: true, note: '出張' }), sub = C(13, MON, 1, '国語', 'T9', '1-1', { isSubst: true });
  assert.equal(cls(sv({ changes: [ev] }), MON, 1), '—*'); assert.equal(tch(sv({ changes: [ev] }), MON, 1, 'T1'), '—*');
  assert.equal(cls(sv({ changes: [trip] }), MON, 1), '—*'); assert.equal(cls(sv({ changes: [trip, sub] }), MON, 1), '国語*');
  assert.equal(tch(sv({ changes: [trip, sub] }), MON, 1, 'T1'), '—*'); assert.equal(tch(sv({ changes: [trip, sub] }), MON, 1, 'T9'), '国語*');
});
