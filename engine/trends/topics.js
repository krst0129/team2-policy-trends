// 주제 분류 (현황 1·2·3의 바탕)
// 1) 제목 핵심어 빈도를 센다  2) Claude Code가 빈도 높은 핵심어와 제목으로 과학기술정책 주제 목록을 만든다
// 3) 제목마다 주제 하나를 붙인다(과학기술정책이 아니면 0). 붙인 근거 핵심어는 제목에 실제로 있어야 남긴다.
import { runClaude, extractJson } from '../claude.js';

const PARTICLE = /(으로서|으로써|에서는|에게서|으로|에서|에게|까지|부터|보다|처럼|만큼|이나|이라|이며|이고|라는|하는|했다|한다|된다|됐다|하고|와의|과의|은|는|이|가|을|를|의|에|와|과|도|만|로|서|며)$/;
const STOP = new Set(['기자', '사진', '종합', '속보', '단독', '오늘', '내일', '올해', '내년', '지난해', '정부', '대한', '관련', '위한', '통해', '대해', '대한민국', '한국', '우리', '이번', '최대', '최초', '개최', '추진', '발표', '참석', '진행', '지원', '강화', '확대', '본격', '나선다', '나서', '위해', '있다', '없다', '같은', '이상', '이하', '포토', '영상', '인터뷰', '칼럼', '사설', '포럼', '현장', '뉴스', '브리핑', '참고자료', '보도자료']);

export function tokens(title) {
  return title.replace(/\[[^\]]*\]|\([^)]*\)/g, ' ').split(/[^0-9A-Za-z가-힣&]+/)
    .map((w) => (w.length > 2 ? w.replace(PARTICLE, '') : w))
    .filter((w) => w.length >= 2 && !STOP.has(w) && !/^\d+$/.test(w));
}

// 핵심어 빈도 (같은 제목 안의 같은 낱말은 한 번)
export function keywordFreq(docs, n = 200) {
  const c = new Map();
  for (const d of docs) for (const w of new Set(tokens(d.title))) c.set(w, (c.get(w) || 0) + 1);
  return [...c.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([word, count]) => ({ word, count }));
}

// 재현 가능한 무작위
function rng(seed) { let s = seed >>> 0 || 1; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32); }
function sample(list, n, seed = 20261205) {
  const a = [...list].sort((x, y) => (x.url < y.url ? -1 : 1)), r = rng(seed);
  for (let i = a.length - 1; i > 0; i--) { const k = Math.floor(r() * (i + 1)); [a[i], a[k]] = [a[k], a[i]]; }
  return a.slice(0, n);
}

export async function buildTopics(docs, { fixed = [], count = 20 } = {}, log = () => {}) {
  const freq = keywordFreq(docs, 200);
  const titles = sample(docs, 500).map((d) => d.title);
  const prompt = `너는 과학기술정책 연구 보조원이다. 아래는 최근 한 달 우리나라 과기정통부·정책브리핑 보도자료와 언론 기사 제목에서 센 **핵심어 빈도**와 제목 표본이다.
이 자료에서 반복해서 다뤄지는 **우리나라 과학기술정책 주제**를 ${count}개 안팎으로 정하라.
- 주제는 정책 영역 단위로 정한다(예: 'AI 인프라·데이터센터', '반도체 산업 지원', '원전·SMR', 'R&D 예산·제도', '우주항공', '통신·주파수 정책', '개인정보·사이버보안'). 개별 사건·기업 실적·해외 소식만 있는 것은 주제로 만들지 마라.
- 주제끼리 겹치지 않게 나눈다. 핵심어 빈도가 높은 영역을 먼저 고려하라.
- 다음 주제는 반드시 포함하라(이름 그대로): ${fixed.map((f) => f.name).join(', ') || '(없음)'}
- keywords: 그 주제 제목에 실제로 자주 쓰이는 핵심어 3~8개.
- desc: 이 주제에 무엇을 넣고 무엇을 빼는지 한 문장.

핵심어 빈도(상위 200, [낱말, 제목 수]):
${JSON.stringify(freq.map((f) => [f.word, f.count]))}

제목 표본(${titles.length}건):
${titles.join('\n')}

출력은 JSON 배열만: [{"name":"...","keywords":["..."],"desc":"..."}]`;
  const r = await runClaude(prompt, { maxTurns: 2, timeoutMs: 10 * 60 * 1000 });
  const raw = extractJson(r.text);
  const topics = [];
  for (const t of Array.isArray(raw) ? raw : []) {
    const name = String(t.name || '').trim().slice(0, 30);
    if (!name || topics.some((x) => x.name === name)) continue;
    const f = fixed.find((x) => x.name === name);
    const keywords = [...new Set([...(t.keywords || []), ...(f?.keywords || [])].map((k) => String(k).trim()).filter(Boolean))].slice(0, 10);
    topics.push({ name, keywords, desc: String(t.desc || '').slice(0, 120), fixed: !!f });
  }
  for (const f of fixed) if (!topics.some((t) => t.name === f.name)) topics.push({ name: f.name, keywords: f.keywords, desc: '', fixed: true });
  const out = topics.map((t, i) => ({ id: i + 1, ...t }));
  log(`주제 목록 ${out.length}개: ${out.map((t) => t.name).join(', ')}`);
  return { topics: out, freq };
}

