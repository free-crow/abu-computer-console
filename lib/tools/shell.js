'use strict';

const fs = require('fs');
const { spawn } = require('child_process');
const os = require('os');
const path = require('path');
const { runProcess, killTree } = require('../exec');
const { resolvePath, toInt } = require('../util');

const jobs = new Map();
let jobSeq = 1;

function isAlive(pid) {
  try { process.kill(pid, 0); return true; } catch { return false; }
}

function buildCommand(args) {
  const rawCommand = String(args.command || '');
  if (!rawCommand.trim()) throw new Error('command 不能为空');
  const shell = String(args.shell || 'powershell').toLowerCase();
  const cwd = args.cwd ? resolvePath(args.cwd) : process.cwd();
  const st = fs.statSync(cwd, { throwIfNoEntry: false });
  if (!st || !st.isDirectory()) throw new Error(`工作目录不存在或不是目录: ${cwd}`);
  let exe, commandArgs, encoding;
  if (shell === 'powershell' || shell === 'pwsh') {
    exe = process.env.ABU_POWERSHELL || 'powershell.exe';
    commandArgs = ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8\n${rawCommand}`];
    encoding = 'utf8';
  } else if (shell === 'cmd') {
    exe = process.env.ComSpec || 'cmd.exe';
    commandArgs = ['/d', '/s', '/c', rawCommand];
    encoding = args.encoding === 'utf8' ? 'utf8' : 'gbk';
  } else {
    throw new Error('shell 仅支持 powershell 或 cmd');
  }
  return { rawCommand, shell, cwd, exe, commandArgs, encoding };
}

async function shellRun(args) {
  const rawCommand = String(args.command || '');
  if (!rawCommand.trim()) throw new Error('command 不能为空');
  if (rawCommand.length > 200000) throw new Error('command 过长（最多 200000 字符）');

  const shell = String(args.shell || 'powershell').toLowerCase();
  const timeoutMs = toInt(args.timeoutMs, 30000, 1000, 600000);
  const cwd = args.cwd ? resolvePath(args.cwd) : process.cwd();
  const st = fs.statSync(cwd, { throwIfNoEntry: false });
  if (!st || !st.isDirectory()) throw new Error(`工作目录不存在或不是目录: ${cwd}`);

  let exe;
  let commandArgs;
  let encoding;

  if (shell === 'powershell' || shell === 'pwsh') {
    exe = process.env.ABU_POWERSHELL || 'powershell.exe';
    commandArgs = [
      '-NoLogo',
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-Command',
      `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8\n${rawCommand}`
    ];
    encoding = 'utf8';
  } else if (shell === 'cmd') {
    exe = process.env.ComSpec || 'cmd.exe';
    commandArgs = ['/d', '/s', '/c', rawCommand];
    encoding = args.encoding === 'utf8' ? 'utf8' : 'gbk';
  } else {
    throw new Error('shell 仅支持 powershell 或 cmd');
  }

  const result = await runProcess(exe, commandArgs, {
    timeoutMs,
    cwd,
    encoding,
    stdin: args.stdin,
    maxBuffer: 512 * 1024
  });

  return {
    shell,
    cwd,
    exitCode: result.exitCode,
    timedOut: result.timedOut,
    durationMs: result.durationMs,
    spawnError: result.spawnError,
    stdout: result.stdout,
    stderr: result.stderr,
    stdoutTruncated: result.stdoutTruncated,
    stderrTruncated: result.stderrTruncated,
    note: result.timedOut ? `命令超时（${timeoutMs} ms），进程树已被强制结束` : undefined
  };
}

function buildTools() {
  return [
    {
      name: 'shell_run',
      title: '执行命令',
      risk: 'high',
      destructive: true,
      openWorld: true,
      description: '在指定目录执行 PowerShell 或 CMD 命令，返回退出码、stdout、stderr，支持超时和 stdin。⚠️ 命令以当前用户权限执行（不自动提权、不绕过 UAC），可修改文件或系统状态，请谨慎使用。',
      inputSchema: {
        type: 'object',
        properties: {
          command: { type: 'string', description: '要执行的命令文本' },
          shell: { type: 'string', enum: ['powershell', 'cmd'], description: '解释器，默认 powershell' },
          cwd: { type: 'string', description: '工作目录，默认服务器工作目录' },
          timeoutMs: { type: 'integer', description: '超时毫秒数，默认 30000，最大 600000', minimum: 1000, maximum: 600000 },
          stdin: { type: 'string', description: '可选的标准输入内容' },
          encoding: { type: 'string', enum: ['auto', 'utf8'], description: '仅 CMD 使用：auto=GBK 解码，utf8=按 UTF-8 解码' }
        },
        required: ['command'],
        additionalProperties: false
      },
      handler: shellRun
    },
    {
      name: 'shell_start',
      title: '后台启动命令',
      risk: 'high',
      destructive: true,
      openWorld: true,
      description: '在后台启动 PowerShell 或 CMD 命令并立即返回 jobId 与 PID。只能通过 shell_check / shell_cancel 查询或结束本服务器启动的任务。⚠️ 命令以当前用户权限执行。',
      inputSchema: {
        type: 'object',
        properties: {
          command: { type: 'string', description: '要执行的命令文本' },
          shell: { type: 'string', enum: ['powershell', 'cmd'], description: '解释器，默认 powershell' },
          cwd: { type: 'string', description: '工作目录' },
          encoding: { type: 'string', enum: ['auto', 'utf8'] }
        },
        required: ['command'],
        additionalProperties: false
      },
      handler: async (args) => {
        const built = buildCommand(args);
        const jobId = 'job-' + String(jobSeq++);
        const child = spawn(built.exe, built.commandArgs, {
          cwd: built.cwd,
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe']
        });
        const job = { jobId, pid: child.pid, shell: built.shell, cwd: built.cwd, startedAt: Date.now(), exitCode: null, stdout: '', stderr: '', ended: false };
        const take = (buf, field, max) => {
          const text = buf.toString(built.encoding === 'gbk' ? 'latin1' : 'utf8');
          job[field] = (job[field] + text).slice(0, max);
        };
        child.stdout.on('data', (c) => take(c, 'stdout', 64 * 1024));
        child.stderr.on('data', (c) => take(c, 'stderr', 32 * 1024));
        child.on('close', (code) => { job.exitCode = code; job.ended = true; job.endedAt = Date.now(); });
        jobs.set(jobId, job);
        return { jobId, pid: child.pid, shell: built.shell, cwd: built.cwd, running: true };
      }
    },
    {
      name: 'shell_check',
      title: '查看后台命令',
      risk: 'low',
      readOnly: true,
      description: '查询本服务器用 shell_start 启动的任务状态。不能查询其他进程。',
      inputSchema: {
        type: 'object',
        properties: { jobId: { type: 'string', description: 'shell_start 返回的 jobId' } },
        required: ['jobId'],
        additionalProperties: false
      },
      handler: async (args) => {
        const job = jobs.get(String(args.jobId || ''));
        if (!job) throw new Error('未知 jobId，或不属于本服务器启动的任务');
        const running = !job.ended && isAlive(job.pid);
        return { jobId: job.jobId, pid: job.pid, running, ended: job.ended || !running, exitCode: job.exitCode, durationMs: Date.now() - job.startedAt, stdout: job.stdout, stderr: job.stderr };
      }
    },
    {
      name: 'shell_cancel',
      title: '结束后台命令',
      risk: 'high',
      destructive: true,
      description: '结束本服务器用 shell_start 启动的任务及其进程树。拒绝结束其他 PID。',
      inputSchema: {
        type: 'object',
        properties: { jobId: { type: 'string', description: 'shell_start 返回的 jobId' } },
        required: ['jobId'],
        additionalProperties: false
      },
      handler: async (args) => {
        const job = jobs.get(String(args.jobId || ''));
        if (!job) throw new Error('未知 jobId，或不属于本服务器启动的任务');
        if (!job.ended && isAlive(job.pid)) await killTree(job.pid);
        job.ended = true;
        return { jobId: job.jobId, pid: job.pid, cancelled: true, running: isAlive(job.pid) };
      }
    }
  ];
}

module.exports = buildTools;
