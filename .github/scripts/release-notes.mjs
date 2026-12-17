// Release の本文を CHANGELOG.md から作る。
// 使い方：node .github/scripts/release-notes.mjs <今の版 例 8_7_101> [前の Release の版 例 8_7_34]
// 今の版から、前の Release の版の1つ手前までの節を、新しい順に並べる。
import { readFileSync } from 'node:fs';

const [cur, prev] = process.argv.slice(2);
const text = readFileSync('CHANGELOG.md', 'utf8');
// 「## [8_7_101] － 2026-12-16」のような見出しで区切る（[未リリース] は入れない）
const parts = text.split(/^(?=## \[)/m).filter((s) => /^## \[\d/.test(s));
const verOf = (s) => s.match(/^## \[([^\]]+)\]/)[1];
const start = parts.findIndex((s) => verOf(s) === cur);
let out = [];
if (start >= 0) {
  for (const s of parts.slice(start)) {
    if (prev && verOf(s) === prev) break;
    out.push(s.trim().replace(/\n-{3,}\s*$/, ''));
  }
}
const head = `含まれるアプリのバージョン：v${cur}` + (prev ? `（前の Release：v${prev}）` : '');
const body = out.length ? out.join('\n\n').replace(/^## /gm, '### ') : '（CHANGELOG.md に、この版の節がありません）';
process.stdout.write(`${head}\n\n${body}\n\n---\n各校での更新のしかたは README の「バージョンアップ」をご覧ください。\n`);
