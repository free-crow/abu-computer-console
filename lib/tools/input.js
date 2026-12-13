'use strict';

const { runPs } = require('../powershell');
const { toInt } = require('../util');

const targetProps = {
  handle: {
    anyOf: [{ type: 'string' }, { type: 'integer' }],
    description: '目标窗口句柄（可从 window_list 获取）'
  },
  title: { type: 'string', description: '目标窗口标题正则' },
  pid: { type: 'integer', description: '按目标窗口进程 PID 过滤', minimum: 1 }
};

function targetArgs(args) {
  return {
    handle: args.handle === undefined || args.handle === null ? '' : String(args.handle),
    title: args.title ? String(args.title) : '',
    pid: toInt(args.pid, 0, 0)
  };
}

function coord(value, name) {
  if (value === undefined || value === null) return undefined;
  const n = toInt(value, NaN, -200000, 200000);
  if (!Number.isFinite(n)) throw new Error(`${name} 必须是整数`);
  return n;
}

async function mousePosition() {
  return runPs('input.ps1', { action: 'position' }, { timeoutMs: 30000 });
}

async function mouseClickBackground(args) {
  const x = coord(args.x, 'x');
  const y = coord(args.y, 'y');
  if (x === undefined || y === undefined) throw new Error('必须提供屏幕坐标 x 和 y');
  const button = String(args.button || 'left');
  if (!['left', 'right', 'middle'].includes(button)) throw new Error('button 必须是 left / right / middle');
  return runPs('input.ps1', {
    action: 'backgroundClick',
    ...targetArgs(args),
    x,
    y,
    button,
    count: toInt(args.count, 1, 1, 3)
  }, { timeoutMs: 30000 });
}

async function mouseMove(args) {
  const x = coord(args.x, 'x');
  const y = coord(args.y, 'y');
  if (x === undefined || y === undefined) throw new Error('必须提供 x 和 y');
  return runPs('input.ps1', { action: 'move', x, y }, { timeoutMs: 30000 });
}

async function mouseClick(args) {
  const hasX = args.x !== undefined && args.x !== null;
  const hasY = args.y !== undefined && args.y !== null;
  if (hasX !== hasY) throw new Error('x 和 y 必须同时提供或同时省略');
  const button = String(args.button || 'left');
  if (!['left', 'right', 'middle'].includes(button)) throw new Error('button 必须是 left / right / middle');
  const count = toInt(args.count, 1, 1, 3);
  const payload = {
    action: 'click',
    button,
    count,
    intervalMs: toInt(args.intervalMs, 120, 10, 2000)
  };
  if (hasX) {
    payload.x = coord(args.x, 'x');
    payload.y = coord(args.y, 'y');
  }
  return runPs('input.ps1', payload, { timeoutMs: 30000 });
}

async function mouseDrag(args) {
  const fromX = coord(args.fromX, 'fromX');
  const fromY = coord(args.fromY, 'fromY');
  const toX = coord(args.toX, 'toX');
  const toY = coord(args.toY, 'toY');
  if ([fromX, fromY, toX, toY].some((v) => v === undefined)) {
    throw new Error('必须提供 fromX / fromY / toX / toY');
  }
  const button = String(args.button || 'left');
  if (!['left', 'right', 'middle'].includes(button)) throw new Error('button 必须是 left / right / middle');
  return runPs('input.ps1', {
    action: 'drag',
    fromX,
    fromY,
    toX,
    toY,
    button,
    durationMs: toInt(args.durationMs, 400, 100, 10000)
  }, { timeoutMs: 30000 });
}

async function mouseScroll(args) {
  const delta = toInt(args.delta, 0, -12000, 12000);
  if (!delta) throw new Error('delta 不能为 0（正数向上，负数向下，通常 ±120）');
  const axis = String(args.axis || 'vertical');
  if (!['vertical', 'horizontal'].includes(axis)) throw new Error('axis 必须是 vertical 或 horizontal');
  const payload = { action: 'scroll', delta, axis };
  const hasX = args.x !== undefined && args.x !== null;
  const hasY = args.y !== undefined && args.y !== null;
  if (hasX !== hasY) throw new Error('x 和 y 必须同时提供或同时省略');
  if (hasX) {
    payload.x = coord(args.x, 'x');
    payload.y = coord(args.y, 'y');
  }
  return runPs('input.ps1', payload, { timeoutMs: 30000 });
}

