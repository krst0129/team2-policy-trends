// 관심도 순위: 지표별 순위 + 종합 점수. 계산식은 결과(formula)에 그대로 실어 화면·보고서에 공개한다.
// - 지표 점수 = (값 − 최솟값) ÷ (최댓값 − 최솟값) × 100  (정책들 사이 비교, 모두 같으면 값>0 이면 100)
// - 종합 점수 = 수집된 지표 점수의 평균. 수집 불가(키 없음·오류) 지표는 0점으로 넣지 않고 평균에서 뺀다.

export const INDICATORS = [
  { id: 'yt_views', name: '유튜브 조회수', from: (I) => sumOf(I, 'youtube', 'views') },
  { id: 'yt_likes', name: '유튜브 좋아요 수', from: (I) => sumOf(I, 'youtube', 'likes') },
  { id: 'yt_comments', name: '유튜브 댓글 수', from: (I) => sumOf(I, 'youtube', 'comments') },
  { id: 'yonhap_rank', name: "연합뉴스 '많이 본 뉴스' 등장 횟수", from: (I) => { const x = I.filter((i) => i.source === 'yonhap_rank'); return x.length ? x.reduce((s, i) => s + i.items.length, 0) : null; } },
  { id: 'coverage', name: '보도량(언론사·정책브리핑 기사 수 합)', from: (I) => { const x = I.filter((i) => ['news', 'hellodd', 'koreakr'].includes(i.source) && Number.isFinite(i.count)); return x.length ? x.reduce((s, i) => s + i.count, 0) : null; } },
  { id: 'opinions', name: '입법예고 의견 수(기간 내)', from: (I, R) => { const x = I.filter((i) => ['assembly', 'lawmaking'].includes(i.source)); return x.length ? R.filter((r) => ['assembly', 'lawmaking'].includes(r.source)).reduce((s, r) => s + (r.repeats || 1), 0) : null; } },
  { id: 'naver_trend', name: '네이버 검색어 트렌드', from: () => null }, // 키 발급 후 구현
];

function sumOf(I, source, field) {
  const x = I.filter((i) => i.source === source);
  return x.length ? x.reduce((s, i) => s + (i[field] ?? 0), 0) : null;
}

// collection: collectTrends() 결과. policies: [{ id, name, keywords:[...] }] (없으면 검색어 하나 = 정책 하나)
export function rankPolicies(collection, policies) {
  const pols = policies?.length ? policies : collection.keywords.map((k) => ({ id: k, name: k, keywords: [k] }));
  const rows = pols.map((p) => {
    const I = collection.interest.filter((i) => p.keywords.includes(i.keyword));
    const R = collection.reactions.filter((r) => p.keywords.includes(r.keyword));
    const values = Object.fromEntries(INDICATORS.map((ind) => [ind.id, ind.from(I, R)]));
    const flags = { capped: I.some((i) => i.capped), partial: I.some((i) => i.partial) };
    return { id: p.id, name: p.name, keywords: p.keywords, values, flags };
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
    // 지표별 순위 (값이 같으면 같은 순위)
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
    formula: '지표 점수 = (값 − 정책들 중 최솟값) ÷ (최댓값 − 최솟값) × 100. 종합 점수 = 수집된 지표 점수의 평균. 수집 불가 지표(' + (unavailable.join(', ') || '없음') + ')는 평균에서 뺐다.',
  };
}
