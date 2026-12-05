// v3 수집기 공용 도구. 수집기는 실제로 받은 값만 돌려준다(추정·대체값 없음).
import { execFile } from 'node:child_process';
import { fetchText, sleep, stripTags, decodeEntities } from '../util.js';

// v3 수집기는 브라우저인 척하지 않고 수집 프로그램임을 밝힌다(채림 리뷰 #16, 한국경제 봇 확인 화면 사례).
export const TOOL_UA = 'policy-trends-collector/0.3';

export const inRange = (d, s, e) => !!d && d >= s && d <= e;

// 검색어의 낱말이 모두 들어 있으면 일치로 본다 ("인공지능 기본법" → '인공지능'과 '기본법' 모두 포함)
export function matchKeyword(text = '', kw = '') {
  const t = text.toLowerCase().replace(/\s+/g, ' ');
  return kw.toLowerCase().split(/\s+/).filter(Boolean).every((w) => t.includes(w));
}

// 사이트별 요청 간격(robots.txt Crawl-delay 등)을 지키는 fetch
const lastHit = new Map();
export async function politeFetch(url, delayMs = 1000, opts = {}) {
  const host = new URL(url).hostname;
  const wait = (lastHit.get(host) || 0) + delayMs - Date.now();
  if (wait > 0) await sleep(wait);
  lastHit.set(host, Date.now());
  const o = { ...opts, headers: { 'User-Agent': TOOL_UA, ...(opts.headers || {}) } };
  if (o.curl) return curlText(url, o);
  return fetchText(url, o);
}

// 인증서 묶음 문제로 Node가 연결하지 못하는 사이트(예: msit.go.kr)는 운영체제 curl로 받는다.
// 인증서 검사는 끄지 않는다(Windows는 운영체제 인증서 저장소로 검사).
function curlText(url, { timeout = 20000, headers = {} } = {}) {
  return new Promise((resolve) => {
    const args = ['-sSL', '--compressed', '-m', String(Math.ceil(timeout / 1000)), '-A', headers['User-Agent'] || TOOL_UA, '-w', '\n%{http_code}', url];
    execFile(process.platform === 'win32' ? 'curl.exe' : 'curl', args, { encoding: 'utf8', maxBuffer: 20 * 1024 * 1024, windowsHide: true }, (err, stdout = '') => {
      const i = stdout.lastIndexOf('\n');
      const status = err && !stdout ? 0 : Number(stdout.slice(i + 1)) || 0;
      resolve({ status, url, text: i >= 0 ? stdout.slice(0, i) : stdout, contentType: '' });
    });
  });
}

export const clean = (html = '') => decodeEntities(stripTags(html)).replace(/\s+/g, ' ').trim();

// "2026. 11. 30. 23:29", "2026.12.03 17:10", "2026-12-05" → "2026-12-05"
export function ymdLoose(s = '') {
  const m = s.match(/(20\d{2})\s*[.\-/]\s*(\d{1,2})\s*[.\-/]\s*(\d{1,2})/);
  return m ? `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` : '';
}
