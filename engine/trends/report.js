// 현황 보고서 HTML (대시보드 다운로드·PDF·hwpx 공용). 그림은 SVG를 그대로 넣는다.
const esc = (s = '') => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// 보도 수 순위 ↔ 대중 관심 순위를 잇는 그림
export function slopeSvg(gaps, n = 10) {
  const L = [...gaps].filter((g) => g.coverageRank <= n).sort((a, b) => a.coverageRank - b.coverageRank);
  const R = [...gaps].filter((g) => g.popularityRank && g.popularityRank <= n).sort((a, b) => a.popularityRank - b.popularityRank);
  const names = [...new Set([...L, ...R].map((g) => g.name))];
  const W = 680, rowH = 30, H = 60 + Math.max(L.length, R.length, 1) * rowH;
  const y = (rank) => 50 + (rank - 1) * rowH;
  let s = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="Malgun Gothic, sans-serif" font-size="12">`;
  s += `<text x="150" y="22" text-anchor="middle" font-weight="bold">보도 수 순위 (정부·언론)</text><text x="530" y="22" text-anchor="middle" font-weight="bold">대중 관심 순위 (많이 본 뉴스)</text>`;
  for (const name of names) {
    const g = gaps.find((x) => x.name === name);
    const inL = g.coverageRank <= n, inR = g.popularityRank && g.popularityRank <= n;
    const color = !inL ? '#c0392b' : !inR ? '#7f8c8d' : g.popularityRank < g.coverageRank ? '#c0392b' : g.popularityRank > g.coverageRank ? '#2c6fbb' : '#555';
    if (inL) s += `<text x="270" y="${y(g.coverageRank) + 4}" text-anchor="end" fill="${color}">${g.coverageRank}. ${esc(name)} (${g.count})</text>`;
    if (inR) s += `<text x="410" y="${y(g.popularityRank) + 4}" fill="${color}">${g.popularityRank}. ${esc(name)} (${g.points}점)</text>`;
    if (inL && inR) s += `<line x1="278" y1="${y(g.coverageRank)}" x2="402" y2="${y(g.popularityRank)}" stroke="${color}" stroke-width="2"/>`;
    else if (inL) s += `<line x1="278" y1="${y(g.coverageRank)}" x2="300" y2="${y(g.coverageRank)}" stroke="${color}" stroke-dasharray="3 3"/>`;
    else s += `<line x1="380" y1="${y(g.popularityRank)}" x2="402" y2="${y(g.popularityRank)}" stroke="${color}" stroke-dasharray="3 3"/>`;
  }
  return s + '</svg>';
}

function stanceBar(s) {
  if (!s) return '<span class="muted">판정 없음</span>';
  const n = s.judgedN || 0;
  if (!n) return '<span class="muted">찬반을 판단할 의견 없음</span>';
  return `<div class="bar"><span class="pos" style="width:${s.posPct}%"></span><span class="neg" style="width:${s.negPct}%"></span></div>
  찬성 ${s.posPct}% · 반대 ${s.negPct}% <span class="muted">(제출 건수 기준 ${n}건)</span><br><span class="muted">서로 다른 글 기준: 찬성 ${s.uPosPct}% · 반대 ${s.uNegPct}% (${s.judgedTexts}건)</span>`;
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
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>과학기술정책 대중 동향 보고서</title><style>
body{font-family:'Malgun Gothic',sans-serif;max-width:860px;margin:24px auto;color:#222;line-height:1.6;font-size:14px}
h1{font-size:24px;border-bottom:3px solid #2c3e50;padding-bottom:6px}h2{font-size:18px;margin-top:28px;border-left:5px solid #2c6fbb;padding-left:8px}
table{border-collapse:collapse;width:100%;margin:8px 0}th,td{border:1px solid #bbb;padding:4px 6px;vertical-align:top}th{background:#eef2f7}
.muted{color:#777;font-size:12px}.bar{display:flex;width:200px;height:10px;background:#eee}.pos{background:#2c6fbb}.neg{background:#c0392b}
.box{background:#f6f8fb;border:1px solid #d5dde8;padding:10px 14px}.pb{font-size:1px;color:#fff;margin:0}@media print{.pb{page-break-after:always}}
a{color:#2c6fbb}
</style></head><body>
<h1>과학기술정책 대중 동향 보고서</h1>
<p>보도·관심 조사기간: <b>${R.start} ~ ${R.end}</b> · 법령 찬반 조사기간: <b>${R.lawStart} ~ ${R.end}</b><br>
<span class="muted">수집: ${esc(new Date(R.collectedAt).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', dateStyle: 'short', timeStyle: 'short' }))} · 과학기술 관련 제목 ${C.totalDocs.toLocaleString()}건(기간 전체 출처) · 많이 본 뉴스 순위 기사 ${P.rankedRows.toLocaleString()}건 · 법령 ${Lw.totalLaws}건</span></p>

<h2>1. 요약 — 시사점</h2>
<div class="box">${(R.insights || []).map((x) => `<p><b>${esc(x.title)}</b><br>${esc(x.text)}${x.check !== 'ok' ? `<br><span class="muted">※ ${esc(x.check)}</span>` : ''}</p>`).join('') || '<p class="muted">시사점 없음</p>'}</div>

<h2>2. 보도 수 vs 대중 관심</h2>
${slopeSvg(G)}
<p class="muted">빨간색: 보도 순위보다 관심 순위가 높은 주제 · 파란색: 관심 순위가 더 낮은 주제 · 점선: 한쪽 TOP10에만 있는 주제</p>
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
${Lw.top.map((b) => { const s = sumSent(b.sentiment); return tr([b.rank, `<a href="${esc(b.url)}">${esc(b.title)}</a><br><span class="muted">${esc(b.source)} · ${esc(b.org || '')} · ${b.status}${b.period ? ` · ${b.period.from}~${b.period.to}` : ''}</span>`, b.opinionCount.toLocaleString() + `<br><span class="muted">${b.read}건 읽음(${b.pagesRead}/${b.lastPage}쪽)</span>`, stanceBar(s), s ? s.reasons.slice(0, 3).map((r) => `${r.label === '긍정' ? '찬성' : '반대'}: ${esc(r.reason)} (${r.count})${r.quotes[0] ? `<br><span class="muted">“${esc(r.quotes[0].text)}”</span>` : ''}`).join('<br>') : '']); }).join('')}</table>
${pageBreak}
<h2>7. 방법과 한계</h2>
<ul>
<li>주제 분류: 제목 핵심어 빈도 → Claude Code가 주제 목록 작성 → 제목마다 주제 하나(근거 낱말 기록). 주제 분류 표본 ${R.review?.classification ?? 30}건을 사람이 확인한다.</li>
<li>대중 관심은 <b>조회수 자체가 아니다</b>. 과기정통부·정책브리핑·언론사는 조회수를 공개하지 않아, 연합뉴스 '많이 본 뉴스' 순위에 오른 기록을 썼다. 연합뉴스 독자는 전체 국민을 대표하지 않는다.</li>
<li>RSS로만 받는 언론사는 수집을 시작한 날 이후만 있어 보도 수 순위에서 뺐다. 한국경제는 기사 목록을 받지 못해 뺐다. 쓰지 않은 출처와 이유: ${esc((R.excluded || []).join(', '))}</li>
<li>법령 찬반: 입법예고 의견에는 찬반 칸이 없어 의견 글을 AI가 판정했다. 의견이 많은 법령은 쪽을 고르게 뽑아 읽었다. 같은 문구를 여러 번 낸 영향은 '서로 다른 글 기준'으로 따로 보였다. 판정 표본 30건을 사람이 다시 판정한다(30건 일치율 80%의 95% 신뢰구간 약 63~91%).</li>
<li>모든 기사·보도자료·법령은 실제로 받은 목록에 있는 것이며 링크를 달았다.</li>
</ul>
<h3>출처별 수집 범위</h3>
<table>${th(['출처', '구분', '수집 범위', '전체 제목', '과학기술 관련'])}
${(R.sources || []).map((s) => tr([esc(s.outlet), s.kind === 'gov' ? '정부' : '언론', s.error ? '수집 오류' : s.full ? '기간 전체' : `일부(${s.since}부터)`, s.total ?? '-', s.st ?? '-'])).join('')}</table>
</body></html>`;
}
