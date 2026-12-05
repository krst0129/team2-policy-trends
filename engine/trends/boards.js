// 현황 넷 계산과 시사점.
// 1. 보도 수 TOP10 주제   2. 대중 관심 TOP10 주제   3. 많이 본 기사 TOP10   4. 법령 찬반 TOP10
import { runClaude, extractJson } from '../claude.js';

const rankBy = (rows, key) => {
  const s = [...rows].sort((a, b) => b[key] - a[key] || a.name.localeCompare(b.name));
  s.forEach((r, i) => { r.rank = i > 0 && s[i - 1][key] === r[key] ? s[i - 1].rank : i + 1; });
  return s;
};
const pct = (a, n) => (n ? Math.round((a / n) * 1000) / 10 : 0);

// docs: 분류된 제목(topic, kw, outlet, kind, full)
export function coverageBoard(docs, topics, top = 10) {
  const full = docs.filter((d) => d.full && d.topic);
  const partial = docs.filter((d) => !d.full && d.topic);
  const total = full.length;
  const rows = topics.map((t) => {
    const mine = full.filter((d) => d.topic === t.id);
    const byOutlet = {};
    for (const d of mine) byOutlet[d.outlet] = (byOutlet[d.outlet] || 0) + 1;
    const kw = {};
    for (const d of mine) if (d.kw) kw[d.kw] = (kw[d.kw] || 0) + 1;
    return {
      id: t.id, name: t.name, fixed: t.fixed, count: mine.length, share: pct(mine.length, total),
      gov: mine.filter((d) => d.kind === 'gov').length, press: mine.filter((d) => d.kind === 'press').length,
      byOutlet, keywords: Object.entries(kw).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([w, n]) => ({ w, n })),
      recentPartial: partial.filter((d) => d.topic === t.id).length,
      examples: mine.slice(0, 5).map(({ title, url, outlet, date }) => ({ title, url, outlet, date })),
    };
  });
  const ranked = rankBy(rows, 'count');
  const govRank = rankBy(rows.map((r) => ({ name: r.name, v: r.gov })), 'v');
  const pressRank = rankBy(rows.map((r) => ({ name: r.name, v: r.press })), 'v');
  for (const r of ranked) { r.govRank = govRank.find((x) => x.name === r.name).rank; r.pressRank = pressRank.find((x) => x.name === r.name).rank; }
  return {
    basis: '기간 전체를 받은 출처(과기정통부·정책브리핑 보도자료, 중앙일보, 헬로디디)의 과학기술정책 기사·보도자료 수. 기사마다 주제 하나.',
    totalDocs: total, unclassified: docs.filter((d) => d.full && d.topic === null).length, notPolicy: docs.filter((d) => d.full && d.topic === 0).length,
    govTotal: full.filter((d) => d.kind === 'gov').length, pressTotal: full.filter((d) => d.kind === 'press').length,
    partialNote: '연합뉴스·전자신문·지디넷코리아·머니투데이·동아일보·브릿지경제는 RSS로 수집을 시작한 날 이후만 있어 순위에 넣지 않고 recentPartial(최근 며칠 건수)로만 보여 준다.',
    top: ranked.slice(0, top), all: ranked,
  };
}

// rows: 연합뉴스 순위 목록에 topic 이 붙은 것. 점수 = (목록 길이 + 1 − 순위)
export function popularityBoard(rows, topics, top = 10) {
  const st = rows.filter((r) => r.topic);
  const totalPts = st.reduce((s, r) => s + (r.listSize + 1 - r.rank), 0);
  const res = topics.map((t) => {
    const mine = st.filter((r) => r.topic === t.id);
    const points = mine.reduce((s, r) => s + (r.listSize + 1 - r.rank), 0);
    return { id: t.id, name: t.name, fixed: t.fixed, points, share: pct(points, totalPts), appearances: mine.length,
      articles: new Set(mine.map((r) => r.url)).size, days: new Set(mine.map((r) => r.date)).size,
      bestRank: mine.length ? Math.min(...mine.map((r) => r.rank)) : null };
  });
  const ranked = rankBy(res, 'points');
  return {
    basis: "연합뉴스 '날짜별 많이 본 뉴스'(종합·경제·사회)에 오른 과학기술정책 기사. 오를 때마다 (목록 길이 + 1 − 순위)점을 더한다. 조회수 자체가 아니라 조회수 순위에 오른 기록이다.",
    rankedRows: rows.length, stRows: st.length, top: ranked.slice(0, top), all: ranked,
  };
}

