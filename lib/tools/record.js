'use strict';

const fs = require('fs');
const path = require('path');
const { runPs } = require('../powershell');
const { resolvePath, toInt } = require('../util');
const { resolveFfmpeg, encodeFrames } = require('../ffmpeg');

const SERVER_DIR = path.resolve(__dirname, '..', '..');
const DEFAULT_DIR = process.env.ABU_RECORD_DIR || path.join(SERVER_DIR, 'recordings');

function timestamp() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}-${String(d.getMilliseconds()).padStart(3, '0')}`;
}

function prepareDir(requested) {
  const target = requested
    ? resolvePath(requested)
    : path.join(DEFAULT_DIR, `record-${timestamp()}`);
  fs.mkdirSync(target, { recursive: true });
  const entries = fs.readdirSync(target).filter((n) => /^frame-\d{4}\.png$/.test(n));
  if (entries.length > 0) throw new Error(`目录中已有帧文件，请换一个空目录: ${target}`);
  return target;
}

async function screenRecord(args) {
  const mode = String(args.mode || 'region');
  if (!['full', 'region', 'window'].includes(mode)) throw new Error('mode 必须是 full / region / window');
  const durationMs = Math.round(Number(args.durationSec === undefined ? 3 : args.durationSec) * 1000);
  if (!Number.isFinite(durationMs) || durationMs < 200 || durationMs > 60000) {
    throw new Error('durationSec 必须在 0.2 到 60 秒之间');
  }
  const fps = toInt(args.fps, 5, 1, 15);
  const maxFrames = toInt(args.maxFrames, 300, 1, 900);
  const dir = prepareDir(args.dir);

  const payload = {
    mode,
    dir,
    durationMs,
    fps,
    maxFrames
  };
  if (mode === 'region') {
    const width = toInt(args.width, 0, 1, 10000);
    const height = toInt(args.height, 0, 1, 10000);
    if (!width || !height) throw new Error('region 模式必须提供 width 和 height');
    payload.x = toInt(args.x, 0);
    payload.y = toInt(args.y, 0);
    payload.width = width;
    payload.height = height;
  }
  if (mode === 'window') {
    payload.handle = args.handle === undefined || args.handle === null ? '' : String(args.handle);
    payload.title = args.title ? String(args.title) : '';
    payload.pid = toInt(args.pid, 0, 0);
    if (!payload.handle && !payload.title && !payload.pid) {
      throw new Error('window 模式必须提供 handle / title / pid 之一');
    }
  }

  const timeoutMs = Math.min(300000, durationMs + 90000);
  const data = await runPs('record.ps1', payload, { timeoutMs });
  if (!data || !data.frameCount) throw new Error('录屏未产生任何帧');
  const frames = fs.readdirSync(dir).filter((n) => /^frame-\d{4}\.png$/.test(n));
  if (frames.length !== data.frameCount) {
    throw new Error(`帧数量不一致：脚本报告 ${data.frameCount}，实际 ${frames.length}`);
  }
  for (const key of ['firstFrame', 'lastFrame']) {
    const p = data[key];
    const st = p ? fs.statSync(p, { throwIfNoEntry: false }) : null;
    if (!st || st.size <= 0) throw new Error(`录屏帧缺失或为空: ${p}`);
  }
  data.directory = dir;
  data.format = data.format || 'png-frame-sequence';
  data.videoEncoded = false;
  data.videos = [];

  const bins = resolveFfmpeg();
  data.ffmpeg = { available: !!bins.ffmpeg, source: bins.source };

  let encode = String(args.encode || 'none').toLowerCase();
  if (encode === 'video') encode = 'mp4';
  if (!['none', 'mp4', 'gif', 'both'].includes(encode)) {
    throw new Error('encode 必须是 none / mp4 / gif / both');
  }

  const want = [];
  if (encode === 'mp4' || encode === 'both') want.push('mp4');
  if (encode === 'gif' || encode === 'both') want.push('gif');

  if (want.length && !bins.ffmpeg) {
    data.encodeError = '未找到本项目内的 ffmpeg（vendor/ffmpeg 或 ABU_FFMPEG）。已保留 PNG 帧序列，videoEncoded=false，不会假装已生成视频。';
    if (encode !== 'none') {
      const err = new Error(data.encodeError);
      err.code = 'FFMPEG_MISSING';
      err.frames = data;
      throw err;
    }
    return data;
  }

  const encodeFps = data.effectiveFps || data.fps || fps;
  for (const kind of want) {
    const encoded = await encodeFrames(dir, { format: kind, fps: encodeFps });
    data.videos.push(encoded);
  }
  if (data.videos.length > 0) {
    data.videoEncoded = true;
    data.videoPath = data.videos[0].path;
    data.videoFormat = data.videos.map((v) => v.format);
  }
  return data;
}

function buildTools() {
  return [
    {
      name: 'screen_record',
      title: '屏幕录制（PNG 帧序列，可选编码视频）',
      risk: 'medium',
      openWorld: true,
      description: '录制全屏/区域/窗口为 PNG 帧序列（含 manifest.json）。可选 encode=mp4/gif/both，使用项目内 vendor/ffmpeg 或 ABU_FFMPEG 编码。未找到编码器或编码失败时保留帧序列，且 videoEncoded 保持 false，不会把帧序列假装成视频。⚠️ 可能录到隐私内容。',
      inputSchema: {
        type: 'object',
        properties: {
          mode: { type: 'string', enum: ['full', 'region', 'window'], description: '录制范围，默认 region' },
          durationSec: { type: 'number', description: '录制时长秒，0.2-60，默认 3', minimum: 0.2, maximum: 60 },
          fps: { type: 'integer', description: '目标帧率 1-15，默认 5', minimum: 1, maximum: 15 },
          maxFrames: { type: 'integer', description: '最大帧数，默认 300', minimum: 1, maximum: 900 },
          dir: { type: 'string', description: '输出目录，默认 recordings/record-时间戳' },
          x: { type: 'integer', description: 'region 模式左上角 X' },
          y: { type: 'integer', description: 'region 模式左上角 Y' },
          width: { type: 'integer', description: 'region 模式宽度', minimum: 1, maximum: 10000 },
          height: { type: 'integer', description: 'region 模式高度', minimum: 1, maximum: 10000 },
          handle: { anyOf: [{ type: 'string' }, { type: 'integer' }], description: 'window 模式窗口句柄' },
          title: { type: 'string', description: 'window 模式窗口标题正则' },
          pid: { type: 'integer', description: 'window 模式按 PID 查找窗口', minimum: 1 },
          encode: { type: 'string', enum: ['none', 'mp4', 'gif', 'both'], description: '可选编码，默认 none（只保留 PNG 帧）；mp4/gif 需项目内 ffmpeg' }
        },
        additionalProperties: false
      },
      handler: screenRecord
    }
  ];
}

module.exports = buildTools;
