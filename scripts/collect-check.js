// 수집기 점검: 실제 사이트에서 받아 보고 요약을 출력한다.
// 사용: node scripts/collect-check.js --keywords "R&D 예산,인공지능" --start 2026-11-05 --end 2026-12-05 [--sources youtube,hellodd]
// 결과 전체(반응 글 원문 포함)는 runs/<시각>_수집점검/원자료/ 에 저장된다. 이 폴더는 .gitignore 대상이라 GitHub에 올라가지 않는다.
import fs from 'node:fs';
import path from 'node:path';
import { loadEnv, RUNS, writeJson } from '../engine/util.js';
import { collectTrends, TREND_SOURCES } from '../engine/trends/index.js';

loadEnv();
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const today = new Date().toISOString().slice(0, 10);
const keywords = arg('keywords', 'R&D 예산').split(',').map((s) => s.trim()).filter(Boolean);
const start = arg('start', new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10));
const end = arg('end', today);
const sources = arg('sources', Object.keys(TREND_SOURCES).filter((k) => !TREND_SOURCES[k].off).join(',')).split(',');

const t0 = Date.now();
const r = await collectTrends({ keywords, start, end, sources }, (m) => console.log('  ' + m));
const stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 13).replace('T', '_');
const dir = path.join(RUNS, `${stamp}_수집점검`, '원자료');
fs.mkdirSync(dir, { recursive: true });
writeJson(path.join(dir, '수집결과.json'), r);

console.log(`\n== 요약 (${((Date.now() - t0) / 1000).toFixed(0)}초) 검색어 ${keywords.join(', ')} / ${start}~${end}`);
for (const i of r.interest) {
  const extra = i.source === 'youtube' ? ` 조회수 ${i.views} 좋아요 ${i.likes} 댓글 ${i.comments}` : i.opinionTotal !== undefined ? ` 의견 누적 ${i.opinionTotal}` : '';
  const label = i.outlet ? `${i.source}/${i.outlet}` : i.source;
  const rank = i.bestRank ? ` 최고 ${i.bestRank}위` : '';
  console.log(`[관심도] ${label} ${i.keyword}: ${i.count ?? '-'}건${i.capped ? ' 이상' : ''}${i.partial ? '(누적 시작 전 기간 빠짐)' : ''}${rank}${extra}`);
}
const bySrc = {};
for (const x of r.reactions) bySrc[`${x.source} ${x.keyword}`] = (bySrc[`${x.source} ${x.keyword}`] || 0) + 1;
for (const [k, n] of Object.entries(bySrc)) console.log(`[반응]   ${k}: ${n}건`);
for (const s of r.skipped) console.log(`[건너뜀] ${s.source}: ${s.reason}`);
for (const x of r.reactions.slice(0, 3)) console.log(`  예) ${x.source} ${x.date} ${x.text.slice(0, 60)}… ${x.url}`);
console.log(`\n저장: ${dir}`);
