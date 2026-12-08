// 민심 레이더 검색 키워드: 목록(config/keywords_v3.json), 제목 맞추기, 추천
import path from 'node:path';
import fs from 'node:fs';
import { ROOT, RUNS, readJson } from '../util.js';
import { runClaude, extractJson } from '../claude.js';

export const KEYWORD_FILE = path.join(ROOT, 'config', 'keywords_v3.json');
export const keywordConfig = () => readJson(KEYWORD_FILE, { groups: [], limits: {} });

// 기본으로 켜진 키워드 전체
export function defaultKeywords() {
  return [...new Set(keywordConfig().groups.flatMap((g) => g.keywords.filter((k) => !(g.off || []).includes(k))))];
}

export function cleanKeywords(list) {
  return [...new Set((Array.isArray(list) ? list : []).map((k) => String(k).replace(/\s+/g, ' ').trim()).filter((k) => k && k.length <= 30))].slice(0, 300);
}

// 제목에 키워드가 하나라도 있으면 참. 띄어쓰기가 있는 키워드는 낱말이 모두 있어야 한다. 영문은 대소문자 무시.
export function keywordMatcher(list) {
  const terms = cleanKeywords(list).map((k) => k.toLowerCase().split(' '));
  return (title) => { const t = String(title || '').toLowerCase(); return terms.some((parts) => parts.every((p) => t.includes(p))); };
}

// 추천 후보: 최근 결과의 주제별 핵심어(분석에서 뺀 주제 제외) 중, 지금 고른 키워드로는 잡히지 않는 말.
// 고른 키워드가 후보 안에 들어 있으면(예: '데이터' → '데이터센터') 넣어도 결과가 같으므로 뺀다.
// 두 글자 한국어 낱말(현장·성과·대학 등)은 너무 넓어 빼고, 세 글자 이상이거나 영문이 든 말만 남긴다.
// 일반 뉴스(많이 본 뉴스 중 과학기술이 아닌 제목)에 더 자주 나오는 말도 뺀다.
// count: 최근 결과의 과학기술 제목(보도·많이 본 뉴스)에서 그 말이 나온 제목 수
// 이미 고른 키워드로 잡히는 말인가 (고른 키워드의 낱말이 모두 들어 있으면 넣어도 결과가 같다)
export function coveredBy(selected) {
  const have = cleanKeywords(selected).map((k) => k.toLowerCase().split(' '));
  return (w) => { const x = String(w).toLowerCase(); return have.some((parts) => parts.every((part) => x.includes(part))); };
}

// 혼자서는 과학기술과 관계없는 제목까지 잡는 넓은 말
const BROAD = new Set(['협력', '교육', '중국', '미국', '일본', '국제', '글로벌', '전환', '안전', '서비스', '구축', '공공', '위험', '투자', '규제', '예산', '정책', '산업', '혁신', '지원', '개발', '미래', '시대', '기업', '활용', '확대', '강화', '추진', '성장', '경제', '시장', '인재', '전략', '국가', '정부', '협약', '센터', '사업', '제도', '법안', '개정']);
export function frequentCandidates(selected, n = 30) {
  const covered = coveredBy(selected);
  const runs = fs.existsSync(RUNS) ? fs.readdirSync(RUNS).filter((d) => fs.existsSync(path.join(RUNS, d, '현황.json'))).sort().reverse() : [];
  if (!runs.length) return { run: null, items: [] };
  const dir = path.join(RUNS, runs[0]);
  const R = readJson(path.join(dir, '현황.json'), {});
  const ex = (readJson(path.join(ROOT, 'config', 'topics_v3.json'), {}).exclude || []).map((x) => new RegExp(x.match));
  const titles = [...(readJson(path.join(dir, '원자료', '1_제목.json'), {}).docs || []).map((d) => d.title), ...new Set((R.boards?.articles?.all || []).map((a) => a.title))];
  const words = [...new Set((R.topics || []).flatMap((t) => t.keywords || []).map((w) => String(w).trim()))]
    .filter((w) => w.length >= 2 && w.length <= 20 && !BROAD.has(w) && !covered(w) && !ex.some((re) => re.test(w)));
  const isST = keywordMatcher(selected);
  const rankCache = readJson(path.join(RUNS, '_누적', '원자료', '연합뉴스_많이본뉴스.json'), { days: {} });
  const general = [...new Set(Object.values(rankCache.days).flatMap((d) => Object.values(d).flat().map((x) => x.title)))].filter((t) => !isST(t));
  const has = (list, w) => list.filter((t) => t.toLowerCase().includes(w.toLowerCase())).length;
  const items = words.filter((w) => (w.replace(/\s/g, '').length >= 3 || /[A-Za-z]/.test(w)) && !/^[\d.,]+/.test(w))
    .map((w) => ({ keyword: w, count: has(titles, w), general: has(general, w) }))
    .filter((x) => x.count > 0 && x.general <= x.count)
    .sort((a, b) => b.count - a.count).slice(0, n).map(({ keyword, count }) => ({ keyword, count }));
  return { run: runs[0], period: R.start && `${R.start}~${R.end}`, items };
}

// Claude Code 가 빠진 과학기술정책 키워드를 추천한다 (사람이 골라서 넣는다)
export async function suggestKeywords(selected, { hint = '' } = {}) {
  const groups = keywordConfig().groups.map((g) => g.name);
  const freq = frequentCandidates(selected, 40).items.map((x) => x.keyword);
  const prompt = `너는 우리나라 과학기술정책 연구 보조원이다. 언론 기사·정부 보도자료 '제목'에서 과학기술정책 관련 글을 골라내기 위한 검색 키워드 목록을 보완하려 한다.
지금 키워드(제목에 하나라도 있으면 모은다): ${cleanKeywords(selected).join(', ')}
최근 과학기술 기사 제목에 자주 나온 낱말(참고): ${freq.join(', ') || '(없음)'}
${hint ? `사용자가 더 보고 싶은 분야: ${hint}\n` : ''}
지금 목록에 없지만 제목에 자주 쓰이는 우리나라 과학기술정책 키워드를 20개 추천하라.
- 정책·제도·기관·기술 이름 위주(예: 기관 약칭, 법·제도 이름, 신기술 이름). 지금 키워드와 뜻이 같거나 지금 키워드를 글자 그대로 포함하는 말(예: '데이터'가 있으면 '데이터센터')은 빼라 — 넣어도 더 잡히는 제목이 없다.
- 너무 넓어서 과학기술과 관계없는 제목까지 잡히는 말(예: '정책', '산업', '혁신')은 빼라.
- group 은 다음 중 하나: ${groups.join(', ')}, 기타
- why 는 15자 안팎.
출력은 JSON 배열만: [{"keyword":"...","group":"...","why":"..."}]`;
  const r = await runClaude(prompt, { maxTurns: 1, timeoutMs: 3 * 60 * 1000 });
  const raw = extractJson(r.text);
  const covered = coveredBy(selected);
  return (Array.isArray(raw) ? raw : []).map((x) => ({ keyword: String(x.keyword || '').trim(), group: groups.includes(x.group) ? x.group : '기타', why: String(x.why || '').slice(0, 40) }))
    .filter((x) => x.keyword && x.keyword.length <= 30 && !covered(x.keyword)).slice(0, 20);
}
