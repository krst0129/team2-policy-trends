// 표본 사람 검토: AI 판정 글 중 표본을 뽑아 사람이 AI 판정을 보지 않고 다시 판정한다.
// 검토자마다 따로 저장해, 검토자별 AI 일치율과 검토자끼리의 일치율(일치율·kappa)을 함께 낸다.
// 검토는 두 가지다.
// - 찬반 판정(stance): 법령 의견이 긍정·부정·제외 중 무엇인지
// - 주제 분류(classify): 기사 제목이 어느 주제인지
import fs from 'node:fs';
import path from 'node:path';
import { readJson, writeJson } from '../util.js';

// 재현 가능한 무작위(같은 seed면 같은 표본)
function rng(seed) { let s = seed >>> 0 || 1; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32); }

// 출처를 돌아가며 뽑아 한 출처에 몰리지 않게 한다. '제외' 판정도 표본에 넣는다(제외 판정이 맞는지도 본다).
export function drawSample(judgedByPolicy, n = 30, seed = 20261205) {
  const rand = rng(seed);
  const pool = {};
  for (const [policy, list] of Object.entries(judgedByPolicy)) for (const j of list) if (j.label) (pool[j.source] ||= []).push({ policy, ...j }); // 미판정 글은 표본에서 뺀다
  for (const list of Object.values(pool)) for (let i = list.length - 1; i > 0; i--) { const k = Math.floor(rand() * (i + 1)); [list[i], list[k]] = [list[k], list[i]]; }
  const out = [];
  const srcs = Object.keys(pool);
  while (out.length < n && srcs.some((s) => pool[s].length)) for (const s of srcs) if (pool[s].length && out.length < n) out.push(pool[s].pop());
  return out.map((x, i) => ({ idx: i, policy: x.policy, source: x.source, text: x.text, url: x.url, ai: x.label, aiReason: x.reason }));
}

// 파일
// 찬반 판정
// - 원자료/표본.json: 글 원문 포함, GitHub에 올리지 않는다.
// - 표본검토/<검토자>.json: 검토자 한 사람의 판정만 담는다. 검토자마다 파일이 달라 서로 덮어쓰지 않고,
//   다른 PC에서 판정한 파일도 이 폴더에 넣기만 하면 합쳐진다. 원문이 없어 올려도 된다.
// - 표본검토.json: 예전 형식(검토자 구분 없음). 읽기만 하고, 그 검토자 이름(없으면 '이전_검토')으로 보여 준다.
// 주제 분류
// - 주제분류_표본.json: 주제 목록과 표본 제목·링크·AI 주제. 예전에는 글마다 human(사람 판정)도 담았다 → '이전_검토'로 읽는다.
// - 주제분류검토/<검토자>.json: 검토자 한 사람의 주제 판정.
export const sampleFile = (runDir) => path.join(runDir, '원자료', '표본.json');
export const reviewDir = (runDir) => path.join(runDir, '표본검토');
export const legacyReviewFile = (runDir) => path.join(runDir, '표본검토.json');
export const classifySampleFile = (runDir) => path.join(runDir, '주제분류_표본.json');
export const classifyReviewDir = (runDir) => path.join(runDir, '주제분류검토');

const LABELS = ['긍정', '부정', '제외'];
const NONE_TOPIC = '해당 없음';
const LEGACY = '이전_검토';

// 검토자 이름 → 파일 이름. 글자·숫자·한글·-·_ 만 남긴다(경로 이동 방지).
export function reviewerKey(name = '') {
  const k = String(name).trim().replace(/\s+/g, '_').replace(/[^\w가-힣-]/g, '').slice(0, 40);
  if (!k) throw new Error('검토자 이름이 필요합니다');
  return k;
}
const safeKey = (name) => { try { return name ? reviewerKey(name) : null; } catch { return null; } };

// 검토 종류별: 표본 읽기, 판정 폴더, 예전 형식 판정, 쓸 수 있는 판정
const KINDS = {
  stance: {
    items: (runDir) => readJson(sampleFile(runDir), []),
    dir: reviewDir,
    legacy: (runDir) => {
      const old = readJson(legacyReviewFile(runDir), null);
      if (!old?.labels || !Object.keys(old.labels).length) return null;
      return { key: safeKey(old.reviewer) || LEGACY, labels: { ...old.labels } };
    },
    valid: () => LABELS,
  },
  classify: {
    items: (runDir) => readJson(classifySampleFile(runDir), { items: [] }).items || [],
    dir: classifyReviewDir,
    legacy: (runDir) => {
      const labels = {};
      for (const x of KINDS.classify.items(runDir)) if (x.human) labels[x.idx] = x.human;
      return Object.keys(labels).length ? { key: LEGACY, labels } : null;
    },
    valid: (runDir) => [...(readJson(classifySampleFile(runDir), { topics: [] }).topics || []), NONE_TOPIC],
  },
};

// 모든 검토자의 판정: { 검토자: { 표본번호: 판정 } }
export function loadAllLabels(runDir, kind = 'stance') {
  const K = KINDS[kind];
  const all = {};
  const old = K.legacy(runDir);
  if (old) all[old.key] = old.labels;
  const dir = K.dir(runDir);
  if (fs.existsSync(dir)) {
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json')).sort()) {
      const r = readJson(path.join(dir, f), null);
      if (r?.labels) all[f.slice(0, -5)] = { ...r.labels }; // 같은 검토자의 새 파일이 있으면 예전 형식 판정 대신 쓴다(새 파일은 처음 만들 때 예전 판정을 이어받음)
    }
  }
  return all;
}

// 사람 판정이 하나라도 있는지. 있으면 표본을 다시 뽑지 않는다(판정이 다른 글을 가리키게 되므로).
export const hasLabels = (runDir, kind = 'stance') => Object.values(loadAllLabels(runDir, kind)).some((L) => Object.keys(L).length);

