'use strict';

const { runPs } = require('../powershell');

async function clipboardGet() {
  return runPs('clipboard.ps1', { action: 'get' }, { timeoutMs: 30000 });
}

async function clipboardSet(args) {
  const text = String(args.text ?? '');
  if (!text) throw new Error('text 不能为空');
  if (text.length > 2 * 1024 * 1024) throw new Error('text 过长（最多 2MB 字符）');
  return runPs('clipboard.ps1', { action: 'set', text }, { timeoutMs: 30000 });
}

function buildTools() {
  return [
    {
      name: 'clipboard_get',
      title: '读取剪贴板文本',
      risk: 'low',
      readOnly: true,
      description: '读取剪贴板中的文本，并报告是否存在图片或文件列表（不返回图片数据）。可能包含敏感信息，请勿随意转发。',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      handler: clipboardGet
    },
    {
      name: 'clipboard_set',
      title: '写入剪贴板文本',
      risk: 'medium',
      destructive: true,
      description: '用给定文本替换当前剪贴板内容。⚠️ 会覆盖用户尚未粘贴的剪贴板内容。',
      inputSchema: {
        type: 'object',
        properties: {
          text: { type: 'string', description: '要写入的文本（纯文本）' }
        },
        required: ['text'],
        additionalProperties: false
      },
      handler: clipboardSet
    },
    {
      name: 'clipboard_clear',
      title: '清空剪贴板',
      risk: 'medium',
      destructive: true,
      description: '清空当前剪贴板文本内容。⚠️ 会丢掉用户尚未粘贴的内容。',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      handler: () => runPs('clipboard.ps1', { action: 'clear' }, { timeoutMs: 30000 })
    }
  ];
}

module.exports = buildTools;
