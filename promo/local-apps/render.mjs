// 사용법: node render.mjs [out.mp4] [--stills 1,4.5,9]
// 필요: playwright(chromium), ffmpeg (FFMPEG 환경변수로 경로 지정 가능)
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const stillsIdx = args.indexOf('--stills');
const stills = stillsIdx >= 0 ? args[stillsIdx + 1].split(',').map(Number) : null;
const out = (stillsIdx === 0 ? null : args[0]) || path.join(here, 'bokji-local-apps.mp4');

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1080, height: 1080 } });

// Chromium이 웹폰트를 직접 받을 수 없는 환경이면 FONT_DIR의 ttf로 대체
// (NotoSansKR-500/700/900.ttf, SpaceMono-400/700.ttf)
if (process.env.FONT_DIR) {
  const fontDir = process.env.FONT_DIR;
  const faces = [['Noto Sans KR', 'NotoSansKR', [500, 700, 900]], ['Space Mono', 'SpaceMono', [400, 700]]];
  const css = faces.flatMap(([fam, file, ws]) => ws.map(w =>
    `@font-face{font-family:'${fam}';font-weight:${w};font-display:block;src:url(https://fonts.gstatic.com/local/${file}-${w}.ttf)}`)).join('\n');
  await page.route('https://fonts.googleapis.com/**', r => r.fulfill({ contentType: 'text/css', body: css }));
  await page.route('https://fonts.gstatic.com/local/**', r => r.fulfill({
    path: path.join(fontDir, path.basename(new URL(r.request().url()).pathname)),
    contentType: 'font/ttf', headers: { 'Access-Control-Allow-Origin': '*' },
  }));
}
await page.goto(pathToFileURL(path.join(here, 'index.html')).href + '?render=1');
await page.evaluate(() => document.fonts.ready);
await page.evaluate(() => Promise.all([...document.fonts].map(f => f.load())));
const { fps, duration } = await page.evaluate(() => ({ fps: window.FPS, duration: window.DURATION }));

if (stills) {
  for (const t of stills) {
    await page.evaluate(t => window.renderAt(t), t);
    await page.screenshot({ path: path.join(here, `still-${t}.png`) });
  }
} else {
  const ffmpeg = spawn(process.env.FFMPEG || 'ffmpeg', [
    '-y', '-f', 'image2pipe', '-framerate', String(fps), '-i', '-',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '18', '-preset', 'slow',
    '-movflags', '+faststart', out,
  ], { stdio: ['pipe', 'inherit', 'inherit'] });
  const total = Math.round(fps * duration);
  for (let i = 0; i <= total; i++) {
    await page.evaluate(t => window.renderAt(t), i / fps);
    const buf = await page.screenshot({ type: 'jpeg', quality: 95 });
    if (!ffmpeg.stdin.write(buf)) await new Promise(r => ffmpeg.stdin.once('drain', r));
    if (i % 60 === 0) console.log(`frame ${i}/${total}`);
  }
  ffmpeg.stdin.end();
  await new Promise(r => ffmpeg.on('close', r));
  console.log('saved', out);
}
await browser.close();
