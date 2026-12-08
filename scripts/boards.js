// 과학기술정책 대중 동향 현황 넷 + 시사점 보고서.
//   1) 보도 수 TOP10 주제  2) 대중 관심 TOP10 주제  3) 많이 본 기사 TOP10  4) 법령 찬반 TOP10(6개월)
// 사용: node scripts/boards.js [--start 2026-11-05 --end 2026-12-05] [--law-start 2026-06-05] [--keywords-file 키워드.json] [--from runs/<폴더>] [--no-export]
//   키워드: 제목에 하나라도 있으면 과학기술 관련 제목으로 모은다. 없으면 config/keywords_v3.json 의 기본 키워드.
//   검색 조건은 결과 폴더의 검색조건.json 에 남기고, --from 으로 이어서 돌릴 때 그대로 쓴다.
//   법령 기간이 같은 이전 결과가 있으면 법령·찬반 판정 결과를 가져다 쓴다(--fresh-laws 로 끔).
// 단계마다 원자료/에 저장하고, --from 으로 다시 돌리면 이미 끝난 단계는 건너뛴다(중간에 멈춰도 이어서 실행).
// 결과: runs/<시각>_현황/
//   현황.json, 현황보고서.html(.pdf/.hwpx)  — 제목·링크·짧은 인용만, 이름 없음
//   원자료/  제목·순위·분류·의견 원문 (.gitignore 대상)
import fs from 'node:fs';
import path from 'node:path';
import { loadEnv, RUNS, ROOT, readJson, writeJson } from '../engine/util.js';
import { claudeStatus } from '../engine/claude.js';
import { gatherTitles } from '../engine/trends/titles.js';
import { defaultKeywords, cleanKeywords, keywordMatcher } from '../engine/trends/keywords.js';
import { yonhapRanked } from '../engine/trends/popular.js';
import { buildTopics, classify, classificationSample } from '../engine/trends/topics.js';
import { scienceLaws, billContent } from '../engine/trends/laws.js';
import { judge, summarize } from '../engine/trends/sentiment.js';
import { drawSample, saveSample } from '../engine/trends/review.js';
import { coverageBoard, popularityBoard, topArticles, lawBoard, gaps, insights, checkInsight, summarizeBills } from '../engine/trends/boards.js';
import { reportHtml, sumSent, slopeSvg } from '../engine/trends/report.js';
import { toPdf, toHwpx, exportCaps } from '../engine/export.js';

loadEnv();
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const log = (m) => console.log(`[${new Date().toTimeString().slice(0, 8)}] ${m}`);
const ymd = (t) => new Date(t + 9 * 3600e3).toISOString().slice(0, 10);
const cfg = readJson(path.join(ROOT, 'config', 'topics_v3.json'), { required: [], top: 10 });
const TOP = cfg.top || 10;

const st = claudeStatus();
if (!st.loggedIn) { console.error('Claude Code 로그인이 필요합니다: ' + st.reason); process.exit(1); }

const stamp = new Date(Date.now() + 9 * 3600e3).toISOString().replace(/[-:]/g, '').slice(0, 13).replace('T', '_');
const runDir = arg('from') ? path.resolve(arg('from')) : path.join(RUNS, `${stamp}_현황`);
const RAW = path.join(runDir, '원자료');
fs.mkdirSync(RAW, { recursive: true });
// 검색 조건: 명령줄 > 결과 폴더에 남긴 조건 > 기본값
const saved = readJson(path.join(runDir, '검색조건.json'), {});
const end = arg('end', saved.end || ymd(Date.now()));
const start = arg('start', saved.start || ymd(new Date(end) - 30 * 864e5));
const lawStart = arg('law-start', saved.lawStart || ymd(new Date(end) - 182 * 864e5));
const keywords = cleanKeywords(arg('keywords-file') ? readJson(path.resolve(arg('keywords-file')), []) : saved.keywords || defaultKeywords());
if (!keywords.length) { console.error('검색 키워드가 없습니다'); process.exit(1); }
if (!(start <= end && lawStart <= end)) { console.error('기간이 잘못되었습니다'); process.exit(1); }
writeJson(path.join(runDir, '검색조건.json'), { start, end, lawStart, keywords });
const isST = keywordMatcher(keywords);
// 단계 결과를 파일로 남기고, 있으면 다시 쓰지 않는다
async function step(name, fn) {
  const f = path.join(RAW, name + '.json');
  if (fs.existsSync(f)) { log(`${name}: 저장된 결과 사용`); return readJson(f); }
  const v = await fn();
  writeJson(f, v);
  return v;
}
log(`기간 ${start}~${end}, 법령 ${lawStart}~${end}, 키워드 ${keywords.length}개 → ${runDir}`);

