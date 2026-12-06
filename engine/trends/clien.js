// 클리앙 수집기 (키 불필요). 작성자 이름·아이디는 저장하지 않는다.
// robots.txt가 /service/search 와 물음표(?)가 붙은 모든 주소를 금지한다.
// 그래서 검색·다음 쪽 이동을 할 수 없고, 게시판 첫 화면(최근 글 30건)과 글 본문 주소만 연다.
// → 수집 시점 직전의 글만 보이므로 '기간' 조건을 채우지 못할 수 있다. 결과에 그대로 표시한다.
import { politeFetch, clean, inRange, matchKeyword } from './common.js';

const BOARDS = [
  { id: 'park', name: '모두의공원' },
  { id: 'news', name: '새로운소식' },
];
const DELAY = 3000;

export async function clien({ keywords, start, end }, log) {
  const reactions = [];
  const coverage = [];
  for (const b of BOARDS) {
    const { status, text } = await politeFetch(`https://www.clien.net/service/board/${b.id}`, DELAY);
    if (status !== 200) { log(`클리앙 ${b.name}: 응답 ${status}`); continue; }
    const rows = text.split('data-role="list-row"').slice(1).map((r) => ({
      sn: r.match(/data-board-sn=(\d+)/)?.[1],
      title: clean(r.match(/data-role="list-title-text" title="([^"]*)"/)?.[1] || ''),
      comments: Number(r.match(/data-comment-count=(\d+)/)?.[1] ?? NaN),
      hits: Number((r.match(/<span class="hit">([\d,]+)<\/span>/)?.[1] || '').replace(/,/g, '') || NaN),
      date: r.match(/<span class="timestamp">(\d{4}-\d{2}-\d{2})/)?.[1] || '',
    })).filter((r) => r.sn && r.title);
    const dates = rows.map((r) => r.date).filter(Boolean).sort();
    coverage.push({ board: b.name, posts: rows.length, from: dates[0] || '', to: dates.at(-1) || '' });
    for (const r of rows) {
      const kws = keywords.filter((k) => matchKeyword(r.title, k));
      if (!kws.length || !inRange(r.date, start, end)) continue;
      const url = `https://www.clien.net/service/board/${b.id}/${r.sn}`;
      const p = await politeFetch(url, DELAY);
      const body = p.status === 200 ? clean(p.text.match(/<div class="post_article[^"]*"[^>]*>([\s\S]*?)<\/article>/)?.[1] || '') : '';
      for (const kw of kws) reactions.push({ source: 'clien', keyword: kw, context: b.name, url, date: r.date, text: (r.title + ' ' + body).trim(), hits: Number.isFinite(r.hits) ? r.hits : null, comments: Number.isFinite(r.comments) ? r.comments : null });
    }
  }
  const span = coverage.map((c) => `${c.board} ${c.posts}건(${c.from}~${c.to})`).join(', ');
  log(`클리앙: 게시판 첫 화면만 확인 — ${span}; 검색어와 맞는 글 ${reactions.length}건`);
  return { reactions, meta: { note: 'robots.txt가 검색·쪽 이동 주소를 금지해 게시판 첫 화면(최근 글)만 수집', boards: coverage } };
}
