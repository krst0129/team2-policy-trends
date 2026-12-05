// 현황 4: 최근 6개월 과학기술 관련 법령 입법예고와 국민 의견 (키 불필요). 의견 작성자 이름은 저장하지 않는다.
// - 국회입법예고: 과학기술정보방송통신위원회 소관 법안 (진행 중 + 종료)
// - 국민참여입법센터: 과학기술정보통신부·우주항공청·원자력안전위원회 소관 정부 입법예고
// 순위는 법령별 의견 수(목록에 공개된 값). 찬반은 의견 글에서 쪽을 고루 뽑아 읽고 판정한다.
import { politeFetch, clean, ymdLoose } from './common.js';

const DELAY = 1000;
const PAL = 'https://pal.assembly.go.kr/napal/lgsltpa/';
const SCIENCE_COMMITTEE = '9700479'; // 과학기술정보방송통신위원회
const LM = 'https://opinion.lawmaking.go.kr/gcom/ogLmPp';
const LM_ORGS = { '1721000': '과학기술정보통신부', '1834100': '우주항공청', '1079960': '원자력안전위원회' };
const ymd8 = (s) => s.replace(/-/g, '');

function rng(seed) { let s = seed >>> 0 || 1; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32); }
// 1쪽과 마지막 쪽을 넣고 나머지는 고정 시드로 고르게 뽑는다
function pickPages(last, max, seed) {
  if (last <= max) return Array.from({ length: last }, (_, i) => i + 1);
  const r = rng(seed), set = new Set([1, last]);
  const step = last / (max - 1);
  for (let k = 1; set.size < max && k < max; k++) set.add(Math.min(last, Math.max(1, Math.round(k * step - r() * step) + 1)));
  while (set.size < max) set.add(1 + Math.floor(r() * last));
  return [...set].sort((a, b) => a - b);
}

