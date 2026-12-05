// 표본 사람 검토: AI 판정 글 중 표본을 뽑아 사람이 AI 판정을 보지 않고 다시 판정한다.
// 일치율 = 사람 판정과 AI 판정이 같은 건수 ÷ 사람이 판정한 건수.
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

// 파일: 원자료/표본.json(글 원문 포함, GitHub 제외) + 표본검토.json(사람 판정만, 올려도 됨)
export const sampleFile = (runDir) => path.join(runDir, '원자료', '표본.json');
export const reviewFile = (runDir) => path.join(runDir, '표본검토.json');

export function saveSample(runDir, sample) {
  fs.mkdirSync(path.dirname(sampleFile(runDir)), { recursive: true });
  writeJson(sampleFile(runDir), sample);
  if (!fs.existsSync(reviewFile(runDir))) writeJson(reviewFile(runDir), { labels: {} });
}

// 검토 화면에 보낼 것: AI 판정은 사람이 판정한 건에만 보여 준다
export function reviewState(runDir) {
  const sample = readJson(sampleFile(runDir), []);
  const { labels = {} } = readJson(reviewFile(runDir), { labels: {} });
  const items = sample.map((s) => ({ idx: s.idx, policy: s.policy, source: s.source, text: s.text, url: s.url, human: labels[s.idx] || null, ...(labels[s.idx] && { ai: s.ai, aiReason: s.aiReason }) }));
  return { items, ...agreement(sample, labels) };
}

export function setLabel(runDir, idx, label, reviewer = '') {
  if (!['긍정', '부정', '제외', null].includes(label)) throw new Error('판정은 긍정·부정·제외 중 하나');
  const r = readJson(reviewFile(runDir), { labels: {} });
  if (label === null) delete r.labels[idx]; else r.labels[idx] = label;
  r.reviewer = reviewer || r.reviewer || '';
  r.updatedAt = new Date().toISOString();
  writeJson(reviewFile(runDir), r);
  return reviewState(runDir);
}

export function agreement(sample, labels) {
  const done = sample.filter((s) => labels[s.idx]);
  const same = done.filter((s) => labels[s.idx] === s.ai).length;
  return { total: sample.length, reviewed: done.length, agree: same, agreementPct: done.length ? Math.round((same / done.length) * 1000) / 10 : null, target: 80 };
}
