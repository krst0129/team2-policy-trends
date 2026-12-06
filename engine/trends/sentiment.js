// 반응 글 긍정·부정 판정 (Claude Code CLI). 판정마다 원문의 근거 문장을 받고,
// 그 문장이 원문에 실제로 있는지 검사한다. 없으면 판정을 버리고 '제외(근거 불일치)'로 둔다.
import { runClaude, extractJson } from '../claude.js';

const BATCH = 40;
const norm = (s = '') => s.replace(/\s+/g, ' ').trim();

// 같은 정책·출처 안에서 같은 글은 한 번만 판정하고, 낸 사람 수(weight)를 센다
function groupTexts(reactions) {
  const m = new Map();
  for (const r of reactions) {
    const text = norm(r.text);
    if (!text) continue;
    const k = r.source + '\u0000' + text;
    const g = m.get(k);
    if (g) { g.weight += r.repeats || 1; g.urls.add(r.url); }
    else m.set(k, { source: r.source, text, weight: r.repeats || 1, url: r.url, urls: new Set([r.url]), date: r.date, context: r.context, likes: r.likes ?? null });
  }
  return [...m.values()].map((g) => ({ ...g, urls: [...g.urls] }));
}

// 재현 가능한 무작위(같은 seed면 같은 표본)
function rng(seed) { let s = seed >>> 0 || 1; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32); }

// 출처마다 서로 다른 글 중 최대 maxPerSource 건을 **무작위로** 뽑는다(고정 시드).
// 좋아요·반복 많은 글을 먼저 고르면 조직적 의견 쪽으로 비율이 기울 수 있어서다(채림 리뷰 #16-1).
function pickSample(groups, maxPerSource, seed = 20261205) {
  const rand = rng(seed);
  const by = {};
  for (const g of groups) (by[g.source] ||= []).push(g);
  const picked = [];
  for (const list of Object.values(by)) {
    list.sort((a, b) => (a.text < b.text ? -1 : 1)); // 입력 순서와 무관하게 같은 결과
    for (let i = list.length - 1; i > 0; i--) { const k = Math.floor(rand() * (i + 1)); [list[i], list[k]] = [list[k], list[i]]; }
    picked.push(...list.slice(0, maxPerSource));
  }
  return picked;
}

function prompt(policy, items, types) {
  return `너는 과학기술정책에 대한 대중 반응을 분류하는 연구 보조원이다.
정책: ${policy}

아래 글마다 이 정책에 대한 태도를 하나로 정하라.
- "긍정": 정책을 지지·찬성·기대
- "부정": 정책에 반대·비판·우려
- "제외": 정책과 관계없거나, 태도를 판단할 수 없음(질문, 단순 정보, 농담, 다른 주제)
긍정·부정이면 이유 유형(reason)을 10자 이내 명사구로 붙여라. 가능하면 이미 쓴 유형을 다시 써라: ${types.length ? types.join(', ') : '(아직 없음)'}
evidence 는 판정 근거가 된 부분을 원문에서 **글자 그대로** 복사한다(80자 이내, 고쳐 쓰거나 요약하지 말 것). 제외면 빈 문자열.

글 목록(JSON):
${JSON.stringify(items.map((x, i) => ({ id: i, text: x.text.slice(0, 600) })))}

출력은 JSON 배열만: [{"id":0,"label":"긍정|부정|제외","reason":"...","evidence":"..."}]`;
}