// ---------- 국회입법예고 ----------
async function palList(closed, log) {
  const kind = closed ? 'lgsltpaDone' : 'lgsltpaOngoing';
  const out = [];
  for (let page = 1; page <= 30; page++) {
    const { status, text } = await politeFetch(`${PAL}${kind}/list.do?searchConClosed=${closed}&committeeId=${SCIENCE_COMMITTEE}&pageUnit=100&pageIndex=${page}`, DELAY);
    if (status !== 200) { log(`국회입법예고 목록 응답 ${status}`); break; }
    let n = 0;
    for (const tr of text.split('<tr>').slice(1)) {
      const m = tr.match(/view\.do\?lgsltPaId=([A-Z0-9_]+)"\s*class="board_subject">([\s\S]*?)<\/a>/);
      if (!m) continue;
      n++;
      const committee = clean(tr.match(/<td class="board_text">([\s\S]*?)<\/td>/)?.[1] || '');
      const opn = tr.match(/<td class="align_right">([\d,]+)<\/td>/)?.[1];
      out.push({ source: 'assembly', id: m[1], title: clean(m[2]), committee, closed, opinionCount: opn ? Number(opn.replace(/,/g, '')) : 0, url: `${PAL}${kind}/view.do?lgsltPaId=${m[1]}` });
    }
    if (n < 100) break;
  }
  return out;
}
async function palPeriod(b) {
  const { status, text } = await politeFetch(b.url, DELAY);
  if (status !== 200) return null;
  const m = text.match(/입법예고기간\s*:\s*(\d{4}-\d{2}-\d{2})\s*~\s*(\d{4}-\d{2}-\d{2})/);
  return m ? { from: m[1], to: m[2] } : null;
}

export async function assemblyBills({ start, end }, log = () => {}) {
  const ongoing = await palList(0, log);
  const done = await palList(1, log);
  const out = [];
  for (const b of ongoing) { const p = await palPeriod(b); out.push({ ...b, period: p, status: '진행 중' }); }
  // 종료 법안은 의안번호 최신순: 예고기간 끝이 조사 시작일보다 이른 법안이 10건 이어지면 멈춘다
  let olderRun = 0;
  for (const b of done) {
    const p = await palPeriod(b);
    if (p && p.to < start) { if (++olderRun >= 10) break; continue; }
    olderRun = 0;
    if (p && p.from > end) continue;
    out.push({ ...b, period: p, status: '종료' });
  }
  log(`국회입법예고(과방위): 최근 법안 ${out.length}건 (진행 중 ${ongoing.length}건)`);
  return out.filter((b) => !b.period || (b.period.to >= start && b.period.from <= end));
}

async function palOpinions(b, maxPages, log) {
  const last = Math.max(1, Math.ceil(b.opinionCount / 10));
  const pages = pickPages(last, maxPages, parseInt(b.id.replace(/\D/g, '').slice(-8) || '1', 10));
  const out = [];
  for (const page of pages) {
    const { status, text } = await politeFetch(`${PAL}lgsltpaOpn/list.do?lgsltPaId=${b.id}&searchConClosed=${b.closed}&pageIndex=${page}`, DELAY);
    if (status !== 200) continue;
    for (const [, r] of text.matchAll(/<tr id="opnList_\d+">([\s\S]*?)<\/tr>/g)) {
      const no = r.match(/id="PRC_[A-Z0-9]+_(\d+)"/)?.[1];
      const body = clean(r.match(/class="board_subject"[^>]*>([\s\S]*?)<\/a>/)?.[1] || '');
      const date = ymdLoose([...r.matchAll(/<td>(20\d{2}-\d{2}-\d{2})<\/td>/g)].pop()?.[1] || '');
      if (body) out.push({ source: 'assembly', url: b.url, opinionNo: no ? Number(no) : null, date, text: body, context: b.title });
    }
  }
  log(`  의견 ${out.length}건 읽음 (${pages.length}/${last}쪽) — ${b.title.slice(0, 30)}`);
  return { opinions: out, pagesRead: pages.length, lastPage: last };
}

// ---------- 국민참여입법센터 ----------
export async function lawmakingNotices({ start, end }, log = () => {}) {
  const out = [];
  for (const [code, org] of Object.entries(LM_ORGS)) {
    for (let page = 1; page <= 20; page++) {
      const { status, text } = await politeFetch(`${LM}?cptOfiOrgCd=${code}&stYd=${ymd8(start)}&edYd=${ymd8(end)}&finishIncludeYn=Y&pageIndex=${page}`, DELAY);
      if (status !== 200) { log(`국민참여입법센터 ${org} 응답 ${status}`); break; }
      let n = 0;
      for (const tr of text.split('<tr>').slice(1)) {
        const m = tr.match(/<a href="\/gcom\/ogLmPp\/(\d+)(?:\?[^"]*)?" title="([^"]*)"/);
        if (!m) continue;
        n++;
        if (out.some((x) => x.id === m[1])) continue;
        const ministry = clean(tr.match(/data-th="소관부처[^"]*">\s*<p>([\s\S]*?)<\/p>/)?.[1] || '') || org;
        const cnt = tr.match(/myOpn\?opnOpYn=Y&[^"]*"[^>]*>([\d,]+)<\/a>/)?.[1];
        const views = tr.match(/data-th="조회수"[^>]*>([\d,]+)<\/td>/)?.[1];
        const left = clean(tr.match(/data-th="입법의견 남은 기간">([\s\S]*?)<\/td>/)?.[1] || '');
        const per = [...(tr.match(/data-th="입법의견 접수기간">([\s\S]*?)<\/td>/)?.[1] || '').matchAll(/(\d{4}\.\s*\d{1,2}\.\s*\d{1,2})/g)].map((x) => ymdLoose(x[1]));
        out.push({ source: 'lawmaking', id: m[1], title: clean(m[2]).replace(/\s*입법예고$/, ''), ministry, opinionCount: cnt ? Number(cnt.replace(/,/g, '')) : 0,
          views: views ? Number(views.replace(/,/g, '')) : null, period: per.length === 2 ? { from: per[0], to: per[1] } : null,
          status: /\d+\s*일/.test(left) ? '진행 중' : '종료', url: `${LM}/${m[1]}` });
      }
      if (n < 10) break;
    }
  }
  log(`국민참여입법센터(과기정통부·우주항공청·원안위): 입법예고 ${out.length}건`);
  return out;
}

async function lmOpinions(nt, maxPages, log) {
  const first = await politeFetch(`${LM}/${nt.id}/myOpn?opnOpYn=Y&pageIndex=1`, DELAY);
  const parse = (html) => html.split('<ul class="comment_user">').slice(1).map((a) => ({
    date: ymdLoose(a.match(/<li class="date">([\s\S]*?)<\/li>/)?.[1] || ''),
    text: clean(a.match(/<div class="comment_text">\s*<pre>([\s\S]*?)(<\/pre>|<\/div>)/)?.[1] || ''),
  })).filter((x) => x.text);
  if (first.status !== 200) return { opinions: [], pagesRead: 0, lastPage: 0 };
  const last = Math.max(1, ...[...first.text.matchAll(/pageIndex=(\d+)/g)].map((x) => Number(x[1])));
  const pages = pickPages(last, maxPages, Number(nt.id));
  const out = parse(first.text);
  for (const page of pages.filter((p) => p !== 1)) {
    const r = await politeFetch(`${LM}/${nt.id}/myOpn?opnOpYn=Y&pageIndex=${page}`, DELAY);
    if (r.status === 200) out.push(...parse(r.text));
  }
  log(`  의견 ${out.length}건 읽음 (${pages.length}/${last}쪽) — ${nt.title.slice(0, 30)}`);
  return { opinions: out.map((x) => ({ source: 'lawmaking', url: nt.url, date: x.date, text: x.text, context: nt.title })), pagesRead: pages.length, lastPage: last };
}

// 최근 기간 과학기술 법령 전체 목록과 의견 수 상위 top 개의 의견 표본
export async function scienceLaws({ start, end, top = 10, maxPages = 12 }, log = () => {}) {
  const all = [...await assemblyBills({ start, end }, log), ...await lawmakingNotices({ start, end }, log)];
  all.sort((a, b) => b.opinionCount - a.opinionCount);
  const picked = all.filter((b) => b.opinionCount > 0).slice(0, top);
  for (const b of picked) {
    const r = b.source === 'assembly' ? await palOpinions(b, maxPages, log) : await lmOpinions(b, maxPages, log);
    Object.assign(b, { opinions: r.opinions, pagesRead: r.pagesRead, lastPage: r.lastPage });
  }
  return { all, top: picked };
}

// 법령안의 '제안이유 및 주요내용'(국회) / '개정·제정이유, 주요내용'(정부) 원문 앞부분
export async function billContent(b) {
  const { status, text } = await politeFetch(b.url, DELAY);
  if (status !== 200) return '';
  if (b.source === 'assembly') {
    const m = text.match(/<h4>제안이유 및 주요내용<\/h4>\s*<div class="desc">([\s\S]*?)<\/div>/);
    return m ? clean(m[1].replace(/<br\s*\/?>/g, ' ')).replace(/^제안이유 및 주요내용\s*/, '').slice(0, 2000) : '';
  }
  const t = clean(text.replace(/<br\s*\/?>|<\/p>/g, ' '));
  const i = t.search(/1\.\s*(개정|제정)이유/);
  if (i < 0) return '';
  const j = t.slice(i).search(/\d\.\s*의견\s*제출/);
  return t.slice(i, j > 0 ? i + j : i + 2000).slice(0, 2000);
}
