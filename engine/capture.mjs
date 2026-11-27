#!/usr/bin/env node
/**
 * Drive headless Chrome (via puppeteer-core) to render film.html frame by
 * frame and pipe PNGs straight into ffmpeg (image2pipe) -> a silent MP4.
 * Also supports a "preview" mode that saves a handful of specific timestamps
 * as PNGs, for spot-checking before spending the full capture pass.
 *
 * Usage:
 *   node engine/capture.mjs video   <project_dir> <out.mp4> [fps]
 *   node engine/capture.mjs preview <project_dir> <out_dir> <t1> <t2> ...
 *
 * project_dir is relative to the studio root, e.g. projects/geoeconomics
 */
import puppeteer from 'puppeteer-core';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const STUDIO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CHROME_PATH = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript',
               '.css': 'text/css', '.json': 'application/json', '.png': 'image/png',
               '.wav': 'audio/wav', '.mp3': 'audio/mpeg' };

function startServer() {
  return new Promise(resolve => {
    const server = http.createServer((req, res) => {
      const urlPath = decodeURIComponent(req.url.split('?')[0]);
      const filePath = path.join(STUDIO_ROOT, urlPath);
      if (!filePath.startsWith(STUDIO_ROOT)) { res.writeHead(403); res.end(); return; }
      fs.readFile(filePath, (err, data) => {
        if (err) { res.writeHead(404); res.end('not found: ' + urlPath); return; }
        const ext = path.extname(filePath);
        res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
        res.end(data);
      });
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

async function openFilm(page, port, projectDir, extraQuery = '') {
  const url = `http://127.0.0.1:${port}/engine/film.html?project=/${projectDir}&capture=1${extraQuery}`;
  await page.goto(url, { waitUntil: 'networkidle0' });
  await page.waitForFunction('window.FILM_READY === true', { timeout: 15000 });
  const total = await page.evaluate(() => window.TOTAL_DURATION);
  return total;
}

async function launchBrowser() {
  return puppeteer.launch({
    executablePath: CHROME_PATH,
    headless: true,
    args: ['--force-color-profile=srgb', '--disable-lcd-text'],
    defaultViewport: { width: 1080, height: 1920, deviceScaleFactor: 1 },
  });
}

async function runVideo(projectDir, outPath, fps) {
  const server = await startServer();
  const port = server.address().port;
  const browser = await launchBrowser();
  const page = await browser.newPage();
  const total = await openFilm(page, port, projectDir);
  const totalFrames = Math.ceil(total * fps);
  console.log(`[capture] ${totalFrames} frames at ${fps}fps (${total.toFixed(1)}s)`);

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const ffmpeg = spawn('ffmpeg', [
    '-y', '-f', 'image2pipe', '-framerate', String(fps), '-i', '-',
    '-c:v', 'libx264', '-crf', '18', '-pix_fmt', 'yuv420p', outPath,
  ], { stdio: ['pipe', 'inherit', 'inherit'] });

  const t0 = Date.now();
  for (let i = 0; i < totalFrames; i++) {
    await page.evaluate(t => window.setTime(t), i / fps);
    const buf = await page.screenshot({ type: 'png' });
    const ok = ffmpeg.stdin.write(buf);
    if (!ok) await new Promise(r => ffmpeg.stdin.once('drain', r));
    if (i % 60 === 0) console.log(`[capture] frame ${i}/${totalFrames}`);
  }
  ffmpeg.stdin.end();
  await new Promise((resolve, reject) => {
    ffmpeg.on('close', code => code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code}`)));
  });
  console.log(`[capture] done in ${((Date.now() - t0) / 1000).toFixed(1)}s -> ${outPath}`);

  await browser.close();
  server.close();
}

async function runPreview(projectDir, outDir, times) {
  const server = await startServer();
  const port = server.address().port;
  const browser = await launchBrowser();
  const page = await browser.newPage();
  await openFilm(page, port, projectDir);
  fs.mkdirSync(outDir, { recursive: true });
  for (const t of times) {
    await page.evaluate(tt => window.setTime(tt), t);
    const outPath = path.join(outDir, `t-${t}.png`);
    await page.screenshot({ path: outPath });
    console.log(`[preview] t=${t}s -> ${outPath}`);
  }
  await browser.close();
  server.close();
}

async function main() {
  const [, , mode, projectDir, ...rest] = process.argv;
  if (mode === 'video') {
    const [outPath, fps] = rest;
    await runVideo(projectDir, outPath, fps ? parseInt(fps) : 30);
  } else if (mode === 'preview') {
    const [outDir, ...times] = rest;
    await runPreview(projectDir, outDir, times.map(Number));
  } else {
    console.error('usage: node engine/capture.mjs video|preview <project_dir> ...');
    process.exit(1);
  }
}

main().catch(e => { console.error(e); process.exit(1); });
