'use strict';

const RISK_TEXT = {
  high: '【风险等级：高】可能造成数据丢失、程序状态改变或不可逆操作，请确认目标后再调用。',
  medium: '【风险等级：中】会修改剪贴板、窗口布局等共享状态。',
  low: '【风险等级：低】只读操作，不改变系统状态。'
};

function defineTool(def) {
  if (!def || !def.name || typeof def.handler !== 'function') {
    throw new Error('工具定义缺少 name 或 handler');
  }
  const risk = def.risk || 'low';
  const description = `${def.description || ''}\n\n${RISK_TEXT[risk]}`.trim();
  return {
    name: def.name,
    title: def.title || def.name,
    description,
    inputSchema: def.inputSchema || { type: 'object', properties: {}, additionalProperties: false },
    annotations: {
      title: def.title || def.name,
      readOnlyHint: def.readOnly !== undefined ? !!def.readOnly : risk === 'low',
      destructiveHint: def.destructive !== undefined ? !!def.destructive : risk === 'high',
      idempotentHint: !!def.idempotent,
      openWorldHint: !!def.openWorld
    },
    handler: def.handler
  };
}

const modules = [
  require('./filesystem'),
  require('./process'),
  require('./shell'),
  require('./system'),
  require('./window'),
  require('./clipboard'),
  require('./screen'),
  require('./input'),
  require('./uia'),
  require('./ocr'),
  require('./record'),
  require('./registry'),
  require('./desktop'),
  require('./vision'),
  require('./extras')
];

function getTools() {
  const tools = [];
  const seen = new Set();
  for (const mod of modules) {
    const defs = typeof mod === 'function' ? mod() : mod;
    for (const raw of defs) {
      const tool = defineTool(raw);
      if (seen.has(tool.name)) throw new Error(`重复的工具名: ${tool.name}`);
      seen.add(tool.name);
      tools.push(tool);
    }
  }
  return tools;
}

module.exports = { getTools };
