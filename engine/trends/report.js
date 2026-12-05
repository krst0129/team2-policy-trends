// 현황 보고서 HTML (대시보드 다운로드·PDF·hwpx 공용). 그림은 SVG를 그대로 넣는다.
const esc = (s = '') => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// 보도 수 순위 ↔ 대중 관심 순위를 잇는 그림
// 공동 순위(예: 6위 두 개)도 줄을 따로 쓰도록 순위 값이 아니라 정렬 순서로 자리를 잡는다. 긴 이름은 줄이고 전체 이름은 마우스를 올리면 보인다.
export const SLOPE_COLORS = { up: '#ec4647', down: '#257de0', same: '#9c9c9c', ink: '#191919', muted: '#666666' };
export function slopeSvg(gaps, n = 10) {
  const C = SLOPE_COLORS;
  const L = [...gaps].filter((g) => g.coverageRank <= n).sort((a, b) => a.coverageRank - b.coverageRank || b.count - a.count || a.name.localeCompare(b.name));
  const R = [...gaps].filter((g) => g.popularityRank && g.popularityRank <= n).sort((a, b) => a.popularityRank - b.popularityRank || b.points - a.points || a.name.localeCompare(b.name));
  const li = new Map(L.map((g, i) => [g.name, i])), ri = new Map(R.map((g, i) => [g.name, i]));
  const W = 760, rowH = 28, top = 52, H = top + Math.max(L.length, R.length, 1) * rowH + 34;
  const y = (i) => top + i * rowH;
  const xL = 318, xR = 442;
  const short = (s, k = 14) => (s.length > k ? s.slice(0, k - 1) + '…' : s);
  let s = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="Malgun Gothic, sans-serif" font-size="12" role="img" aria-label="보도 수 순위와 대중 관심 순위 비교">`;
  s += `<text x="${xL}" y="22" text-anchor="end" font-weight="bold" fill="${C.ink}">보도 수 순위 (정부·언론)</text><text x="${xR}" y="22" font-weight="bold" fill="${C.ink}">대중 관심 순위 (많이 본 뉴스)</text>`;
  s += `<line x1="${xL}" y1="34" x2="${xL}" y2="${H - 30}" stroke="#e5e5e5"/><line x1="${xR}" y1="34" x2="${xR}" y2="${H - 30}" stroke="#e5e5e5"/>`;
  const names = [...new Set([...L, ...R].map((g) => g.name))];
  // 선을 먼저, 글자와 점을 나중에 그려 글자가 선에 가리지 않게 한다
  let lines = '', marks = '';
  for (const name of names) {
    const g = gaps.find((x) => x.name === name);
    const a = li.get(name), b = ri.get(name);
    const color = a === undefined ? C.up : b === undefined ? C.down : g.popularityRank < g.coverageRank ? C.up : g.popularityRank > g.coverageRank ? C.down : C.same;
    const tip = `<title>${esc(name)} — 보도 ${g.coverageRank}위 ${g.count}건(${g.coverageShare}%) · 관심 ${g.popularityRank ?? '-'}위 ${g.points}점(${g.popularityShare}%)</title>`;
    if (a !== undefined && b !== undefined) lines += `<g>${tip}<line x1="${xL}" y1="${y(a)}" x2="${xR}" y2="${y(b)}" stroke="${color}" stroke-width="2" stroke-linecap="round"/></g>`;
    else if (a !== undefined) lines += `<g>${tip}<line x1="${xL}" y1="${y(a)}" x2="${xL + 36}" y2="${y(a)}" stroke="${color}" stroke-width="2" stroke-dasharray="4 3"/></g>`;
    else lines += `<g>${tip}<line x1="${xR - 36}" y1="${y(b)}" x2="${xR}" y2="${y(b)}" stroke="${color}" stroke-width="2" stroke-dasharray="4 3"/></g>`;
    if (a !== undefined) marks += `<g>${tip}<circle cx="${xL}" cy="${y(a)}" r="5" fill="${color}" stroke="#fff" stroke-width="2"/><text x="${xL - 12}" y="${y(a) + 4}" text-anchor="end" fill="${C.ink}"><tspan fill="${C.muted}">${g.coverageRank}위</tspan> ${esc(short(name))} <tspan fill="${C.muted}">${g.count}건</tspan></text></g>`;
    if (b !== undefined) marks += `<g>${tip}<circle cx="${xR}" cy="${y(b)}" r="5" fill="${color}" stroke="#fff" stroke-width="2"/><text x="${xR + 12}" y="${y(b) + 4}" fill="${C.ink}"><tspan fill="${C.muted}">${g.popularityRank}위</tspan> ${esc(short(name))} <tspan fill="${C.muted}">${g.points}점</tspan></text></g>`;
  }
  const ly = H - 12;
  s += lines + marks;
  s += `<g font-size="11" fill="${C.muted}"><line x1="120" y1="${ly - 4}" x2="142" y2="${ly - 4}" stroke="${C.up}" stroke-width="2"/><text x="147" y="${ly}">보도보다 관심이 높음</text>`
    + `<line x1="295" y1="${ly - 4}" x2="317" y2="${ly - 4}" stroke="${C.down}" stroke-width="2"/><text x="322" y="${ly}">보도보다 관심이 낮음</text>`
    + `<line x1="470" y1="${ly - 4}" x2="492" y2="${ly - 4}" stroke="${C.same}" stroke-width="2"/><text x="497" y="${ly}">순위 같음</text>`
    + `<line x1="575" y1="${ly - 4}" x2="597" y2="${ly - 4}" stroke="${C.muted}" stroke-width="2" stroke-dasharray="4 3"/><text x="602" y="${ly}">다른 쪽 TOP${n} 밖</text></g>`;
  return s + '</svg>';
}

function stanceBar(s) {
  if (!s) return '<span class="muted">판정 없음</span>';
  const n = s.judgedN || 0;
  if (!n) return '<span class="muted">찬반을 판단할 의견 없음</span>';
  return `<div class="bar"><span class="pos" style="width:${s.posPct}%"></span><span class="neg" style="width:${s.negPct}%"></span></div>
  찬성 ${s.posPct}% · 반대 ${s.negPct}% <span class="muted">(제출 건수 기준)</span><br><span class="muted">서로 다른 글 기준: 찬성 ${s.uPosPct}% · 반대 ${s.uNegPct}%</span>`;
}
const sumSent = (sent) => {
  if (!sent) return null;
  const all = Object.values(sent);
  const t = { pos: 0, neg: 0, uPos: 0, uNeg: 0, reasons: [] };
  for (const s of all) { t.pos += s.pos; t.neg += s.neg; t.uPos += s.uPos; t.uNeg += s.uNeg; t.reasons.push(...s.reasons); }
  const n = t.pos + t.neg, u = t.uPos + t.uNeg, p = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : null);
  return { judgedN: n, judgedTexts: u, posPct: p(t.pos, n), negPct: p(t.neg, n), uPosPct: p(t.uPos, u), uNegPct: p(t.uNeg, u), reasons: t.reasons.sort((a, b) => b.count - a.count) };
};
export { sumSent };

export function reportHtml(R) {
  const { coverage: C, popularity: P, articles: A, laws: Lw, gaps: G } = R.boards;
  const pageBreak = '<p class="pb">@@PB@@</p>';
  const tr = (cells) => `<tr>${cells.map((c) => `<td>${c}</td>`).join('')}</tr>`;
  const th = (cells) => `<tr>${cells.map((c) => `<th>${c}</th>`).join('')}</tr>`;
  const fixedRows = C.all.filter((r) => r.fixed && r.rank > 10);
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>과학기술정책 민심 레이더 — 대중 동향 보고서</title><style>
body{font-family:'Malgun Gothic',sans-serif;max-width:860px;margin:24px auto;color:#222;line-height:1.6;font-size:14px}
h1{font-size:24px;border-bottom:3px solid #2c3e50;padding-bottom:6px}h2{font-size:18px;margin-top:28px;border-left:5px solid #2c6fbb;padding-left:8px}
table{border-collapse:collapse;width:100%;margin:8px 0}th,td{border:1px solid #bbb;padding:4px 6px;vertical-align:top}th{background:#eef2f7}
.muted{color:#777;font-size:12px}.bar{display:flex;width:200px;height:10px;background:#eee}.pos{background:#2c6fbb}.neg{background:#c0392b}
.box{background:#f6f8fb;border:1px solid #d5dde8;padding:10px 14px}.pb{font-size:1px;color:#fff;margin:0}@media print{.pb{page-break-after:always}}
a{color:#2c6fbb}
</style></head><body>
<h1>과학기술정책 민심 레이더</h1><p style="margin-top:-8px;color:#555">과학기술정책 대중 동향 보고서 — 정부·언론이 알린 것과 대중이 본 것</p>
<p>보도·관심 조사기간: <b>${R.start} ~ ${R.end}</b> · 법령 찬반 조사기간: <b>${R.lawStart} ~ ${R.end}</b><br>
<span class="muted">수집: ${esc(new Date(R.collectedAt).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', dateStyle: 'short', timeStyle: 'short' }))} · 과학기술 관련 제목 ${C.totalDocs.toLocaleString()}건(기간 전체 출처) · 많이 본 뉴스 순위 기사 ${P.rankedRows.toLocaleString()}건 · 법령 ${Lw.totalLaws}건</span></p>

<h2>1. 요약 — 시사점</h2>
<div class="box">${(R.insights || []).map((x) => `<p><b>${esc(x.title)}</b><br>${esc(x.text)}${x.check !== 'ok' ? `<br><span class="muted">※ ${esc(x.check)}</span>` : ''}</p>`).join('') || '<p class="muted">시사점 없음</p>'}</div>

<h2>2. 보도 수 vs 대중 관심</h2>
${slopeSvg(G)}
<table>${th(['주제', '보도 순위', '보도 비중', '관심 순위', '관심 비중', '차이(관심−보도, %p)'])}
${G.filter((g) => g.coverageRank <= 10 || (g.popularityRank && g.popularityRank <= 10)).map((g) => tr([esc(g.name), g.coverageRank, g.coverageShare + '%', g.popularityRank ?? '-', g.popularityShare + '%', (g.shareGap > 0 ? '+' : '') + g.shareGap])).join('')}</table>
${pageBreak}
<h2>3. 보도 수 TOP10 과학기술정책 주제</h2>
<p class="muted">${esc(C.basis)} 전체 ${C.totalDocs}건 (정부 ${C.govTotal} · 언론 ${C.pressTotal}), 과학기술정책 아님 ${C.notPolicy}건 제외.</p>
<table>${th(['순위', '주제', '건수', '비중', '정부(순위)', '언론(순위)', '주요 핵심어'])}
${C.top.map((r) => tr([r.rank, esc(r.name), r.count, r.share + '%', `${r.gov} (${r.govRank})`, `${r.press} (${r.pressRank})`, esc(r.keywords.map((k) => k.w).join(', '))])).join('')}</table>
${fixedRows.length ? `<p class="muted">고정 관심 주제(TOP10 밖): ${fixedRows.map((r) => `${esc(r.name)} ${r.rank}위 ${r.count}건`).join(' · ')}</p>` : ''}
<p class="muted">${esc(C.partialNote)}</p>

<h2>4. 대중 관심 TOP10 과학기술정책 주제</h2>
<p class="muted">${esc(P.basis)} 순위 기사 ${P.rankedRows}건 중 과학기술정책 기사 ${P.stRows}건.</p>
<table>${th(['순위', '주제', '관심 점수', '비중', '오른 횟수', '기사 수', '오른 날 수', '최고 순위'])}
${P.top.map((r) => tr([r.rank, esc(r.name), r.points, r.share + '%', r.appearances, r.articles, r.days, r.bestRank ?? '-'])).join('')}</table>
${pageBreak}
<h2>5. 많이 본 과학기술정책 기사 TOP10</h2>
<p class="muted">${esc(A.basis)}</p>
<table>${th(['순위', '기사', '주제', '점수', '오른 날 수', '최고 순위', '분야'])}
${A.top.map((a) => tr([a.rank, `<a href="${esc(a.url)}">${esc(a.title)}</a>`, esc(a.topic), a.points, a.days, a.bestRank, esc(a.sections.join('·'))])).join('')}</table>

<h2>6. 과학기술 법령 찬반 TOP10 (의견 수 기준)</h2>
<p class="muted">${esc(Lw.basis)} 대상 법령 ${Lw.totalLaws}건, 의견 ${Lw.totalOpinions.toLocaleString()}건. '의견 수'는 제출 건수이며 한 사람이 여러 번 낼 수 있다.</p>
<table>${th(['순위', '법령', '의견 수', '찬반', '주요 이유'])}
${Lw.top.map((b) => { const s = sumSent(b.sentiment); return tr([b.rank, `<a href="${esc(b.url)}">${esc(b.title)}</a>${b.summary ? `<br><b>핵심 내용</b> ${esc(b.summary)}` : ''}<br><span class="muted">${esc(b.source)} · ${esc(b.org || '')} · ${b.status}${b.period ? ` · ${b.period.from}~${b.period.to}` : ''}</span>`, b.opinionCount.toLocaleString(), stanceBar(s), s ? s.reasons.slice(0, 3).map((r) => `${r.label === '긍정' ? '찬성' : '반대'}: ${esc(r.reason)}${r.quotes[0] ? `<br><span class="muted">“${esc(r.quotes[0].text)}”</span>` : ''}`).join('<br>') : '']); }).join('')}</table>
${pageBreak}
<h2>7. 방법과 한계</h2>
<ul>
<li>주제 분류: 제목 핵심어 빈도 → Claude Code가 주제 목록 작성 → 제목마다 주제 하나(근거 낱말 기록). 주제 분류 표본 ${R.review?.classification ?? 30}건을 사람이 확인한다.</li>
<li>대중 관심은 <b>조회수 자체가 아니다</b>. 과기정통부·정책브리핑·언론사는 조회수를 공개하지 않아, 연합뉴스 '많이 본 뉴스' 순위에 오른 기록을 썼다. 연합뉴스 독자는 전체 국민을 대표하지 않는다.</li>
${R.excludedTopics?.topics?.length ? `<li><b>분석에서 뺀 주제</b>: ${esc(R.excludedTopics.topics.join(', '))}. ${esc(R.excludedTopics.reason)} 보도 ${R.excludedTopics.docs}건, 많이 본 뉴스 순위 기사 ${R.excludedTopics.rankedRows}건이 이 주제였고 모든 순위·비중·시사점에서 뺐다.</li>` : ''}
<li>RSS로만 받는 언론사는 수집을 시작한 날 이후만 있어 보도 수 순위에서 뺐다. 한국경제는 기사 목록을 받지 못해 뺐다. 쓰지 않은 출처와 이유: ${esc((R.excluded || []).join(', '))}</li>
<li>법령 찬반: 입법예고 의견에는 찬반 칸이 없어 의견 글을 AI가 판정했다. 의견이 많은 법령은 쪽을 고르게 뽑아 읽었다. 같은 문구를 여러 번 낸 영향은 '서로 다른 글 기준'으로 따로 보였다. 판정 표본 30건을 사람이 다시 판정한다(30건 일치율 80%의 95% 신뢰구간 약 63~91%).</li>
<li>모든 기사·보도자료·법령은 실제로 받은 목록에 있는 것이며 링크를 달았다.</li>
</ul>
<h3>출처별 수집 범위</h3>
<table>${th(['출처', '구분', '수집 범위', '전체 제목', '과학기술 관련'])}
${(R.sources || []).map((s) => tr([esc(s.outlet), s.kind === 'gov' ? '정부' : '언론', s.error ? '수집 오류' : s.full ? '기간 전체' : `일부(${s.since}부터)`, s.total ?? '-', s.st ?? '-'])).join('')}</table>
</body></html>`;
}
