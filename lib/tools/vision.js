'use strict';

const fs = require('fs');
const path = require('path');
const { runPs } = require('../powershell');
const { resolvePath, toInt } = require('../util');

async function pixelColor(args) {
  return runPs('vision.ps1', {
    action: 'pixelColor',
    x: toInt(args.x, 0),
    y: toInt(args.y, 0)
  }, { timeoutMs: 30000 });
}

async function screenshotCompare(args) {
  const pathA = resolvePath(args.pathA);
  const pathB = resolvePath(args.pathB);
  return runPs('vision.ps1', {
    action: 'compare',
    pathA,
    pathB,
    sample: toInt(args.sample, 80, 8, 200)
  }, { timeoutMs: 60000 });
}

async function snapshotWindow(args) {
  const screenTools = require('./screen')();
  const ocrTools = require('./ocr')();
  const uiaTools = require('./uia')();
  const shotTool = screenTools.find((t) => t.name === 'screenshot_window');
  const ocrTool = ocrTools.find((t) => t.name === 'ocr_image');
  const treeTool = uiaTools.find((t) => t.name === 'uia_tree');
  const shot = await shotTool.handler({
    handle: args.handle,
    title: args.title,
    pid: args.pid,
    path: args.path
  });
  let ocr = null;
  try {
    const ocrArgs = { path: shot.path };
    if (args.language) ocrArgs.language = args.language;
    const raw = await ocrTool.handler(ocrArgs);
    ocr = {
      language: raw.language,
      lineCount: raw.lineCount,
      text: raw.text,
      error: null
    };
  } catch (err) {
    ocr = { language: null, lineCount: 0, text: '', error: err.message };
  }
  const tree = await treeTool.handler({
    handle: args.handle,
    title: args.title,
    pid: args.pid,
    maxDepth: toInt(args.maxDepth, 3, 0, 20),
    maxNodes: toInt(args.maxNodes, 80, 1, 3000)
  });
  return {
    screenshot: {
      path: shot.path,
      width: shot.width,
      height: shot.height,
      bytes: shot.bytes,
      method: shot.method || null
    },
    ocr,
    uia: {
      count: tree.count,
      window: tree.window,
      nodes: tree.nodes
    }
  };
}

function buildTools() {
  return [
    {
      name: 'pixel_color',
      title: '读取像素颜色',
      risk: 'low',
      readOnly: true,
      description: '读取屏幕指定物理像素的 RGB 颜色。',
      inputSchema: {
        type: 'object',
        properties: {
          x: { type: 'integer', description: 'X 坐标' },
          y: { type: 'integer', description: 'Y 坐标' }
        },
        required: ['x', 'y'],
        additionalProperties: false
      },
      handler: pixelColor
    },
    {
      name: 'screenshot_compare',
      title: '比较两张截图相似度',
      risk: 'low',
      readOnly: true,
      description: '比较两张本地 PNG/图片的采样平均色差，返回 0-1 的 similarity（1 为完全相同）。只读取本机图片文件，不上传。',
      inputSchema: {
        type: 'object',
        properties: {
          pathA: { type: 'string', description: '第一张图片路径' },
          pathB: { type: 'string', description: '第二张图片路径' },
          sample: { type: 'integer', description: '每边大约采样点数，默认 80', minimum: 8, maximum: 200 }
        },
        required: ['pathA', 'pathB'],
        additionalProperties: false
      },
      handler: screenshotCompare
    },
    {
      name: 'snapshot_window',
      title: '窗口快照（截图 + OCR + UI 树）',
      risk: 'medium',
      openWorld: true,
      description: '对指定窗口同时做截图、本机 OCR 和 UI Automation 树读取。OCR 语言包缺失时会在 ocr.error 中说明，不中断截图和控件树。⚠️ 可能包含窗口中的隐私内容。',
      inputSchema: {
        type: 'object',
        properties: {
          handle: { anyOf: [{ type: 'string' }, { type: 'integer' }], description: '窗口句柄' },
          title: { type: 'string', description: '窗口标题正则' },
          pid: { type: 'integer', description: '按 PID 查找', minimum: 1 },
          path: { type: 'string', description: '截图保存路径' },
          language: { type: 'string', description: 'OCR 语言，如 zh-Hans-CN' },
          maxDepth: { type: 'integer', description: '控件树深度，默认 3', minimum: 0, maximum: 20 },
          maxNodes: { type: 'integer', description: '最多节点，默认 80', minimum: 1, maximum: 3000 }
        },
        additionalProperties: false
      },
      handler: snapshotWindow
    }
  ];
}

module.exports = buildTools;
