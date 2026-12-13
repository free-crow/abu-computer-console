'use strict';

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const SERVER_DIR = path.resolve(__dirname, '..');

function vendorDir() {
  return process.env.ABU_FFMPEG_DIR || path.join(SERVER_DIR, 'vendor', 'ffmpeg');
}

function resolveFfmpeg() {
  const envBin = process.env.ABU_FFMPEG;
  const candidates = [];
  if (envBin) candidates.push(envBin);
  candidates.push(path.join(vendorDir(), 'ffmpeg.exe'));
  candidates.push(path.join(vendorDir(), 'ffmpeg'));
  for (const p of candidates) {
    if (p && fs.existsSync(p)) {
      const probe = p.replace(/ffmpeg(\.exe)?$/i, (m) => m.toLowerCase().startsWith('ffmpeg.exe') ? 'ffprobe.exe' : 'ffprobe');
      return { ffmpeg: p, ffprobe: fs.existsSync(probe) ? probe : '', source: p === envBin ? 'env' : 'vendor' };
    }
  }
  return { ffmpeg: '', ffprobe: '', source: 'missing' };
}

function runBin(bin, args, timeoutMs) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      try { child.kill(); } catch { /* ignore */ }
      reject(new Error(`命令超时: ${path.basename(bin)}`));
    }, timeoutMs || 120000);
    if (timer.unref) timer.unref();
    child.stdout.on('data', (c) => { stdout += c.toString('utf8'); });
    child.stderr.on('data', (c) => { stderr += c.toString('utf8'); });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        const msg = (stderr || stdout || 'unknown').trim().split(/\r?\n/).slice(-6).join(' | ');
        reject(new Error(`${path.basename(bin)} 退出码 ${code}: ${msg.slice(0, 800)}`));
        return;
      }
      resolve({ stdout, stderr });
    });
  });
}

function listFrames(dir) {
  return fs.readdirSync(dir).filter((n) => /^frame-\d{4}\.png$/.test(n)).sort();
}

function looksLikeMp4(file) {
  if (!fs.existsSync(file)) return false;
  const buf = fs.readFileSync(file);
  if (buf.length < 12) return false;
  return buf.slice(4, 8).toString('ascii') === 'ftyp';
}

function looksLikeGif(file) {
  if (!fs.existsSync(file)) return false;
  const buf = fs.readFileSync(file);
  if (buf.length < 6) return false;
  const sig = buf.slice(0, 6).toString('ascii');
  return sig === 'GIF87a' || sig === 'GIF89a';
}

async function encodeFrames(dir, options) {
  const kind = String(options.format || '').toLowerCase();
  if (kind !== 'mp4' && kind !== 'gif') throw new Error('encode 格式必须是 mp4 或 gif');
  const bins = resolveFfmpeg();
  if (!bins.ffmpeg) {
    const err = new Error('未找到本项目 vendor/ffmpeg 或 ABU_FFMPEG，无法编码 ' + kind + '。已保留 PNG 帧序列，不会假装已生成视频。');
    err.code = 'FFMPEG_MISSING';
    throw err;
  }
  const frames = listFrames(dir);
  if (frames.length < 1) throw new Error('没有可编码的 PNG 帧');
  const fps = Math.max(1, Math.min(30, Number(options.fps) || 5));
  const pattern = path.join(dir, 'frame-%04d.png');
  const out = options.outputPath
    ? options.outputPath
    : path.join(dir, kind === 'mp4' ? 'recording.mp4' : 'recording.gif');
  if (fs.existsSync(out)) fs.rmSync(out, { force: true });

  if (kind === 'mp4') {
    await runBin(bins.ffmpeg, [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-framerate', String(fps),
      '-i', pattern,
      '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2',
      '-c:v', 'libx264',
      '-preset', 'ultrafast',
      '-pix_fmt', 'yuv420p',
      '-movflags', '+faststart',
      out
    ], 180000);
    if (!looksLikeMp4(out)) throw new Error('编码后的文件不是有效 MP4，已不把 videoEncoded 标为 true');
  } else {
    const palette = path.join(dir, 'palette-tmp.png');
    try {
      await runBin(bins.ffmpeg, [
        '-y', '-hide_banner', '-loglevel', 'error',
        '-framerate', String(fps),
        '-i', pattern,
        '-vf', 'palettegen=stats_mode=full',
        palette
      ], 180000);
      await runBin(bins.ffmpeg, [
        '-y', '-hide_banner', '-loglevel', 'error',
        '-framerate', String(fps),
        '-i', pattern,
        '-i', palette,
        '-lavfi', 'paletteuse=dither=bayer',
        out
      ], 180000);
    } finally {
      try { if (fs.existsSync(palette)) fs.rmSync(palette, { force: true }); } catch { /* ignore */ }
    }
    if (!looksLikeGif(out)) throw new Error('编码后的文件不是有效 GIF，已不把 videoEncoded 标为 true');
  }

  const st = fs.statSync(out);
  if (!st || st.size <= 0) throw new Error('编码输出为空');
  return {
    format: kind,
    path: out,
    bytes: st.size,
    encoder: 'ffmpeg',
    ffmpegSource: bins.source,
    frameCount: frames.length,
    fps
  };
}

module.exports = { resolveFfmpeg, encodeFrames, looksLikeMp4, looksLikeGif };
