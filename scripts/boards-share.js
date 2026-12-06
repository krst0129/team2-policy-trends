// 공유용 묶음: 서버 없이 열리는 현황판 한 장 + 보고서(HTML·PDF·hwpx)
//   node scripts/boards-share.js runs/20261205_1512_현황   → 공유/민심레이더_20261205/
// 현황.json 에는 제목·링크·짧은 인용만 있고 작성자 이름은 없다. 원자료/ 는 넣지 않는다.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const runArg = process.argv[2];
if (!runArg) { console.error('사용법: node scripts/boards-share.js runs/<결과 폴더>'); process.exit(1); }
const runDir = path.resolve(runArg), runId = path.basename(runDir);
const R = JSON.parse(fs.readFileSync(path.join(runDir, '현황.json'), 'utf8'));
const files = ['현황보고서.html', '현황보고서.pdf', '현황보고서.hwpx'].filter((f) => fs.existsSync(path.join(runDir, f)));
const out = path.join(root, '공유', `민심레이더_${runId.slice(0, 8)}`);
fs.mkdirSync(out, { recursive: true });

const data = JSON.stringify({ ...R, runId, files }).replace(/</g, '\\u003c');
const page = fs.readFileSync(path.join(root, 'dashboard', 'boards.html'), 'utf8')
  .replace('<script>', `<script>window.__BOARD__ = ${data};</script>\n<script>`);
fs.writeFileSync(path.join(out, '현황판.html'), page, 'utf8');
for (const f of files) fs.copyFileSync(path.join(runDir, f), path.join(out, f));
console.log(`${out}\n  현황판.html, ${files.join(', ')}`);
