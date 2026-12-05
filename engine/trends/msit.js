// 과학기술정보통신부 보도자료 목록 (키 불필요). robots.txt는 통합검색(/search/)만 막고 게시판은 허용.
// 제목·날짜·링크만 저장한다. 목록에 함께 나오는 담당 부서·담당자 이름·연락처는 저장하지 않는다.
import { politeFetch, clean, inRange, matchKeyword } from './common.js';

const LIST = 'https://www.msit.go.kr/bbs/list.do?sCode=user&mPid=208&mId=307';
const VIEW = 'https://www.msit.go.kr/bbs/view.do?sCode=user&mPid=208&mId=307&bbsSeqNo=94&nttSeqNo=';
const DELAY = 1000;
const MAX_PAGES = 40; // 쪽당 10건

export async function msitReleases({ start, end }, log = () => {}) {
  const out = [];
  let reachedStart = false;
  for (let page = 1; page <= MAX_PAGES && !reachedStart; page++) {
    const { status, text } = await politeFetch(`${LIST}&pageIndex=${page}`, DELAY, { curl: true });
    if (status !== 200) { log(`과기정통부 보도자료 ${page}쪽 응답 ${status}`); break; }
    // 등록일은 화면 스크립트가 채운다: $('#td_'+'REG_DT'+'_3').html('2026-12-03')
    const dates = {};
    for (const m of text.matchAll(/'REG_DT'\+'_(\d+)'\)\.html\('(\d{4}-\d{2}-\d{2})'\)/g)) dates[m[1]] ||= m[2];
    const rows = [...text.matchAll(/nttSeqNo=(\d+)" onclick="fn_detail[\s\S]*?<p class="title" id="td_NTT_SJ_(\d+)">([\s\S]*?)<\/p>/g)];
    if (!rows.length) break;
    for (const [, seq, idx, title] of rows) {
      const date = dates[idx] || '';
      if (!date) continue; // 상단 고정 글 등 날짜 없는 줄
      if (date < start) { reachedStart = true; continue; }
      if (!inRange(date, start, end)) continue;
      if (!out.some((x) => x.seq === seq)) out.push({ seq, title: clean(title), date, url: VIEW + seq, org: '과학기술정보통신부' });
    }
  }
  log(`과기정통부 보도자료: 기간 내 ${out.length}건${reachedStart ? '' : ` (쪽 한도 ${MAX_PAGES} 도달)`}`);
  return out.map(({ seq, ...x }) => x);
}

// 수집 묶음용: 정책(검색어)별 보도자료 수와 목록
export async function msit({ keywords, start, end }, log) {
  const all = await msitReleases({ start, end }, log);
  const interest = keywords.map((kw) => {
    const items = all.filter((x) => matchKeyword(x.title, kw));
    return { source: 'msit', keyword: kw, count: items.length, countBasis: '과기정통부 보도자료 제목 일치', items };
  });
  return { interest, meta: { releases: all } };
}
