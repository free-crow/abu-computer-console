'use strict';

const { runPs } = require('../powershell');
const { toInt, toBool } = require('../util');

const WRITE_CONFIRM = 'I_CONFIRM_WRITE';

function runRegistry(args, timeoutMs) {
  return runPs('registry.ps1', args, { timeoutMs: timeoutMs || 30000 });
}

async function registryRead(args) {
  const hive = String(args.hive || 'HKCU');
  const path = String(args.path || '');
  if (!path) throw new Error('path 不能为空，例如 Software\\Microsoft\\Windows\\CurrentVersion');
  const payload = {
    action: 'read',
    hive,
    path,
    maxValues: toInt(args.maxValues, 50, 1, 1000),
    maxSubKeys: toInt(args.maxSubKeys, 50, 0, 1000)
  };
  if (args.name !== undefined && args.name !== null) payload.name = String(args.name);
  return runRegistry(payload);
}

async function startupList() {
  return runRegistry({ action: 'startupList' }, 45000);
}

async function registryWrite(args) {
  const hive = String(args.hive || 'HKCU');
  const path = String(args.path || '');
  if (!path) throw new Error('path 不能为空');
  return runRegistry({
    action: 'write',
    hive,
    path,
    name: args.name === undefined || args.name === null ? '' : String(args.name),
    type: String(args.type || 'string'),
    value: args.value === undefined || args.value === null ? '' : args.value,
    confirm: String(args.confirm || '')
  });
}

async function startupSet(args) {
  return runRegistry({
    action: 'startupSet',
    name: args.name === undefined || args.name === null ? '' : String(args.name),
    kind: String(args.kind || 'Run'),
    command: args.command === undefined || args.command === null ? '' : String(args.command),
    remove: toBool(args.remove, false),
    confirm: String(args.confirm || '')
  });
}

function buildTools() {
  return [
    {
      name: 'registry_read',
      title: '读取注册表（只读）',
      risk: 'low',
      readOnly: true,
      description: '只读查询注册表键或指定值。默认 hkcu，也支持 hklm/hkcr/hku/hkcc。不会修改任何内容。可能返回较多键名，请限制 maxValues / maxSubKeys。',
      inputSchema: {
        type: 'object',
        properties: {
          hive: { type: 'string', enum: ['HKCU', 'HKLM', 'HKCR', 'HKU', 'HKCC'], description: '根键，默认 HKCU' },
          path: { type: 'string', description: '相对根键的子键路径，例如 Software\\Microsoft\\Windows\\CurrentVersion' },
          name: { type: 'string', description: '可选：只读取该值名' },
          maxValues: { type: 'integer', description: '最多返回多少个值，默认 50', minimum: 1, maximum: 1000 },
          maxSubKeys: { type: 'integer', description: '最多返回多少个子键名，默认 50', minimum: 0, maximum: 1000 }
        },
        required: ['path'],
        additionalProperties: false
      },
      handler: registryRead
    },
    {
      name: 'startup_list',
      title: '列出启动项（只读）',
      risk: 'low',
      readOnly: true,
      description: '只读枚举当前用户和本机的 Run、RunOnce 注册表项以及启动文件夹中的条目。不修改、不禁用任何启动项。返回的 command 可能包含本机路径，请勿对外转发敏感内容。',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      handler: startupList
    },
    {
      name: 'registry_write',
      title: '写入当前用户注册表',
      risk: 'high',
      destructive: true,
      description: '【危险】向 HKCU\\Software 及其子键写入一个值。必须把 confirm 设为精确字符串 I_CONFIRM_WRITE，否则拒绝执行。拒绝写入 HKLM 或其他根键，也不会在测试中自动改真实系统设置。⚠️ 可能影响软件配置，请确认路径和值。',
      inputSchema: {
        type: 'object',
        properties: {
          hive: { type: 'string', enum: ['HKCU'], description: '只允许 HKCU' },
          path: { type: 'string', description: '必须位于 Software 或其子键下' },
          name: { type: 'string', description: '值名（不支持默认值）' },
          type: { type: 'string', enum: ['string', 'expandstring', 'dword', 'qword', 'multistring', 'binary'], description: '值类型，默认 string' },
          value: { description: '要写入的值；multistring 可为数组，binary 为偶数长度十六进制' },
          confirm: { type: 'string', description: `必须精确等于 ${WRITE_CONFIRM}` }
        },
        required: ['path', 'name', 'value', 'confirm'],
        additionalProperties: false
      },
      handler: registryWrite
    },
    {
      name: 'startup_set',
      title: '设置或删除当前用户启动项',
      risk: 'high',
      destructive: true,
      description: '【危险】在 HKCU 的 Run 或 RunOnce 中添加、覆盖或删除一条启动项。必须把 confirm 设为精确字符串 I_CONFIRM_WRITE，否则拒绝执行。不会修改 HKLM 或启动文件夹。⚠️ 可能让软件随用户登录自动运行；本项目测试不会实际写入。',
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', description: '启动项名称' },
          kind: { type: 'string', enum: ['Run', 'RunOnce'], description: '默认 Run' },
          command: { type: 'string', description: '要运行的命令（删除时可省略）' },
          remove: { type: 'boolean', description: '为 true 时删除该启动项，默认 false' },
          confirm: { type: 'string', description: `必须精确等于 ${WRITE_CONFIRM}` }
        },
        required: ['name', 'confirm'],
        additionalProperties: false
      },
      handler: startupSet
    }
  ];
}

module.exports = buildTools;
