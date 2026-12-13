'use strict';

/**
 * 可选的本机/私网 MCP Streamable HTTP 传输（默认不启动）。
 * 仅在 ABU_HTTP_ENABLE=1 时监听。
 * 默认绑定 127.0.0.1；拒绝 0.0.0.0/::/公网通配。
 * 绑定 100.x（Tailscale）等私网地址必须同时提供 ABU_HTTP_CONFIRM=I_CONFIRM_PRIVATE_HTTP。
 * 必须设置 ABU_HTTP_TOKEN，请求带 Authorization: Bearer；令牌不会写入日志或响应。
 * 兼容 MCP 2025-03-26 / 2025-06-18 Streamable HTTP：
 *   POST /mcp  JSON-RPC 请求 -> application/json 或 text/event-stream
 *   POST /mcp  通知/响应 -> 202 Accepted
 *   GET  /mcp  SSE（可选）或 405
 *   DELETE /mcp 结束会话
 * Origin 若出现则校验；无 Origin 的非浏览器客户端允许（仍需 Bearer）。
 */

const http = require('http');
const crypto = require('crypto');
const { URL } = require('url');

const CONFIRM = 'I_CONFIRM_PRIVATE_HTTP';
const MCP_PATH = '/mcp';
const SUPPORTED_PROTOCOL_HEADERS = ['2025-06-18', '2025-03-26', '2024-11-05'];

function isLoopback(host) {
  const h = String(host || '').trim().toLowerCase();
  return h === '127.0.0.1' || h === 'localhost' || h === '::1';
}

function isTailscaleCgnat(host) {
  const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(String(host || '').trim());
  if (!m) return false;
  const a = Number(m[1]);
  const b = Number(m[2]);
  return a === 100 && b >= 64 && b <= 127;
}

function timingSafeEqualStr(a, b) {
  const left = Buffer.from(String(a || ''), 'utf8');
  const right = Buffer.from(String(b || ''), 'utf8');
  if (left.length !== right.length) {
    crypto.timingSafeEqual(left, Buffer.alloc(left.length));
    return false;
  }
  return crypto.timingSafeEqual(left, right);
}

function resolveBind() {
  const enabled = process.env.ABU_HTTP_ENABLE === '1';
  if (!enabled) return { enabled: false };
  const host = String(process.env.ABU_HTTP_BIND || '127.0.0.1').trim();
  const port = Number(process.env.ABU_HTTP_PORT || 8787);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('ABU_HTTP_PORT 无效');
  }
  if (host === '0.0.0.0' || host === '::' || host === '*' || host === '::/0') {
    throw new Error('拒绝在全部网卡上监听，HTTP 传输只允许本机回环或已确认的私网地址');
  }
  if (!isLoopback(host)) {
    if (!isTailscaleCgnat(host) || process.env.ABU_HTTP_CONFIRM !== CONFIRM) {
      throw new Error('非回环地址需要确认是私网（例如 Tailscale 100.x）并设置 ABU_HTTP_CONFIRM=I_CONFIRM_PRIVATE_HTTP；默认不开放公网');
    }
  }
  const token = String(process.env.ABU_HTTP_TOKEN || '');
  if (token.length < 16) {
    throw new Error('启用 HTTP 传输必须设置长度不少于 16 的 ABU_HTTP_TOKEN');
  }
  const extraOrigins = String(process.env.ABU_HTTP_ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return { enabled: true, host, port, token, extraOrigins };
}

function originAllowed(origin, cfg) {
  if (!origin) return true;
  let url;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  const host = url.hostname.toLowerCase();
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
  if (isLoopback(host) || isTailscaleCgnat(host)) return true;
  if (host.endsWith('.ts.net') || host.endsWith('.tailscale.com')) return true;
  const normalized = origin.replace(/\/$/, '');
  return cfg.extraOrigins.some((o) => o.replace(/\/$/, '') === normalized);
}

function isJsonRpcRequest(message) {
  return !!(message && typeof message === 'object' && !Array.isArray(message) && typeof message.method === 'string' && Object.prototype.hasOwnProperty.call(message, 'id'));
}

function isJsonRpcNotification(message) {
  return !!(message && typeof message === 'object' && !Array.isArray(message) && typeof message.method === 'string' && !Object.prototype.hasOwnProperty.call(message, 'id'));
}

function isJsonRpcResponse(message) {
  return !!(message && typeof message === 'object' && !Array.isArray(message) && Object.prototype.hasOwnProperty.call(message, 'id') && (Object.prototype.hasOwnProperty.call(message, 'result') || Object.prototype.hasOwnProperty.call(message, 'error')) && typeof message.method !== 'string');
}

function newSessionId() {
  return crypto.randomBytes(24).toString('base64url');
}

function wantsSse(req) {
  const accept = String(req.headers.accept || '');
  return accept.includes('text/event-stream') && !accept.includes('application/json');
}

