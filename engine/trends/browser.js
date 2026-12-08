// 스크립트로 그려지는 공개 화면을 읽는 헤드리스 브라우저 (Edge/Chrome, 설치 프로그램 추가 없음).
// 사람이 브라우저로 여는 것과 같은 공개 화면만 연다. 로그인·봇 확인 화면(캡차 등)은 넘기지 않고 실패로 돌려준다.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sleep } from '../util.js';

const CANDIDATES = [
  process.env.BROWSER_BIN,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean);

export function findBrowser() { return CANDIDATES.find((p) => fs.existsSync(p)) || null; }

const BOT_WALL = /challenge-platform|captcha|Just a moment|Access Denied/i;

export async function openBrowser() {
  const bin = findBrowser();
  if (!bin) throw new Error('Edge/Chrome을 찾지 못함 (.env 의 BROWSER_BIN 으로 지정 가능)');
  const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'trends-browser-'));
  const proc = spawn(bin, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0', `--user-data-dir=${prof}`, 'about:blank'], { stdio: 'ignore' });
  let port;
  for (let i = 0; i < 100 && !port; i++) { // 브라우저가 쓴 포트 번호 파일을 기다린다
    await sleep(100);
    try { port = fs.readFileSync(path.join(prof, 'DevToolsActivePort'), 'utf8').split('\n')[0].trim(); } catch { /* 아직 없음 */ }
  }
  if (!port) { proc.kill(); throw new Error('헤드리스 브라우저 시작 실패'); }
  const base = `http://127.0.0.1:${port}`;

  // 페이지 하나를 열고 fn(page)을 실행한다. page.eval(식) 은 화면 안에서 자바스크립트 식을 계산해 값을 돌려준다.
  async function withPage(url, fn, { waitFor = null, timeout = 25000, settle = 1500 } = {}) {
    const t = await (await fetch(`${base}/json/new?about:blank`, { method: 'PUT' })).json();
    const ws = new WebSocket(t.webSocketDebuggerUrl);
    await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = () => no(new Error('브라우저 연결 실패')); });
    let id = 0; const pending = new Map();
    ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); } };
    const send = (method, params = {}) => new Promise((ok) => { const i = ++id; pending.set(i, ok); ws.send(JSON.stringify({ id: i, method, params })); });
    const evalJs = async (expr) => (await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result?.result?.value;
    const waitUntil = async (expr, ms = timeout) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await evalJs(expr)) return true; await sleep(300); } return false; };
    try {
      await send('Page.navigate', { url });
      await waitUntil(`document.readyState === 'complete'${waitFor ? ` && !!document.querySelector(${JSON.stringify(waitFor)})` : ''}`);
      await sleep(settle);
      const head = await evalJs('document.documentElement.outerHTML.slice(0, 5000)') || '';
      if (BOT_WALL.test(head)) throw new Error('봇 확인 화면 — 수집하지 않음');
      return await fn({ eval: evalJs, waitUntil, html: () => evalJs('document.documentElement.outerHTML'), sleep });
    } finally {
      ws.close();
      await fetch(`${base}/json/close/${t.id}`).catch(() => {});
    }
  }

  const getHtml = (url, opts) => withPage(url, (p) => p.html(), opts);

  async function close() {
    proc.kill();
    await sleep(500);
    try { fs.rmSync(prof, { recursive: true, force: true }); } catch { /* 브라우저가 아직 잡고 있으면 남겨 둔다 */ }
  }
  return { withPage, getHtml, close };
}
