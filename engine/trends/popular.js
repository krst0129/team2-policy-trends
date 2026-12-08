// 대중 관심 근거: 연합뉴스 '날짜별 많이 본 뉴스' 순위 전체 목록 (현황 2·3).
// 공개 화면을 헤드리스 브라우저로 열어 순위 목록만 읽는다(기사 본문 화면은 열지 않는다 — 열면 조회수가 오른다).
// 지난 날짜의 순위는 바뀌지 않으므로 날짜·섹션별로 보관해 두고, 없는 날짜만 새로 읽는다.
import fs from 'node:fs';
import path from 'node:path';
import { readJson, writeJson, RUNS, ROOT, decodeEntities } from '../util.js';
import { openBrowser } from './browser.js';

const CACHE = path.join(RUNS, '_누적', '원자료', '연합뉴스_많이본뉴스.json'); // .gitignore 대상
const SECTION_NAME = { all: '종합', economy: '경제', society: '사회' };

function* days(start, end) { for (let d = new Date(end + 'T00:00:00Z'); d >= new Date(start + 'T00:00:00Z'); d = new Date(d - 864e5)) yield d.toISOString().slice(0, 10); }

// 반환: { rows:[{date,section,sectionName,rank,listSize,title,url}], days, missing:[날짜] }
export async function yonhapRanked({ start, end }, log = () => {}) {
  const opt = { sections: ['all', 'economy', 'society'], ...readJson(path.join(ROOT, 'config', 'news_sources.json'), {}).yonhapRank };
  const cache = readJson(CACHE, { days: {} }); // days[date][section] = [{title,url}]
  const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
  const want = [...days(start, end)];
  // 오늘 순위는 아직 바뀌는 중이라 보관하지 않고 매번 새로 읽는다
  const need = want.filter((d) => d >= today || opt.sections.some((s) => !cache.days[d]?.[s]));
  if (need.length) {
    log(`연합뉴스 많이 본 뉴스: ${need.length}일 새로 읽음 (보관분 ${want.length - need.length}일)`);
    const b = await openBrowser();
    try {
      await b.withPage('https://www.yna.co.kr/theme/mostviewed/date', async (p) => {
        const pick = () => p.eval("document.querySelector('.txt-pick')?.textContent.trim()");
        const prev = async () => { const before = await pick(); await p.eval("document.querySelector('.btn-dir005-prev').click()"); return (await p.waitUntil(`document.querySelector('.txt-pick')?.textContent.trim() !== ${JSON.stringify(before)}`, 15000)) && (await p.sleep(1800), true); };
        const earliest = need[need.length - 1];
        let d = (await pick() || '').replace(/\./g, '-');
        while (d > end) { if (!(await prev())) throw new Error('이전 날짜로 이동 실패'); d = (await pick()).replace(/\./g, '-'); }
        while (d >= earliest) {
          if (need.includes(d)) {
            for (const sec of opt.sections) {
              await p.eval(`(document.querySelector('.tab-type02 a[href="#${sec}"]')||{click(){}}).click()`);
              await p.sleep(1500);
              const list = await p.eval(`[...document.querySelectorAll('[data-share-title]')].map(e => ({ t: e.dataset.shareTitle, u: e.dataset.shareUrl }))`) || [];
              (cache.days[d] ||= {})[sec] = list.map((x) => ({ title: decodeEntities(x.t || ''), url: (x.u || '').split('?')[0] }));
            }
            if (d < today) { fs.mkdirSync(path.dirname(CACHE), { recursive: true }); writeJson(CACHE, cache); }
          }
          if (!(await prev())) break;
          d = (await pick()).replace(/\./g, '-');
        }
      }, { settle: 2500 });
    } finally { await b.close(); }
  }
  const rows = [], missing = [];
  for (const d of want) {
    if (!cache.days[d]) { missing.push(d); continue; }
    for (const sec of opt.sections) {
      const list = cache.days[d][sec] || [];
      // 같은 날·같은 섹션에 같은 기사가 두 번 있으면 높은 순위 하나만
      const seen = new Set();
      list.forEach((x, i) => { if (!x.url || seen.has(x.url)) return; seen.add(x.url); rows.push({ date: d, section: sec, sectionName: SECTION_NAME[sec] || sec, rank: i + 1, listSize: list.length, title: x.title, url: x.url }); });
    }
  }
  log(`연합뉴스 많이 본 뉴스: ${want.length - missing.length}일 × ${opt.sections.length}개 분야, 순위 기사 ${rows.length}건${missing.length ? ` (못 읽은 날 ${missing.length}일)` : ''}`);
  return { rows, days: want.length - missing.length, missing, sections: opt.sections.map((s) => SECTION_NAME[s] || s) };
}
