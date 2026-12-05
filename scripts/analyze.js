// 수집 → 관심도 순위 → 긍정·부정 판정 → 표본 뽑기를 한 번에 실행한다.
// 사용: node scripts/analyze.js --keywords "인공지능,우주항공" --start 2026-11-05 --end 2026-12-05
//       [--from runs/…/원자료/수집결과.json]  이미 받은 수집 결과로 분석만 다시
//       [--per-source 60]                      정책·출처마다 판정할 글 수 한도
// 결과: runs/<시각>_대중동향/
//   분석결과.json   순위·비율·이유 유형·짧은 인용(80자)과 링크 — 계정명 없음, 올려도 됨
//   표본검토.json   사람 판정만 — 올려도 됨
//   원자료/         수집 원문·판정 원문·표본 원문 — .gitignore 대상, 분석·검토 뒤 지운다
import fs from 'node:fs';
import path from 'node:path';
import { loadEnv, RUNS, readJson, writeJson } from '../engine/util.js';
import { collectTrends } from '../engine/trends/index.js';
import { rankPolicies } from '../engine/trends/score.js';
import { judge, summarize } from '../engine/trends/sentiment.js';
import { drawSample, saveSample } from '../engine/trends/review.js';
import { claudeStatus } from '../engine/claude.js';

loadEnv();
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const log = (m) => console.log(`[${new Date().toTimeString().slice(0, 8)}] ${m}`);

const stamp = new Date(Date.now() + 9 * 3600e3).toISOString().replace(/[-:]/g, '').slice(0, 13).replace('T', '_');
const runDir = path.join(RUNS, `${stamp}_대중동향`);
const rawDir = path.join(runDir, '원자료');
fs.mkdirSync(rawDir, { recursive: true });

let col;
if (arg('from')) { col = readJson(path.resolve(arg('from'))); log(`수집 결과 불러옴: ${arg('from')}`); }
else {
  const keywords = arg('keywords', '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!keywords.length) { console.error('--keywords 가 필요합니다'); process.exit(1); }
  const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
  col = await collectTrends({ keywords, start: arg('start', new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10)), end: arg('end', today) }, log);
}
writeJson(path.join(rawDir, '수집결과.json'), col);

// 1) 관심도 순위
const ranking = rankPolicies(col);
log('관심도 순위: ' + ranking.policies.map((p) => `${p.rank}.${p.name}(${p.composite})`).join(' '));

// 2) 긍정·부정 판정
const st = claudeStatus();
const sentiment = {}, judgedByPolicy = {}, judgeMeta = {};
if (!st.loggedIn) log('Claude Code 사용 불가 — 판정 건너뜀: ' + st.reason);
else {
  for (const p of ranking.policies) {
    const R = col.reactions.filter((r) => p.keywords.includes(r.keyword));
    if (!R.length) continue;
    const j = await judge({ policy: p.name, reactions: R, maxPerSource: +arg('per-source', 60), log });
    judgedByPolicy[p.id] = j.judged;
    sentiment[p.id] = summarize(j.judged);
    judgeMeta[p.id] = { totalTexts: j.totalTexts, totalSubmissions: j.totalSubmissions, sampled: j.sampled };
    if (j.failed) { log('Claude Code 인증 문제로 판정 중단 — `claude auth login` 후 --from 으로 다시 실행하세요'); break; }
  }
  writeJson(path.join(rawDir, '판정.json'), judgedByPolicy);
}

// 3) 표본 30건
const sample = drawSample(judgedByPolicy, 30);
if (sample.length) saveSample(runDir, sample);

const result = {
  createdAt: new Date().toISOString(), keywords: col.keywords, start: col.start, end: col.end, collectedAt: col.collectedAt,
  ranking, sentiment, judgeMeta,
  sources: { skipped: col.skipped, meta: col.meta },
  interest: col.interest.map(({ items, ...i }) => ({ ...i, items: (items || []).slice(0, 30) })), // 제목·링크만
  sample: { size: sample.length },
};
writeJson(path.join(runDir, '분석결과.json'), result);
log(`완료: ${runDir}`);
log(`표본 ${sample.length}건 — 대시보드 검토 화면에서 판정하세요: http://localhost:${process.env.PORT || 3000}/review.html?run=${path.basename(runDir)}`);
