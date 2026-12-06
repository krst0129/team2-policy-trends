// 기간 안의 과학기술 관련 기사·보도자료 제목 모으기 (현황 1·2·3의 바탕). 본문은 받지 않는다.
// - 기간 전체를 받는 출처(full): 과기정통부 보도자료, 정책브리핑 보도자료, 중앙일보 날짜별 사이트맵, 헬로디디 기간 목록
// - 일부 기간만 있는 출처(partial): RSS 누적 보관함(연합뉴스·전자신문·지디넷·머니투데이·동아일보·브릿지경제)
import path from 'node:path';
import { readJson, RUNS } from '../util.js';
import { politeFetch, clean, ymdLoose, inRange } from './common.js';
import { msitReleases } from './msit.js';
import { parseFeed } from './news.js';

// 과학기술정책과 관련 있을 만한 제목만 남긴다 (넓게 거르고, 정책 여부는 주제 분류 단계에서 Claude가 판단)
export const ST = /과학|기술|과기|AI|인공지능|R&D|연구|반도체|우주|누리호|양자|원전|원자력|SMR|바이오|데이터|통신|디지털|플랫폼|해킹|개인정보|보안|창업|사업화|특허|이공계|KAIST|카이스트|과기원|출연연|소프트웨어|로봇|배터리|이차전지|수소|탄소|에너지|전파|주파수|사이버|GPU|클라우드|딥페이크|자율주행|드론|핵융합|딥테크|스타트업|벤처|6G|5G|위성|방송|알고리즘|첨단/;

const OUTLET = { yonhap: '연합뉴스', etnews: '전자신문', zdnet: '지디넷코리아', mt: '머니투데이', donga: '동아일보', viva100: '브릿지경제' };
function* days(start, end) { for (let d = new Date(end + 'T00:00:00Z'); d >= new Date(start + 'T00:00:00Z'); d = new Date(d - 864e5)) yield d.toISOString().slice(0, 10); }