export async function judge({ policy, reactions, maxPerSource = 60, log = () => {} }) {
  const groups = groupTexts(reactions);
  const sample = pickSample(groups, maxPerSource);
  const types = new Set();
  const out = [];
  let failed = null;
  for (let i = 0; i < sample.length; i += BATCH) {
    const chunk = sample.slice(i, i + BATCH);
    let res = null;
    try {
      const r = await runClaude(prompt(policy, chunk, [...types]), { maxTurns: 2, timeoutMs: 6 * 60 * 1000 });
      res = extractJson(r.text);
    } catch (e) {
      log(`판정 오류(${policy} ${i}~): ${e.message}`);
      // 판정 실패한 글은 '미판정'으로 둔다: 비율·표본에 넣지 않는다
      chunk.forEach((g) => out.push({ source: g.source, label: null, reason: '', evidence: '', note: '판정 실패', weight: g.weight, url: g.url, date: g.date, context: g.context, text: g.text }));
      if (/authenticate|login|로그인/i.test(e.message)) { failed = e.message; break; }
      continue;
    }
    chunk.forEach((g, j) => {
      const a = (Array.isArray(res) ? res : []).find((x) => x.id === j);
      let label = ['긍정', '부정', '제외'].includes(a?.label) ? a.label : '제외';
      let note = a ? '' : '판정 없음';
      const ev = norm(a?.evidence || '');
      if (label !== '제외' && (!ev || !g.text.includes(ev))) { label = '제외'; note = '근거 문장이 원문에 없음'; }
      const reason = label === '제외' ? '' : norm(a?.reason || '').slice(0, 20) || '기타';
      if (reason) types.add(reason);
      out.push({ source: g.source, label, reason, evidence: label === '제외' ? '' : ev, note, weight: g.weight, url: g.url, date: g.date, context: g.context, text: g.text });
    });
    log(`판정 ${policy}: ${Math.min(i + BATCH, sample.length)}/${sample.length}`);
  }
  const totals = {};
  for (const g of groups) { const t = (totals[g.source] ||= { texts: 0, submissions: 0 }); t.texts++; t.submissions += g.weight; }
  return { judged: out, failed, totals, totalTexts: groups.length, totalSubmissions: groups.reduce((s, g) => s + g.weight, 0), sampled: sample.length };
}

// 출처별 긍정·부정 비율과 이유 유형. 제외 건은 비율에서 빼고 건수만 남긴다.
// 비율은 두 기준으로 함께 낸다(채림 리뷰 #14-3): 제출 건수 기준(같은 글을 낸 사람마다 1건)과 서로 다른 글 기준(같은 글은 1건).
// totals 가 있으면 판정한 글이 전체의 몇 %인지(coverage)도 남긴다.
export function summarize(judged, totals = {}) {
  const by = {};
  for (const j of judged) {
    const s = (by[j.source] ||= { pos: 0, neg: 0, excluded: 0, mismatch: 0, unjudged: 0, uPos: 0, uNeg: 0, uExcluded: 0, sampledTexts: 0, sampledSubmissions: 0, reasons: {} });
    if (j.label === null) { s.unjudged += j.weight; continue; }
    s.sampledTexts++; s.sampledSubmissions += j.weight;
    if (j.label === '긍정') { s.pos += j.weight; s.uPos++; }
    else if (j.label === '부정') { s.neg += j.weight; s.uNeg++; }
    else { s.excluded += j.weight; s.uExcluded++; if (j.note === '근거 문장이 원문에 없음') s.mismatch++; }
    if (j.label !== '제외') {
      const k = j.label + ':' + j.reason;
      const r = (s.reasons[k] ||= { label: j.label, reason: j.reason, count: 0, quotes: [] });
      r.count += j.weight;
      if (r.quotes.length < 3) r.quotes.push({ text: j.evidence.slice(0, 80), url: j.url });
    }
  }
  const pct = (a, n) => (n ? Math.round((a / n) * 1000) / 10 : null);
  for (const [src, s] of Object.entries(by)) {
    const n = s.pos + s.neg, u = s.uPos + s.uNeg;
    s.judgedN = n; s.judgedTexts = u;
    s.posPct = pct(s.pos, n); s.negPct = pct(s.neg, n);           // 제출 건수 기준
    s.uPosPct = pct(s.uPos, u); s.uNegPct = pct(s.uNeg, u);       // 서로 다른 글 기준
    const t = totals[src];
    if (t) s.coverage = { texts: t.texts, submissions: t.submissions, textPct: pct(s.sampledTexts, t.texts), submissionPct: pct(s.sampledSubmissions, t.submissions), method: '서로 다른 글 중 무작위 표본(고정 시드)' };
    s.reasons = Object.values(s.reasons).sort((a, b) => b.count - a.count);
  }
  return by;
}
