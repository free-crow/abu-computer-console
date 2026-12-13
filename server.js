#!/usr/bin/env node
'use strict';

const fs = require('fs');
const readline = require('readline');
const pkg = require('./package.json');
const { getTools } = require('./lib/tools');
const { startHttpTransport } = require('./lib/http-transport');

const SERVER_NAME = '阿布的电脑控制台';
const SERVER_VERSION = pkg.version;
const SUPPORTED_PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const DEFAULT_PROTOCOL = '2024-11-05';
const MAX_CONCURRENT = 8;
const TOOL_TIMEOUT_MS = 300000;

const LOG_FILE = process.env.ABU_LOG_FILE || '';
const LOG_ENABLED = process.env.ABU_LOG !== '0';

let logBusy = false;
function log(...parts) {
  if (!LOG_ENABLED || logBusy) return;
  logBusy = true;
  try {
    const line = `[abu-console ${new Date().toISOString()}] ${parts.join(' ')}`;
    if (!LOG_FILE) {
      try {
        if (process.stderr && process.stderr.writable) {
          process.stderr.write(line + '\n', () => {});
        }
      } catch {
        /* 忽略 stderr 写入失败 */
      }
    }
    if (LOG_FILE) {
      try {
        let size = 0;
        try { size = fs.statSync(LOG_FILE).size; } catch { size = 0; }
        if (size > 32 * 1024 * 1024) {
          try { fs.renameSync(LOG_FILE, LOG_FILE + '.old'); } catch {
            try { fs.unlinkSync(LOG_FILE); } catch { /* ignore */ }
          }
        }
        fs.appendFileSync(LOG_FILE, line + '\n');
      } catch {
        /* 忽略日志文件写入失败 */
      }
    }
  } finally {
    logBusy = false;
  }
}
for (const stream of [process.stdout, process.stderr]) {
  if (stream && typeof stream.on === 'function') {
    stream.on('error', () => {});
  }
}

let tools;
try {
  tools = getTools();
} catch (err) {
  log('加载工具失败:', err.message);
  process.exit(1);
}
const toolMap = new Map(tools.map((t) => [t.name, t]));

function writeMessage(message) {
  try {
    process.stdout.write(JSON.stringify(message) + '\n');
  } catch (err) {
    log('写入 stdout 失败:', err.message);
    process.exit(0);
  }
}

function reply(id, result) {
  writeMessage({ jsonrpc: '2.0', id, result });
}

function replyError(id, code, message, data) {
  const error = { code, message };
  if (data !== undefined) error.data = data;
  writeMessage({ jsonrpc: '2.0', id: id === undefined ? null : id, error });
}

function negotiateProtocol(requested) {
  if (typeof requested === 'string' && SUPPORTED_PROTOCOLS.includes(requested)) return requested;
  return DEFAULT_PROTOCOL;
}

const INSTRUCTIONS = [
  '这是运行在 Windows 本机的 MCP 工具服务器「阿布的电脑控制台」。',
  '工具覆盖文件、进程、命令、系统信息、窗口、剪贴板、截图、键鼠、UI Automation、本机 OCR、录屏（PNG 帧，可选 ffmpeg 编码 MP4/GIF）、注册表/启动项、托盘登记项只读与已命名托盘 UIA 点击/菜单、虚拟桌面查询/移窗以及任务视图列出与官方相邻切换、服务与计划任务只读等。',
  '高风险工具在描述里标注了风险；写入类工具需要 confirm=I_CONFIRM_WRITE；托盘操作需要 I_CONFIRM_UI；切换虚拟桌面需要 I_CONFIRM_SWITCH。',
  '不会自动提权、不绕过 UAC。默认只使用 stdio，不监听网络。',
  '若显式启用 HTTP 传输，仅绑定本机回环或已确认的私网地址，并要求 Bearer 令牌；不会开放未认证公网。',
  '托盘点击/菜单仅对已命名图标，且需要 confirm=I_CONFIRM_UI。虚拟桌面按名称选择取决于任务视图是否向 UIA 暴露节点；相邻切换用 Win+Ctrl+Left/Right 且需要 confirm=I_CONFIRM_SWITCH。Cookie、密码库、云电脑部署未实现。截图默认保存到 screenshots 文件夹。'
].join('\n');

function formatToolResult(tool, data) {
  const text = typeof data === 'string' ? data : JSON.stringify(data === undefined ? null : data, null, 2);
  return {
    content: [{ type: 'text', text }],
    isError: false
  };
}