// 정책브리핑 보도자료 목록 (robots.txt Allow /). 쪽당 약 20건, 최신순.
async function koreakrReleases({ start, end }, log) {
  const out = [];
  for (let page = 1; page <= 400; page++) {
    const { status, text } = await politeFetch(`https://www.korea.kr/briefing/pressReleaseList.do?pageIndex=${page}&startDate=${start}&endDate=${end}&period=direct`, 1000);
    if (status !== 200) { log(`정책브리핑 ${page}쪽 응답 ${status}`); break; }
    const rows = [...text.matchAll(/<a href="\/briefing\/pressReleaseView\.do\?newsId=(\d+)[^"]*">\s*<span class="text">\s*<strong>([\s\S]*?)<\/strong>[\s\S]*?<span class="source">\s*<span>([\d.]+)<\/span>\s*<span>([^<]*)<\/span>/g)];
    if (!rows.length) break;
    let older = false;
    for (const [, id, title, d, org] of rows) {
      const date = ymdLoose(d);
      if (date && date < start) { older = true; continue; }
      if (!inRange(date, start, end)) continue;
      out.push({ title: clean(title).replace(/^\((참고|보도)자료\)\s*/, ''), date, url: `https://www.korea.kr/briefing/pressReleaseView.do?newsId=${id}`, org: clean(org) });
    }
    if (older) break;
  }
  log(`정책브리핑 보도자료: 기간 내 ${out.length}건 (전 부처)`);
  return out;
}

// 헬로디디 기간 목록 (robots.txt Crawl-delay 10초)
async function helloddList({ start, end }, log) {
  const out = [];
  for (let page = 1; page <= 60; page++) {
    const { status, text } = await politeFetch(`https://www.hellodd.com/news/articleList.html?view_type=sm&sc_sdate=${start}&sc_edate=${end}&page=${page}`, 10000);
    if (status !== 200) { log(`헬로디디 ${page}쪽 응답 ${status}`); break; }
    let n = 0;
    for (const li of text.split('<li>').slice(1)) {
      const m = li.match(/<h4 class="titles"><a href="(\/news\/articleView\.html\?idxno=\d+)"[^>]*>([\s\S]*?)<\/a>/);
      if (!m) continue;
      const date = ymdLoose(li.match(/<em>(20\d{2}\.\d{2}\.\d{2} [\d:]+)<\/em>/)?.[1] || '');
      n++;
      if (inRange(date, start, end)) out.push({ title: clean(m[2]), date, url: 'https://www.hellodd.com' + m[1] });
    }
    if (n < 20) break;
  }
  log(`헬로디디: 기간 내 ${out.length}건`);
  return out;
}

async function joongangDays({ start, end }, log) {
  const out = [];
  for (const d of days(start, end)) {
    const { status, text } = await politeFetch(`https://www.joongang.co.kr/sitemap/articles/${d.slice(0, 4)}/${d.replace(/-/g, '')}`, 1200);
    if (status === 200) out.push(...parseFeed(text).map((x) => ({ title: x.title, date: x.date || d, url: x.url })).filter((x) => inRange(x.date, start, end)));
  }
  log(`중앙일보: 기간 내 ${out.length}건`);
  return out;
}

// 반환: { docs:[{title,date,url,source,outlet,kind:'gov'|'press',full}], sources:[{outlet,kind,full,since,total,st}] }
export async function gatherTitles({ start, end, match = (t) => ST.test(t) }, log = () => {}) {
  const docs = [], sources = [];
  const push = (list, outlet, kind, full, since = start) => {
    const st = list.filter((x) => x.title && match(x.title));
    sources.push({ outlet, kind, full, since, total: list.length, st: st.length });
    for (const x of st) docs.push({ title: x.title.slice(0, 160), date: x.date, url: x.url, outlet, kind, full, ...(x.org && { org: x.org }) });
  };
  const safe = async (name, fn) => { try { return await fn(); } catch (e) { log(`${name} 오류: ${e.message}`); sources.push({ outlet: name, error: e.message }); return null; } };

  const msit = await safe('과기정통부', () => msitReleases({ start, end }, log));
  if (msit) push(msit, '과기정통부 보도자료', 'gov', true);
  const kr = await safe('정책브리핑', () => koreakrReleases({ start, end }, log));
  if (kr) push(kr, '정책브리핑 보도자료', 'gov', true);
  const ja = await safe('중앙일보', () => joongangDays({ start, end }, log));
  if (ja) push(ja, '중앙일보', 'press', true);
  const hd = await safe('헬로디디', () => helloddList({ start, end }, log));
  if (hd) push(hd, '헬로디디', 'press', true);
  // RSS 누적분: 수집을 시작한 날 이후만 있다
  const arc = readJson(path.join(RUNS, '_누적', '원자료', '뉴스기사.json'), { since: {}, items: {} });
  for (const [id, name] of Object.entries(OUTLET)) {
    const since = arc.since[id] || end;
    const list = Object.values(arc.items).filter((x) => x.outlet === id && inRange(x.date, start, end));
    push(list, name, 'press', since <= start, since > start ? since : start);
  }

  // 같은 링크는 하나만. 정부 보도자료는 과기정통부 게시판과 정책브리핑에 같은 글이 함께 실리므로 제목으로도 한 번만 센다.
  const seenUrl = new Set(), seenGov = new Set();
  const key = (t) => t.replace(/[\s"'“”‘’·…,.]/g, '');
  const out = docs.filter((d) => {
    if (seenUrl.has(d.url)) return false; seenUrl.add(d.url);
    if (d.kind === 'gov') { const k = key(d.title); if (seenGov.has(k)) return false; seenGov.add(k); }
    return true;
  });
  log(`과학기술 관련 제목: ${out.length}건 (기간 전체 출처 ${out.filter((d) => d.full).length}건, 일부 기간 출처 ${out.filter((d) => !d.full).length}건)`);
  return { docs: out, sources };
}
