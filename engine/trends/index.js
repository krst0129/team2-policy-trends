// v3 수집 묶음: 관심도 지표(interest)와 반응 글(reactions)을 출처별로 모은다.
// 출처 하나가 실패해도 나머지는 계속하고, 실패·건너뜀 사유를 skipped 에 남긴다.
import { youtube } from './youtube.js';
import { hellodd, koreakr } from './coverage.js';
import { assembly, lawmaking } from './opinions.js';
import { clien } from './clien.js';
import { news, yonhapRank, naverNews } from './news.js';
import { msit } from './msit.js';

export const TREND_SOURCES = {
  // 유튜브: 키 발급이 어려워 분석 대상에서 뺐다(2026-12-05). sources 에 'youtube'를 직접 넣으면 실행된다.
  youtube:   { name: '유튜브(조회수·좋아요·댓글)', fn: youtube, needs: ['YOUTUBE_API_KEY'], off: true },
  hellodd:   { name: '헬로디디 보도량', fn: hellodd },
  koreakr:   { name: '정책브리핑 보도자료 수', fn: koreakr },
  msit:      { name: '과기정통부 보도자료', fn: msit },
  news:      { name: '인터넷 뉴스 보도량(언론사 8곳)', fn: news },
  naverNews: { name: '네이버 뉴스(공식 검색 API)', fn: naverNews, needs: ['NAVER_CLIENT_ID', 'NAVER_CLIENT_SECRET'] },
  yonhapRank:{ name: "연합뉴스 '많이 본 뉴스' 순위", fn: yonhapRank },
  assembly:  { name: '국회입법예고 의견', fn: assembly },
  lawmaking: { name: '국민참여입법센터 의견', fn: lawmaking },
  // 클리앙: 정치 성향이 강한 커뮤니티라 찬반 분석에서 뺐다(2026-12-05). sources 에 'clien'을 직접 넣으면 실행된다.
  clien:     { name: '클리앙', fn: clien, off: true },
};

// listOnly: 입법예고 의견 본문을 받지 않고 목록의 의견 수만 쓴다(후보가 많은 1단계용)
export async function collectTrends({ keywords, start, end, listOnly = false, sources = Object.keys(TREND_SOURCES).filter((k) => !TREND_SOURCES[k].off) }, log = console.log) {
  const out = { collectedAt: new Date().toISOString(), keywords, start, end, interest: [], reactions: [], skipped: [], meta: {} };
  for (const id of sources) {
    const s = TREND_SOURCES[id];
    if (!s) { out.skipped.push({ source: id, reason: '알 수 없는 출처' }); continue; }
    try {
      const r = await s.fn({ keywords, start, end, listOnly }, log);
      if (r.skipped) { out.skipped.push({ source: s.name, reason: r.skipped }); continue; }
      out.interest.push(...(r.interest || []));
      out.reactions.push(...(r.reactions || []));
      if (r.meta) out.meta[id] = r.meta;
    } catch (e) {
      log(`${s.name} 오류: ${e.message}`);
      out.skipped.push({ source: s.name, reason: '수집 오류: ' + e.message });
    }
  }
  return out;
}
