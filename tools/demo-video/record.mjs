// 민심 레이더 시연 녹화: 헤드리스 Edge(CDP screencast)로 장면별 동작을 재현하며 프레임과 장면 시작 시각을 남긴다.
// 사용: node record.mjs <작업폴더> <대시보드 주소>
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DIR = path.resolve(process.argv[2]);
const URL0 = process.argv[3];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const BIN = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find((p) => fs.existsSync(p));
const scenes = JSON.parse(fs.readFileSync(path.join(DIR, 'scenes.json'), 'utf8'));
const dur = JSON.parse(fs.readFileSync(path.join(DIR, 'durations.json'), 'utf8')); // {s01: 초}
const FR = path.join(DIR, 'frames'); fs.rmSync(FR, { recursive: true, force: true }); fs.mkdirSync(FR);

const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-rec-'));
const proc = spawn(BIN, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--remote-debugging-port=0', `--user-data-dir=${prof}`, '--window-size=1920,1080', 'about:blank'], { stdio: 'ignore' });
let port; for (let i = 0; i < 100 && !port; i++) { await sleep(100); try { port = fs.readFileSync(path.join(prof, 'DevToolsActivePort'), 'utf8').split('\n')[0].trim(); } catch {} }
const t = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json();
const ws = new WebSocket(t.webSocketDebuggerUrl);
await new Promise((ok) => { ws.onopen = ok; });
let id = 0; const pending = new Map(); const frames = [];
ws.onmessage = (m) => {
  const d = JSON.parse(m.data);
  if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); return; }
  if (d.method === 'Page.screencastFrame') {
    const f = path.join(FR, `f${String(frames.length).padStart(5, '0')}.jpg`);
    fs.writeFileSync(f, Buffer.from(d.params.data, 'base64'));
    frames.push({ t: Date.now(), f: path.basename(f) });
    send('Page.screencastFrameAck', { sessionId: d.params.sessionId });
  }
};
const send = (method, params = {}) => new Promise((ok) => { const i = ++id; pending.set(i, ok); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (expr) => (await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result?.result?.value;

await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: URL0 });
for (let i = 0; i < 60 && !(await ev(`!!document.querySelector('.kpis')`)); i++) await sleep(250);
await sleep(800);
// 가짜 커서 (헤드리스는 마우스 포인터를 그리지 않는다)
await ev(`(() => {
  const st = document.createElement('style');
  st.textContent = '#vcur{position:fixed;left:0;top:0;width:26px;height:26px;z-index:99999;pointer-events:none;transition:transform .08s linear;filter:drop-shadow(0 1px 2px rgba(0,0,0,.45))} #vring{position:fixed;width:34px;height:34px;margin:-17px 0 0 -17px;border:3px solid #2c6fbb;border-radius:50%;z-index:99998;pointer-events:none;opacity:0} #vring.go{animation:vr .45s ease-out} @keyframes vr{from{opacity:.9;transform:scale(.4)}to{opacity:0;transform:scale(1.5)}} html{scroll-behavior:auto} header,main{zoom:1.4} main{max-width:1240px} #tip{font-size:18px!important;max-width:480px!important;padding:9px 13px!important}';
  document.head.appendChild(st);
  const c = document.createElement('div'); c.id = 'vcur';
  c.innerHTML = '<svg viewBox="0 0 24 24" width="26" height="26"><path d="M3 2l17 9.5-7.4 1.6L9.2 21z" fill="#fff" stroke="#111" stroke-width="1.6" stroke-linejoin="round"/></svg>';
  document.body.appendChild(c);
  const r = document.createElement('div'); r.id = 'vring'; document.body.appendChild(r);
  window.__cur = { x: 960, y: 540 };
  c.style.transform = 'translate(960px,540px)';
})()`);
await send('Page.startScreencast', { format: 'jpeg', quality: 88, maxWidth: 1920, maxHeight: 1080, everyNthFrame: 1 });

// ---- 동작 도우미 ----
const find = (spec) => `(() => { const s = ${JSON.stringify(spec)};
  const root = s.root ? document.querySelectorAll(s.root)[s.rootNth || 0] : document;
  let els = root ? [...root.querySelectorAll(s.sel || '*')] : [];
  if (s.text) els = els.filter((e) => e.textContent.trim().includes(s.text) && ![...e.children].some((ch) => ch.textContent.trim().includes(s.text)));
  return els[s.nth || 0] || null; })()`;
async function rect(spec) { return ev(`(() => { const e = ${find(spec)}; if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + Math.min(r.width / 2, ${spec.dx ?? 9999}), y: r.top + r.height / 2, top: r.top, bottom: r.bottom }; })()`); }
async function moveTo(x, y, ms = 650) {
  const from = await ev('window.__cur'); const t0 = Date.now();
  for (let done = false; !done;) {
    const k = Math.min(1, (Date.now() - t0) / ms); done = k >= 1; const e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
    const px = from.x + (x - from.x) * e, py = from.y + (y - from.y) * e;
    await ev(`window.__cur={x:${px},y:${py}};document.getElementById('vcur').style.transform='translate(${px}px,${py}px)'`);
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: px, y: py });
    await sleep(16);
  }
}
async function ensureVisible(spec) {
  const r = await rect(spec); if (!r) return null;
  if (!spec.fixed && (r.top < 90 || r.bottom > 1040)) { await smoothScroll(Math.max(0, await ev('scrollY') + r.top - 300), 700); return rect(spec); }
  return r;
}
async function hover(spec, ms = 650) { const r = await ensureVisible(spec); if (!r) { console.log('없음', JSON.stringify(spec)); return; } await moveTo(r.x, r.y, ms); }
async function click(spec, ms = 600) {
  await hover(spec, ms); const p = await ev('window.__cur');
  await ev(`(() => { const r = document.getElementById('vring'); r.style.left='${p.x}px'; r.style.top='${p.y}px'; r.classList.remove('go'); void r.offsetWidth; r.classList.add('go'); })()`);
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: p.x, y: p.y, button: 'left', clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: p.x, y: p.y, button: 'left', clickCount: 1 });
  await sleep(250);
}
async function smoothScroll(to, ms = 900) {
  const from = await ev('scrollY'), t0 = Date.now();
  for (let done = false; !done;) { const k = Math.min(1, (Date.now() - t0) / ms); done = k >= 1; const e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2; await ev(`scrollTo(0, ${from + (to - from) * e})`); await sleep(16); }
}
async function typeText(s) { for (const ch of s) { await send('Input.insertText', { text: ch }); await sleep(110); } }
async function key(k, code, vk) { for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: k, code, windowsVirtualKeyCode: vk }); }
const tabBtn = (t) => ({ sel: `#tabs button[data-t="${t}"]` });
const at = (t0, sec) => sleep(Math.max(0, t0 + sec * 1000 - Date.now())); // 장면 시작 뒤 sec초까지 기다림

