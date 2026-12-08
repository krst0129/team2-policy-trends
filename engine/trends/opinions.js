// 입법예고 국민 의견 수집기 (키 불필요). 작성자 이름(마스킹된 것 포함)은 저장하지 않는다.
// - 국회입법예고(pal.assembly.go.kr): robots.txt가 일반 수집기를 막지 않음
// - 국민참여입법센터(opinion.lawmaking.go.kr): robots.txt Allow /
import { politeFetch, clean, ymdLoose, inRange, matchKeyword } from './common.js';

const DELAY = 1000;
const MAX_BILLS = 8;        // 검색어마다 법안 수 한도
const MAX_OPN_PAGES = 30;   // 법안마다 의견 목록 쪽 수 한도

// ---------- 국회입법예고 ----------
const PAL = 'https://pal.assembly.go.kr/napal/lgsltpa/';

const palView = (b) => `${PAL}${b.closed ? 'lgsltpaDone' : 'lgsltpaOngoing'}/view.do?lgsltPaId=${b.id}`;

function palRows(html) {
  const rows = [];
  for (const tr of html.split('<tr>').slice(1)) {
    const m = tr.match(/view\.do\?lgsltPaId=([A-Z0-9_]+)"\s*class="board_subject">([\s\S]*?)<\/a>/);
    if (!m) continue;
    const tds = [...tr.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((x) => clean(x[1]));
    const opn = tr.match(/<td class="align_right">([\d,]+)<\/td>/)?.[1];
    rows.push({ id: m[1], title: clean(m[2]), committee: tds[3] || '', opinionCount: opn ? Number(opn.replace(/,/g, '')) : null });
  }
  return rows;
}

async function palSearch(kw, log) {
  const found = [];
  for (const [kind, closed] of [['lgsltpaOngoing', 0], ['lgsltpaDone', 1]]) {
    const words = kw.split(/\s+/).filter(Boolean);
    // 법안 이름 검색은 붙은 문자열로만 맞추므로, 여러 낱말이면 가장 긴 낱말로 찾고 나머지로 거른다
    const q = words.length > 1 ? words.reduce((a, b) => (b.length > a.length ? b : a)) : kw;
    const { status, text } = await politeFetch(`${PAL}${kind}/list.do?searchConClosed=${closed}&billName=${encodeURIComponent(q)}`, DELAY);
    if (status !== 200) { log(`국회입법예고 목록 응답 ${status}`); continue; }
    found.push(...palRows(text).filter((r) => matchKeyword(r.title, kw)).map((r) => ({ ...r, closed })));
  }
  return found;
}

// listOnly: 의견 본문은 받지 않고 목록의 의견 수만 쓴다(후보가 많은 1단계 순위용)
export async function assembly({ keywords, start, end, listOnly = false }, log) {
  const interest = [], reactions = [];
  for (const kw of keywords) {
    const bills = (await palSearch(kw, log)).slice(0, MAX_BILLS);
    let n = 0;
    const capped = [];
    for (const b of listOnly ? [] : bills) {
      const billUrl = palView(b);
      const seenNo = new Set(); // 같은 쪽이 다시 오면 멈춘다
      for (let page = 1; page <= MAX_OPN_PAGES; page++) {
        const { status, text } = await politeFetch(`${PAL}lgsltpaOpn/list.do?lgsltPaId=${b.id}&searchConClosed=${b.closed}&pageIndex=${page}`, DELAY);
        if (status !== 200) break;
        const rows = [...text.matchAll(/<tr id="opnList_\d+">([\s\S]*?)<\/tr>/g)].map((x) => x[1]);
        let older = false;
        for (const r of rows) {
          const no = r.match(/id="PRC_[A-Z0-9]+_(\d+)"/)?.[1];
          if (no && seenNo.has(no)) { older = true; break; }
          if (no) seenNo.add(no);
          const body = clean(r.match(/class="board_subject"[^>]*>([\s\S]*?)<\/a>/)?.[1] || '');
          const date = ymdLoose([...r.matchAll(/<td>(20\d{2}-\d{2}-\d{2})<\/td>/g)].pop()?.[1] || '');
          if (date && date < start) { older = true; continue; }
          if (!body || !inRange(date, start, end)) continue;
          reactions.push({ source: 'assembly', keyword: kw, context: b.title, url: billUrl, opinionNo: no ? Number(no) : null, date, text: body });
          n++;
        }
        if (older || rows.length < 10) break;
        if (page === MAX_OPN_PAGES) capped.push(b.title);
      }
    }
    if (capped.length) log(`국회입법예고 [${kw}]: 의견 ${MAX_OPN_PAGES}쪽 한도에 걸린 법안 ${capped.length}건 — 그 법안의 기간 앞부분 의견은 빠짐`);
    interest.push({ source: 'assembly', keyword: kw, cappedBills: capped, count: bills.length, countBasis: '검색어와 맞는 입법예고 법안 수',
      opinionTotal: bills.reduce((s, b) => s + (b.opinionCount ?? 0), 0),
      currentOpinions: bills.filter((b) => !b.closed).reduce((s, b) => s + (b.opinionCount ?? 0), 0), // 지금 입법예고 중인 법안의 누적 의견 수
      items: bills.map((b) => ({ title: b.title, url: palView(b), committee: b.committee, opinionCount: b.opinionCount, status: b.closed ? '종료' : '진행 중' })) });
    log(`국회입법예고 [${kw}]: 법안 ${bills.length}건${listOnly ? '' : `, 기간 내 의견 ${n}건`}`);
  }
  return { interest, reactions };
}

// ---------- 국민참여입법센터 (정부 입법예고) ----------
const LM = 'https://opinion.lawmaking.go.kr/gcom/ogLmPp';

export async function lawmaking({ keywords, start, end, listOnly = false }, log) {
  const interest = [], reactions = [];
  for (const kw of keywords) {
    const words = kw.split(/\s+/).filter(Boolean);
    const q = words.length > 1 ? words.reduce((a, b) => (b.length > a.length ? b : a)) : kw;
    const { status, text } = await politeFetch(`${LM}?lsNm=${encodeURIComponent(q)}&finishIncludeYn=Y`, DELAY);
    if (status !== 200) { log(`국민참여입법센터 [${kw}]: 응답 ${status}`); continue; }
    const notices = [];
    for (const tr of text.split('<tr>').slice(1)) {
      const m = tr.match(/<a href="\/gcom\/ogLmPp\/(\d+)(?:\?[^"]*)?" title="([^"]*)"/); // 검색 결과 링크엔 ?검색조건이 붙는다
      if (!m || !matchKeyword(m[2], kw)) continue;
      const ministry = clean(tr.match(/data-th="소관부처[^"]*">\s*<p>([\s\S]*?)<\/p>/)?.[1] || '');
      const cnt = tr.match(/myOpn\?opnOpYn=Y&[^"]*"[^>]*>(\d+)<\/a>/)?.[1];
      const left = clean(tr.match(/data-th="입법의견 남은 기간">([\s\S]*?)<\/td>/)?.[1] || '');
      notices.push({ id: m[1], title: clean(m[2]), ministry, opinionCount: cnt ? Number(cnt) : 0, ongoing: /\d+\s*일/.test(left) });
    }
    const picked = notices.slice(0, MAX_BILLS);
    let n = 0, dup = 0;
    for (const nt of listOnly ? [] : picked) {
      const seen = new Set();
      for (let page = 1; page <= MAX_OPN_PAGES; page++) {
        const r = await politeFetch(`${LM}/${nt.id}/myOpn?opnOpYn=Y&pageIndex=${page}`, DELAY);
        if (r.status !== 200) break;
        const arts = r.text.split('<ul class="comment_user">').slice(1);
        let older = false;
        for (const a of arts) {
          const date = ymdLoose(a.match(/<li class="date">([\s\S]*?)<\/li>/)?.[1] || '');
          const body = clean(a.match(/<div class="comment_text">\s*<pre>([\s\S]*?)(<\/pre>|<\/div>)/)?.[1] || '');
          if (date && date < start) { older = true; continue; }
          if (!body || !inRange(date, start, end)) continue;
          // 같은 글을 여러 사람이 그대로 낸 경우가 많다: 한 번만 반응으로 넣고 반복 횟수를 센다
          if (seen.has(body)) { dup++; const prev = reactions.find((x) => x.url.endsWith('/' + nt.id) && x.text === body && x.keyword === kw); if (prev) prev.repeats++; continue; }
          seen.add(body);
          reactions.push({ source: 'lawmaking', keyword: kw, context: nt.title, url: `${LM}/${nt.id}`, date, text: body, repeats: 1 });
          n++;
        }
        // 없는 쪽을 요청해도 1쪽을 다시 주므로, 쪽 번호 목록의 마지막 쪽에서 멈춘다
        const lastPage = Math.max(1, ...[...r.text.matchAll(/pageIndex=(\d+)/g)].map((x) => Number(x[1])));
        if (older || page >= lastPage) break;
      }
    }
    interest.push({ source: 'lawmaking', keyword: kw, count: picked.length, countBasis: '검색어와 맞는 정부 입법예고 수',
      opinionTotal: picked.reduce((s, x) => s + x.opinionCount, 0),
      currentOpinions: picked.filter((x) => x.ongoing).reduce((s, x) => s + x.opinionCount, 0),
      items: picked.map((x) => ({ title: x.title, url: `${LM}/${x.id}`, ministry: x.ministry, opinionCount: x.opinionCount, status: x.ongoing ? '진행 중' : '종료' })) });
    log(`국민참여입법센터 [${kw}]: 입법예고 ${picked.length}건, 기간 내 의견 ${n}건(같은 글 반복 ${dup}건 별도 집계)`);
  }
  return { interest, reactions };
}
