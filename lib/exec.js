'use strict';

const { spawn } = require('child_process');

function decodeBuffer(buf, encoding = 'utf8') {
  if (!buf || buf.length === 0) return '';
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(buf);
  }
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(buf.subarray(3));
  }
  if (encoding === 'gbk') {
    try {
      return new TextDecoder('gbk').decode(buf);
    } catch {
      return buf.toString('latin1');
    }
  }
  return new TextDecoder('utf-8').decode(buf);
}

function killTree(pid) {
  return new Promise((resolve) => {
    if (!pid) return resolve();
    const killer = spawn('taskkill', ['/PID', String(pid), '/T', '/F'], {
      windowsHide: true,
      stdio: 'ignore'
    });
    killer.on('close', () => resolve());
    killer.on('error', () => resolve());
  });
}

/**
 * 运行子进程并收集输出。超时后强制结束整个进程树。
 */
function runProcess(command, args, opts = {}) {
  const timeoutMs = opts.timeoutMs === undefined ? 30000 : opts.timeoutMs;
  const maxBuffer = opts.maxBuffer === undefined ? 1024 * 1024 : opts.maxBuffer;
  const startedAt = Date.now();

  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(command, args, {
        cwd: opts.cwd || process.cwd(),
        env: opts.env || process.env,
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe']
      });
    } catch (err) {
      resolve({
        exitCode: null,
        timedOut: false,
        stdout: '',
        stderr: '',
        durationMs: Date.now() - startedAt,
        spawnError: err.message
      });
      return;
    }

    const outChunks = [];
    const errChunks = [];
    let outSize = 0;
    let errSize = 0;
    let outTruncated = false;
    let errTruncated = false;
    let timedOut = false;
    let settled = false;

    child.stdout.on('data', (chunk) => {
      if (outSize < maxBuffer) {
        outChunks.push(chunk);
        outSize += chunk.length;
        if (outSize >= maxBuffer) outTruncated = true;
      } else {
        outTruncated = true;
      }
    });
    child.stderr.on('data', (chunk) => {
      if (errSize < maxBuffer) {
        errChunks.push(chunk);
        errSize += chunk.length;
        if (errSize >= maxBuffer) errTruncated = true;
      } else {
        errTruncated = true;
      }
    });

    let timer = null;
    if (timeoutMs > 0) {
      timer = setTimeout(async () => {
        timedOut = true;
        await killTree(child.pid);
      }, timeoutMs);
      if (timer.unref) timer.unref();
    }

    const finish = (code, spawnError) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve({
        exitCode: code,
        timedOut,
        stdout: decodeBuffer(Buffer.concat(outChunks), opts.encoding || 'utf8'),
        stderr: decodeBuffer(Buffer.concat(errChunks), opts.encoding || 'utf8'),
        stdoutTruncated: outTruncated,
        stderrTruncated: errTruncated,
        durationMs: Date.now() - startedAt,
        spawnError: spawnError ? spawnError.message : undefined
      });
    };

    child.on('error', (err) => {
      // spawn 失败（命令不存在等）
      finish(null, err);
    });
    child.on('close', (code) => finish(code));

    if (opts.stdin !== undefined && opts.stdin !== null) {
      try {
        child.stdin.write(opts.stdin);
      } catch {
        /* 忽略写入失败（进程可能已退出） */
      }
    }
    try {
      child.stdin.end();
    } catch {
      /* 忽略 */
    }
  });
}

module.exports = { runProcess, decodeBuffer, killTree };