// 표본 저장. 이미 사람 판정이 있으면 덮어쓰지 않고 false를 돌려준다.
export function saveSample(runDir, sample) {
  if (hasLabels(runDir, 'stance') && fs.existsSync(sampleFile(runDir))) return false;
  fs.mkdirSync(path.dirname(sampleFile(runDir)), { recursive: true });
  writeJson(sampleFile(runDir), sample);
  fs.mkdirSync(reviewDir(runDir), { recursive: true });
  return true;
}
export function saveClassifySample(runDir, topics, items) {
  if (hasLabels(runDir, 'classify') && fs.existsSync(classifySampleFile(runDir))) return false;
  writeJson(classifySampleFile(runDir), { topics, items: items.map(({ human, ...x }) => x) });
  return true;
}

// 검토 화면에 보낼 것
// - 글 목록에는 '지금 검토자'의 판정만 넣고, AI 판정은 그 검토자가 판정한 글에만 보여 준다.
// - 다른 검토자의 글별 판정은 보내지 않는다(서로 보지 않고 판정하도록). 일치율 숫자만 보낸다.
function state(runDir, kind, reviewer, pick) {
  const items = KINDS[kind].items(runDir);
  const all = loadAllLabels(runDir, kind);
  const me = safeKey(reviewer);
  const mine = (me && all[me]) || {};
  return {
    items: items.map((s) => ({ ...pick(s), human: mine[s.idx] || null, ...(mine[s.idx] && { ai: s.ai, aiReason: s.aiReason }) })),
    reviewer: me, total: items.length, target: 80, ...agreementReport(items, all),
  };
}
function set(runDir, kind, idx, label, reviewer) {
  const K = KINDS[kind];
  if (![...K.valid(runDir), null].includes(label)) throw new Error(kind === 'stance' ? '판정은 긍정·부정·제외 중 하나' : '주제 목록에 없는 판정');
  const key = reviewerKey(reviewer);
  if (!K.items(runDir).some((s) => s.idx === idx)) throw new Error('없는 표본 번호');
  const f = path.join(K.dir(runDir), key + '.json');
  const r = readJson(f, null) || { reviewer: String(reviewer).trim(), labels: { ...(loadAllLabels(runDir, kind)[key] || {}) } }; // 예전 형식 판정 이어받기
  if (label === null) delete r.labels[idx]; else r.labels[idx] = label;
  r.updatedAt = new Date().toISOString();
  fs.mkdirSync(K.dir(runDir), { recursive: true });
  writeJson(f, r);
}

export function reviewState(runDir, reviewer = '') {
  return state(runDir, 'stance', reviewer, (s) => ({ idx: s.idx, policy: s.policy, source: s.source, text: s.text, url: s.url }));
}
export function setLabel(runDir, idx, label, reviewer = '') {
  set(runDir, 'stance', idx, label, reviewer);
  return reviewState(runDir, reviewer);
}
export function classifyState(runDir, reviewer = '') {
  const topics = readJson(classifySampleFile(runDir), { topics: [] }).topics || [];
  return { topics, ...state(runDir, 'classify', reviewer, (s) => ({ idx: s.idx, title: s.title, url: s.url, outlet: s.outlet })) };
}
export function setClassifyLabel(runDir, idx, label, reviewer = '') {
  set(runDir, 'classify', idx, label, reviewer);
  return classifyState(runDir, reviewer);
}

// 비율의 95% 신뢰구간(Wilson). 표본이 작을 때도 0~100% 안에 머문다.
export function wilson(k, n, z = 1.96) {
  if (!n) return null;
  const p = k / n, d = 1 + z * z / n;
  const c = (p + z * z / (2 * n)) / d, h = (z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n))) / d;
  const pct = (x) => Math.round(x * 1000) / 10;
  return [pct(Math.max(0, c - h)), pct(Math.min(1, c + h))];
}

// Cohen's kappa: 우연히 같을 확률을 뺀 일치도. 1 = 완전 일치, 0 = 우연 수준. 판정 종류는 나온 것으로 센다.
export function cohenKappa(pairs) {
  const n = pairs.length;
  if (!n) return null;
  const cats = [...new Set(pairs.flat())];
  const po = pairs.filter(([a, b]) => a === b).length / n;
  const pe = cats.reduce((s, l) => s + (pairs.filter(([a]) => a === l).length / n) * (pairs.filter(([, b]) => b === l).length / n), 0);
  if (pe === 1) return null; // 둘 다 한 가지로만 판정해 계산할 수 없음
  return Math.round(((po - pe) / (1 - pe)) * 100) / 100;
}

function rate(pairs) {
  const agree = pairs.filter(([a, b]) => a === b).length;
  return { compared: pairs.length, agree, agreementPct: pairs.length ? Math.round((agree / pairs.length) * 1000) / 10 : null, ci95: wilson(agree, pairs.length), kappa: cohenKappa(pairs) };
}

// 검토자별 'AI와의 일치율'과 검토자 두 사람씩 '사람끼리의 일치율'
export function agreementReport(sample, all) {
  const names = Object.keys(all);
  const reviewers = names.map((name) => {
    const L = all[name];
    const pairs = sample.filter((s) => L[s.idx]).map((s) => [L[s.idx], s.ai]);
    return { name, reviewed: pairs.length, ...rate(pairs) };
  });
  const between = [];
  for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) {
    const A = all[names[i]], B = all[names[j]];
    between.push({ a: names[i], b: names[j], ...rate(sample.filter((s) => A[s.idx] && B[s.idx]).map((s) => [A[s.idx], B[s.idx]])) });
  }
  return { reviewers, between };
}
