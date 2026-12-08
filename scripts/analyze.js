// 기간 내 과학기술정책 대중 동향 TOP10 분석.
// 1) 후보 발견: 과기정통부 보도자료·언론 기사 제목·입법예고 법안 이름에서 정책 주제를 뽑는다(+ 필수 주제)
// 2) 1단계: 모든 후보에 관심도 지표를 매겨 종합 점수 순위 (입법예고는 목록의 의견 수만)
// 3) 2단계: 상위 N개만 기간 내 입법예고 의견을 받아 긍정·부정 판정
// 4) 표본 30건을 뽑아 사람 검토 화면으로
//
// 사용: node scripts/analyze.js --start 2026-11-05 --end 2026-12-05
//       [--keywords "A,B"]          자동 발견 대신 검색어를 정책으로 직접 지정
//       [--from <분석폴더>]           이미 수집한 1단계 결과로 다시 분석(재수집 없음)
//       [--per-source 60]           정책·출처마다 판정할 서로 다른 글 수 한도
// 결과: runs/<시각>_대중동향/
//   분석결과.json  순위·지표·비율·이유 유형·짧은 인용(80자)과 링크 — 이름·연락처 없음, 올려도 됨
//   표본검토/      검토자별 사람 판정(검토자 이름.json) — 원문이 없어 올려도 됨
//   원자료/        수집 원문·판정 원문·표본 원문 — .gitignore 대상
import fs from 'node:fs';
import path from 'node:path';
import { loadEnv, RUNS, readJson, writeJson } from '../engine/util.js';
import { collectTrends } from '../engine/trends/index.js';
import { rankPolicies } from '../engine/trends/score.js';
import { judge, summarize } from '../engine/trends/sentiment.js';
import { drawSample, saveSample } from '../engine/trends/review.js';
import { discoverPolicies } from '../engine/trends/discover.js';
import { claudeStatus } from '../engine/claude.js';

loadEnv();
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const log = (m) => console.log(`[${new Date().toTimeString().slice(0, 8)}] ${m}`);
const kstToday = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
const start = arg('start', new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10));
const end = arg('end', kstToday);
const TOP = +arg('top', 10);

const st = claudeStatus();
if (!st.loggedIn) { console.error('Claude Code 로그인이 필요합니다: ' + st.reason); process.exit(1); }

let runDir, stage1, discovered;
if (arg('from')) {
  runDir = path.resolve(arg('from'));
  stage1 = readJson(path.join(runDir, '원자료', '1단계_수집.json'));
  discovered = readJson(path.join(runDir, '원자료', '후보.json'));
  log(`1단계 결과 불러옴: ${runDir}`);
} else {
  const stamp = new Date(Date.now() + 9 * 3600e3).toISOString().replace(/[-:]/g, '').slice(0, 13).replace('T', '_');
  runDir = path.join(RUNS, `${stamp}_대중동향`);
  fs.mkdirSync(path.join(runDir, '원자료'), { recursive: true });
  // 후보
  if (arg('keywords')) {
    const kws = arg('keywords').split(',').map((s) => s.trim()).filter(Boolean);
    discovered = { policies: kws.map((k, i) => ({ id: 'p' + String(i + 1).padStart(2, '0'), name: k, keywords: [k], evidence: [], auto: false })), docsCount: 0 };
  } else discovered = await discoverPolicies({ start, end }, log);
  writeJson(path.join(runDir, '원자료', '후보.json'), discovered);
  // 1단계 수집 (입법예고는 목록만)
  const keywords = [...new Set(discovered.policies.flatMap((p) => p.keywords))];
  log(`1단계 수집: 후보 ${discovered.policies.length}개, 검색어 ${keywords.length}개`);
  stage1 = await collectTrends({ keywords, start, end, listOnly: true }, log);
  writeJson(path.join(runDir, '원자료', '1단계_수집.json'), stage1);
}

// 순위
const ranking = rankPolicies(stage1, discovered.policies);
const top = ranking.policies.slice(0, TOP);
log('TOP' + TOP + ': ' + top.map((p) => `${p.rank}.${p.name}(${p.composite})`).join(' '));

// 2단계: 상위 정책의 기간 내 입법예고 의견
const topKeywords = [...new Set(top.flatMap((p) => p.keywords))];
const stage2 = await collectTrends({ keywords: topKeywords, start, end, sources: ['assembly', 'lawmaking'] }, log);
writeJson(path.join(runDir, '원자료', '2단계_의견.json'), stage2);

const sentiment = {}, judgedByPolicy = {}, judgeMeta = {};
for (const p of top) {
  // 검색어가 여럿이면 같은 의견이 겹칠 수 있다: 출처·링크·의견번호·본문으로 한 번만
  const seen = new Set();
  const R = stage2.reactions.filter((r) => p.keywords.includes(r.keyword)).filter((r) => {
    const k = [r.source, r.url, r.opinionNo ?? '', r.text].join('|');
    return seen.has(k) ? false : seen.add(k);
  });
  p.opinionsInPeriod = R.reduce((s, r) => s + (r.repeats || 1), 0);
  // 의견 쪽 수 한도에 걸린 법안이 있으면 기간 앞부분 의견이 빠졌다고 표시(채림 리뷰 #16-5)
  p.opinionsCappedBills = [...new Set(stage2.interest.filter((i) => p.keywords.includes(i.keyword)).flatMap((i) => i.cappedBills || []))];
  if (!R.length) { log(`판정 건너뜀(기간 내 의견 없음): ${p.name}`); continue; }
  const j = await judge({ policy: p.name, reactions: R, maxPerSource: +arg('per-source', 60), log });
  judgedByPolicy[p.id] = j.judged;
  sentiment[p.id] = summarize(j.judged, j.totals);
  judgeMeta[p.id] = { totalTexts: j.totalTexts, totalSubmissions: j.totalSubmissions, sampled: j.sampled };
  if (j.failed) { log('Claude Code 인증 문제로 판정 중단 — 로그인 후 --from 으로 다시 실행하세요'); break; }
}
writeJson(path.join(runDir, '원자료', '판정.json'), judgedByPolicy);

// 표본 30건 (정책 이름으로 보이도록)
const nameOf = Object.fromEntries(top.map((p) => [p.id, p.name]));
const sample = drawSample(Object.fromEntries(Object.entries(judgedByPolicy).map(([id, v]) => [nameOf[id], v])), 30);
if (sample.length && !saveSample(runDir, sample)) log('표본: 사람 판정이 있어 기존 표본을 그대로 씀');

const result = {
  createdAt: new Date().toISOString(), start, end, collectedAt: stage1.collectedAt, top: TOP,
  discovery: { docsCount: discovered.docsCount, candidates: discovered.policies.map(({ id, name, keywords, auto, evidence }) => ({ id, name, keywords, auto, evidence })) },
  ranking, sentiment, judgeMeta,
  sources: { skipped: [...stage1.skipped, ...stage2.skipped], excluded: stage1.meta?.news?.excluded || [], archiveSince: stage1.meta?.news?.archiveSince || {} },
  interest: stage1.interest.map(({ items, ...i }) => ({ ...i, items: (items || []).slice(0, 30) })), // 제목·링크만
  msitReleases: stage1.meta?.msit?.releases || [],
  sample: { size: sample.length },
};
writeJson(path.join(runDir, '분석결과.json'), result);
log(`완료: ${runDir}`);
log(`표본 ${sample.length}건 검토: http://localhost:${process.env.PORT || 3000}/review.html?run=${encodeURIComponent(path.basename(runDir))}`);
