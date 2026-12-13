'use strict';

const { runPs } = require('../powershell');
const { toInt, toBool } = require('../util');

const targetProps = {
  handle: {
    anyOf: [{ type: 'string' }, { type: 'integer' }],
    description: '窗口句柄（十进制或 0x 开头十六进制），可从 window_list 获取'
  },
  title: { type: 'string', description: '窗口标题正则（不区分大小写）' },
  pid: { type: 'integer', description: '按进程 PID 过滤', minimum: 1 }
};

function targetArgs(args) {
  return {
    handle: args.handle === undefined || args.handle === null ? '' : String(args.handle),
    title: args.title ? String(args.title) : '',
    pid: toInt(args.pid, 0, 0)
  };
}

async function windowList(args) {
  return runPs('window.ps1', {
    action: 'list',
    includeHidden: toBool(args.includeHidden, false),
    filter: args.filter || '',
    pid: toInt(args.pid, 0, 0),
    limit: toInt(args.limit, 50, 1, 500)
  }, { timeoutMs: 30000 });
}

async function windowFocus(args) {
  return runPs('window.ps1', {
    action: 'focus',
    ...targetArgs(args)
  }, { timeoutMs: 30000 });
}

async function windowState(args) {
  const state = String(args.state || '');
  if (!['minimize', 'maximize', 'restore', 'close'].includes(state)) {
    throw new Error('state 必须是 minimize / maximize / restore / close');
  }
  return runPs('window.ps1', {
    action: 'state',
    state,
    ...targetArgs(args)
  }, { timeoutMs: 30000 });
}

async function windowMove(args) {
  return runPs('window.ps1', {
    action: 'move',
    ...targetArgs(args),
    x: toInt(args.x, 0),
    y: toInt(args.y, 0),
    width: toInt(args.width, 0, 0),
    height: toInt(args.height, 0, 0)
  }, { timeoutMs: 30000 });
}

function buildTools() {
  return [
    {
      name: 'window_list',
      title: '列出窗口',
      risk: 'low',
      readOnly: true,
      description: '列出可见的顶层窗口（句柄、PID、标题、类名、位置尺寸、最小化/最大化、是否前台），可按标题正则或 PID 过滤。',
      inputSchema: {
        type: 'object',
        properties: {
          filter: { type: 'string', description: '标题正则（不区分大小写）' },
          pid: { type: 'integer', description: '只返回指定 PID 的窗口', minimum: 1 },
          includeHidden: { type: 'boolean', description: '包含隐藏/无标题/工具窗口，默认 false' },
          limit: { type: 'integer', description: '最多返回条数，默认 50', minimum: 1, maximum: 500 }
        },
        additionalProperties: false
      },
      handler: windowList
    },
    {
      name: 'window_focus',
      title: '聚焦窗口',
      risk: 'medium',
      description: '将指定窗口前置并尝试获得键盘焦点（最小化时先还原）。⚠️ 会打断当前操作，可能切换前台窗口。',
      inputSchema: {
        type: 'object',
        properties: targetProps,
        additionalProperties: false
      },
      handler: windowFocus
    },
    {
      name: 'window_state',
      title: '窗口状态控制',
      risk: 'high',
      destructive: true,
      description: '最小化、最大化、还原或关闭窗口。⚠️ close 会向窗口发送 WM_CLOSE，可能触发未保存提示或丢失未保存内容。',
      inputSchema: {
        type: 'object',
        properties: {
          ...targetProps,
          state: { type: 'string', enum: ['minimize', 'maximize', 'restore', 'close'], description: '目标状态' }
        },
        required: ['state'],
        additionalProperties: false
      },
      handler: windowState
    },
    {
      name: 'window_move',
      title: '移动/调整窗口',
      risk: 'medium',
      description: '移动窗口到指定坐标并调整大小；省略 width/height 时保持当前尺寸。⚠️ 窗口可能被限制在屏幕内。',
      inputSchema: {
        type: 'object',
        properties: {
          ...targetProps,
          x: { type: 'integer', description: '左上角 X 坐标' },
          y: { type: 'integer', description: '左上角 Y 坐标' },
          width: { type: 'integer', description: '宽度（可选）', minimum: 1 },
          height: { type: 'integer', description: '高度（可选）', minimum: 1 }
        },
        additionalProperties: false
      },
      handler: windowMove
    }
  ];
}

module.exports = buildTools;