export function topArticles(rows, topics, top = 10) {
  const name = Object.fromEntries(topics.map((t) => [t.id, t.name]));
  const by = new Map();
  for (const r of rows.filter((x) => x.topic)) {
    const a = by.get(r.url) || { title: r.title, url: r.url, topic: name[r.topic], points: 0, days: new Set(), sections: new Set(), bestRank: 99, first: r.date };
    a.points += r.listSize + 1 - r.rank; a.days.add(r.date); a.sections.add(r.sectionName); a.bestRank = Math.min(a.bestRank, r.rank);
    if (r.date < a.first) a.first = r.date;
    by.set(r.url, a);
  }
  const list = [...by.values()].map((a) => ({ ...a, days: a.days.size, sections: [...a.sections] }))
    .sort((a, b) => b.points - a.points || a.bestRank - b.bestRank);
  list.forEach((a, i) => { a.rank = i + 1; });
  return { basis: '과학기술정책 기사만, 많이 본 뉴스 순위 점수 합. 오른 날 수·최고 순위를 함께 표시.', top: list.slice(0, top), total: list.length };
}

// laws: scienceLaws().top 에 sentiment(summarize 결과)를 붙인 것
export function lawBoard(all, topLaws) {
  return {
    basis: '최근 6개월 입법예고된 과학기술 관련 법령(국회 과방위 소관 법안, 과기정통부·우주항공청·원안위 정부 입법예고)의 의견 수 순위. 찬반은 의견 글을 고르게 뽑아 AI가 판정.',
    totalLaws: all.length, totalOpinions: all.reduce((s, b) => s + b.opinionCount, 0),
    top: topLaws.map((b, i) => ({ rank: i + 1, title: b.title, source: b.source === 'assembly' ? '국회입법예고' : '국민참여입법센터', org: b.committee || b.ministry, url: b.url,
      status: b.status, period: b.period, summary: b.summary || '', points: b.points || [], excerpt: (b.content || '').slice(0, 300), opinionCount: b.opinionCount, views: b.views ?? null, pagesRead: b.pagesRead, lastPage: b.lastPage, read: b.opinions?.length || 0, sentiment: b.sentiment || null })),
  };
}

// 두 순위의 차이 (주제별)
export function gaps(cov, pop) {
  return cov.all.map((c) => {
    const p = pop.all.find((x) => x.name === c.name);
    return { name: c.name, coverageRank: c.rank, popularityRank: p?.rank ?? null, coverageShare: c.share, popularityShare: p?.share ?? 0,
      shareGap: Math.round(((p?.share ?? 0) - c.share) * 10) / 10, gov: c.gov, press: c.press, govRank: c.govRank, pressRank: c.pressRank, points: p?.points ?? 0, count: c.count };
  }).sort((a, b) => b.shareGap - a.shareGap);
}

// 시사점 문장 속 숫자가 모두 facts 에 있는지 검사 (1,767 같은 쉼표·%p 차이는 같은 숫자로 본다. 10 이하 정수는 순위·개수 표현이라 넘어간다)
export function checkInsight(x, facts) {
  const numsOf = (s) => (s.replace(/(d),(?=d{3})/g, '$1').match(/d+(.d+)?/g) || []).map(Number);
  const known = new Set(numsOf(JSON.stringify(facts)));
  const bad = numsOf(x.title + ' ' + x.text).filter((n) => !known.has(n) && !(n <= 10 && Number.isInteger(n)));
  return { title: x.title, text: x.text, check: bad.length ? `자료에 없는 숫자: ${[...new Set(bad)].join(', ')} — 사람 확인 필요` : 'ok' };
}

