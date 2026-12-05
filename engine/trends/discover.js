// 정책 후보 자동 발견: 기간 안의 과기정통부 보도자료·언론 기사 제목·입법예고 법안 이름을
// Claude Code가 과학기술정책 주제로 묶는다. Claude가 낸 검색어는 실제 제목에 맞는지 다시 확인하고,
// 맞는 제목이 2건 미만인 검색어는 버린다(없는 주제를 만들지 않기 위해).
import path from 'node:path';
import { readJson, ROOT, RUNS } from '../util.js';
import { runClaude, extractJson } from '../claude.js';
import { politeFetch, clean, inRange, matchKeyword } from './common.js';
import { msitReleases } from './msit.js';
import { parseFeed } from './news.js';

// 과학기술정책과 관련 있을 만한 제목만 Claude에 보낸다 (넓게 거르고, 판단은 Claude와 검증 단계가 한다)
const ST = /과학|기술|과기|AI|인공지능|R&D|연구|반도체|우주|누리호|양자|원전|원자력|SMR|바이오|데이터|통신|디지털|플랫폼|해킹|개인정보|보안|창업|사업화|특허|이공계|KAIST|과기원|출연연|소프트웨어|로봇|배터리|이차전지|수소|탄소|에너지|전파|주파수|사이버|GPU|클라우드|딥페이크|자율주행|드론|핵융합/;

async function gather({ start, end }, log) {
  const docs = [];
  const add = (src, title, date, url) => { if (title && ST.test(title)) docs.push({ id: docs.length, src, title: title.slice(0, 120), date, url }); };
  // 1) 과기정통부 보도자료
  for (const r of await msitReleases({ start, end }, log)) add('과기정통부 보도자료', r.title, r.date, r.url);
  // 2) 중앙일보 날짜별 사이트맵 (기간 전체)
  for (let d = new Date(end + 'T00:00:00Z'); d >= new Date(start + 'T00:00:00Z'); d = new Date(d - 864e5)) {
    const s = d.toISOString().slice(0, 10);
    const { status, text } = await politeFetch(`https://www.joongang.co.kr/sitemap/articles/${s.slice(0, 4)}/${s.replace(/-/g, '')}`, 1200);
    if (status === 200) for (const x of parseFeed(text)) add('중앙일보', x.title, x.date || s, x.url);
  }
  // 3) RSS 누적 보관함 (연합뉴스·전자신문·지디넷·머니투데이·동아일보·브릿지경제)
  const arc = readJson(path.join(RUNS, '_누적', '원자료', '뉴스기사.json'), { items: {} });
  for (const x of Object.values(arc.items)) if (inRange(x.date, start, end)) add(x.outlet, x.title, x.date, x.url);
  // 4) 국회입법예고 진행 중 법안 (과학기술 관련 위원회·법안명)
  for (let page = 1; page <= 3; page++) {
    const { status, text } = await politeFetch(`https://pal.assembly.go.kr/napal/lgsltpa/lgsltpaOngoing/list.do?searchConClosed=0&pageUnit=100&pageIndex=${page}`, 1000);
    if (status !== 200) break;
    for (const tr of text.split('<tr>').slice(1)) {
      const m = tr.match(/view\.do\?lgsltPaId=([A-Z0-9_]+)"\s*class="board_subject">([\s\S]*?)<\/a>/);
      if (!m) continue;
      const committee = [...tr.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((x) => clean(x[1]))[3] || '';
      const t = clean(m[2]).replace(/\s*\([^)]*의원[^)]*\)\s*$/, '');
      if (/과학기술정보방송통신/.test(committee) || ST.test(t)) add('국회입법예고', t, '', `https://pal.assembly.go.kr/napal/lgsltpa/lgsltpaOngoing/view.do?lgsltPaId=${m[1]}`);
    }
  }
  // 같은 제목 중복 제거
  const seen = new Set();
  return docs.filter((d) => { const k = d.title.replace(/\s+/g, ''); if (seen.has(k)) return false; seen.add(k); return true; }).map((d, i) => ({ ...d, id: i }));
}

function prompt(docs, n, required) {
  return `너는 과학기술정책 연구 보조원이다. 아래는 일정 기간의 과기정통부 보도자료, 언론 기사 제목, 국회 입법예고 법안 이름이다.
이 자료에서 반복해서 등장하는 **우리나라 과학기술정책 주제**를 ${n}개 이내로 묶어라.
- 주제는 정책 단위로(예: 'AI 데이터센터 특별법', '양자과학기술 육성'). 사건·사고·기업 실적·해외 소식만 있는 것은 주제로 만들지 마라.
- 다음 주제는 이미 정해져 있으니 만들지 마라: ${required.join(', ')}
- keywords: 그 주제의 기사 제목을 찾는 한국어 검색어 1~3개. 제목에 실제로 쓰인 표현을 써라. 띄어쓰기가 있으면 '낱말 모두 포함'으로 검색된다. 너무 넓은 말(예: '인공지능' 하나만)은 피하라.
- evidence: 근거가 된 자료 id 3개 이상.

자료(JSON):
${JSON.stringify(docs.map((d) => ({ id: d.id, s: d.src, t: d.title })))}

출력은 JSON 배열만: [{"name":"...","keywords":["..."],"evidence":[0,1,2]}]`;
}

export async function discoverPolicies({ start, end }, log = () => {}) {
  const cfg = readJson(path.join(ROOT, 'config', 'topics_v3.json'), { required: [], candidateCount: 25, top: 10 });
  const docs = await gather({ start, end }, log);
  log(`후보 발견: 과학기술 관련 제목 ${docs.length}건 (보도자료·기사·법안)`);
  const r = await runClaude(prompt(docs, cfg.candidateCount, cfg.required.map((x) => x.name)), { maxTurns: 2, timeoutMs: 10 * 60 * 1000 });
  const raw = extractJson(r.text);
  const found = [];
  for (const t of Array.isArray(raw) ? raw : []) {
    const name = String(t.name || '').trim().slice(0, 40);
    // 검색어 검증: 실제 제목 2건 이상과 맞아야 남긴다
    const keywords = [...new Set((t.keywords || []).map((k) => String(k).trim()).filter(Boolean))]
      .filter((k) => docs.filter((d) => matchKeyword(d.title, k)).length >= 2);
    const evidence = (t.evidence || []).map(Number).filter((i) => docs[i]);
    if (!name || !keywords.length || evidence.length < 2) { log(`후보 버림(검색어·근거 부족): ${name}`); continue; }
    found.push({ name, keywords, evidence: evidence.slice(0, 5).map((i) => ({ src: docs[i].src, title: docs[i].title, url: docs[i].url })), auto: true });
  }
  const required = cfg.required.map((x) => ({ name: x.name, keywords: x.keywords, evidence: [], auto: false }));
  const all = [...required, ...found].map((p, i) => ({ id: 'p' + String(i + 1).padStart(2, '0'), ...p }));
  log(`정책 후보 ${all.length}개 (필수 ${required.length} + 자동 발견 ${found.length})`);
  return { policies: all, docsCount: docs.length, top: cfg.top };
}