function withTimeout(promise, ms, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} 超过 ${Math.round(ms / 1000)} 秒未完成`)), ms);
    if (timer.unref) timer.unref();
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function callTool(name, args) {
  const tool = toolMap.get(name);
  if (!tool) {
    const err = new Error(`未知工具: ${name}`);
    err.code = -32602;
    throw err;
  }
  const safeArgs = args && typeof args === 'object' && !Array.isArray(args) ? args : {};
  const startedAt = Date.now();
  try {
    const data = await withTimeout(Promise.resolve(tool.handler(safeArgs)), TOOL_TIMEOUT_MS, name);
    log(`tools/call ${name} ok ${Date.now() - startedAt}ms`);
    return formatToolResult(tool, data);
  } catch (err) {
    log(`tools/call ${name} failed ${Date.now() - startedAt}ms: ${err.message}`);
    if (err.code === -32602) throw err;
    return {
      content: [{ type: 'text', text: `工具 ${name} 执行失败：${err.message}` }],
      isError: true
    };
  }
}

async function dispatchMessage(message) {
  const captured = [];
  const writeOne = (obj) => { captured.push(obj); };
  const replyOne = (id, result) => writeOne({ jsonrpc: '2.0', id, result });
  const errorOne = (id, code, message, data) => {
    const error = { code, message };
    if (data !== undefined) error.data = data;
    writeOne({ jsonrpc: '2.0', id: id === undefined ? null : id, error });
  };
  await handleRequestWith(message, replyOne, errorOne);
  return captured[0] || { jsonrpc: '2.0', id: message && message.id !== undefined ? message.id : null, result: {} };
}

async function handleRequest(message) {
  await handleRequestWith(message, reply, replyError);
}

async function handleRequestWith(message, reply, replyError) {
  const { id, method, params } = message;
  const hasId = Object.prototype.hasOwnProperty.call(message, 'id');

  switch (method) {
    case 'initialize': {
      const requested = params && params.protocolVersion;
      reply(id, {
        protocolVersion: negotiateProtocol(requested),
        capabilities: {
          tools: { listChanged: false }
        },
        serverInfo: {
          name: SERVER_NAME,
          version: SERVER_VERSION
        },
        instructions: INSTRUCTIONS
      });
      return;
    }

    case 'ping': {
      reply(id, {});
      return;
    }

    case 'tools/list': {
      reply(id, {
        tools: tools.map((t) => ({
          name: t.name,
          title: t.title,
          description: t.description,
          inputSchema: t.inputSchema,
          annotations: t.annotations
        }))
      });
      return;
    }

    case 'tools/call': {
      const name = params && params.name;
      if (typeof name !== 'string' || !name) {
        replyError(id, -32602, 'tools/call 缺少工具名 name');
        return;
      }
      try {
        const result = await callTool(name, params.arguments);
        reply(id, result);
      } catch (err) {
        replyError(id, err.code || -32603, err.message);
      }
      return;
    }

    case 'resources/list': {
      reply(id, { resources: [] });
      return;
    }

    case 'resources/templates/list': {
      reply(id, { resourceTemplates: [] });
      return;
    }

    case 'prompts/list': {
      reply(id, { prompts: [] });
      return;
    }

    case 'logging/setLevel': {
      reply(id, {});
      return;
    }

    default: {
      if (hasId) {
        replyError(id, -32601, `未实现的方法: ${method}`);
      } else {
        // 通知类消息无需响应
        log('忽略通知:', method);
      }
    }
  }
}

let active = 0;
const pending = [];

function pump() {
  while (active < MAX_CONCURRENT && pending.length > 0) {
    const job = pending.shift();
    active++;
    Promise.resolve()
      .then(job)
      .catch((err) => log('消息处理异常:', err && err.message))
      .finally(() => {
        active--;
        pump();
      });
  }
}

function schedule(job) {
  pending.push(job);
  pump();
}

function onLine(line) {
  const text = line.trim();
  if (!text) return;
  if (text.length > 10 * 1024 * 1024) {
    replyError(null, -32600, '消息超过 10MB 上限');
    return;
  }

  let message;
  try {
    message = JSON.parse(text);
  } catch (err) {
    replyError(null, -32700, `JSON 解析失败: ${err.message}`);
    return;
  }

  if (!message || typeof message !== 'object' || Array.isArray(message)) {
    replyError(null, -32600, '仅支持单个 JSON-RPC 对象消息');
    return;
  }
  if (message.jsonrpc !== '2.0' && message.jsonrpc !== undefined) {
    replyError(message.id, -32600, `不支持的 jsonrpc 版本: ${message.jsonrpc}`);
    return;
  }
  if (typeof message.method !== 'string') {
    if (Object.prototype.hasOwnProperty.call(message, 'id')) {
      replyError(message.id, -32600, '请求缺少 method');
    }
    return;
  }

  schedule(() => handleRequest(message));
}

function main() {
  log(`${SERVER_NAME} v${SERVER_VERSION} 启动，pid=${process.pid}，工具数=${tools.length}，工作目录=${process.cwd()}`);
  let httpServer = null;
  try {
    httpServer = startHttpTransport(async (message) => {
      return await dispatchMessage(message);
    }, log);
    if (httpServer) log('已按环境变量启用本机/私网 HTTP 传输');
  } catch (err) {
    log('HTTP 传输未启动:', err.message);
  }

  const rl = readline.createInterface({
    input: process.stdin,
    crlfDelay: Infinity,
    terminal: false
  });

  rl.on('line', onLine);
  rl.on('close', () => {
    if (httpServer) {
      log('stdin 已关闭，但 HTTP 传输仍在运行，保持进程');
      return;
    }
    log('stdin 已关闭，服务器退出');
    process.exit(0);
  });

  process.stdin.on('error', (err) => {
    log('stdin 错误:', err.message);
    process.exit(0);
  });

  process.on('SIGINT', () => {
    log('收到 SIGINT，退出');
    process.exit(0);
  });
  process.on('SIGTERM', () => {
    log('收到 SIGTERM，退出');
    process.exit(0);
  });
  process.on('uncaughtException', (err) => {
    if (err && (err.code === 'EPIPE' || err.code === 'ERR_STREAM_DESTROYED')) return;
    log('未捕获异常:', err && err.stack ? err.stack : String(err));
  });
  process.on('unhandledRejection', (err) => {
    if (err && (err.code === 'EPIPE' || err.code === 'ERR_STREAM_DESTROYED')) return;
    log('未处理的 Promise 拒绝:', err && err.stack ? err.stack : String(err));
  });
}

if (require.main === module) {
  main();
}

module.exports = { main, tools };
