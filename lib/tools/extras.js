'use strict';

const { runPs } = require('../powershell');
const { resolvePath, toInt } = require('../util');

const WRITE_CONFIRM = 'I_CONFIRM_WRITE';

function buildTools() {
  return [
    {
      name: 'env_list',
      title: '列出环境变量名',
      risk: 'low',
      readOnly: true,
      description: '只返回环境变量名称（process/user/machine），不返回值，避免把密钥写入结果。需要取值时请用 env_get 并谨慎处理。',
      inputSchema: {
        type: 'object',
        properties: {
          scope: { type: 'string', enum: ['process', 'user', 'machine'], description: '默认 process' },
          limit: { type: 'integer', description: '最多返回多少个名称，默认 200', minimum: 1, maximum: 2000 }
        },
        additionalProperties: false
      },
      handler: (args) => runPs('extras.ps1', { action: 'envList', scope: String(args.scope || 'process'), limit: toInt(args.limit, 200, 1, 2000) }, { timeoutMs: 30000 })
    },
    {
      name: 'env_get',
      title: '读取单个环境变量',
      risk: 'low',
      readOnly: true,
      description: '读取一个环境变量的值。可能包含路径或密钥，请勿对外转发。',
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', description: '变量名' },
          scope: { type: 'string', enum: ['process', 'user', 'machine'], description: '默认 process' }
        },
        required: ['name'],
        additionalProperties: false
      },
      handler: (args) => runPs('extras.ps1', { action: 'envGet', name: String(args.name || ''), scope: String(args.scope || 'process') }, { timeoutMs: 30000 })
    },
    {
      name: 'net_ping',
      title: 'Ping 主机',
      risk: 'low',
      openWorld: true,
      description: '对指定主机发送有限次数的 ICMP Ping（1-4 次）。自动测试只对 127.0.0.1 进行。',
      inputSchema: {
        type: 'object',
        properties: {
          host: { type: 'string', description: '主机名或 IP' },
          count: { type: 'integer', description: '次数 1-4，默认 2', minimum: 1, maximum: 4 }
        },
        required: ['host'],
        additionalProperties: false
      },
      handler: (args) => runPs('extras.ps1', { action: 'ping', host: String(args.host || ''), count: toInt(args.count, 2, 1, 4) }, { timeoutMs: 30000 })
    },
    {
      name: 'net_check_port',
      title: '检查 TCP 端口',
      risk: 'low',
      openWorld: true,
      description: '尝试与指定主机的单个 TCP 端口建立连接。不会做端口段扫描。自动测试只使用本机回环地址。',
      inputSchema: {
        type: 'object',
        properties: {
          host: { type: 'string', description: '主机名或 IP' },
          port: { type: 'integer', description: '端口 1-65535', minimum: 1, maximum: 65535 },
          timeoutMs: { type: 'integer', description: '超时毫秒，默认 2000', minimum: 200, maximum: 10000 }
        },
        required: ['host', 'port'],
        additionalProperties: false
      },
      handler: (args) => runPs('extras.ps1', { action: 'checkPort', host: String(args.host || ''), port: toInt(args.port, 0, 1, 65535), timeoutMs: toInt(args.timeoutMs, 2000, 200, 10000) }, { timeoutMs: 20000 })
    },
    {
      name: 'service_list',
      title: '列出 Windows 服务（只读）',
      risk: 'low',
      readOnly: true,
      description: '列出服务名称、显示名、状态和启动类型，可按名称过滤。',
      inputSchema: {
        type: 'object',
        properties: {
          filter: { type: 'string', description: '名称或显示名包含该子串' },
          limit: { type: 'integer', description: '最多返回条数，默认 50', minimum: 1, maximum: 300 }
        },
        additionalProperties: false
      },
      handler: (args) => runPs('extras.ps1', { action: 'serviceList', filter: String(args.filter || ''), limit: toInt(args.limit, 50, 1, 300) }, { timeoutMs: 45000 })
    },
    {
      name: 'service_control',
      title: '启动/停止/重启服务',
      risk: 'high',
      destructive: true,
      description: '【危险】启动、停止或重启一个 Windows 服务。必须把 confirm 设为 I_CONFIRM_WRITE，否则拒绝。⚠️ 可能中断系统或应用功能。自动测试不会携带确认词，因而不会改真实服务。',
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', description: '服务名' },
          op: { type: 'string', enum: ['start', 'stop', 'restart'], description: '操作' },
          confirm: { type: 'string', description: `必须精确等于 ${WRITE_CONFIRM}` }
        },
        required: ['name', 'op', 'confirm'],
        additionalProperties: false
      },
      handler: (args) => runPs('extras.ps1', { action: 'serviceControl', name: String(args.name || ''), op: String(args.op || ''), confirm: String(args.confirm || '') }, { timeoutMs: 60000 })
    },
    {
      name: 'scheduled_task_list',
      title: '列出计划任务（只读）',
      risk: 'low',
      readOnly: true,
      description: '只读列出计划任务名称、路径和状态，不创建、不运行、不删除。',
      inputSchema: {
        type: 'object',
        properties: {
          limit: { type: 'integer', description: '最多返回条数，默认 40', minimum: 1, maximum: 200 }
        },
        additionalProperties: false
      },
      handler: (args) => runPs('extras.ps1', { action: 'taskList', limit: toInt(args.limit, 40, 1, 200) }, { timeoutMs: 60000 })
    },
    {
      name: 'notify_send',
      title: '发送系统通知',
      risk: 'medium',
      description: '通过公开的 NotifyIcon.ShowBalloonTip 显示一条气泡通知。⚠️ 会短暂出现在用户的通知区域。',
      inputSchema: {
        type: 'object',
        properties: {
          title: { type: 'string', description: '标题' },
          text: { type: 'string', description: '正文' }
        },
        required: ['text'],
        additionalProperties: false
      },
      handler: (args) => runPs('extras.ps1', { action: 'notify', title: String(args.title || '阿布的电脑控制台'), text: String(args.text || '') }, { timeoutMs: 30000 })
    },
    {
      name: 'event_log_read',
      title: '读取事件日志摘要（不含正文）',
      risk: 'low',
      readOnly: true,
      description: '读取 Application 或 System 日志最近若干条的 ID、级别、来源和时间，不返回消息正文，以降低敏感信息暴露。',
      inputSchema: {
        type: 'object',
        properties: {
          log: { type: 'string', enum: ['Application', 'System'], description: '默认 Application' },
          maxEvents: { type: 'integer', description: '最多条数，默认 5，最大 20', minimum: 1, maximum: 20 }
        },
        additionalProperties: false
      },
      handler: (args) => runPs('extras.ps1', { action: 'eventLog', log: String(args.log || 'Application'), maxEvents: toInt(args.maxEvents, 5, 1, 20) }, { timeoutMs: 30000 })
    },
    {
      name: 'sound_beep',
      title: '播放短促蜂鸣',
      risk: 'medium',
      description: '调用 [Console]::Beep 播放短促提示音（时长上限 1 秒）。',
      inputSchema: {
        type: 'object',
        properties: {
          frequency: { type: 'integer', description: '频率 Hz，默认 800', minimum: 37, maximum: 32767 },
          durationMs: { type: 'integer', description: '时长毫秒，默认 200，最大 1000', minimum: 50, maximum: 1000 }
        },
        additionalProperties: false
      },
      handler: (args) => runPs('extras.ps1', { action: 'beep', frequency: toInt(args.frequency, 800, 37, 32767), durationMs: toInt(args.durationMs, 200, 50, 1000) }, { timeoutMs: 15000 })
    },
    {
      name: 'fs_open',
      title: '用默认程序打开',
      risk: 'medium',
      openWorld: true,
      description: '使用系统默认程序打开文件或目录。⚠️ 可能启动交互式应用。自动测试不会随意打开个人文件。',
      inputSchema: {
        type: 'object',
        properties: { path: { type: 'string', description: '文件或目录路径' } },
        required: ['path'],
        additionalProperties: false
      },
      handler: (args) => runPs('extras.ps1', { action: 'fsOpen', path: resolvePath(args.path) }, { timeoutMs: 30000 })
    },
    {
      name: 'fs_reveal',
      title: '在资源管理器中显示',
      risk: 'medium',
      description: '在资源管理器中选中指定文件或目录。⚠️ 会打开或切换到资源管理器窗口。',
      inputSchema: {
        type: 'object',
        properties: { path: { type: 'string', description: '文件或目录路径' } },
        required: ['path'],
        additionalProperties: false
      },
      handler: (args) => runPs('extras.ps1', { action: 'fsReveal', path: resolvePath(args.path) }, { timeoutMs: 30000 })
    }
  ];
}

module.exports = buildTools;
