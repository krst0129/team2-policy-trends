// 보도량 수집기 (키 불필요): 헬로디디 기사 수, 정책브리핑 보도자료 수.
// 기사 본문은 받지 않고 제목·링크·날짜만 남긴다.
import { politeFetch, clean, ymdLoose, inRange } from './common.js';
import { koreakr as koreakrSearch } from '../collectors.js';

// 헬로디디: robots.txt Crawl-delay 10초. 기간 검색이 되어 검색어마다 1쪽(최대 20건 목록)만 받는다.
// 건수는 화면의 total 값(기간 내 전체 검색 결과 수)을 쓴다.
export async function hellodd({ keywords, start, end }, log) {
  const interest = [];
  for (const kw of keywords) {
    const url = `https://www.hellodd.com/news/articleList.html?sc_word=${encodeURIComponent(kw)}&view_type=sm&sc_sdate=${start}&sc_edate=${end}&page=1`;
    const { status, text } = await politeFetch(url, 10000);
    if (status !== 200) { log(`헬로디디 [${kw}]: 응답 ${status} — 건너뜀`); interest.push({ source: 'hellodd', keyword: kw, count: null, error: `HTTP ${status}`, items: [] }); continue; }
    const total = Number(text.match(/total=(\d+)/)?.[1] ?? NaN);
    const items = [];
    for (const li of text.split('<li>').slice(1)) {
      const m = li.match(/<h4 class="titles"><a href="(\/news\/articleView\.html\?idxno=\d+)"[^>]*>([\s\S]*?)<\/a>/);
      if (!m) continue;
      const date = ymdLoose(li.match(/<em>(20\d{2}\.\d{2}\.\d{2} [\d:]+)<\/em>/)?.[1] || '');
      if (!inRange(date, start, end)) continue;
      items.push({ title: clean(m[2]), url: 'https://www.hellodd.com' + m[1], date, org: '헬로디디' });
    }
    // total을 못 읽으면 실제로 본 목록 건수만 쓰고 그렇다고 표시한다
    const count = Number.isFinite(total) ? total : items.length;
    interest.push({ source: 'hellodd', keyword: kw, count, countBasis: Number.isFinite(total) ? '검색 결과 총수' : '1쪽 목록 건수(총수 확인 불가)', url, items });
    log(`헬로디디 [${kw}]: ${count}건`);
  }
  return { interest };
}

// 정책브리핑: v2 수집기를 그대로 쓰고 건수만 센다 (최대 10쪽).
export async function koreakr({ keywords, start, end }, log) {
  const interest = [];
  for (const kw of keywords) {
    const r = await koreakrSearch({ keywords: [kw], start, end }, null, () => {});
    const seen = new Set();
    const items = r.filter((c) => !seen.has(c.url) && seen.add(c.url)).map(({ title, url, date, org }) => ({ title, url, date, org }));
    const capped = r.length >= 200; // 10쪽 × 20건 한도에 닿음 → 실제는 그보다 많다
    interest.push({ source: 'koreakr', keyword: kw, count: items.length, capped, countBasis: capped ? '보도자료 목록 건수(10쪽 한도 도달, 실제는 더 많음)' : '보도자료 목록 건수', items });
    log(`정책브리핑 [${kw}]: 보도자료 ${items.length}건${capped ? ' 이상(쪽 한도)' : ''}`);
  }
  return { interest };
}
