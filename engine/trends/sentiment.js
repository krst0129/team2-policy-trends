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

// 출처마다 최대 maxPerSource 건. 유튜브는 좋아요 많은 순, 나머지는 같은 글을 낸 사람이 많은 순 → 날짜순
function pickSample(groups, maxPerSource) {
  const by = {};
  for (const g of groups) (by[g.source] ||= []).push(g);
  const picked = [];
  for (const list of Object.values(by)) {
    list.sort((a, b) => (b.likes ?? 0) - (a.likes ?? 0) || b.weight - a.weight || (b.date > a.date ? 1 : -1));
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
  return { judged: out, failed, totalTexts: groups.length, totalSubmissions: groups.reduce((s, g) => s + g.weight, 0), sampled: sample.length };
}

// 출처별 긍정·부정 비율과 이유 유형. 제외 건은 비율에서 빼고 건수만 남긴다. 비율은 낸 사람 수(weight) 기준.
export function summarize(judged) {
  const by = {};
  for (const j of judged) {
    const s = (by[j.source] ||= { pos: 0, neg: 0, excluded: 0, mismatch: 0, unjudged: 0, reasons: {} });
    if (j.label === null) { s.unjudged += j.weight; continue; }
    if (j.label === '긍정') s.pos += j.weight;
    else if (j.label === '부정') s.neg += j.weight;
    else { s.excluded += j.weight; if (j.note === '근거 문장이 원문에 없음') s.mismatch++; }
    if (j.label !== '제외') {
      const k = j.label + ':' + j.reason;
      const r = (s.reasons[k] ||= { label: j.label, reason: j.reason, count: 0, quotes: [] });
      r.count += j.weight;
      if (r.quotes.length < 3) r.quotes.push({ text: j.evidence.slice(0, 80), url: j.url });
    }
  }
  for (const s of Object.values(by)) {
    const n = s.pos + s.neg;
    s.judgedN = n;
    s.posPct = n ? Math.round((s.pos / n) * 1000) / 10 : null;
    s.negPct = n ? Math.round((s.neg / n) * 1000) / 10 : null;
    s.reasons = Object.values(s.reasons).sort((a, b) => b.count - a.count);
  }
  return by;
}
