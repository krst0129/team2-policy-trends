// 관심도 순위: 지표별 순위 + 종합 점수. 계산식은 결과(formula)에 그대로 실어 화면·보고서에 공개한다.
// - 정책 하나에 검색어가 여럿이면 '하나라도 맞으면' 그 정책으로 센다. 같은 기사·법안은 한 번만 센다.
// - 지표 점수 = (값 − 최솟값) ÷ (최댓값 − 최솟값) × 100  (후보 정책들 사이 비교, 모두 같으면 값>0 이면 100)
// - 종합 점수 = 수집된 지표 점수의 평균. 수집 불가(키 없음·오류) 지표는 0점으로 넣지 않고 평균에서 뺀다.
// 유튜브 지표(조회수·좋아요·댓글)는 분석 대상에서 뺐다(2026-12-05).

const uniqBy = (arr, key) => [...new Map(arr.map((x) => [key(x), x])).values()];

// 같은 출처(·언론사) 안에서: 목록이 전부 있으면 링크 합집합, 총수만 있으면(검색 결과 수 등) 검색어 중 최댓값
function sourceCount(list) {
  const full = list.every((i) => Number.isFinite(i.count) && (i.items || []).length >= i.count);
  if (full) return uniqBy(list.flatMap((i) => i.items || []), (x) => x.url).length;
  const vals = list.map((i) => i.count).filter(Number.isFinite);
  return vals.length ? Math.max(...vals) : null;
}
function groupCounts(I, sources) {
  const groups = {};
  for (const i of I.filter((x) => sources.includes(x.source))) (groups[i.outlet || SRC_NAME[i.source] || i.source] ||= []).push(i);
  return Object.fromEntries(Object.entries(groups).map(([k, list]) => [k, sourceCount(list)]).filter(([, v]) => v !== null));
}
function groupSum(I, sources) {
  const vals = Object.values(groupCounts(I, sources));
  return vals.length ? vals.reduce((a, b) => a + b, 0) : null;
}
const SRC_NAME = { hellodd: '헬로디디', koreakr: '정책브리핑', msit: '과기정통부' };
const NEWS = ['news', 'hellodd', 'koreakr'];

export const INDICATORS = [
  { id: 'yonhap_rank', name: "연합뉴스 '많이 본 뉴스' 등장 횟수", from: (I) => { const x = I.filter((i) => i.source === 'yonhap_rank'); return x.length ? uniqBy(x.flatMap((i) => i.items), (h) => h.date + h.section + h.url).length : null; } },
  // 보도량: 언론사마다 셈 방식이 달라(한국경제는 본문 포함 검색 결과 수, 나머지는 제목 일치) 그냥 더하면 한 곳이 점수를 정한다.
  // 값은 합으로 보여 주되, 점수는 언론사별로 0~100을 매긴 뒤 평균한다(채림 리뷰 #16-2).
  { id: 'coverage', name: '언론 보도량(언론사별 점수 평균)', perOutlet: true, from: (I) => groupSum(I, NEWS) },
  { id: 'msit', name: '과기정통부 보도자료 수', from: (I) => groupSum(I, ['msit']) },
  { id: 'opinions', name: '진행 중 입법예고의 국민 의견 수', from: (I) => {
    const x = I.filter((i) => ['assembly', 'lawmaking'].includes(i.source));
    if (!x.length) return null;
    return uniqBy(x.flatMap((i) => i.items || []), (b) => b.url).filter((b) => b.status === '진행 중').reduce((s, b) => s + (b.opinionCount ?? 0), 0);
  } },
  { id: 'naver_trend', name: '네이버 검색어 트렌드', from: () => null }, // API 키 없음
];

// collection: collectTrends() 결과. policies: [{ id, name, keywords:[...] }] (없으면 검색어 하나 = 정책 하나)
export function rankPolicies(collection, policies) {
  const pols = policies?.length ? policies : collection.keywords.map((k) => ({ id: k, name: k, keywords: [k] }));
  const rows = pols.map((p) => {
    const I = collection.interest.filter((i) => p.keywords.includes(i.keyword));
    const values = Object.fromEntries(INDICATORS.map((ind) => [ind.id, ind.from(I)]));
    const flags = { capped: I.some((i) => i.capped), partial: I.some((i) => i.partial) };
    return { id: p.id, name: p.name, keywords: p.keywords, auto: p.auto, evidence: p.evidence, values, coverageByOutlet: groupCounts(I, NEWS), flags };
  });
  const used = INDICATORS.filter((ind) => rows.some((r) => r.values[ind.id] !== null));
  const unavailable = INDICATORS.filter((ind) => !used.includes(ind)).map((ind) => ind.name);
  const norm = (v, vs) => { const min = Math.min(...vs), max = Math.max(...vs); return max === min ? (v > 0 ? 100 : 0) : ((v - min) / (max - min)) * 100; };
  const outlets = [...new Set(rows.flatMap((r) => Object.keys(r.coverageByOutlet)))];
  for (const ind of used) {
    const vs = rows.map((r) => r.values[ind.id]).filter((v) => v !== null);
    for (const r of rows) {
      const v = r.values[ind.id];
      let sc = v === null ? null : norm(v, vs);
      if (ind.perOutlet && v !== null) { // 언론사별 점수의 평균
        const per = outlets.map((o) => { const ov = rows.map((x) => x.coverageByOutlet[o]).filter((x) => x !== undefined); const mine = r.coverageByOutlet[o]; return mine === undefined || !ov.length ? null : norm(mine, ov); }).filter((x) => x !== null);
        sc = per.length ? per.reduce((a, b) => a + b, 0) / per.length : null;
      }
      (r.scores ||= {})[ind.id] = sc === null ? null : Math.round(sc * 10) / 10;
    }
    // 지표별 순위는 점수 기준(보도량은 언론사별 평균 점수, 나머지는 값과 같은 순서)
    const sorted = [...rows].filter((r) => r.scores[ind.id] !== null).sort((a, b) => b.scores[ind.id] - a.scores[ind.id]);
    sorted.forEach((r, i) => { (r.ranks ||= {})[ind.id] = i > 0 && sorted[i - 1].scores[ind.id] === r.scores[ind.id] ? sorted[i - 1].ranks[ind.id] : i + 1; });
  }
  for (const r of rows) {
    const s = used.map((ind) => r.scores?.[ind.id]).filter((v) => v !== null && v !== undefined);
    r.composite = s.length ? Math.round((s.reduce((a, b) => a + b, 0) / s.length) * 10) / 10 : null;
    r.basis = used.filter((ind) => r.scores?.[ind.id] != null).map((ind) => ind.name);
  }
  rows.sort((a, b) => (b.composite ?? -1) - (a.composite ?? -1));
  rows.forEach((r, i) => { r.rank = i + 1; });
  return {
    policies: rows,
    indicators: used.map(({ id, name }) => ({ id, name })),
    unavailable,
    formula: '정책마다 검색어 중 하나라도 맞는 기사·보도자료·법안을 한 번씩 센다. 지표 점수 = (값 − 후보 정책 중 최솟값) ÷ (최댓값 − 최솟값) × 100. 보도량은 언론사마다 셈 방식이 달라 언론사별로 이 점수를 낸 뒤 평균한다. 종합 점수 = 수집된 지표 점수의 평균. 수집 불가 지표(' + (unavailable.join(', ') || '없음') + ')는 평균에서 뺐다.',
  };
}
