'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { runProcess } = require('./exec');

const PS_DIR = path.join(__dirname, '..', 'ps');
const PS_EXE = process.env.ABU_POWERSHELL || 'powershell.exe';

/**
 * 执行 ps/ 目录下的脚本。参数通过环境变量以 base64 JSON 传入，
 * 结果由脚本写入临时文件后读取，避免 stdout 编码/日志污染。
 * 返回脚本 result.data；失败时抛出带 PowerShell 错误信息的异常。
 */
async function runPs(scriptName, args = {}, opts = {}) {
  const scriptPath = path.join(PS_DIR, scriptName);
  if (!fs.existsSync(scriptPath)) {
    throw new Error(`内部错误：缺少 PowerShell 脚本 ${scriptName}`);
  }

  const timeoutMs = opts.timeoutMs === undefined ? 60000 : opts.timeoutMs;
  const id = crypto.randomBytes(8).toString('hex');
  const resultFile = path.join(os.tmpdir(), `abu-result-${id}.json`);
  const argsB64 = Buffer.from(JSON.stringify(args || {}), 'utf8').toString('base64');

  const env = {
    ...process.env,
    ABU_RESULT_FILE: resultFile,
    ABU_ARGS_B64: argsB64,
    ABU_PS_DIR: PS_DIR,
    ABU_WORKDIR: opts.cwd || process.cwd(),
    ABU_SERVER_PID: String(process.pid)
  };

  const psArgs = [
    '-NoLogo',
    '-NoProfile',
    '-NonInteractive',
    '-Sta',
    '-ExecutionPolicy',
    'Bypass',
    '-File',
    scriptPath
  ];

  const run = await runProcess(PS_EXE, psArgs, {
    timeoutMs,
    env,
    cwd: opts.cwd || process.cwd(),
    encoding: 'utf8',
    maxBuffer: 2 * 1024 * 1024
  });

  let parsed = null;
  try {
    if (fs.existsSync(resultFile)) {
      const text = fs.readFileSync(resultFile, 'utf8');
      parsed = JSON.parse(text);
    }
  } catch (err) {
    parsed = null;
  } finally {
    try {
      fs.unlinkSync(resultFile);
    } catch {
      /* 忽略 */
    }
  }

  if (parsed && parsed.ok === false) {
    const message = String(parsed.error || 'PowerShell 调用失败');
    const detail = [run.stderr, run.stdout].filter(Boolean).join('\n').trim();
    throw new Error(detail ? `${message}\n--- PowerShell 输出 ---\n${detail.slice(0, 4000)}` : message);
  }

  if (!parsed || parsed.ok !== true) {
    const bits = [];
    if (run.timedOut) bits.push(`执行超时（${timeoutMs} ms）`);
    if (run.spawnError) bits.push(`无法启动 PowerShell: ${run.spawnError}`);
    const detail = [run.stderr, run.stdout].filter(Boolean).join('\n').trim();
    if (detail) bits.push(detail.slice(0, 4000));
    throw new Error(bits.join('\n') || 'PowerShell 脚本未返回结果');
  }

  return parsed.data;
}

module.exports = { runPs, PS_DIR, PS_EXE };