async function mouseHover(args) {
  const x = coord(args.x, 'x');
  const y = coord(args.y, 'y');
  if (x === undefined || y === undefined) throw new Error('必须提供 x 和 y');
  return runPs('input.ps1', { action: 'hover', x, y, durationMs: toInt(args.durationMs, 200, 0, 5000) }, { timeoutMs: 30000 });
}

async function keyboardKey(args) {
  const key = String(args.key || '');
  if (!key) throw new Error('key 不能为空，例如 a、enter、ctrl');
  const op = String(args.op || 'press');
  if (!['press', 'down', 'up'].includes(op)) throw new Error('op 必须是 press / down / up');
  return runPs('input.ps1', {
    action: 'key',
    key,
    op,
    holdMs: toInt(args.holdMs, 0, 0, 3000)
  }, { timeoutMs: 30000 });
}

async function keyboardType(args) {
  const text = String(args.text ?? '');
  if (!text) throw new Error('text 不能为空');
  if (text.length > 20000) throw new Error('text 过长（最多 20000 字符）');
  return runPs('input.ps1', {
    action: 'type',
    text,
    intervalMs: toInt(args.intervalMs, 8, 0, 500)
  }, { timeoutMs: 60000 });
}

async function keyboardHotkey(args) {
  const keys = args.keys;
  if (keys === undefined || keys === null || keys === '') throw new Error('keys 不能为空，例如 "ctrl+shift+s"');
  const payloadKeys = Array.isArray(keys) ? keys.map(String) : String(keys);
  return runPs('input.ps1', { action: 'hotkey', keys: payloadKeys }, { timeoutMs: 30000 });
}

