// 녹화 프레임 + 장면별 음성 + 자막 → 1920x1080 MP4 (PPT 삽입용: H.264 + AAC)
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
const OUT = process.argv[2] || 'demo.mp4';
const scenes = JSON.parse(fs.readFileSync('scenes.json', 'utf8'));
const { frames, marks } = JSON.parse(fs.readFileSync('timeline.json', 'utf8'));
const T0 = marks[0].t, TEND = marks.at(-1).t + 400;
const LEAD = 0.45; // 장면 시작 뒤 음성이 시작되는 시간(초)
// 1) 프레임 목록 (가변 간격 → 30fps)
let fr = frames.filter((f) => f.t >= T0);
const before = frames.filter((f) => f.t < T0).at(-1); if (before) fr = [{ ...before, t: T0 }, ...fr];
let list = '';
fr.forEach((f, i) => { const next = i + 1 < fr.length ? fr[i + 1].t : TEND; list += `file 'frames/${f.f}'\nduration ${((next - f.t) / 1000).toFixed(3)}\n`; });
list += `file 'frames/${fr.at(-1).f}'\n`;
fs.writeFileSync('frames.txt', list);
const total = (TEND - T0) / 1000;
// 2) 자막(ASS): 장면 제목(왼쪽 아래 작은 띠) + 음성 자막(가운데 아래)
const ts = (s) => { const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = (s % 60).toFixed(2).padStart(5, '0'); return `${h}:${String(m).padStart(2, '0')}:${x}`; };
const dur = (f) => +execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f]).toString();
let ass = `[Script Info]
ScriptType: v4.00+
PlayResX: 1920
PlayResY: 1080
WrapStyle: 0

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Cap,Malgun Gothic,46,&H00FFFFFF,&H00FFFFFF,&H60141414,&H00000000,1,0,0,0,100,100,0,0,3,16,0,2,120,120,46,1
Style: Title,Malgun Gothic,32,&H00FFFFFF,&H00FFFFFF,&H00BB6F2C,&H00000000,1,0,0,0,100,100,0,0,3,10,0,1,40,40,150,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;
const delays = [];
scenes.forEach((s, i) => {
  const a = (marks[i].t - T0) / 1000, b = (marks[i + 1].t - T0) / 1000;
  ass += `Dialogue: 0,${ts(a + 0.1)},${ts(b - 0.05)},Title,,0,0,0,,${s.title}\n`;
  const st = a + LEAD, d = dur(`${s.id}.wav`); delays.push(Math.round(st * 1000));
  const w = s.sub.map((x) => x.length), sum = w.reduce((p, q) => p + q, 0);
  let t = st - 0.1;
  s.sub.forEach((line, k) => { const len = (d + 0.3) * (w[k] / sum); const end = k === s.sub.length - 1 ? Math.max(t + len, b - 0.15) : t + len; ass += `Dialogue: 0,${ts(t)},${ts(Math.min(end, b - 0.05))},Cap,,0,0,0,,${line}\n`; t += len; });
});
fs.writeFileSync('subs.ass', '\ufeff' + ass, 'utf8');
// 3) 음성: 장면 시작 시각에 맞춰 놓고 섞는다
const aIn = scenes.flatMap((s) => ['-i', `${s.id}.wav`]);
const af = scenes.map((s, i) => `[${i}:a]aresample=48000,adelay=${delays[i]}|${delays[i]}[a${i}]`).join(';') + ';' + scenes.map((_, i) => `[a${i}]`).join('') + `amix=inputs=${scenes.length}:normalize=0,volume=1.6,apad,atrim=0:${total.toFixed(2)}[out]`;
execFileSync('ffmpeg', ['-y', '-v', 'error', ...aIn, '-filter_complex', af, '-map', '[out]', '-ac', '2', 'voice.wav']);
// 4) 영상 + 자막 + 음성
execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', 'frames.txt', '-i', 'voice.wav',
  '-vf', `fps=30,format=yuv420p,ass=subs.ass,fade=t=in:st=0:d=0.6,fade=t=out:st=${(total - 0.8).toFixed(2)}:d=0.8`,
  '-c:v', 'libx264', '-preset', 'slow', '-crf', '20', '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-r', '30',
  '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-movflags', '+faststart', '-t', total.toFixed(2), OUT]);
console.log(OUT, total.toFixed(1) + 's');
