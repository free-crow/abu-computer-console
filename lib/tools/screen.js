'use strict';

const fs = require('fs');
const path = require('path');
const { runPs } = require('../powershell');
const { resolvePath, toInt } = require('../util');

const SERVER_DIR = path.resolve(__dirname, '..', '..');
const DEFAULT_DIR = process.env.ABU_SCREENSHOT_DIR || path.join(SERVER_DIR, 'screenshots');

function timestamp() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}-${String(d.getMilliseconds()).padStart(3, '0')}`;
}

function preparePath(kind, requested) {
  let target;
  if (requested) {
    target = resolvePath(requested);
    const st = fs.statSync(target, { throwIfNoEntry: false });
    if (st && st.isDirectory()) throw new Error(`截图路径是目录，请提供 .png 文件路径: ${target}`);
  } else {
    target = path.join(DEFAULT_DIR, `${kind}-${timestamp()}.png`);
  }
  fs.mkdirSync(path.dirname(target), { recursive: true });
  return target;
}

async function capture(payload) {
  const data = await runPs('screen.ps1', payload, { timeoutMs: 60000 });
  if (!data || !data.path) throw new Error('截图脚本未返回文件路径');
  const st = fs.statSync(data.path, { throwIfNoEntry: false });
  if (!st || st.size <= 0) throw new Error(`截图文件未生成或为空: ${data.path}`);
  data.bytes = st.size;
  if (!data.width || !data.height) throw new Error('截图尺寸无效');
  return data;
}

async function screenshotFull(args) {
  return capture({ mode: 'full', path: preparePath('full', args.path) });
}

async function screenshotWindow(args) {
  const handle = args.handle === undefined || args.handle === null ? '' : String(args.handle);
  return capture({
    mode: 'window',
    path: preparePath('window', args.path),
    handle,
    title: args.title ? String(args.title) : '',
    pid: toInt(args.pid, 0, 0)
  });
}

async function screenshotRegion(args) {
  const width = toInt(args.width, 0, 1, 10000);
  const height = toInt(args.height, 0, 1, 10000);
  if (!width || !height) throw new Error('width 和 height 必须为正整数');
  return capture({
    mode: 'region',
    path: preparePath('region', args.path),
    x: toInt(args.x, 0),
    y: toInt(args.y, 0),
    width,
    height
  });
}

function buildTools() {
  return [
    {
      name: 'screenshot_full',
      title: '全屏截图',
      risk: 'medium',
      openWorld: true,
      description: '截取所有显示器的虚拟桌面为 PNG 文件，返回路径、物理像素尺寸和文件大小。⚠️ 可能包含屏幕上的隐私内容，请妥善保管。',
      inputSchema: {
        type: 'object',
        properties: {
          path: { type: 'string', description: '保存路径（.png），默认 screenshots/full-时间戳.png' }
        },
        additionalProperties: false
      },
      handler: screenshotFull
    },
    {
      name: 'screenshot_window',
      title: '窗口截图',
      risk: 'medium',
      openWorld: true,
      description: '截取指定窗口为 PNG。优先使用 PrintWindow，失败时回退到屏幕区域复制；最小化窗口会报错。⚠️ 可能包含隐私内容。',
      inputSchema: {
        type: 'object',
        properties: {
          handle: { anyOf: [{ type: 'string' }, { type: 'integer' }], description: '窗口句柄' },
          title: { type: 'string', description: '窗口标题正则' },
          pid: { type: 'integer', description: '按 PID 查找窗口', minimum: 1 },
          path: { type: 'string', description: '保存路径（.png）' }
        },
        additionalProperties: false
      },
      handler: screenshotWindow
    },
    {
      name: 'screenshot_region',
      title: '区域截图',
      risk: 'medium',
      openWorld: true,
      description: '截取屏幕指定矩形区域为 PNG，坐标为物理像素（可为负值以覆盖多显示器）。⚠️ 可能包含隐私内容。',
      inputSchema: {
        type: 'object',
        properties: {
          x: { type: 'integer', description: '区域左上角 X' },
          y: { type: 'integer', description: '区域左上角 Y' },
          width: { type: 'integer', description: '宽度（1-10000）', minimum: 1, maximum: 10000 },
          height: { type: 'integer', description: '高度（1-10000）', minimum: 1, maximum: 10000 },
          path: { type: 'string', description: '保存路径（.png）' }
        },
        required: ['x', 'y', 'width', 'height'],
        additionalProperties: false
      },
      handler: screenshotRegion
    }
  ];
}

module.exports = buildTools;