// 시사점: Claude가 숫자로 문장을 쓰고, 문장 속 숫자가 모두 facts 에 있어야 남긴다(없는 숫자를 만들지 않게).
export async function insights(facts, log = () => {}) {
  const prompt = `너는 과학기술정책 연구자다. 아래 숫자만 근거로 '정부·언론의 보도'와 '대중의 관심', '법령 찬반'을 비교한 시사점을 5~7개 써라.
- 예: "정부·언론 보도는 A 주제가 가장 많았지만(보도 비중 x%), 대중이 많이 본 기사는 B 주제(관심 비중 y%)였다. 정부와 대중 사이 관심의 차이를 보여 준다."
- 문장마다 근거 숫자를 넣고, 아래 자료에 없는 숫자·사실은 쓰지 마라. 추측은 '~일 수 있다'로 표시하라.
- 정부(보도자료)와 언론의 차이, 보도는 적은데 관심이 큰 주제(조기 경보), 법령 찬반 쟁점도 다뤄라.
- 마지막 한 개는 이 자료의 한계(조회수 대신 순위 기록, 연합뉴스 독자, 의견 제출자 대표성)를 쓴다.

자료(JSON):
${JSON.stringify(facts)}

출력은 JSON 배열만: [{"title":"한 줄 제목","text":"2~3문장"}]`;
  try {
    const r = await runClaude(prompt, { maxTurns: 2, timeoutMs: 8 * 60 * 1000 });
    const raw = extractJson(r.text);
    const nums = new Set((JSON.stringify(facts).match(/\d+(\.\d+)?/g) || []));
    const out = [];
    for (const x of Array.isArray(raw) ? raw : []) {
      const text = String(x.text || ''), title = String(x.title || '');
      const bad = ((title + ' ' + text).match(/\d+(\.\d+)?/g) || []).filter((n) => !nums.has(n) && !(Number(n) <= 10 && Number.isInteger(+n)));
      out.push({ title, text, check: bad.length ? `자료에 없는 숫자: ${[...new Set(bad)].join(', ')} — 사람 확인 필요` : 'ok' });
    }
    return out;
  } catch (e) { log(`시사점 작성 실패: ${e.message}`); return []; }
}

// 법령안 핵심 내용 요약: 법안 원문의 '제안이유 및 주요내용'만 근거로 1~2문장. 원문이 없으면 요약하지 않는다.
export async function summarizeBills(bills, log = () => {}) {
  const items = bills.map((b, i) => ({ i, title: b.title, text: b.content || '' })).filter((x) => x.text);
  if (!items.length) return {};
  const prompt = `너는 법률 문서를 쉽게 풀어 쓰는 연구 보조원이다. 아래 법령안마다 원문(제안이유 및 주요내용)만 근거로 정리하라.
- summary: 이 법령안이 **무엇을 어떻게 바꾸는지** 1~2문장(80자 안팎). 일반 시민이 찬반을 판단할 수 있게 구체적으로(누구에게 무슨 의무·권한·제한이 생기는지).
- points: 핵심 조항 2~3개, 각 30자 이내 명사구.
- 원문에 없는 내용·평가·추측은 쓰지 마라.

법령안(JSON):
${JSON.stringify(items)}

출력은 JSON 배열만: [{"i":0,"summary":"...","points":["..."]}]`;
  try {
    const raw = extractJson((await runClaude(prompt, { maxTurns: 2, timeoutMs: 8 * 60 * 1000 })).text);
    const out = {};
    for (const x of Array.isArray(raw) ? raw : []) if (bills[x.i]) out[bills[x.i].id] = { summary: String(x.summary || '').slice(0, 200), points: (x.points || []).map((p) => String(p).slice(0, 40)).slice(0, 3) };
    log(`법령안 핵심 내용 요약 ${Object.keys(out).length}건`);
    return out;
  } catch (e) { log(`법령안 요약 실패: ${e.message}`); return {}; }
}
