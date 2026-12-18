// Release の本文を作る（Tsubomoto Lab. の更新履歴に、そのまま出る）。
// 使い方：node .github/scripts/release-notes.mjs <版 例 8_7_102>
// ・.github/release-notes/v<版>.md があれば、それをそのまま使う（いくつもの版をまとめて説明したいとき）
// ・なければ、CHANGELOG.md のその版の節から「## 変わったこと」の箇条書きを作る
//   「- **改善（横のスクロールバー）** … 本文」→「- 本文」（「注意」の項目は「## 気をつけること」へ）
// ・版の日付は <!-- date: 2026-12-17 --> で入れる（Tsubomoto Lab. はこれを版の日付にする）
import { readFileSync, existsSync } from 'node:fs';

const ver = process.argv[2];
const own = `.github/release-notes/v${ver}.md`;
if (existsSync(own)) { process.stdout.write(readFileSync(own, 'utf8')); process.exit(0); }

const text = readFileSync('CHANGELOG.md', 'utf8');
const parts = text.split(/^(?=## \[)/m);
const sec = parts.find((s) => s.startsWith(`## [${ver}]`));
if (!sec) { process.stdout.write('## 変わったこと\n- くわしくは CHANGELOG.md をご覧ください\n'); process.exit(0); }
const date = (sec.match(/^## \[[^\]]+\][^\n]*?(\d{4}-\d{2}-\d{2})/) || [])[1];
const items = [];
let cur = null;
for (const line of sec.split('\n').slice(1)) {
  if (/^-\s/.test(line)) { if (cur) items.push(cur); cur = line.replace(/^-\s+/, ''); }
  else if (cur && /^\s+\S/.test(line)) cur += '\n' + line; // 続きの行（入れ子の箇条書きなど）
  else if (/^-{3,}\s*$/.test(line)) break;
}
if (cur) items.push(cur);
const changed = [], caution = [];
for (const it of items) {
  const m = /^\*\*([^*]+)\*\*\s*(?:…|：|:)?\s*([\s\S]*)$/.exec(it);
  const label = m ? m[1] : '', body = (m ? m[2] : it).trim();
  (/^注意/.test(label) ? caution : changed).push('- ' + body);
}
let out = date ? `<!-- date: ${date} -->\n` : '';
out += '## 変わったこと\n' + (changed.length ? changed.join('\n') : '- くわしくは CHANGELOG.md をご覧ください') + '\n';
if (caution.length) out += '\n## 気をつけること\n' + caution.join('\n') + '\n';
process.stdout.write(out);
