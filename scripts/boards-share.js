// 공유용 묶음: 서버 없이 열리는 현황판 한 장(index.html, 결과 여러 개를 골라 보기) + 결과별 보고서(HTML·PDF·hwpx)
//   node scripts/boards-share.js --all                       → 공유/민심레이더/ (현황.json 이 있는 결과 모두, 최신이 기본)
//   node scripts/boards-share.js runs/A runs/B [--out 폴더]  → 고른 결과만
// GitHub Pages(gh-pages 브랜치)에는 이 폴더 내용을 그대로 올린다.
// 현황.json 에는 제목·링크·짧은 인용만 있고 작성자 이름은 없다. 원자료/ 는 넣지 않는다.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RUNS = path.join(root, 'runs');
const argv = process.argv.slice(2);
const oi = argv.indexOf('--out');
const out = oi >= 0 ? path.resolve(argv[oi + 1]) : path.join(root, '공유', '민심레이더');
let dirs = argv.filter((a, i) => !a.startsWith('--') && argv[i - 1] !== '--out').map((d) => path.resolve(d));
if (argv.includes('--all')) dirs = fs.readdirSync(RUNS).map((d) => path.join(RUNS, d)).filter((d) => fs.existsSync(path.join(d, '현황.json')));
if (!dirs.length) { console.error('사용법: node scripts/boards-share.js --all | runs/<결과 폴더>...'); process.exit(1); }
dirs.sort().reverse(); // 최신 결과가 먼저(기본으로 보임)

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
const list = [];
for (const dir of dirs) {
  const runId = path.basename(dir);
  const R = JSON.parse(fs.readFileSync(path.join(dir, '현황.json'), 'utf8'));
  const files = ['현황보고서.html', '현황보고서.pdf', '현황보고서.hwpx'].filter((f) => fs.existsSync(path.join(dir, f)));
  fs.mkdirSync(path.join(out, runId), { recursive: true });
  for (const f of files) fs.copyFileSync(path.join(dir, f), path.join(out, runId, f));
  list.push({ ...R, runId, dir: runId, files });
}
const data = JSON.stringify(list).replace(/</g, '\\u003c');
const page = fs.readFileSync(path.join(root, 'dashboard', 'boards.html'), 'utf8')
  .replace('<script>', `<script>window.__BOARDS__ = ${data};</script>\n<script>`);
fs.writeFileSync(path.join(out, 'index.html'), page, 'utf8');
fs.writeFileSync(path.join(out, '.nojekyll'), '');
console.log(`${out}\n  index.html + ${list.map((x) => `${x.runId}(${x.start}~${x.end})`).join(', ')}`);