// 1. 제목 모으기
const titles = await step('1_제목', () => gatherTitles({ start, end, match: isST }, log));
// 2. 연합뉴스 많이 본 뉴스
const ranked = await step('2_많이본뉴스', () => yonhapRanked({ start, end }, log));
const rankedST = ranked.rows.filter((r) => isST(r.title));
log(`많이 본 뉴스 중 과학기술 관련 제목 ${rankedST.length}건`);
// 3. 주제 목록 (보도 제목 + 많이 본 뉴스 제목의 핵심어 빈도)
const topicSet = await step('3_주제', () => buildTopics([...titles.docs, ...rankedST.map((r) => ({ title: r.title, url: r.url }))], { fixed: [...cfg.required, ...(cfg.exclude || []).map((x) => ({ name: x.name, keywords: x.keywords }))], count: 20 }, log));
// 4. 제목마다 주제 하나
const classified = await step('4_분류', async () => {
  const all = [...titles.docs.map((d) => ({ ...d, _k: 'doc' })), ...rankedST.map((r) => ({ title: r.title, url: r.url, _k: 'rank' }))];
  const c = await classify(all, topicSet.topics, log);
  return { docs: c.filter((d) => d._k === 'doc').map(({ _k, ...d }) => d), rankTopics: Object.fromEntries(c.filter((d) => d._k === 'rank').map((d) => [d.title, { topic: d.topic, kw: d.kw }])) };
});
const rows0 = ranked.rows.map((r) => ({ ...r, topic: isST(r.title) ? (classified.rankTopics[r.title]?.topic ?? null) : 0 }));

// 분석·통계에서 빼는 주제 (config/topics_v3.json 의 exclude): 기사는 순위·비중·시사점에서 빼고 뺀 건수만 남긴다
const exRules = (cfg.exclude || []).map((x) => ({ ...x, re: new RegExp(x.match) }));
const exIds = new Set(topicSet.topics.filter((t) => exRules.some((x) => x.re.test(t.name) || x.name === t.name)).map((t) => t.id));
const topics = topicSet.topics.filter((t) => !exIds.has(t.id));
const docs = classified.docs.filter((d) => !exIds.has(d.topic));
const rows = rows0.filter((r) => !exIds.has(r.topic));
const excludedInfo = { topics: topicSet.topics.filter((t) => exIds.has(t.id)).map((t) => t.name), reason: exRules.map((x) => x.reason).join(' '),
  docs: classified.docs.filter((d) => d.full && exIds.has(d.topic)).length, rankedRows: rows0.filter((r) => exIds.has(r.topic)).length };
if (exIds.size) log(`분석에서 뺀 주제: ${excludedInfo.topics.join(', ')} — 보도 ${excludedInfo.docs}건, 많이 본 뉴스 순위 기사 ${excludedInfo.rankedRows}건`);

