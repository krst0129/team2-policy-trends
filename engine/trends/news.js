// 인터넷 뉴스 수집기 (키 불필요). 기사 본문은 받지 않고 제목·링크·날짜만 쓴다.
// 언론사별 방식은 config/news_sources.json (robots.txt가 허용한 경로만).
import fs from 'node:fs';
import path from 'node:path';
import { readJson, writeJson, ROOT, RUNS, decodeEntities } from '../util.js';
import { politeFetch, inRange, matchKeyword } from './common.js';
import { openBrowser } from './browser.js';

const cfg = () => readJson(path.join(ROOT, 'config', 'news_sources.json'), { outlets: [], excluded: [] });
const DELAY = 1500;
const TOOL_UA = 'policy-trends-collector/0.3';
const kst = (d) => { const t = new Date(d); return isNaN(t) ? '' : new Date(t.getTime() + 9 * 3600e3).toISOString().slice(0, 10); };
const txt = (s = '') => decodeEntities(decodeEntities(s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1'))).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const tag = (block, name) => block.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`))?.[1] || '';
function* days(start, end) { for (let d = new Date(end + 'T00:00:00Z'); d >= new Date(start + 'T00:00:00Z'); d = new Date(d - 864e5)) yield d.toISOString().slice(0, 10); }

// RSS <item> 과 뉴스 사이트맵 <url> 을 같은 모양으로 읽는다
export function parseFeed(xml) {
  const out = [];
  for (const b of xml.split(/<item[\s>]/).slice(1)) {
    const title = txt(tag(b, 'title')), url = txt(tag(b, 'link')) || txt(tag(b, 'guid'));
    const date = kst(txt(tag(b, 'pubDate')) || txt(tag(b, 'dc:date')));
    if (title && url) out.push({ title, url, date, desc: txt(tag(b, 'description')).slice(0, 300) });
  }
  for (const b of xml.split('<url>').slice(1)) {
    const title = txt(tag(b, 'news:title')), url = txt(tag(b, 'loc'));
    const date = kst(txt(tag(b, 'news:publication_date')));
    const kw = txt(tag(b, 'news:keywords'));
    if (title && url) out.push({ title, url, date, desc: kw });
  }
  return out;
}

// ---------- 누적 보관함 (RSS는 최근 기사만 주므로 수집할 때마다 모아 둔다) ----------
const ARCHIVE = path.join(RUNS, '_누적', '원자료', '뉴스기사.json'); // .gitignore 대상
function loadArchive() { return readJson(ARCHIVE, { since: {}, items: {} }); }
function saveArchive(a) { fs.mkdirSync(path.dirname(ARCHIVE), { recursive: true }); writeJson(ARCHIVE, a); }

async function feedOutlet(o, archive, log) {
  let got = 0;
  for (const f of o.feeds) {
    const { status, text } = await politeFetch(f, DELAY).catch((e) => ({ status: 0, text: e.message }));
    if (status !== 200) { log(`${o.name}: ${f} 응답 ${status}`); continue; }
    for (const it of parseFeed(text)) {
      if (!it.date) continue;
      if (!archive.items[it.url]) got++;
      archive.items[it.url] = { ...it, outlet: o.id };
    }
  }
  const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
  if (!archive.since[o.id]) archive.since[o.id] = today;
  // 실제로 받은 기사 중 가장 이른 날짜를 '모은 기간 시작'으로 둔다
  const dates = Object.values(archive.items).filter((x) => x.outlet === o.id).map((x) => x.date).sort();
  if (dates[0] && dates[0] < archive.since[o.id]) archive.since[o.id] = dates[0];
  return got;
}

export async function news({ keywords, start, end }, log) {
  const c = cfg();
  const interest = [];
  const archive = loadArchive();
  for (const o of c.outlets) {
    try {
      if (o.method === 'feed') {
        const got = await feedOutlet(o, archive, log);
        const since = archive.since[o.id];
        const pool = Object.values(archive.items).filter((x) => x.outlet === o.id && inRange(x.date, start, end));
        for (const kw of keywords) {
          const items = pool.filter((x) => matchKeyword(x.title + ' ' + x.desc, kw)).map(({ title, url, date }) => ({ title, url, date }));
          interest.push({ source: 'news', outlet: o.name, keyword: kw, count: items.length, partial: since > start,
            countBasis: `RSS·사이트맵 누적분 제목·요약 일치 (${since}부터 모음${since > start ? ', 기간 앞부분 빠짐' : ''})`, items });
        }
        log(`${o.name}: 새 기사 ${got}건 누적 (보관 시작 ${since})`);
      } else if (o.method === 'daily_sitemap') {
        const all = [];
        for (const d of days(start, end)) {
          const url = o.url.replace('{yyyy}', d.slice(0, 4)).replace('{yyyymmdd}', d.replace(/-/g, ''));
          const { status, text } = await politeFetch(url, DELAY);
          if (status === 200) all.push(...parseFeed(text).filter((x) => inRange(x.date || d, start, end)).map((x) => ({ ...x, date: x.date || d })));
        }
        for (const kw of keywords) {
          const items = all.filter((x) => matchKeyword(x.title + ' ' + x.desc, kw)).map(({ title, url, date }) => ({ title, url, date }));
          interest.push({ source: 'news', outlet: o.name, keyword: kw, count: items.length, countBasis: '날짜별 사이트맵 제목·키워드 일치', items });
        }
        log(`${o.name}: 기간 내 기사 ${all.length}건 확인`);
      } else if (o.method === 'search') {
        for (const kw of keywords) {
          const url = o.url.replace('{q}', encodeURIComponent(kw)).replace('{s}', start.replace(/-/g, '.')).replace('{e}', end.replace(/-/g, '.'));
          // 브라우저인 척하는 User-Agent는 봇 확인 화면을 부른다 → 수집 프로그램임을 그대로 밝힌다
          const { status, text } = await politeFetch(url, DELAY, { headers: { 'User-Agent': TOOL_UA } });
          if (/Just a moment|challenge-platform/.test(text.slice(0, 3000))) { log(`${o.name}: 봇 확인 화면 — 건너뜀`); interest.push({ source: 'news', outlet: o.name, keyword: kw, count: null, error: '봇 확인 화면', items: [] }); continue; }
          const total = status === 200 ? Number((text.match(/([\d,]+)건/)?.[1] || '').replace(/,/g, '')) : NaN;
          const items = [...text.matchAll(/<a href="(https:\/\/www\.hankyung\.com\/article\/\d+)"[^>]*>\s*<em class="tit"[^>]*>([\s\S]*?)<\/em>/g)].map((m) => ({ title: txt(m[2]), url: m[1], date: kst(m[1].match(/article\/(\d{8})/)?.[1].replace(/(\d{4})(\d\d)(\d\d)/, '$1-$2-$3') || '') }));
          interest.push({ source: 'news', outlet: o.name, keyword: kw, count: Number.isFinite(total) ? total : null, countBasis: o.note || '검색 결과 수', url, items, ...(status !== 200 && { error: `HTTP ${status}` }) });
          log(`${o.name} [${kw}]: ${Number.isFinite(total) ? total : '확인 불가'}건`);
        }
      }
    } catch (e) { log(`${o.name} 오류: ${e.message}`); }
  }
  saveArchive(archive);
  return { interest, meta: { excluded: c.excluded, archiveSince: archive.since } };
}

// ---------- 연합뉴스 '날짜별 많이 본 뉴스' (공개 화면을 헤드리스 브라우저로 열어 읽음) ----------
export async function yonhapRank({ keywords, start, end }, log) {
  const opt = { sections: ['all'], maxDays: 31, ...cfg().yonhapRank };
  const b = await openBrowser();
  const ranked = []; // {date, section, rank, title, url, body}
  try {
    await b.withPage('https://www.yna.co.kr/theme/mostviewed/date', async (p) => {
      const pick = () => p.eval("document.querySelector('.txt-pick')?.textContent.trim()");
      const prev = async () => { const before = await pick(); await p.eval("document.querySelector('.btn-dir005-prev').click()"); return (await p.waitUntil(`document.querySelector('.txt-pick')?.textContent.trim() !== ${JSON.stringify(before)}`, 15000)) && (await p.sleep(1800), true); };
      // 끝 날짜까지 거슬러 간다
      let d = (await pick() || '').replace(/\./g, '-');
      while (d > end) { if (!(await prev())) throw new Error('이전 날짜로 이동 실패'); d = (await pick()).replace(/\./g, '-'); }
      let n = 0;
      while (d >= start && n < opt.maxDays) {
        for (const sec of opt.sections) {
          await p.eval(`(document.querySelector('.tab-type02 a[href="#${sec}"]')||{click(){}}).click()`);
          await p.sleep(1500);
          const list = await p.eval(`[...document.querySelectorAll('[data-share-title]')].map(e => ({ t: e.dataset.shareTitle, u: e.dataset.shareUrl, b: (e.dataset.shareBody||'').slice(0,200) }))`) || [];
          list.forEach((x, i) => ranked.push({ date: d, section: sec, rank: i + 1, title: decodeEntities(x.t), url: (x.u || '').split('?')[0], body: decodeEntities(x.b) }));
        }
        n++;
        if (!(await prev())) break;
        d = (await pick()).replace(/\./g, '-');
      }
      log(`연합뉴스 많이 본 뉴스: ${n}일 × ${opt.sections.length}개 분야, 순위 기사 ${ranked.length}건 확인`);
    }, { settle: 2500 });
  } finally { await b.close(); }
  const interest = keywords.map((kw) => {
    const hits = ranked.filter((r) => matchKeyword(r.title + ' ' + r.body, kw));
    const uniq = [...new Map(hits.map((h) => [h.url, h])).values()];
    return { source: 'yonhap_rank', keyword: kw, count: uniq.length, rankDays: new Set(hits.map((h) => h.date)).size,
      bestRank: hits.length ? Math.min(...hits.map((h) => h.rank)) : null,
      countBasis: `날짜별 많이 본 뉴스(${opt.sections.join('·')}) 순위에 오른 기사 수`,
      items: hits.map(({ body, ...h }) => h) };
  });
  for (const i of interest) log(`연합뉴스 순위 [${i.keyword}]: ${i.count}건${i.bestRank ? `, 최고 ${i.bestRank}위` : ''}`);
  return { interest };
}

// ---------- 네이버 뉴스 (공식 검색 API만. news.naver.com·search.naver.com 화면은 robots.txt가 금지) ----------
// API는 최신순 최대 1,000건까지만 주므로, 기간 내 기사가 그보다 많으면 '1,000건 이상'으로 표시한다.
import { naver as naverSearch } from '../collectors.js';
export async function naverNews({ keywords, start, end }, log) {
  if (!process.env.NAVER_CLIENT_ID || !process.env.NAVER_CLIENT_SECRET) { log('네이버 뉴스: API 키 없음(.env) — 건너뜀'); return { skipped: 'NAVER_CLIENT_ID/SECRET 없음(.env). 네이버 화면 수집은 robots.txt 금지라 API로만 수집' }; }
  const interest = [];
  for (const kw of keywords) {
    const r = await naverSearch({ keywords: [kw], start, end }, null, () => {});
    if (r.skipped) return { skipped: r.skipped };
    const capped = r.length >= 1000;
    interest.push({ source: 'news', outlet: '네이버 뉴스(검색 API)', keyword: kw, count: r.length, capped,
      countBasis: capped ? '검색 API 최신순 1,000건 한도 도달(실제는 더 많음)' : '검색 API 기간 내 기사 수(제목·요약 검색)',
      items: r.slice(0, 200).map(({ title, url, date, org }) => ({ title, url, date, org })) });
    log(`네이버 뉴스 [${kw}]: ${r.length}건${capped ? ' 이상' : ''}`);
  }
  return { interest };
}
