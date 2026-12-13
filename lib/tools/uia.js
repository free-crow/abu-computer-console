'use strict';

const { runPs } = require('../powershell');
const { toInt, toBool } = require('../util');

const windowProps = {
  handle: {
    anyOf: [{ type: 'string' }, { type: 'integer' }],
    description: '目标窗口句柄（可从 window_list 获取）'
  },
  title: { type: 'string', description: '目标窗口标题正则' },
  pid: { type: 'integer', description: '按目标窗口进程 PID 过滤', minimum: 1 }
};

const filterProps = {
  name: { type: 'string', description: '元素 Name 精确匹配（不区分大小写）' },
  nameContains: { type: 'string', description: '元素 Name 包含该子串' },
  automationId: { type: 'string', description: 'AutomationId 精确匹配' },
  controlType: { type: 'string', description: '控件类型，如 Button、Edit、MenuItem（可带 ControlType. 前缀）' },
  className: { type: 'string', description: '窗口类名精确匹配' },
  index: { type: 'integer', description: '多个匹配时选择第几个（从 0 开始），默认 0', minimum: 0 }
};

function baseArgs(args) {
  return {
    handle: args.handle === undefined || args.handle === null ? '' : String(args.handle),
    title: args.title ? String(args.title) : '',
    pid: toInt(args.pid, 0, 0)
  };
}

function filters(args, includeIndex) {
  return {
    name: args.name ? String(args.name) : '',
    nameContains: args.nameContains ? String(args.nameContains) : '',
    automationId: args.automationId ? String(args.automationId) : '',
    controlType: args.controlType ? String(args.controlType) : '',
    className: args.className ? String(args.className) : '',
    ...(includeIndex ? { index: toInt(args.index, 0, 0) } : {})
  };
}

function assertFilter(args) {
  if (!args.name && !args.nameContains && !args.automationId && !args.controlType && !args.className) {
    throw new Error('请至少提供一个筛选条件：name / nameContains / automationId / controlType / className');
  }
}

async function uiaTree(args) {
  return runPs('uia.ps1', {
    action: 'tree',
    ...baseArgs(args),
    maxDepth: toInt(args.maxDepth, 4, 0, 20),
    maxNodes: toInt(args.maxNodes, 250, 1, 3000),
    includeOffscreen: toBool(args.includeOffscreen, false),
    includePatterns: toBool(args.includePatterns, false)
  }, { timeoutMs: 60000 });
}

async function uiaFind(args) {
  assertFilter(args);
  return runPs('uia.ps1', {
    action: 'find',
    ...baseArgs(args),
    ...filters(args, false),
    maxResults: toInt(args.maxResults, 20, 1, 500),
    maxDepth: toInt(args.maxDepth, 12, 0, 30)
  }, { timeoutMs: 60000 });
}

async function uiaClick(args) {
  assertFilter(args);
  return runPs('uia.ps1', {
    action: 'click',
    ...baseArgs(args),
    ...filters(args, true)
  }, { timeoutMs: 60000 });
}

async function uiaSetValue(args) {
  assertFilter(args);
  const value = String(args.value ?? '');
  if (!value) throw new Error('value 不能为空');
  return runPs('uia.ps1', {
    action: 'setValue',
    ...baseArgs(args),
    ...filters(args, true),
    value
  }, { timeoutMs: 60000 });
}

async function uiaWait(args) {
  assertFilter(args);
  const timeoutMs = toInt(args.timeoutMs, 8000, 200, 60000);
  const intervalMs = toInt(args.intervalMs, 300, 100, 2000);
  const start = Date.now();
  let last = null;
  while (Date.now() - start <= timeoutMs) {
    try {
      last = await uiaFind(args);
      const count = last && typeof last.count === 'number' ? last.count : (last && last.results ? last.results.length : 0);
      if (count >= 1) {
        last.found = true;
        last.waitedMs = Date.now() - start;
        return last;
      }
    } catch (err) {
      last = { error: err.message };
    }
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    await sleep(intervalMs);
  }
  const err = new Error('等待 UI 元素超时');
  err.detail = last;
  throw err;
}

async function uiaFocus(args) {
  assertFilter(args);
  return runPs('uia.ps1', {
    action: 'focus',
    ...baseArgs(args),
    ...filters(args, true)
  }, { timeoutMs: 60000 });
}