// 5. 법령 (6개월). 같은 법령 기간의 이전 결과가 있으면 법령 목록·찬반 판정·법안 내용을 가져다 쓴다(키워드와 관계없음)
if (!fs.existsSync(path.join(RAW, '5_법령.json')) && !process.argv.includes('--fresh-laws')) {
  const prev = fs.readdirSync(RUNS).filter((d) => path.join(RUNS, d) !== runDir).sort().reverse().find((d) => {
    const c = readJson(path.join(RUNS, d, '검색조건.json'), null) || readJson(path.join(RUNS, d, '현황.json'), {});
    return c.lawStart === lawStart && c.end === end && ['5_법령', '6_찬반판정', '5b_법안내용'].every((f) => fs.existsSync(path.join(RUNS, d, '원자료', f + '.json')));
  });
  if (prev) { for (const f of ['5_법령', '6_찬반판정', '5b_법안내용']) fs.copyFileSync(path.join(RUNS, prev, '원자료', f + '.json'), path.join(RAW, f + '.json')); log(`법령: 같은 기간의 이전 결과(${prev})를 가져다 씀`); }
}
const laws = await step('5_법령', () => scienceLaws({ start: lawStart, end, top: TOP }, log));
// 6. 찬반 판정
const judged = await step('6_찬반판정', async () => {
  const out = {};
  for (const b of laws.top) {
    if (!b.opinions?.length) continue;
    const j = await judge({ policy: b.title, reactions: b.opinions, maxPerSource: +arg('per-law', 60), log });
    out[b.id] = { judged: j.judged, totals: j.totals, sampled: j.sampled };
    if (j.failed) throw new Error('Claude Code 인증 문제로 판정 중단 — 로그인 후 --from 으로 다시 실행하세요');
  }
  return out;
});
for (const b of laws.top) if (judged[b.id]) b.sentiment = summarize(judged[b.id].judged, judged[b.id].totals);
// 법령안 핵심 내용 (원문 '제안이유 및 주요내용' → 1~2문장 요약)
const billInfo = await step('5b_법안내용', async () => {
  const content = {};
  for (const b of laws.top) content[b.id] = await billContent(b);
  const sums = await summarizeBills(laws.top.map((b) => ({ ...b, content: content[b.id] })), log);
  return Object.fromEntries(laws.top.map((b) => [b.id, { content: content[b.id], ...(sums[b.id] || {}) }]));
});
for (const b of laws.top) Object.assign(b, billInfo[b.id] || {});

// 현황
const coverage = coverageBoard(docs, topics, TOP);
const popularity = popularityBoard(rows, topics, TOP);
const articles = topArticles(rows, topics, TOP);
const lawsBoard = lawBoard(laws.all, laws.top);
const G = gaps(coverage, popularity);
log('보도 수 TOP' + TOP + ': ' + coverage.top.map((r) => `${r.rank}.${r.name}(${r.count})`).join(' '));
log('대중 관심 TOP' + TOP + ': ' + popularity.top.map((r) => `${r.rank}.${r.name}(${r.points})`).join(' '));
log('법령 TOP' + TOP + ': ' + lawsBoard.top.map((b) => `${b.rank}.${b.title.slice(0, 20)}(${b.opinionCount})`).join(' '));

// 표본: 찬반 30건(기존 검토 화면), 주제 분류 30건
const nameOf = Object.fromEntries(laws.top.map((b) => [b.id, b.title]));
const sample = drawSample(Object.fromEntries(Object.entries(judged).map(([id, v]) => [nameOf[id], v.judged])), 30);
if (sample.length && !fs.existsSync(path.join(runDir, '표본검토.json'))) saveSample(runDir, sample);
const csFile = path.join(runDir, '주제분류_표본.json');
// 표본에 아직 사람 판정이 없으면 제외 주제를 뺀 기준으로 다시 뽑는다
const csOld = readJson(csFile, null);
if (!csOld || !csOld.items.some((x) => x.human)) writeJson(csFile, { topics: topics.map((t) => t.name), items: classificationSample(docs, topics, 30) });

