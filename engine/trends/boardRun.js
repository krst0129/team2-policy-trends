// 대시보드에서 민심 레이더 조사를 실행한다: scripts/boards.js 를 자식 프로세스로 돌리고 실행기록.log 로 진행률을 낸다.
// 한 번에 하나만 돌린다. 서버를 다시 켜도 가장 최근 실행의 기록으로 상태를 보여 준다.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { ROOT, RUNS, readJson, writeJson } from '../util.js';
import { cleanKeywords, keywordConfig } from './keywords.js';

const LOG = '실행기록.log';
let current = null; // { id, dir, proc, startedAt }

const ymdOk = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '') && !isNaN(new Date(s));
const daysBetween = (a, b) => Math.round((new Date(b) - new Date(a)) / 864e5) + 1;
const todayKst = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);

export function startBoardRun({ start, end, lawStart, keywords }) {
  if (current && current.proc.exitCode === null) throw new Error('이미 조사가 진행 중입니다');
  const lim = { newsMaxDays: 92, lawMaxDays: 366, ...keywordConfig().limits };
  if (![start, end, lawStart].every(ymdOk)) throw new Error('날짜 형식이 잘못되었습니다');
  if (end > todayKst()) throw new Error('끝 날짜는 오늘보다 늦을 수 없습니다');
  if (start > end || lawStart > end) throw new Error('시작일이 끝 날짜보다 늦습니다');
  if (daysBetween(start, end) > lim.newsMaxDays) throw new Error(`보도·관심 기간은 ${lim.newsMaxDays}일까지입니다`);
  if (daysBetween(lawStart, end) > lim.lawMaxDays) throw new Error(`법령 기간은 ${lim.lawMaxDays}일까지입니다`);
  const kw = cleanKeywords(keywords);
  if (!kw.length) throw new Error('키워드를 하나 이상 고르세요');

  const stamp = new Date(Date.now() + 9 * 3600e3).toISOString().replace(/[-:]/g, '').slice(0, 13).replace('T', '_');
  const id = `${stamp}_현황`, dir = path.join(RUNS, id);
  fs.mkdirSync(path.join(dir, '원자료'), { recursive: true });
  writeJson(path.join(dir, '검색조건.json'), { start, end, lawStart, keywords: kw });
  const out = fs.openSync(path.join(dir, LOG), 'a');
  const proc = spawn(process.execPath, [path.join(ROOT, 'scripts', 'boards.js'), '--from', dir], { cwd: ROOT, stdio: ['ignore', out, out], windowsHide: true });
  proc.on('exit', () => fs.closeSync(out));
  current = { id, dir, proc, startedAt: new Date().toISOString() };
  return { id };
}

// 실행기록으로 단계별 진행률을 계산한다
const W = [['제목 수집', 10], ['많이 본 뉴스', 20], ['주제 목록', 5], ['주제 분류', 25], ['법령 목록·의견', 15], ['찬반 판정', 20], ['시사점·보고서', 5]];
const base = (i) => W.slice(0, i).reduce((s, w) => s + w[1], 0);
export function progressOf(text) {
  const L = text.split('\n');
  const has = (re) => L.some((l) => re.test(l));
  if (has(/완료: /)) return { pct: 100, label: '완료' };
  if (has(/보고서: /) || has(/PDF 완료|hwpx 완료/)) return { pct: 97, label: '보고서 PDF·hwpx 만드는 중' };
  if (has(/법령 TOP/)) return { pct: base(6) + 2, label: '시사점 작성 중' };
  if (has(/5_법령: 저장된 결과 사용|같은 기간의 이전 결과/)) return { pct: base(6), label: '현황 정리 중' };
  const judges = L.filter((l) => /\] 판정 .*: \d+\/\d+/.test(l));
  const reads = L.filter((l) => /의견 \d+건 읽음/.test(l)).length;
  if (judges.length || reads >= 10) {
    const laws = new Set(judges.map((l) => l.match(/판정 (.*): \d+\/\d+/)[1]));
    const last = judges.at(-1)?.match(/(\d+)\/(\d+)/);
    const done = Math.max(0, laws.size - 1) + (last ? +last[1] / +last[2] : 0);
    return { pct: base(5) + (W[5][1] * Math.min(done, 10)) / 10, label: `찬반 판정 법령 ${laws.size}/10` };
  }
  if (has(/국회입법예고\(과방위\)|국민참여입법센터\(/) || reads) return { pct: base(4) + 4 + (W[4][1] - 4) * (reads / 10), label: `법령 의견 읽기 ${reads}/10` };
  const cl = L.filter((l) => /주제 분류 \d+\/\d+/.test(l)).at(-1)?.match(/(\d+)\/(\d+)/);
  if (cl) return { pct: base(3) + W[3][1] * (+cl[1] / +cl[2]), label: `주제 분류 ${cl[1]}/${cl[2]}건` };
  if (has(/주제 목록 \d+개/)) return { pct: base(3), label: '주제 분류 시작' };
  if (has(/과학기술 관련 제목 \d+건/)) return { pct: base(2), label: '주제 목록 만드는 중' };
  if (has(/연합뉴스 많이 본 뉴스/)) return { pct: base(1) + 2, label: '연합뉴스 많이 본 뉴스 읽는 중' };
  if (has(/과학기술 관련 제목:/)) return { pct: base(1), label: '연합뉴스 많이 본 뉴스 시작' };
  const got = ['과기정통부', '정책브리핑', '중앙일보', '헬로디디'].filter((k) => has(new RegExp(k + '.*: 기간 내')));
  return { pct: (W[0][1] * got.length) / 4, label: `제목 수집 (${got.join('·') || '시작'})` };
}

export function boardRunStatus() {
  let id = current?.id, dir = current?.dir, running = !!current && current.proc.exitCode === null;
  if (!current) { // 서버를 다시 켠 경우: 가장 최근에 대시보드에서 시작한 실행
    const last = fs.existsSync(RUNS) ? fs.readdirSync(RUNS).filter((d) => fs.existsSync(path.join(RUNS, d, LOG))).sort().pop() : null;
    if (!last) return { idle: true };
    id = last; dir = path.join(RUNS, last);
  }
  const text = fs.existsSync(path.join(dir, LOG)) ? fs.readFileSync(path.join(dir, LOG), 'utf8') : '';
  const p = progressOf(text);
  const done = fs.existsSync(path.join(dir, '현황.json')) && /완료: /.test(text);
  const lines = text.trim().split('\n');
  const error = !running && !done ? (lines.filter((l) => /오류|실패|Error|필요합니다|잘못/.test(l)).at(-1) || (text ? '중단됨' : '')) : null;
  return { id, running, done, pct: Math.floor(done ? 100 : p.pct), label: done ? '완료' : p.label, last: lines.slice(-3), error, cond: readJson(path.join(dir, '검색조건.json'), null) };
}