// ---- 장면별 동작 ----
const ACT = {
  s01: async (t0) => { await at(t0, 0.8); await hover({ sel: 'header h1', fixed: 1 }, 800); await at(t0, 4.5); await hover({ sel: '.kpi', nth: 1 }, 700); await at(t0, 7); await hover({ sel: '.kpi', nth: 2 }, 600); },
  s01b: async (t0) => { const T = { ...tabBtn('coverage'), fixed: 1 }; await at(t0, 1.2); await hover({ ...tabBtn('coverage'), fixed: 1 }, 600); await at(t0, 4.6); await hover({ ...tabBtn('popular'), fixed: 1 }, 500); await at(t0, 6.6); await hover({ ...tabBtn('articles'), fixed: 1 }, 500); await at(t0, 9.4); await hover({ ...tabBtn('laws'), fixed: 1 }, 600); },
  s02: async () => { await hover({ sel: '.kpi', nth: 0 }, 600); await sleep(2500); await moveTo(1500, 700, 500); await smoothScroll(await ev(`document.querySelector('.card svg').getBoundingClientRect().top + scrollY - 140`), 2200); await sleep(1500); },
  s03: async () => { const S = { root: 'svg', rootNth: 0, sel: 'text', dx: 40 }; await hover({ ...S, text: 'AI 산업 확산' }, 700); await sleep(2400); await hover({ ...S, text: '개인정보·사이버보안', nth: 1 }, 700); await sleep(2600); await hover({ ...S, text: 'AI 인프라·데이터센터' }, 700); },
  s04: async () => { await click(tabBtn('coverage')); await smoothScroll(0, 300); await sleep(1500); await click({ sel: '.toggle button[data-m="gov"]' }); await sleep(2200); await click({ sel: '.toggle button[data-m="press"]' }); },
  s05: async () => { await click(tabBtn('articles')); await smoothScroll(0, 300); await sleep(900); await hover({ sel: 'a.open', nth: 0 }, 700); await sleep(1400); await hover({ sel: 'a.open', nth: 1 }, 500); },
  s06: async (t0) => { await click(tabBtn('laws')); await smoothScroll(0, 300); await at(t0, 2.2); await hover({ sel: '.lawsum', nth: 0, dx: 160 }, 700); await at(t0, 5);
    const y = await ev(`document.querySelectorAll('tr.click')[5].getBoundingClientRect().top + scrollY - 330`); await moveTo(1500, 700, 400); await smoothScroll(y, 1900);
    await hover({ sel: 'tr.click .bar', nth: 5 }, 700); await at(t0, 10.3); await click({ sel: 'tr.click > td:first-child', nth: 5 }); await sleep(700); await smoothScroll(await ev('scrollY') + 170, 1200); await hover({ sel: 'tr.detail td', nth: 0, dx: 260 }, 800); await sleep(1200); await hover({ sel: 'tr.click .bar', nth: 5 }, 900); },
  s07: async () => { await click(tabBtn('overview')); await smoothScroll(0, 300); await sleep(900); await smoothScroll(500, 1600); await sleep(700); await smoothScroll(0, 600); await hover({ sel: '#dl-pdf', fixed: 1 }, 800); await sleep(1100); await hover({ sel: '#dl-hwpx', fixed: 1 }, 500); },
  s08: async () => { await click(tabBtn('search')); await smoothScroll(0, 300); await sleep(900); await click({ sel: 'button[data-news="30"]' }); await sleep(500); await click({ sel: 'button[data-law="182"]' }); await sleep(600);
    await click({ sel: 'input[data-grp="5"]' }); await sleep(800); await click({ sel: '#kwAdd' }); await typeText('연구보안'); await key('Enter', 'Enter', 13); await sleep(700);
    await hover({ sel: '[data-sug="에이전트"]' }, 700); await sleep(300); await click({ sel: '[data-sug="에이전트"]' }, 300); await sleep(800); await hover({ sel: '.kwg', nth: 10 }, 600); },
  s09: async () => { await hover({ sel: '#runGo' }, 800); await sleep(1800); await hover({ sel: '#runBox' }, 600); await sleep(1500); await smoothScroll(0, 900); await hover({ sel: '#run', fixed: 1 }, 700); },
  s10: async () => { await click(tabBtn('board')); await smoothScroll(0, 300); await sleep(600); await moveTo(1750, 1000, 1200); },
};

const marks = [];
await sleep(500);
for (const s of scenes) {
  const t0 = Date.now(); marks.push({ id: s.id, t: t0 });
  console.log(s.id, dur[s.id]);
  await ACT[s.id](t0);
  const left = t0 + dur[s.id] * 1000 - Date.now();
  if (left > 0) await sleep(left); else console.log(`  ${s.id} 동작이 ${(-left / 1000).toFixed(1)}초 넘침`);
}
marks.push({ id: 'end', t: Date.now() });
await send('Page.stopScreencast');
await sleep(300);
fs.writeFileSync(path.join(DIR, 'timeline.json'), JSON.stringify({ frames, marks }, null, 1));
ws.close(); proc.kill(); await sleep(500); try { fs.rmSync(prof, { recursive: true, force: true }); } catch {}
console.log('frames', frames.length);
