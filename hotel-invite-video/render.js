// 使い方:
//   node render.js stills 0.2 2.5 6.8 ...     → out/still_*.png を書き出し
//   node render.js video                       → out/ に MP4（全体＋パート別）を書き出し
const { chromium } = require('playwright');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn, execFileSync } = require('child_process');

const ROOT = __dirname;
const OUT = path.join(ROOT, 'out');
const FPS = 30;
fs.mkdirSync(OUT, { recursive: true });

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.jpg': 'image/jpeg', '.woff2': 'font/woff2' };
function serve() {
  return new Promise(res => {
    const srv = http.createServer((req, rsp) => {
      const p = path.join(ROOT, decodeURIComponent(req.url.split('?')[0]));
      if (!p.startsWith(ROOT) || !fs.existsSync(p)) { rsp.writeHead(404); return rsp.end(); }
      rsp.writeHead(200, { 'Content-Type': TYPES[path.extname(p)] || 'application/octet-stream' });
      fs.createReadStream(p).pipe(rsp);
    }).listen(0, () => res(srv));
  });
}

async function openPage(browser, port) {
  const page = await browser.newPage({ viewport: { width: 1080, height: 1920 }, deviceScaleFactor: 1 });
  page.on('pageerror', e => console.error('pageerror', e));
  await page.goto(`http://localhost:${port}/chat.html?capture`);
  await page.waitForFunction('window.READY === true', null, { timeout: 120000 });
  return page;
}

async function frameJpeg(page, t) {
  const b64 = await page.evaluate(t => { window.renderFrame(t); return document.getElementById('c').toDataURL('image/jpeg', 0.95).split(',')[1]; }, t);
  return Buffer.from(b64, 'base64');
}

async function renderRange(browser, port, a, b, file) {
  const page = await openPage(browser, port);
  const ff = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', '-',
    '-c:v', 'libx264', '-preset', 'medium', '-crf', '17', '-pix_fmt', 'yuv420p', file], { stdio: ['pipe', 'inherit', 'inherit'] });
  const f0 = Math.round(a * FPS), f1 = Math.round(b * FPS);
  for (let f = f0; f < f1; f++) {
    const buf = await frameJpeg(page, f / FPS);
    if (!ff.stdin.write(buf)) await new Promise(r => ff.stdin.once('drain', r));
  }
  ff.stdin.end();
  await new Promise(r => ff.on('close', r));
  await page.close();
}

(async () => {
  const mode = process.argv[2] || 'video';
  const srv = await serve();
  const port = srv.address().port;
  const browser = await chromium.launch();
  if (mode === 'stills') {
    const page = await openPage(browser, port);
    for (const s of process.argv.slice(3)) {
      fs.writeFileSync(path.join(OUT, `still_${s}.jpg`), await frameJpeg(page, parseFloat(s)));
    }
  } else {
    const page = await openPage(browser, port);
    const { cuts, dur, sfx } = await page.evaluate(() => ({ cuts: window.CUTS, dur: window.DURATION, sfx: window.sfxList() }));
    await page.close();
    fs.writeFileSync(path.join(OUT, 'sfx.json'), JSON.stringify({ dur, sfx }, null, 1));
    // 4並列で分割レンダリング
    const tmp = path.join(OUT, 'tmp'); fs.mkdirSync(tmp, { recursive: true });
    const N = 4, chunks = [];
    for (let i = 0; i < N; i++) chunks.push([dur * i / N, dur * (i + 1) / N]);
    const snap = x => Math.round(x * FPS) / FPS;
    await Promise.all(chunks.map(([a, b], i) => renderRange(browser, port, snap(a), snap(b), path.join(tmp, `c${i}.mp4`))));
    fs.writeFileSync(path.join(tmp, 'list.txt'), chunks.map((_, i) => `file 'c${i}.mp4'`).join('\n'));
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', path.join(tmp, 'list.txt'), '-c', 'copy', path.join(tmp, 'silent.mp4')]);
    execFileSync('python3', [path.join(ROOT, 'sfx.py'), path.join(OUT, 'sfx.json'), path.join(tmp, 'sfx.wav')], { stdio: 'inherit' });
    const full = path.join(OUT, 'invite_full.mp4');
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', path.join(tmp, 'silent.mp4'), '-i', path.join(tmp, 'sfx.wav'),
      '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-shortest', full]);
    // リアクション位置で分割（再エンコードでフレーム正確に）
    const bounds = [0, ...cuts, dur];
    for (let i = 0; i < bounds.length - 1; i++) {
      execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', full, '-ss', String(bounds[i]), '-to', String(bounds[i + 1]),
        '-c:v', 'libx264', '-preset', 'medium', '-crf', '17', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k',
        path.join(OUT, `part${i + 1}_${bounds[i].toFixed(1)}-${bounds[i + 1].toFixed(1)}s.mp4`)]);
    }
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  await browser.close(); srv.close();
})();