function buildTools() {
  return [
    {
      name: 'uia_tree',
      title: '读取 UI 控件树',
      risk: 'low',
      readOnly: true,
      description: '通过 UI Automation 读取指定窗口的控件树（名称、类型、AutomationId、位置、可用状态）。仅读取，不操作。部分程序支持有限。',
      inputSchema: {
        type: 'object',
        properties: {
          ...windowProps,
          maxDepth: { type: 'integer', description: '最大深度，默认 4', minimum: 0, maximum: 20 },
          maxNodes: { type: 'integer', description: '最多节点数，默认 250', minimum: 1, maximum: 3000 },
          includeOffscreen: { type: 'boolean', description: '包含不可见元素，默认 false' },
          includePatterns: { type: 'boolean', description: '附带可用模式列表，较慢，默认 false' }
        },
        additionalProperties: false
      },
      handler: uiaTree
    },
    {
      name: 'uia_find',
      title: '查找 UI 元素',
      risk: 'low',
      readOnly: true,
      description: '在窗口的 UI Automation 控件树中按名称、AutomationId、控件类型或类名查找元素，返回索引供 uia_click 等使用。',
      inputSchema: {
        type: 'object',
        properties: {
          ...windowProps,
          name: filterProps.name,
          nameContains: filterProps.nameContains,
          automationId: filterProps.automationId,
          controlType: filterProps.controlType,
          className: filterProps.className,
          maxResults: { type: 'integer', description: '最多结果数，默认 20', minimum: 1, maximum: 500 },
          maxDepth: { type: 'integer', description: '最大遍历深度，默认 12', minimum: 0, maximum: 30 }
        },
        additionalProperties: false
      },
      handler: uiaFind
    },
    {
      name: 'uia_click',
      title: '点击 UI 元素',
      risk: 'high',
      destructive: true,
      openWorld: true,
      description: '在窗口控件树中查找元素并点击：优先使用 Invoke/Toggle/SelectionItem/ExpandCollapse 模式，不支持时回退为屏幕坐标鼠标点击。⚠️ 可能触发真实业务动作（提交、删除等）。',
      inputSchema: {
        type: 'object',
        properties: {
          ...windowProps,
          ...filterProps
        },
        additionalProperties: false
      },
      handler: uiaClick
    },
    {
      name: 'uia_set_value',
      title: '写入 UI 元素文本',
      risk: 'high',
      destructive: true,
      openWorld: true,
      description: '使用 UI Automation ValuePattern 直接设置输入框文本（若元素可写）。⚠️ 可能修改正在编辑的内容。',
      inputSchema: {
        type: 'object',
        properties: {
          ...windowProps,
          ...filterProps,
          value: { type: 'string', description: '要写入的文本' }
        },
        required: ['value'],
        additionalProperties: false
      },
      handler: uiaSetValue
    },
    {
      name: 'uia_focus',
      title: '聚焦 UI 元素',
      risk: 'medium',
      description: '将键盘焦点设置到指定 UI 元素，不执行点击。',
      inputSchema: {
        type: 'object',
        properties: {
          ...windowProps,
          ...filterProps
        },
        additionalProperties: false
      },
      handler: uiaFocus
    },
    {
      name: 'uia_wait',
      title: '等待 UI 元素出现',
      risk: 'low',
      readOnly: true,
      description: '按与 uia_find 相同的条件轮询，直到元素出现或超时。只读取，不点击。',
      inputSchema: {
        type: 'object',
        properties: {
          ...windowProps,
          name: filterProps.name,
          nameContains: filterProps.nameContains,
          automationId: filterProps.automationId,
          controlType: filterProps.controlType,
          className: filterProps.className,
          maxResults: { type: 'integer', description: '最多结果数，默认 20', minimum: 1, maximum: 500 },
          timeoutMs: { type: 'integer', description: '超时毫秒，默认 8000', minimum: 200, maximum: 60000 },
          intervalMs: { type: 'integer', description: '轮询间隔毫秒，默认 300', minimum: 100, maximum: 2000 }
        },
        additionalProperties: false
      },
      handler: uiaWait
    }
  ];
}

module.exports = buildTools;
