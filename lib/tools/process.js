'use strict';

const { runPs } = require('../powershell');
const { toInt, toBool } = require('../util');

async function procList(args) {
  return runPs('process.ps1', {
    action: 'list',
    filter: args.filter || '',
    pid: toInt(args.pid, 0, 0),
    sortBy: args.sortBy || 'memory',
    limit: toInt(args.limit, 100, 1, 1000)
  }, { timeoutMs: 30000 });
}

async function procStart(args) {
  const filePath = String(args.filePath || '');
  if (!filePath) throw new Error('filePath 不能为空');
  const waitMs = toInt(args.waitMs, 0, 0, 600000);
  return runPs('process.ps1', {
    action: 'start',
    filePath,
    args: args.args,
    workingDirectory: args.workingDirectory || '',
    waitMs
  }, { timeoutMs: waitMs + 30000 });
}

async function procKill(args) {
  const pid = toInt(args.pid, 0, 0);
  const name = String(args.name || '');
  if (!pid && !name) throw new Error('必须提供 pid 或 name');
  return runPs('process.ps1', {
    action: 'kill',
    pid,
    name,
    force: toBool(args.force, true)
  }, { timeoutMs: 30000 });
}

function buildTools() {
  return [
    {
      name: 'proc_list',
      title: '列出进程',
      risk: 'low',
      readOnly: true,
      description: '列出运行中的进程，可按名称片段或 PID 过滤，并按内存/CPU/名称排序。',
      inputSchema: {
        type: 'object',
        properties: {
          filter: { type: 'string', description: '进程名子串（不区分大小写），如 chrome' },
          pid: { type: 'integer', description: '只返回指定 PID', minimum: 0 },
          sortBy: { type: 'string', enum: ['memory', 'cpu', 'name', 'pid'], description: '排序方式，默认 memory' },
          limit: { type: 'integer', description: '最多返回条数，默认 100', minimum: 1, maximum: 1000 }
        },
        additionalProperties: false
      },
      handler: procList
    },
    {
      name: 'proc_start',
      title: '启动程序',
      risk: 'medium',
      openWorld: true,
      description: '启动可执行文件、脚本或用系统默认程序打开文件/URL。可等待指定毫秒并返回退出码。⚠️ 会真实启动程序。',
      inputSchema: {
        type: 'object',
        properties: {
          filePath: { type: 'string', description: '可执行文件路径、文档路径或 URL' },
          args: {
            anyOf: [
              { type: 'string' },
              { type: 'array', items: { type: 'string' } }
            ],
            description: '命令行参数：字符串原样传入，或字符串数组（含空格的参数会自动加引号）'
          },
          workingDirectory: { type: 'string', description: '工作目录（可选）' },
          waitMs: { type: 'integer', description: '等待退出毫秒数，0 表示不等待（默认 0）', minimum: 0, maximum: 600000 }
        },
        required: ['filePath'],
        additionalProperties: false
      },
      handler: procStart
    },
    {
      name: 'proc_kill',
      title: '结束进程',
      risk: 'high',
      destructive: true,
      description: '按 PID 或进程名强制结束进程。⚠️ 未保存的工作可能丢失；拒绝结束 MCP 服务器自身。',
      inputSchema: {
        type: 'object',
        properties: {
          pid: { type: 'integer', description: '要结束的 PID', minimum: 1 },
          name: { type: 'string', description: '进程名（如 notepad 或 notepad.exe），会结束所有同名进程' },
          force: { type: 'boolean', description: '强制结束，默认 true' }
        },
        additionalProperties: false
      },
      handler: procKill
    }
  ];
}

module.exports = buildTools;