function buildTools() {
  return [
    {
      name: 'mouse_position',
      title: '读取鼠标位置',
      risk: 'low',
      readOnly: true,
      description: '读取当前鼠标光标的屏幕物理像素坐标，可用于保存与恢复光标位置。',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      handler: mousePosition
    },
    {
      name: 'mouse_click_background',
      title: '后台点击窗口',
      risk: 'high',
      destructive: true,
      openWorld: true,
      description: '向指定窗口的客户区投递鼠标点击消息（PostMessage），不移动光标、不切换前台窗口。⚠️ 仍可能触发真实业务动作；部分 UWP/Chromium 或使用原始输入的窗口会忽略该消息，此时会明确报错或提示可能无效。',
      inputSchema: {
        type: 'object',
        properties: {
          ...targetProps,
          x: { type: 'integer', description: '屏幕绝对坐标 X（会转换为客户区坐标）' },
          y: { type: 'integer', description: '屏幕绝对坐标 Y（会转换为客户区坐标）' },
          button: { type: 'string', enum: ['left', 'right', 'middle'], description: '按键，默认 left' },
          count: { type: 'integer', description: '点击次数 1-3，默认 1', minimum: 1, maximum: 3 }
        },
        required: ['x', 'y'],
        additionalProperties: false
      },
      handler: mouseClickBackground
    },
    {
      name: 'mouse_move',
      title: '移动鼠标',
      risk: 'high',
      destructive: true,
      openWorld: true,
      description: '把鼠标光标移动到屏幕绝对坐标（物理像素）。⚠️ 会影响前台程序，可能触发悬停菜单或拖拽。',
      inputSchema: {
        type: 'object',
        properties: {
          x: { type: 'integer', description: 'X 坐标' },
          y: { type: 'integer', description: 'Y 坐标' }
        },
        required: ['x', 'y'],
        additionalProperties: false
      },
      handler: mouseMove
    },
    {
      name: 'mouse_click',
      title: '鼠标点击',
      risk: 'high',
      destructive: true,
      openWorld: true,
      description: '在当前位置或指定坐标点击鼠标（可双击/三击）。⚠️ 会真实点击前台或指定位置的程序，可能触发提交、删除等动作。',
      inputSchema: {
        type: 'object',
        properties: {
          x: { type: 'integer', description: 'X 坐标（省略则点击当前位置）' },
          y: { type: 'integer', description: 'Y 坐标（省略则点击当前位置）' },
          button: { type: 'string', enum: ['left', 'right', 'middle'], description: '按键，默认 left' },
          count: { type: 'integer', description: '点击次数 1-3，默认 1（2=双击）', minimum: 1, maximum: 3 },
          intervalMs: { type: 'integer', description: '多击间隔毫秒，默认 120', minimum: 10, maximum: 2000 }
        },
        additionalProperties: false
      },
      handler: mouseClick
    },
    {
      name: 'mouse_drag',
      title: '鼠标拖拽',
      risk: 'high',
      destructive: true,
      openWorld: true,
      description: '按住鼠标从起点拖到终点（带插值移动）。⚠️ 可能选中文本、移动文件或拖动窗口。',
      inputSchema: {
        type: 'object',
        properties: {
          fromX: { type: 'integer', description: '起点 X' },
          fromY: { type: 'integer', description: '起点 Y' },
          toX: { type: 'integer', description: '终点 X' },
          toY: { type: 'integer', description: '终点 Y' },
          button: { type: 'string', enum: ['left', 'right', 'middle'], description: '按键，默认 left' },
          durationMs: { type: 'integer', description: '拖拽时长毫秒，默认 400', minimum: 100, maximum: 10000 }
        },
        required: ['fromX', 'fromY', 'toX', 'toY'],
        additionalProperties: false
      },
      handler: mouseDrag
    },
    {
      name: 'mouse_scroll',
      title: '鼠标滚轮',
      risk: 'high',
      destructive: true,
      openWorld: true,
      description: '滚动鼠标滚轮（正数向上，负数向下，通常每格 ±120），可先移动到指定坐标。⚠️ 会作用于前台窗口。',
      inputSchema: {
        type: 'object',
        properties: {
          delta: { type: 'integer', description: '滚动量，非 0，通常 ±120', minimum: -12000, maximum: 12000 },
          x: { type: 'integer', description: '可选：先移动到的 X 坐标' },
          y: { type: 'integer', description: '可选：先移动到的 Y 坐标' },
          axis: { type: 'string', enum: ['vertical', 'horizontal'], description: '默认 vertical；horizontal 为水平滚轮' }
        },
        required: ['delta'],
        additionalProperties: false
      },
      handler: mouseScroll
    },
    {
      name: 'mouse_hover',
      title: '鼠标悬停',
      risk: 'medium',
      openWorld: true,
      description: '将鼠标移动到指定坐标并停留片刻，不点击。⚠️ 可能触发悬停菜单。',
      inputSchema: {
        type: 'object',
        properties: {
          x: { type: 'integer', description: 'X 坐标' },
          y: { type: 'integer', description: 'Y 坐标' },
          durationMs: { type: 'integer', description: '停留毫秒，默认 200', minimum: 0, maximum: 5000 }
        },
        required: ['x', 'y'],
        additionalProperties: false
      },
      handler: mouseHover
    },
    {
      name: 'keyboard_key',
      title: '按下单个按键',
      risk: 'high',
      destructive: true,
      openWorld: true,
      description: '向当前前台窗口发送单个按键的按下、抬起或点击（可短时按住）。⚠️ 请确认前台窗口；不要对个人应用盲发按键。',
      inputSchema: {
        type: 'object',
        properties: {
          key: { type: 'string', description: '按键名，如 a、enter、tab、esc、f5' },
          op: { type: 'string', enum: ['press', 'down', 'up'], description: '默认 press' },
          holdMs: { type: 'integer', description: 'press 时按住毫秒，默认 0', minimum: 0, maximum: 3000 }
        },
        required: ['key'],
        additionalProperties: false
      },
      handler: keyboardKey
    },
    {
      name: 'keyboard_type',
      title: '键入文本',
      risk: 'high',
      destructive: true,
      openWorld: true,
      description: '向当前前台窗口输入文本（Unicode 键盘事件，支持中文）。⚠️ 请确认前台窗口正确；emoji 等非 BMP 字符可能失败。',
      inputSchema: {
        type: 'object',
        properties: {
          text: { type: 'string', description: '要输入的文本' },
          intervalMs: { type: 'integer', description: '每个字符间隔毫秒，默认 8，最大 500', minimum: 0, maximum: 500 }
        },
        required: ['text'],
        additionalProperties: false
      },
      handler: keyboardType
    },
    {
      name: 'keyboard_hotkey',
      title: '键盘快捷键',
      risk: 'high',
      destructive: true,
      openWorld: true,
      description: '向当前前台窗口发送组合键，例如 "ctrl+shift+s" 或 ["ctrl","alt","delete"]。⚠️ 可能关闭窗口、删除内容或触发系统动作。',
      inputSchema: {
        type: 'object',
        properties: {
          keys: {
            anyOf: [
              { type: 'string', description: '如 ctrl+shift+s' },
              { type: 'array', items: { type: 'string' }, description: '如 ["ctrl","shift","s"]' }
            ]
          }
        },
        required: ['keys'],
        additionalProperties: false
      },
      handler: keyboardHotkey
    }
  ];
}

module.exports = buildTools;