// 시사점
const facts = {
  분석제외주제: excludedInfo.topics.length ? `${excludedInfo.topics.join(', ')} (${excludedInfo.reason}) — 아래 숫자에는 들어 있지 않음` : '없음',
  기간: `${start}~${end}`, 법령기간: `${lawStart}~${end}`,
  보도수: { 전체: coverage.totalDocs, 정부: coverage.govTotal, 언론: coverage.pressTotal, TOP10: coverage.top.map((r) => ({ 주제: r.name, 순위: r.rank, 건수: r.count, 비중: r.share, 정부: r.gov, 정부순위: r.govRank, 언론: r.press, 언론순위: r.pressRank })) },
  대중관심: { 순위기사: popularity.rankedRows, 과학기술정책기사: popularity.stRows, TOP10: popularity.top.map((r) => ({ 주제: r.name, 순위: r.rank, 점수: r.points, 비중: r.share, 최고순위: r.bestRank, 오른날: r.days })) },
  순위차이: G.filter((g) => g.coverageRank <= TOP || (g.popularityRank && g.popularityRank <= TOP)).map((g) => ({ 주제: g.name, 보도순위: g.coverageRank, 관심순위: g.popularityRank, 보도비중: g.coverageShare, 관심비중: g.popularityShare, 차이: g.shareGap })),
  많이본기사: articles.top.slice(0, 5).map((a) => ({ 제목: a.title, 주제: a.topic, 최고순위: a.bestRank, 오른날: a.days })),
  법령: lawsBoard.top.map((b) => { const s = sumSent(b.sentiment); return { 법령: b.title, 핵심내용: b.summary, 의견수: b.opinionCount, 상태: b.status, 찬성: s?.posPct ?? null, 반대: s?.negPct ?? null, 서로다른글_찬성: s?.uPosPct ?? null, 서로다른글_반대: s?.uNegPct ?? null, 주요이유: s?.reasons.slice(0, 3).map((r) => `${r.label === '긍정' ? '찬성' : '반대'}:${r.reason}`) }; }),
};
const ins = (await step('7_시사점', () => insights(facts, log))).map((x) => checkInsight(x, facts)); // 저장된 시사점도 매번 다시 검사

const result = {
  createdAt: new Date().toISOString(), collectedAt: new Date(fs.statSync(path.join(RAW, '1_제목.json')).mtime).toISOString(),
  start, end, lawStart, top: TOP, keywords,
  topics, excludedTopics: excludedInfo, keywordFreq: topicSet.freq.slice(0, 50),
  boards: { coverage, popularity, articles, laws: lawsBoard, gaps: G },
  slopeSvg: slopeSvg(G, TOP), insights: ins, sources: titles.sources, popularMeta: { days: ranked.days, missing: ranked.missing, sections: ranked.sections },
  excluded: ['유튜브(API 키 발급 불가)', '클리앙(정치 성향)', '네이버·다음·구글 뉴스 화면(robots.txt 금지)', '네이버 검색 API(키 발급 불가)', '매일경제(봇 확인 화면)', 'SNS(승인 필요)', '한국경제(기사 목록 없음, 검색 결과 수만)'],
  review: { stance: sample.length, classification: 30 },
};
writeJson(path.join(runDir, '현황.json'), result);
const html = path.join(runDir, '현황보고서.html');
fs.writeFileSync(html, reportHtml(result), 'utf8');
log('보고서: ' + html);
if (!process.argv.includes('--no-export')) {
  const caps = exportCaps(), tmp = path.join(RAW, 'tmp');
  fs.mkdirSync(tmp, { recursive: true });
  if (caps.pdf) await toPdf(html, path.join(runDir, '현황보고서.pdf'), tmp).then(() => log('PDF 완료')).catch((e) => log('PDF 실패: ' + e.message));
  if (caps.hwpx) await toHwpx(html, path.join(runDir, '현황보고서.hwpx'), tmp).then(() => log('hwpx 완료')).catch((e) => log('hwpx 실패: ' + e.message));
}
log(`완료: ${runDir}`);
log(`대시보드: http://localhost:${process.env.PORT || 3000}/boards.html?run=${encodeURIComponent(path.basename(runDir))}`);