function startHttpTransport(dispatch, log) {
  const cfg = resolveBind();
  if (!cfg.enabled) return null;

  const sessions = new Map();
  const writeSse = (res, data, eventId) => {
    if (eventId) res.write(`id: ${eventId}\n`);
    res.write(`event: message\n`);
    res.write(`data: ${JSON.stringify(data)}\n\n`);
  };

  const server = http.createServer(async (req, res) => {
    const fail = (code, message, extraHeaders) => {
      const headers = Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, extraHeaders || {});
      res.writeHead(code, headers);
      res.end(JSON.stringify({ error: message }));
    };
    try {
      const origin = req.headers.origin;
      if (!originAllowed(origin, cfg)) {
        fail(403, 'forbidden origin');
        return;
      }

      const auth = String(req.headers.authorization || '');
      const expected = 'Bearer ' + cfg.token;
      if (!timingSafeEqualStr(auth, expected)) {
        fail(401, 'unauthorized');
        return;
      }

      const urlPath = (req.url || '/').split('?')[0];

      if (req.method === 'GET' && urlPath === '/health') {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: true, transport: 'streamable-http', bind: 'private-or-loopback' }));
        return;
      }

      if (urlPath !== MCP_PATH) {
        fail(404, 'not found');
        return;
      }

      const protocolHeader = req.headers['mcp-protocol-version'];
      if (protocolHeader && !SUPPORTED_PROTOCOL_HEADERS.includes(String(protocolHeader))) {
        fail(400, 'unsupported protocol version');
        return;
      }

      if (req.method === 'GET') {
        const accept = String(req.headers.accept || '');
        if (!accept.includes('text/event-stream')) {
          fail(405, 'method not allowed');
          return;
        }
        const sid = req.headers['mcp-session-id'];
        if (sid && !sessions.has(String(sid))) {
          fail(404, 'session not found');
          return;
        }
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'Mcp-Session-Id': sid ? String(sid) : ''
        });
        res.write(': connected\n\n');
        const ping = setInterval(() => {
          try { res.write(': ping\n\n'); } catch { /* closed */ }
        }, 15000);
        req.on('close', () => clearInterval(ping));
        return;
      }

      if (req.method === 'DELETE') {
        const sid = req.headers['mcp-session-id'];
        if (sid) sessions.delete(String(sid));
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true }));
        return;
      }

      if (req.method !== 'POST') {
        fail(405, 'method not allowed');
        return;
      }

      const chunks = [];
      let size = 0;
      req.on('data', (c) => {
        size += c.length;
        if (size > 10 * 1024 * 1024) {
          req.destroy();
        } else {
          chunks.push(c);
        }
      });
      req.on('end', async () => {
        try {
          const body = Buffer.concat(chunks).toString('utf8');
          const message = JSON.parse(body);

          if (isJsonRpcNotification(message) || isJsonRpcResponse(message)) {
            if (typeof dispatch === 'function' && isJsonRpcNotification(message)) {
              try { await dispatch(message); } catch { /* 通知失败不把令牌或正文写回 */ }
            }
            res.writeHead(202, { 'Content-Type': 'text/plain; charset=utf-8' });
            res.end();
            return;
          }

          if (!isJsonRpcRequest(message)) {
            fail(400, 'bad request');
            return;
          }

          const incomingSid = req.headers['mcp-session-id'] ? String(req.headers['mcp-session-id']) : '';
          if (message.method !== 'initialize' && incomingSid && !sessions.has(incomingSid)) {
            fail(404, 'session not found');
            return;
          }

          const reply = await dispatch(message);
          const headers = {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store'
          };

          if (message.method === 'initialize') {
            const sid = incomingSid && sessions.has(incomingSid) ? incomingSid : newSessionId();
            sessions.set(sid, { createdAt: Date.now() });
            headers['Mcp-Session-Id'] = sid;
          } else if (incomingSid) {
            headers['Mcp-Session-Id'] = incomingSid;
          }

          const accept = String(req.headers.accept || '');
          if (accept.includes('text/event-stream') && !accept.includes('application/json')) {
            headers['Content-Type'] = 'text/event-stream; charset=utf-8';
            headers['Cache-Control'] = 'no-cache, no-transform';
            res.writeHead(200, headers);
            writeSse(res, reply == null ? {} : reply, '1');
            res.end();
            return;
          }

          res.writeHead(200, headers);
          res.end(JSON.stringify(reply == null ? {} : reply));
        } catch (err) {
          fail(400, 'bad request');
        }
      });
    } catch (err) {
      fail(500, 'internal error');
    }
  });

  server.listen(cfg.port, cfg.host, () => {
    if (typeof log === 'function') {
      log(`HTTP 传输已在 ${cfg.host}:${cfg.port} 监听（Streamable HTTP，需 Bearer 令牌，未向公网开放）`);
    }
  });
  server.on('error', (err) => {
    if (typeof log === 'function') log('HTTP 传输启动失败: ' + err.message);
  });
  return server;
}

module.exports = { startHttpTransport, resolveBind, isLoopback, isTailscaleCgnat, originAllowed };
