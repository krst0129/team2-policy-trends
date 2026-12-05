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
function groupSum(I, sources) {
  const groups = {};
  for (const i of I.filter((x) => sources.includes(x.source))) (groups[i.source + '|' + (i.outlet || '')] ||= []).push(i);
  const vals = Object.values(groups).map(sourceCount).filter((v) => v !== null);
  return vals.length ? vals.reduce((a, b) => a + b, 0) : null;
}

export const INDICATORS = [
  { id: 'yonhap_rank', name: "연합뉴스 '많이 본 뉴스' 등장 횟수", from: (I) => { const x = I.filter((i) => i.source === 'yonhap_rank'); return x.length ? uniqBy(x.flatMap((i) => i.items), (h) => h.date + h.section + h.url).length : null; } },
  { id: 'coverage', name: '언론 보도량(언론사별 기사 수 합)', from: (I) => groupSum(I, ['news', 'hellodd', 'koreakr']) },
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
    return { id: p.id, name: p.name, keywords: p.keywords, auto: p.auto, evidence: p.evidence, values, flags };
  });
  const used = INDICATORS.filter((ind) => rows.some((r) => r.values[ind.id] !== null));
  const unavailable = INDICATORS.filter((ind) => !used.includes(ind)).map((ind) => ind.name);
  for (const ind of used) {
    const vs = rows.map((r) => r.values[ind.id]).filter((v) => v !== null);
    const min = Math.min(...vs), max = Math.max(...vs);
    for (const r of rows) {
      const v = r.values[ind.id];
      (r.scores ||= {})[ind.id] = v === null ? null : max === min ? (v > 0 ? 100 : 0) : Math.round(((v - min) / (max - min)) * 1000) / 10;
    }
    const sorted = [...rows].filter((r) => r.values[ind.id] !== null).sort((a, b) => b.values[ind.id] - a.values[ind.id]);
    sorted.forEach((r, i) => { (r.ranks ||= {})[ind.id] = i > 0 && sorted[i - 1].values[ind.id] === r.values[ind.id] ? sorted[i - 1].ranks[ind.id] : i + 1; });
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
    formula: '정책마다 검색어 중 하나라도 맞는 기사·보도자료·법안을 한 번씩 센다. 지표 점수 = (값 − 후보 정책 중 최솟값) ÷ (최댓값 − 최솟값) × 100. 종합 점수 = 수집된 지표 점수의 평균. 수집 불가 지표(' + (unavailable.join(', ') || '없음') + ')는 평균에서 뺐다.',
  };
}