const BATCH = 150;
function classifyPrompt(topics, items) {
  return `너는 과학기술정책 연구 보조원이다. 기사·보도자료 제목마다 아래 주제 중 **가장 알맞은 하나**를 골라라.
- 우리나라 과학기술정책(정부 정책·법·예산·제도·공공 R&D·규제, 또는 그에 대한 산업·사회 쟁점)과 관계없는 제목은 0. 기업 홍보·실적·주가, 해외 단신, 사건·사고만 다룬 제목은 0.
- k: 그 주제로 고른 근거가 된 제목 속 낱말을 **글자 그대로** 하나. 0이면 빈 문자열.

주제:
${topics.map((t) => `${t.id}. ${t.name} — 핵심어: ${t.keywords.join(', ')}${t.desc ? ' / ' + t.desc : ''}`).join('\n')}

제목(JSON):
${JSON.stringify(items.map((d, i) => ({ i, t: d.title })))}

출력은 JSON 배열만: [{"i":0,"t":3,"k":"..."}]`;
}

// docs 에 topic(번호, 0=해당 없음, null=판정 실패)과 kw(근거 낱말)를 붙여 돌려준다. 같은 제목은 한 번만 묻는다.
export async function classify(docs, topics, log = () => {}, { concurrency = 3 } = {}) {
  const uniq = [...new Map(docs.map((d) => [d.title, d])).values()];
  const result = new Map();
  const ids = new Set(topics.map((t) => t.id));
  const batches = [];
  for (let i = 0; i < uniq.length; i += BATCH) batches.push(uniq.slice(i, i + BATCH));
  let done = 0, failed = 0;
  const work = async (chunk) => {
    let res = null;
    for (let attempt = 1; attempt <= 2 && !Array.isArray(res); attempt++) {
      try { res = extractJson((await runClaude(classifyPrompt(topics, chunk), { maxTurns: 2, timeoutMs: 8 * 60 * 1000 })).text); }
      catch (e) { log(`주제 분류 오류: ${e.message}`); if (/authenticate|login|로그인/i.test(e.message)) throw e; }
    }
    chunk.forEach((d, i) => {
      const a = Array.isArray(res) ? res.find((x) => x.i === i) : null;
      if (!a) { failed++; result.set(d.title, { topic: null, kw: '' }); return; }
      const t = ids.has(Number(a.t)) ? Number(a.t) : 0;
      const kw = t && a.k && d.title.includes(String(a.k)) ? String(a.k) : '';
      result.set(d.title, { topic: t, kw });
    });
    done += chunk.length;
    log(`주제 분류 ${done}/${uniq.length}`);
  };
  for (let i = 0; i < batches.length; i += concurrency) await Promise.all(batches.slice(i, i + concurrency).map(work));
  if (failed) log(`주제 분류 실패 ${failed}건(미분류로 둠)`);
  return docs.map((d) => ({ ...d, ...result.get(d.title) }));
}

// 사람 확인용 표본: 주제가 붙은 제목과 0인 제목을 함께 (고정 시드)
export function classificationSample(docs, topics, n = 30) {
  const name = Object.fromEntries(topics.map((t) => [t.id, t.name]));
  const uniq = [...new Map(docs.filter((d) => d.topic !== null && d.topic !== undefined).map((d) => [d.title, d])).values()];
  return sample(uniq, n, 1205).map((d, i) => ({ idx: i, title: d.title, url: d.url, outlet: d.outlet, ai: d.topic ? name[d.topic] : '해당 없음', human: null }));
}
