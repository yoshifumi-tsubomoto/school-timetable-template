// スプレッドシート版の画面（gas/app.html）を作る。
// 使い方（リポジトリ直下で）：node gas/build.mjs
//   1. VITE_STORE=sheets で作る（dist-sheets/）
//   2. JS を HTML の中に入れて、1つのファイルにする（Apps Script は別のファイルを読めないため）
// できた gas/app.html を、Apps Script の HTML ファイル「app」に貼る（または Google ドライブに置いて、Code.gs の APP_HTML_FILE_ID に ID を書く）
import { execSync } from 'node:child_process';
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const out = 'dist-sheets';
execSync(`npx vite build --outDir ${out} --emptyOutDir`, { stdio: 'inherit', env: { ...process.env, VITE_STORE: 'sheets' } });
let html = readFileSync(join(out, 'index.html'), 'utf8');
for (const f of readdirSync(join(out, 'assets'))) {
  const code = readFileSync(join(out, 'assets', f), 'utf8');
  if (f.endsWith('.js')) {
    const tag = `<script type="module" crossorigin src="/assets/${f}"></script>`;
    if (!html.includes(tag)) throw new Error(`${f} の読み込みの行が見つかりません`);
    html = html.split(tag).join(`<script type="module">\n${code.replace(/<\/script/gi, '<\\/script')}\n</script>`); // replace は「$」を特別に読むので使わない
  } else if (f.endsWith('.css')) {
    const tag = `<link rel="stylesheet" crossorigin href="/assets/${f}">`;
    if (!html.includes(tag)) throw new Error(`${f} の読み込みの行が見つかりません`);
    html = html.split(tag).join(`<style>\n${code}\n</style>`);
  }
}
if (/<script[^>]*src="\/assets\//.test(html) || /<link[^>]*href="\/assets\//.test(html)) throw new Error('まとめきれていないファイルがあります');
writeFileSync('gas/app.html', html);
console.log(`gas/app.html：${(Buffer.byteLength(html) / 1024).toFixed(0)} KB`);
