// 유튜브 수집기 (YouTube Data API v3, 키 필요).
// 검색(search.list, 100단위) 대신 채널 업로드 목록(playlistItems, 1단위)을 기간만큼 훑고
// 제목·설명 앞부분에 검색어가 있는 영상만 고른다. 작성자 이름은 받지도 저장하지도 않는다.
import { fetchText, readJson, ROOT } from '../util.js';
import path from 'node:path';
import { inRange, matchKeyword } from './common.js';

const API = 'https://www.googleapis.com/youtube/v3/';

export async function youtube({ keywords, start, end }, log) {
  const key = process.env.YOUTUBE_API_KEY;
  if (!key) { log('유튜브: YOUTUBE_API_KEY 없음 — 건너뜀'); return { skipped: 'YOUTUBE_API_KEY 없음(.env)' }; }
  const cfg = readJson(path.join(ROOT, 'config', 'youtube_channels.json'), { channels: [], limits: {} });
  const lim = { maxPagesPerChannel: 80, commentVideosPerKeyword: 5, commentsPerVideo: 100, ...cfg.limits };
  let units = 0;
  const call = async (method, params) => {
    const qs = new URLSearchParams({ ...params, key }).toString();
    const { status, text } = await fetchText(API + method + '?' + qs, { timeout: 30000 });
    units += 1;
    let j; try { j = JSON.parse(text); } catch { throw new Error(`${method} 응답 해석 실패(${status})`); }
    if (j.error) { const e = new Error(`${method}: ${j.error.errors?.[0]?.reason || ''} ${j.error.message}`.trim()); e.reason = j.error.errors?.[0]?.reason; throw e; }
    return j;
  };

  // 1) 채널별 업로드 목록에서 기간 안의 영상 (업로드 재생목록 ID = 채널 ID의 UC → UU)
  const videos = [];
  const partial = [];
  for (const ch of cfg.channels) {
    let pageToken = '', pages = 0, reachedStart = false;
    while (pages < lim.maxPagesPerChannel) {
      let j;
      try {
        j = await call('playlistItems', { part: 'snippet,contentDetails', playlistId: 'UU' + ch.id.slice(2), maxResults: 50, ...(pageToken && { pageToken }) });
      } catch (e) {
        if (['quotaExceeded', 'badRequest', 'keyInvalid', 'forbidden'].includes(e.reason)) throw e; // 키·할당량 문제는 전체 중단
        log(`유튜브 ${ch.name}: ${e.message} — 이 채널만 건너뜀`); pageToken = ''; break;
      }
      pages++;
      for (const it of j.items || []) {
        const date = (it.contentDetails?.videoPublishedAt || it.snippet?.publishedAt || '').slice(0, 10);
        if (date && date < start) { reachedStart = true; continue; }
        if (!inRange(date, start, end)) continue;
        videos.push({ id: it.contentDetails.videoId, title: it.snippet.title, desc: (it.snippet.description || '').slice(0, 300), date, channel: ch.name, channelKind: ch.kind });
      }
      pageToken = j.nextPageToken;
      if (reachedStart || !pageToken) break;
    }
    if (!reachedStart && pageToken) partial.push(ch.name);
  }
  if (partial.length) log(`유튜브: 쪽 수 한도(${lim.maxPagesPerChannel}) 때문에 기간 앞부분을 다 못 본 채널 — ${partial.join(', ')}`);

  // 2) 검색어와 맞는 영상만 남기고 공개 통계(조회수·좋아요·댓글 수)를 받는다
  const byKw = Object.fromEntries(keywords.map((k) => [k, videos.filter((v) => matchKeyword(v.title + ' ' + v.desc, k))]));
  const ids = [...new Set(Object.values(byKw).flat().map((v) => v.id))];
  const stats = {};
  for (let i = 0; i < ids.length; i += 50) {
    const j = await call('videos', { part: 'statistics', id: ids.slice(i, i + 50).join(','), maxResults: 50 });
    for (const v of j.items || []) stats[v.id] = v.statistics;
  }
  const num = (x) => (x === undefined ? null : Number(x)); // 비공개 값은 null (0으로 채우지 않음)

  const interest = [], reactions = [];
  const commented = new Set();
  for (const kw of keywords) {
    const items = byKw[kw].map((v) => ({ title: v.title, url: `https://www.youtube.com/watch?v=${v.id}`, date: v.date, channel: v.channel, channelKind: v.channelKind,
      views: num(stats[v.id]?.viewCount), likes: num(stats[v.id]?.likeCount), comments: num(stats[v.id]?.commentCount), _id: v.id }))
      .sort((a, b) => (b.views ?? -1) - (a.views ?? -1));
    const sum = (f) => items.reduce((s, x) => s + (x[f] ?? 0), 0);
    interest.push({ source: 'youtube', keyword: kw, count: items.length, views: sum('views'), likes: sum('likes'), comments: sum('comments'),
      hiddenLikes: items.filter((x) => x.likes === null).length, items: items.map(({ _id, ...x }) => x) });

    // 3) 조회수 상위 영상의 댓글 (관련도순 상위). 같은 영상은 한 번만 받는다.
    for (const v of items.filter((x) => (x.comments ?? 0) > 0).slice(0, lim.commentVideosPerKeyword)) {
      if (commented.has(v._id)) { // 다른 검색어에서 이미 받은 영상: 다시 요청하지 않고 검색어만 바꿔 붙인다
        // 앞 검색어에서 댓글을 0건 받은 영상이면 붙일 것이 없다(채림 리뷰 #16-4: 여기서 undefined 오류가 났음)
        const first = reactions.find((r) => r.videoId === v._id)?.keyword;
        if (first) reactions.push(...reactions.filter((r) => r.videoId === v._id && r.keyword === first).map((r) => ({ ...r, keyword: kw })));
        continue;
      }
      try {
        const j = await call('commentThreads', { part: 'snippet', videoId: v._id, maxResults: Math.min(100, lim.commentsPerVideo), order: 'relevance', textFormat: 'plainText' });
        for (const t of j.items || []) {
          const c = t.snippet.topLevelComment.snippet;
          reactions.push({ source: 'youtube', keyword: kw, videoId: v._id, context: v.title, channel: v.channel,
            url: `https://www.youtube.com/watch?v=${v._id}&lc=${t.id}`, date: (c.publishedAt || '').slice(0, 10),
            text: c.textOriginal || c.textDisplay || '', likes: c.likeCount ?? null, replies: t.snippet.totalReplyCount ?? 0 });
        }
        commented.add(v._id);
      } catch (e) {
        if (e.reason === 'commentsDisabled') continue;
        if (e.reason === 'quotaExceeded') { log('유튜브: 오늘 할당량 소진 — 댓글 수집 중단'); break; }
        log(`유튜브 댓글 오류(${v.title.slice(0, 20)}…): ${e.message}`);
      }
    }
    log(`유튜브 [${kw}]: 영상 ${items.length}건, 조회수 합 ${sum('views').toLocaleString()}`);
  }
  log(`유튜브: 할당량 ${units}단위 사용, 댓글 ${reactions.length}건`);
  return { interest, reactions, meta: { quotaUnits: units, channels: cfg.channels.length, videosInRange: videos.length, partialChannels: partial } };
}
