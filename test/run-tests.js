'use strict';

/**
 * 阿布的电脑控制台 —— 有限端到端测试。
 * 回归测试在 test-sandbox/ 下创建文件；截图仅校验尺寸后删除。
 * 第二阶段交互测试只针对标题为 ABU-MCP-UIA-SANDBOX-c7d938db 的专用窗口。
 * 剪贴板原内容只保存在内存中，测试后恢复，不打印、不写入报告。
 */

const fs = require('fs');
const path = require('path');
const readline = require('readline');
const { spawn, execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const SANDBOX = path.join(ROOT, 'test-sandbox');
const E2E = path.join(SANDBOX, 'e2e');
const REPORT = path.join(SANDBOX, 'test-report.json');
const NODE_EXE = process.env.ABU_NODE || process.execPath;
const SANDBOX_TITLE = 'ABU-MCP-UIA-SANDBOX-c7d938db';

class McpClient {
  constructor() {
    this.nextId = 1;
    this.pending = new Map();
    this.stderrLines = [];
    this.closed = false;
    this.proc = spawn(NODE_EXE, [path.join(ROOT, 'server.js')], {
      cwd: ROOT,
      env: { ...process.env, ABU_LOG: '0' },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true
    });
    this.proc.on('error', (err) => {
      this.stderrLines.push(`spawn error: ${err.message}`);
    });
    this.proc.stderr.on('data', (chunk) => {
      const text = chunk.toString('utf8');
      for (const line of text.split(/\r?\n/)) {
        if (line.trim()) this.stderrLines.push(line);
      }
    });
    this.rl = readline.createInterface({ input: this.proc.stdout, crlfDelay: Infinity });
    this.rl.on('line', (line) => {
      const text = line.trim();
      if (!text) return;
      let message;
      try {
        message = JSON.parse(text);
      } catch {
        this.stderrLines.push(`无法解析服务器 stdout: ${text.slice(0, 300)}`);
        return;
      }
      if (message.id !== undefined && this.pending.has(message.id)) {
        const { resolve } = this.pending.get(message.id);
        this.pending.delete(message.id);
        resolve(message);
      }
    });
    this.proc.on('exit', (code) => {
      this.closed = true;
      for (const { reject } of this.pending.values()) {
        reject(new Error(`服务器进程已退出（code=${code}）`));
      }
      this.pending.clear();
    });
  }

  request(method, params, timeoutMs = 180000) {
    if (this.closed) return Promise.reject(new Error('服务器进程已退出'));
    const id = this.nextId++;
    const message = { jsonrpc: '2.0', id, method };
    if (params !== undefined) message.params = params;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`请求超时: ${method} (id=${id})`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (msg) => {
          clearTimeout(timer);
          resolve(msg);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        }
      });
      this.proc.stdin.write(JSON.stringify(message) + '\n');
    });
  }

  notify(method, params) {
    const message = { jsonrpc: '2.0', method };
    if (params !== undefined) message.params = params;
    this.proc.stdin.write(JSON.stringify(message) + '\n');
  }

  async close() {
    if (this.closed) return;
    try {
      this.proc.stdin.end();
    } catch {
      /* 忽略 */
    }
    await new Promise((resolve) => {
      const timer = setTimeout(() => {
        try {
          this.proc.kill();
        } catch {
          /* 忽略 */
        }
        resolve();
      }, 3000);
      this.proc.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
    });
  }
}

function ok(response) {
  if (!response) throw new Error('没有收到响应');
  if (response.error) {
    throw new Error(`JSON-RPC 错误 ${response.error.code}: ${response.error.message}`);
  }
  return response.result;
}

async function callTool(client, name, args, timeoutMs = 180000) {
  const result = ok(await client.request('tools/call', { name, arguments: args || {} }, timeoutMs));
  if (result.isError) {
    const text = result.content && result.content[0] ? result.content[0].text : '未知错误';
    throw new Error(`${name} 返回 isError: ${text}`);
  }
  const text = result.content && result.content[0] ? result.content[0].text : '';
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message || '断言失败');
}

function pngSize(file) {
  const buf = fs.readFileSync(file);
  if (buf.length < 24 || buf.toString('ascii', 1, 4) !== 'PNG') return null;
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}


function findSandboxFromList(data) {
  const windows = (data && data.windows) || [];
  return windows.find((w) => String(w.title || '') === SANDBOX_TITLE) || null;
}

async function findSandboxWindow(client) {
  const data = await callTool(client, 'window_list', { filter: '^ABU-MCP-UIA-SANDBOX-c7d938db$', limit: 20 });
  let win = findSandboxFromList(data);
  if (!win) {
    const all = await callTool(client, 'window_list', { limit: 200 });
    win = findSandboxFromList(all);
  }
  return win || null;
}

async function ensureSandboxVisible(client, win) {
  assert(win, '没有沙盒窗口');
  const handle = String(win.handle);
  await callTool(client, 'window_state', { handle, state: 'restore' });
  await callTool(client, 'window_focus', { handle });
  await sleep(250);
  return (await findSandboxWindow(client)) || win;
}

function writeOcrSample(file, text) {
  if (fs.existsSync(file)) fs.rmSync(file, { force: true });
  const escaped = String(file).replace(/'/g, "''");
  const safeText = String(text).replace(/'/g, "''");
  const script = [
    'Add-Type -AssemblyName System.Drawing',
    `$path = '${escaped}'`,
    `$text = '${safeText}'`,
    '$bmp = New-Object System.Drawing.Bitmap 640,160',
    '$g = [System.Drawing.Graphics]::FromImage($bmp)',
    '$g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::None',
    '$g.Clear([System.Drawing.Color]::White)',
    '$font = New-Object -TypeName System.Drawing.Font -ArgumentList @("Consolas", [single]36, [System.Drawing.FontStyle]::Bold)',
    '$brush = [System.Drawing.Brushes]::Black',
    '$g.DrawString($text, $font, $brush, 16, 48)',
    '$bmp.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)',
    '$g.Dispose(); $font.Dispose(); $bmp.Dispose()',
    'if (-not (Test-Path -LiteralPath $path)) { throw "OCR sample save failed" }'
  ].join('\n');
  execFileSync('powershell.exe', [
    '-NoLogo', '-NoProfile', '-STA', '-NonInteractive', '-Command', script
  ], {
    timeout: 20000,
    windowsHide: true
  });
  if (!fs.existsSync(file)) throw new Error('未能生成 OCR 测试图');
}

function windowRect(win) {
  const b = (win && win.bounds) ? win.bounds : {};
  return {
    x: Number(b.x),
    y: Number(b.y),
    width: Number(b.width),
    height: Number(b.height)
  };
}

function beijingStamp(iso) {
  const d = iso ? new Date(iso) : new Date();
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(d);
  const get = (t) => parts.find((p) => p.type === t).value;
  return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}:${get('second')} (北京时间)`;
}

function clearClipboard() {
  const ps = 'Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Clipboard]::Clear()';
  execFileSync('powershell.exe', ['-NoLogo', '-NoProfile', '-STA', '-NonInteractive', '-Command', ps], {
    timeout: 15000,
    windowsHide: true
  });
}

async function main() {
  fs.mkdirSync(SANDBOX, { recursive: true });
  fs.rmSync(E2E, { recursive: true, force: true });
  fs.mkdirSync(E2E, { recursive: true });

  const startedAt = new Date().toISOString();
  const results = [];
  const client = new McpClient();
  let startedPid = null;
  let screenshotPath = null;
  let startedSandboxPid = null;
  let originalClipboard = null;
  let clipboardOwned = false;
  let toolNames = [];
  const extraShotPaths = [];
  const extraDirs = [];

  async function test(name, fn, options = {}) {
    const t0 = Date.now();
    try {
      const detail = await fn();
      results.push({
        name,
        status: 'passed',
        durationMs: Date.now() - t0,
        detail: detail === undefined ? null : detail
      });
      console.log(`PASS  ${name} (${Date.now() - t0}ms)`);
    } catch (err) {
      if (options.optional || err.skip) {
        results.push({
          name,
          status: 'skipped',
          durationMs: Date.now() - t0,
          detail: err.message
        });
        console.log(`SKIP  ${name}: ${err.message}`);
        return;
      }
      results.push({
        name,
        status: 'failed',
        durationMs: Date.now() - t0,
        detail: err.message
      });
      console.log(`FAIL  ${name}: ${err.message}`);
    }
  }

  try {
    await test('协议握手 initialize', async () => {
      const result = ok(await client.request('initialize', {
        protocolVersion: '2024-11-05',
        capabilities: {},
        clientInfo: { name: 'abu-test-harness', version: '1.0.0' }
      }, 30000));
      assert(result.serverInfo && result.serverInfo.name === '阿布的电脑控制台', 'serverInfo.name 不匹配');
      assert(result.protocolVersion, '缺少 protocolVersion');
      assert(result.capabilities && result.capabilities.tools, '缺少 tools 能力');
      assert(result.serverInfo.version === '2.1.0', `服务器版本应为 2.1.0，实际 ${result.serverInfo.version}`);
      client.notify('notifications/initialized');
      return { protocolVersion: result.protocolVersion, version: result.serverInfo.version };
    });

    await test('ping', async () => {
      const result = ok(await client.request('ping', {}, 30000));
      assert(result && typeof result === 'object', 'ping 结果不是对象');
      return result;
    });

    await test('工具发现 tools/list', async () => {
      const result = ok(await client.request('tools/list', {}, 30000));
      assert(Array.isArray(result.tools), 'tools 不是数组');
      toolNames = result.tools.map((t) => t.name);
      const required = [
        'fs_list', 'fs_read', 'fs_write', 'fs_append', 'fs_mkdir', 'fs_copy', 'fs_move',
        'fs_delete', 'fs_search', 'fs_grep', 'fs_info', 'fs_tree',
        'proc_list', 'proc_start', 'proc_kill', 'shell_run', 'system_info', 'console_capabilities',
        'window_list', 'window_focus', 'window_state', 'window_move',
        'clipboard_get', 'clipboard_set',
        'screenshot_full', 'screenshot_window', 'screenshot_region',
        'mouse_position', 'mouse_move', 'mouse_click', 'mouse_drag', 'mouse_scroll', 'mouse_click_background',
        'keyboard_type', 'keyboard_hotkey',
        'uia_tree', 'uia_find', 'uia_click', 'uia_set_value', 'uia_focus',
        'ocr_image', 'screen_record',
        'registry_read', 'startup_list', 'registry_write', 'startup_set',
        'clipboard_clear', 'mouse_hover', 'keyboard_key', 'uia_wait',
        'shell_start', 'shell_check', 'shell_cancel',
        'window_foreground', 'virtual_desktop_query', 'virtual_desktop_move_window', 'virtual_desktop_list', 'virtual_desktop_switch',
        'tray_list', 'tray_uia_list', 'tray_invoke', 'tray_menu',
        'pixel_color', 'screenshot_compare', 'snapshot_window',
        'env_list', 'env_get', 'net_ping', 'net_check_port',
        'service_list', 'service_control', 'scheduled_task_list',
        'event_log_read', 'sound_beep', 'notify_send', 'fs_open', 'fs_reveal',
        'window_show_desktop'
      ];
      const missing = required.filter((n) => !toolNames.includes(n));
      assert(missing.length === 0, `缺少工具: ${missing.join(', ')}`);
      assert(toolNames.length === 78, `工具数量应为 78，实际 ${toolNames.length}`);
      for (const t of result.tools) {
        assert(typeof t.description === 'string' && t.description.includes('风险等级'), `${t.name} 描述缺少风险等级`);
        assert(t.inputSchema && t.inputSchema.type === 'object', `${t.name} inputSchema 无效`);
      }
      return { count: toolNames.length };
    });

    await test('沙盒：创建目录', async () => {
      const data = await callTool(client, 'fs_mkdir', { path: path.join(E2E, 'files') });
      assert(data.created === true, '目录未标记为新建');
      return data;
    });

    const samplePath = path.join(E2E, 'files', 'sample.txt');
    await test('沙盒：写入文件', async () => {
      const data = await callTool(client, 'fs_write', {
        path: samplePath,
        content: '第一行 hello 世界\n第二行\n第三行'
      });
      assert(data.size > 0, '写入后大小为 0');
      assert(fs.existsSync(samplePath), '文件不存在');
      return data;
    });

    await test('沙盒：追加文件', async () => {
      const data = await callTool(client, 'fs_append', { path: samplePath, content: '\n追加行' });
      assert(data.bytesWritten > 0, '追加字节数为 0');
      return data;
    });

    await test('沙盒：读取文件', async () => {
      const data = await callTool(client, 'fs_read', { path: samplePath, limitLines: 50 });
      assert(data.content.includes('hello 世界'), '读取内容缺少第一行');
      assert(data.content.includes('追加行'), '读取内容缺少追加行');
      assert(data.returnedLines === 4, `期望 4 行，实际 ${data.returnedLines}`);
      return { encoding: data.encoding, lines: data.returnedLines };
    });

    await test('沙盒：文件信息', async () => {
      const data = await callTool(client, 'fs_info', { path: samplePath, hash: true });
      assert(data.type === 'file', '类型不是 file');
      assert(data.size > 0, '大小无效');
      assert(/^[a-f0-9]{64}$/.test(data.sha256 || ''), 'SHA-256 无效');
      return { size: data.size };
    });

    await test('沙盒：列目录', async () => {
      const data = await callTool(client, 'fs_list', { path: path.join(E2E, 'files') });
      assert(data.entries.some((e) => e.name === 'sample.txt'), '列表中缺少 sample.txt');
      return { total: data.total };
    });

    await test('沙盒：目录树', async () => {
      const data = await callTool(client, 'fs_tree', { path: E2E, depth: 3 });
      assert(data.text.includes('sample.txt'), '目录树缺少 sample.txt');
      return { count: data.count };
    });

    await test('沙盒：按名称搜索', async () => {
      const data = await callTool(client, 'fs_search', { path: E2E, pattern: '*.txt' });
      assert(data.count >= 1, '未搜索到 .txt');
      assert(data.results.some((r) => r.path === samplePath), '结果缺少 sample.txt');
      return { count: data.count };
    });

    await test('沙盒：按内容搜索', async () => {
      const data = await callTool(client, 'fs_grep', { path: E2E, query: '世界', glob: '*.txt' });
      assert(data.count >= 1, '未找到内容');
      assert(data.hits[0].line === 1, '命中行号不是 1');
      return { count: data.count };
    });

    await test('沙盒：复制文件', async () => {
      const dest = path.join(E2E, 'copy.txt');
      const data = await callTool(client, 'fs_copy', { source: samplePath, destination: dest });
      assert(fs.existsSync(dest), '复制目标不存在');
      return data;
    });

    await test('沙盒：移动文件', async () => {
      const from = path.join(E2E, 'copy.txt');
      const to = path.join(E2E, 'moved.txt');
      const data = await callTool(client, 'fs_move', { source: from, destination: to });
      assert(!fs.existsSync(from), '源文件仍存在');
      assert(fs.existsSync(to), '目标文件不存在');
      return data;
    });

    await test('沙盒：永久删除自身测试文件', async () => {
      const target = path.join(E2E, 'moved.txt');
      const data = await callTool(client, 'fs_delete', { path: target, permanent: true });
      assert(data.success === true, '删除未成功');
      assert(!fs.existsSync(target), '文件仍存在');
      return data;
    });

    await test('执行有超时的 PowerShell', async () => {
      const data = await callTool(client, 'shell_run', {
        command: 'Write-Output "shell-ok"; Write-Output "中文输出"',
        shell: 'powershell',
        timeoutMs: 15000
      });
      assert(data.exitCode === 0, `退出码 ${data.exitCode}`);
      assert(data.stdout.includes('shell-ok'), 'stdout 缺少标记');
      assert(data.stdout.includes('中文输出'), 'stdout 中文乱码');
      return { durationMs: data.durationMs };
    });

    await test('进程列表', async () => {
      const data = await callTool(client, 'proc_list', { filter: 'node', limit: 20 });
      assert(Array.isArray(data.processes), 'processes 不是数组');
      assert(data.total >= 1, '未找到 node 进程');
      assert(data.processes.every((p) => typeof p.pid === 'number'), '进程条目缺少 pid');
      return { total: data.total };
    });

    await test('启动测试进程并核验存在', async () => {
      const data = await callTool(client, 'proc_start', {
        filePath: 'powershell.exe',
        args: ['-NoLogo', '-NoProfile', '-WindowStyle', 'Hidden', '-Command', 'Start-Sleep -Seconds 120'],
        waitMs: 0
      });
      startedPid = data.pid;
      assert(startedPid > 0, '未返回 PID');
      await sleep(400);
      assert(isAlive(startedPid), `测试进程 ${startedPid} 未存活`);
      const list = await callTool(client, 'proc_list', { pid: startedPid });
      assert(list.total === 1, `按 PID 查询应返回 1 个进程，实际 ${list.total}`);
      return { pid: startedPid };
    });

    await test('结束测试进程并核验退出', async () => {
      assert(startedPid, '没有待结束的测试进程');
      const data = await callTool(client, 'proc_kill', { pid: startedPid, force: true });
      assert(data.allEnded === true, '仍有残留进程');
      await sleep(400);
      assert(!isAlive(startedPid), `Node 检测到进程 ${startedPid} 仍存活`);
      const list = await callTool(client, 'proc_list', { pid: startedPid });
      assert(list.total === 0, `proc_list 仍能看到已结束进程 ${startedPid}`);
      startedPid = null;
      return data;
    });

    await test('系统信息', async () => {
      const data = await callTool(client, 'system_info', {}, 120000);
      assert(data.hostname, '缺少 hostname');
      assert(data.os && data.os.caption, '缺少操作系统信息');
      assert(data.memory && data.memory.totalBytes > 0, '内存总量无效');
      assert(data.runtime && data.runtime.node, '缺少 Node 运行时信息');
      return { hostname: data.hostname, os: data.os.caption, displays: data.displays.length };
    });

    await test('能力清单（含未实现项）', async () => {
      const data = await callTool(client, 'console_capabilities');
      assert(data.implemented.length >= 10, '已实现清单过少');
      assert(data.implemented.some((u) => u.capability.includes('本机 OCR')), '应标明本机 OCR 已实现');
      assert(data.implemented.some((u) => u.capability.includes('PNG 帧序列')), '应标明 PNG 帧序列录屏已实现');
      assert(data.implemented.some((u) => u.capability.includes('后台点击')), '应标明后台点击已实现');
      assert(data.unimplemented.some((u) => u.capability.includes('MP4') || u.capability.includes('GIF')), '应明确视频编码未实现');
      assert(!data.unimplemented.some((u) => u.capability.includes('托盘')), '托盘 UIA 点击已实现，不应再标为未实现');
      assert(!data.unimplemented.some((u) => u.capability.includes('虚拟桌面列出') || u.capability.includes('虚拟桌面列出与切换') || (u.capability.includes('虚拟桌面') && u.capability.includes('切换'))), '虚拟桌面列出/切换已有官方路径，不应再标为未实现');
      assert(data.implemented.some((u) => (u.tools || []).some((x) => x.includes('tray_invoke')) || u.capability.includes('精确名称')), '应标明已命名托盘 UIA 操作已实现');
      assert(data.implemented.some((u) => (u.tools || []).some((x) => x.includes('virtual_desktop_switch')) || u.capability.includes('Win+Ctrl')), '应标明官方相邻虚拟桌面切换已实现');
      assert(data.unimplemented.some((u) => u.capability.includes('Grok')), '应明确尚未接入本助手');
      return { implemented: data.implemented.length, unimplemented: data.unimplemented.length };
    });

    await test('全屏截图（仅校验尺寸）', async () => {
      screenshotPath = path.join(E2E, 'shot.png');
      const data = await callTool(client, 'screenshot_full', { path: screenshotPath }, 120000);
      assert(fs.existsSync(screenshotPath), '截图文件不存在');
      const dims = pngSize(screenshotPath);
      assert(dims, '不是有效 PNG');
      assert(dims.width === data.width && dims.height === data.height, 'PNG 实际尺寸与返回不一致');
      assert(data.width > 0 && data.height > 0, '截图尺寸无效');
      return { width: data.width, height: data.height, bytes: data.bytes };
    });

    await test('窗口列表（只读）', async () => {
      const data = await callTool(client, 'window_list', { limit: 20 });
      assert(Array.isArray(data.windows), 'windows 不是数组');
      assert(data.count >= 1, '未列出任何窗口');
      return { count: data.count };
    });

    let sandboxWin = null;
    const clipToken = 'ABU-CLIP-TEST-9f3c2e';
    const keyToken = 'ABUKEY7788';
    const ocrToken = 'ABU-OCR-TEST-7788';

    await test('定位或启动专用沙盒测试窗口', async () => {
      sandboxWin = await findSandboxWindow(client);
      if (!sandboxWin) {
        const script = path.join(SANDBOX, 'show-uia-sandbox-window.ps1');
        assert(fs.existsSync(script), '缺少 show-uia-sandbox-window.ps1');
        const child = spawn('powershell.exe', [
          '-NoLogo', '-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-File', script
        ], { windowsHide: false, detached: true, stdio: 'ignore' });
        startedSandboxPid = child.pid;
        child.unref();
        const deadline = Date.now() + 15000;
        while (Date.now() < deadline) {
          await sleep(400);
          sandboxWin = await findSandboxWindow(client);
          if (sandboxWin) break;
        }
      }
      assert(sandboxWin && sandboxWin.handle, '无法定位专用测试窗口 ' + SANDBOX_TITLE);
      assert(sandboxWin.title === SANDBOX_TITLE, '窗口标题不是专用测试窗口');
      const rect = windowRect(sandboxWin);
      return { handle: String(sandboxWin.handle), pid: sandboxWin.pid, started: !!startedSandboxPid, bounds: rect };
    });

    await test('UI Automation 只读（指定沙盒窗口）', async () => {
      assert(sandboxWin, '没有沙盒窗口');
      const data = await callTool(client, 'uia_tree', {
        handle: String(sandboxWin.handle),
        maxDepth: 2,
        maxNodes: 40
      }, 60000);
      assert(data.count >= 1, 'UIA 未返回节点');
      assert(data.window && String(data.window.handle) === String(sandboxWin.handle), '返回的窗口句柄不匹配');
      assert(data.window.title === SANDBOX_TITLE, '返回的窗口标题不是专用测试窗口');
      return { nodes: data.count, title: data.window.title, handle: String(sandboxWin.handle) };
    });

    await test('窗口聚焦与移动（仅沙盒窗口）', async () => {
      sandboxWin = await ensureSandboxVisible(client, sandboxWin);
      const handle = String(sandboxWin.handle);
      const before = windowRect(sandboxWin);
      const movedX = (Number.isFinite(before.x) ? before.x : 80) + 24;
      const movedY = (Number.isFinite(before.y) ? before.y : 80) + 16;
      await callTool(client, 'window_move', {
        handle,
        x: movedX,
        y: movedY,
        width: before.width || 760,
        height: before.height || 520
      });
      await sleep(300);
      const listed = await findSandboxWindow(client);
      assert(listed, '移动后找不到沙盒窗口');
      sandboxWin = listed;
      if (Number.isFinite(before.x) && Number.isFinite(before.y) && before.width && before.height) {
        await callTool(client, 'window_move', {
          handle,
          x: before.x,
          y: before.y,
          width: before.width,
          height: before.height
        });
        await sleep(200);
        sandboxWin = await findSandboxWindow(client) || sandboxWin;
      }
      return { handle, movedTo: { x: movedX, y: movedY } };
    });

    await test('窗口截图与区域截图（仅沙盒窗口，只校验尺寸）', async () => {
      sandboxWin = await ensureSandboxVisible(client, sandboxWin);
      const handle = String(sandboxWin.handle);
      const rect = windowRect(sandboxWin);
      const winShot = path.join(E2E, 'sandbox-window.png');
      const regionShot = path.join(E2E, 'sandbox-region.png');
      extraShotPaths.push(winShot, regionShot);
      const wdata = await callTool(client, 'screenshot_window', { handle, path: winShot }, 120000);
      assert(fs.existsSync(winShot), '窗口截图不存在');
      const wdims = pngSize(winShot);
      assert(wdims, '窗口截图不是有效 PNG');
      assert(wdata.width > 0 && wdata.height > 0, '窗口截图尺寸无效');
      assert(wdims.width === wdata.width && wdims.height === wdata.height, '窗口截图尺寸不一致');
      const rx = (Number.isFinite(rect.x) ? rect.x : 0) + 20;
      const ry = (Number.isFinite(rect.y) ? rect.y : 0) + 20;
      const rdata = await callTool(client, 'screenshot_region', {
        x: rx, y: ry, width: 200, height: 80, path: regionShot
      }, 120000);
      assert(fs.existsSync(regionShot), '区域截图不存在');
      const rdims = pngSize(regionShot);
      assert(rdims && rdims.width === 200 && rdims.height === 80, '区域截图尺寸不是 200x80');
      assert(rdata.width === 200 && rdata.height === 80, '区域截图返回尺寸不符');
      return { window: { width: wdata.width, height: wdata.height, bytes: wdata.bytes }, region: { width: rdata.width, height: rdata.height, bytes: rdata.bytes } };
    });

    await test('剪贴板读写后恢复原内容（不输出原文）', async () => {
      const before = await callTool(client, 'clipboard_get');
      originalClipboard = before && typeof before.text === 'string' ? before.text : '';
      clipboardOwned = true;
      await callTool(client, 'clipboard_set', { text: clipToken });
      const mid = await callTool(client, 'clipboard_get');
      assert(mid && mid.text === clipToken, '写入后未能读到测试标记');
      if (originalClipboard) {
        await callTool(client, 'clipboard_set', { text: originalClipboard });
      } else {
        clearClipboard();
      }
      clipboardOwned = false;
      const after = await callTool(client, 'clipboard_get');
      const restored = ((after && after.text) ? after.text : '') === originalClipboard;
      originalClipboard = null;
      assert(restored, '剪贴板原内容未能恢复');
      return { restored: true };
    });

    await test('键盘输入与按钮点击（仅沙盒窗口）', async () => {
      sandboxWin = await ensureSandboxVisible(client, sandboxWin);
      const handle = String(sandboxWin.handle);
      const tree = await callTool(client, 'uia_tree', { handle, maxDepth: 5, maxNodes: 80, includePatterns: true }, 60000);
      const nodes = tree.nodes || [];
      const edit = nodes.find((n) => /(?:^|\.)EDIT(?:\.|$)/i.test(String(n.className || '')));
      assert(edit && edit.bounds && edit.bounds.width > 0, '沙盒窗口中未找到输入框（EDIT）或其坐标');
      let written = false;
      if (Array.isArray(edit.patterns) && edit.patterns.includes('Value') && edit.className) {
        try {
          await callTool(client, 'uia_set_value', {
            handle,
            className: edit.className,
            value: keyToken
          }, 60000);
          written = true;
        } catch {
          written = false;
        }
      }
      if (!written) {
        const b = edit.bounds;
        await callTool(client, 'mouse_click', {
          x: Math.round(Number(b.x) + Number(b.width) / 2),
          y: Math.round(Number(b.y) + Number(b.height) / 2),
          button: 'left',
          count: 1
        }, 60000);
        await sleep(200);
        await callTool(client, 'keyboard_type', { text: keyToken }, 60000);
      }
      await sleep(300);
      const found = await callTool(client, 'uia_find', {
        handle,
        nameContains: 'Echo',
        maxResults: 8
      }, 60000);
      const blob = JSON.stringify(found);
      assert(blob.includes(keyToken), '沙盒窗口回显中未看到键盘测试标记');
      const beforeFind = await callTool(client, 'uia_find', { handle, nameContains: 'Clicks:', maxResults: 5 }, 60000);
      const beforeText = JSON.stringify(beforeFind);
      await callTool(client, 'uia_click', { handle, name: 'ABU Test Button' }, 60000);
      await sleep(300);
      const afterFind = await callTool(client, 'uia_find', { handle, nameContains: 'Clicks:', maxResults: 5 }, 60000);
      const afterText = JSON.stringify(afterFind);
      const clicked = afterText.includes('Clicks: 1') || afterText.includes('Clicks: 2') || afterText.includes('Clicks: 3') || afterText.includes('Clicks: 4') || (afterText !== beforeText && afterText.includes('Clicks:'));
      assert(clicked, '点击测试按钮后计数未变化');
      return { typed: true, clicked: true, handle };
    });

    await test('后台点击沙盒按钮（PostMessage）', async () => {
      sandboxWin = await ensureSandboxVisible(client, sandboxWin);
      const handle = String(sandboxWin.handle);
      const found = await callTool(client, 'uia_find', { handle, name: 'ABU Test Button', maxResults: 5 }, 60000);
      const list = found.results || [];
      const btn = list[0] || {};
      const bounds = btn.bounds || null;
      let x;
      let y;
      if (bounds && Number.isFinite(Number(bounds.x))) {
        x = Math.round(Number(bounds.x) + (Number(bounds.width) || 20) / 2);
        y = Math.round(Number(bounds.y) + (Number(bounds.height) || 20) / 2);
      }
      if (!Number.isFinite(x) || !Number.isFinite(y)) {
        const rect = windowRect(sandboxWin);
        x = (Number(rect.x) || 0) + 24 + 110;
        y = (Number(rect.y) || 0) + 200 + 26;
      }
      const data = await callTool(client, 'mouse_click_background', {
        handle,
        x,
        y,
        button: 'left',
        count: 1
      }, 60000);
      assert(data && data.method === 'PostMessage', '未使用 PostMessage');
      assert(data.activated === false && data.cursorMoved === false, '后台点击不应激活窗口或移动光标');
      return { method: data.method, activated: data.activated, cursorMoved: data.cursorMoved };
    });

    await test('OCR 识别本任务测试图', async () => {
      const img = path.join(E2E, 'ocr-sample.png');
      writeOcrSample(img, ocrToken);
      extraShotPaths.push(img);
      let data;
      try {
        data = await callTool(client, 'ocr_image', { path: img, language: 'zh-Hans-CN' }, 120000);
      } catch (err) {
        const msg = String(err && err.message ? err.message : err);
        if (/无法创建 OCR 引擎|OCR 语言标签无效|已安装的 OCR 语言/i.test(msg)) {
          const skip = new Error('本机缺少可用的 OCR 语言包，已跳过');
          skip.skip = true;
          throw skip;
        }
        throw err;
      }
      const text = String(data.text || '');
      const compact = text.replace(/\s+/g, '');
      assert(
        compact.includes('ABU-OCR-TEST') || compact.includes('ABUOCRTEST') || text.includes(ocrToken),
        '识别结果未包含测试标记'
      );
      return { language: data.language, lineCount: data.lineCount, width: data.width, height: data.height };
    });

    await test('录屏 PNG 帧序列（仅沙盒窗口，非视频）', async () => {
      sandboxWin = await ensureSandboxVisible(client, sandboxWin);
      const dir = path.join(E2E, 'record-sandbox');
      extraDirs.push(dir);
      const data = await callTool(client, 'screen_record', {
        mode: 'window',
        handle: String(sandboxWin.handle),
        durationSec: 0.6,
        fps: 3,
        maxFrames: 8,
        dir
      }, 120000);
      assert(data.videoEncoded === false, '不应声称已编码视频');
      assert(data.format === 'png-frame-sequence', '格式应是 png-frame-sequence');
      assert(data.frameCount >= 1, '未产生任何帧');
      assert(fs.existsSync(data.firstFrame), '缺少首帧');
      const dims = pngSize(data.firstFrame);
      assert(dims && dims.width > 0 && dims.height > 0, '首帧不是有效 PNG');
      return {
        frameCount: data.frameCount,
        width: data.width,
        height: data.height,
        videoEncoded: data.videoEncoded,
        format: data.format
      };
    });

    await test('注册表只读与写入确认门槛（不改真实设置）', async () => {
      const read = await callTool(client, 'registry_read', {
        hive: 'HKCU',
        path: 'Software\\Microsoft\\Windows\\CurrentVersion',
        maxValues: 5,
        maxSubKeys: 5
      });
      assert(read.path, '缺少 path');
      assert(typeof read.valueCount === 'number' || read.found !== undefined, '只读结果无效');
      let writeRejected = false;
      try {
        await callTool(client, 'registry_write', {
          hive: 'HKCU',
          path: 'Software\\AbuComputerConsoleTest',
          name: 'DoNotWrite',
          type: 'string',
          value: 'no',
          confirm: 'NO'
        });
      } catch (err) {
        writeRejected = /I_CONFIRM_WRITE|confirm/i.test(String(err.message));
      }
      assert(writeRejected, '缺少确认词的写入应被拒绝');
      const startups = await callTool(client, 'startup_list');
      assert(typeof startups.count === 'number', '启动项列表缺少 count');
      return { readOk: true, writeRejected: true, startupCount: startups.count };
    });

    await test('环境变量名列表与安全取值', async () => {
      const listed = await callTool(client, 'env_list', { scope: 'process', limit: 50 });
      assert(Array.isArray(listed.names), '未返回 names');
      assert(listed.names.every((n) => typeof n === 'string'), 'names 应只有字符串');
      const data = await callTool(client, 'env_get', { name: 'NUMBER_OF_PROCESSORS', scope: 'process' });
      assert(data.present === true, '应能读取 NUMBER_OF_PROCESSORS');
      assert(/^\d+$/.test(String(data.value || '')), 'NUMBER_OF_PROCESSORS 不是数字');
      return { nameCount: listed.names.length, processors: data.value };
    });

    await test('本机回环 Ping 与端口检查', async () => {
      const ping = await callTool(client, 'net_ping', { host: '127.0.0.1', count: 1 }, 30000);
      assert(ping.success === true, 'Ping 127.0.0.1 应成功');
      const port = await callTool(client, 'net_check_port', { host: '127.0.0.1', port: 1, timeoutMs: 500 }, 20000);
      assert(typeof port.open === 'boolean', '应返回 open 布尔值');
      return { ping: true, portOpen: port.open };
    });

    await test('服务与计划任务只读，以及服务写入确认门槛', async () => {
      const services = await callTool(client, 'service_list', { limit: 10 }, 60000);
      assert(typeof services.count === 'number' && services.count >= 1, '服务列表为空');
      let rejected = false;
      try {
        await callTool(client, 'service_control', { name: 'Themes', op: 'stop', confirm: 'NO' });
      } catch (err) {
        rejected = /I_CONFIRM_WRITE|confirm/i.test(String(err.message));
      }
      assert(rejected, '缺少确认词的服务控制应被拒绝');
      const tasks = await callTool(client, 'scheduled_task_list', { limit: 10 }, 60000);
      assert(typeof tasks.count === 'number', '计划任务缺少 count');
      return { serviceCount: services.count, taskCount: tasks.count, writeRejected: true };
    });

    await test('事件日志摘要不含正文', async () => {
      const data = await callTool(client, 'event_log_read', { log: 'Application', maxEvents: 3 }, 30000);
      assert(data.messagesIncluded === false, '不应返回正文');
      assert(Array.isArray(data.events), '缺少 events');
      const blob = JSON.stringify(data);
      assert(!data.events.some((e) => e.message || e.Message), '结果中出现了消息正文');
      return { count: data.count };
    });

    await test('短促蜂鸣', async () => {
      const data = await callTool(client, 'sound_beep', { frequency: 880, durationMs: 80 });
      assert(data.success === true, '蜂鸣未成功');
      return { durationMs: data.durationMs };
    });

    await test('托盘登记项只读且不支持点击', async () => {
      const data = await callTool(client, 'tray_list', { limit: 20 }, 30000);
      assert(typeof data.count === 'number', '缺少 count');
      assert(data.clickSupported === false, '不应声称支持托盘点击');
      return { count: data.count, clickSupported: data.clickSupported };
    });

    await test('虚拟桌面查询（公开 API，不切换桌面）', async () => {
      assert(sandboxWin, '没有沙盒窗口');
      const data = await callTool(client, 'virtual_desktop_query', { handle: String(sandboxWin.handle) }, 30000);
      assert(data.api === 'IVirtualDesktopManager', '未使用公开 API');
      assert(typeof data.desktopId === 'string' && data.desktopId.length > 0, '缺少 desktopId');
      assert(data.onCurrentDesktop === true, '测试窗口应在当前虚拟桌面');
      return { desktopId: data.desktopId, onCurrent: data.onCurrentDesktop };
    });

    await test('缺少确认词的托盘点击与虚拟桌面切换应被拒绝', async () => {
      let trayRejected = false;
      try {
        await callTool(client, 'tray_invoke', { name: 'ABU-MCP-TRAY-SANDBOX-c7d938db', confirm: 'NO' });
      } catch (err) {
        trayRejected = /I_CONFIRM_UI|confirm/i.test(String(err.message));
      }
      assert(trayRejected, '缺少确认词的托盘点击应被拒绝');
      let emptyRejected = false;
      try {
        await callTool(client, 'tray_invoke', { name: '   ', confirm: 'I_CONFIRM_UI' });
      } catch (err) {
        emptyRejected = /非空|未命名|精确名称/i.test(String(err.message));
      }
      assert(emptyRejected, '空名称的托盘点击应被拒绝');
      let switchRejected = false;
      try {
        await callTool(client, 'virtual_desktop_switch', { direction: 'right', confirm: 'NO' });
      } catch (err) {
        switchRejected = /I_CONFIRM_SWITCH|confirm/i.test(String(err.message));
      }
      assert(switchRejected, '缺少确认词的虚拟桌面切换应被拒绝');
      return { trayRejected, emptyRejected, switchRejected };
    });

    await test('虚拟桌面列出（任务视图 UIA，允许 listIncomplete）', async () => {
      assert(sandboxWin, '没有沙盒窗口');
      const data = await callTool(client, 'virtual_desktop_list', { handle: String(sandboxWin.handle) }, 60000);
      assert(typeof data.listIncomplete === 'boolean', '缺少 listIncomplete');
      assert(Array.isArray(data.desktops), '缺少 desktops 数组');
      if (data.currentDesktopId) {
        assert(typeof data.currentDesktopId === 'string' && data.currentDesktopId.length > 0, 'currentDesktopId 无效');
      }
      if (data.listIncomplete) {
        assert(typeof data.reason === 'string' && data.reason.length > 20, '列出不完整时必须给出原因，不能编造清单');
      } else {
        assert(data.desktopNameCount >= 1, '声称列出完整时至少应有一个桌面名称');
      }
      // 任务视图应已关闭，探测窗口仍在当前桌面
      const q = await callTool(client, 'virtual_desktop_query', { handle: String(sandboxWin.handle) }, 30000);
      assert(q.onCurrentDesktop === true, '列出后探测窗口应仍在当前桌面');
      return {
        listIncomplete: data.listIncomplete,
        desktopNameCount: data.desktopNameCount,
        openMethod: data.openMethod,
        hasReason: !!data.reason
      };
    });

    await test('虚拟桌面相邻切换并恢复原桌面', async () => {
      assert(sandboxWin, '没有沙盒窗口');
      const handle = String(sandboxWin.handle);
      const before = await callTool(client, 'virtual_desktop_query', { handle }, 30000);
      let mid;
      try {
        mid = await callTool(client, 'virtual_desktop_switch', {
          direction: 'right',
          handle,
          confirm: 'I_CONFIRM_SWITCH'
        }, 45000);
        assert(mid.success === true, '相邻切换调用未成功返回');
        assert(typeof mid.switched === 'boolean', '缺少 switched');
      } finally {
        await callTool(client, 'virtual_desktop_switch', {
          direction: 'left',
          handle,
          confirm: 'I_CONFIRM_SWITCH'
        }, 45000).catch(() => {});
      }
      const after = await callTool(client, 'virtual_desktop_query', { handle }, 30000);
      assert(after.onCurrentDesktop === true, '测试结束后探测窗口应回到当前桌面');
      assert(after.desktopId === before.desktopId, '测试结束后 desktopId 应恢复');
      return {
        switched: mid && mid.switched,
        method: mid && mid.method,
        restored: true
      };
    });

    await test('托盘 UIA 列出、点击与菜单（仅专用沙盒图标）', async () => {
      const trayName = 'ABU-MCP-TRAY-SANDBOX-c7d938db';
      const clickFile = path.join(E2E, 'tray-sandbox-clicks.txt');
      const helper = path.join(__dirname, 'tray-sandbox.ps1');
      if (fs.existsSync(clickFile)) fs.rmSync(clickFile, { force: true });
      const child = spawn('powershell.exe', [
        '-NoLogo', '-NoProfile', '-STA', '-NonInteractive', '-File', helper,
        '-Name', trayName,
        '-ClickFile', clickFile
      ], { windowsHide: true, stdio: 'ignore' });
      let listed = null;
      try {
        let found = false;
        for (let i = 0; i < 15; i++) {
          await sleep(500);
          listed = await callTool(client, 'tray_uia_list', {}, 45000);
          const hit = (listed.items || []).find((it) => String(it.name || '') === trayName);
          if (hit) { found = true; break; }
        }
        assert(found, '未在任务栏或溢出窗口中找到专用沙盒托盘图标（不能把未命名图标当成成功）');
        assert(typeof listed.count === 'number', 'tray_uia_list 缺少 count');
        const inv = await callTool(client, 'tray_invoke', { name: trayName, confirm: 'I_CONFIRM_UI' }, 45000);
        assert(inv.success === true, '沙盒托盘点击未成功');
        await sleep(400);
        assert(fs.existsSync(clickFile), '沙盒托盘点击未写入计数文件');
        const menu = await callTool(client, 'tray_menu', {
          name: trayName,
          menuItem: 'ABU-MCP-TRAY-SANDBOX-PING',
          confirm: 'I_CONFIRM_UI'
        }, 45000);
        assert(menu.success === true, '沙盒托盘菜单未成功');
        await sleep(300);
        const body = fs.readFileSync(clickFile, 'utf8');
        assert(/click|menu/i.test(body), '沙盒计数文件没有记录点击或菜单');
        return {
          listed: listed.count,
          invokeMethod: inv.method,
          menuMethod: menu.method,
          clickFile: body.trim().slice(0, 80)
        };
      } finally {
        try { if (child.pid && isAlive(child.pid)) process.kill(child.pid); } catch { /* 忽略 */ }
        await sleep(300);
      }
    });


    await test('像素颜色、截图相似度与窗口快照（仅沙盒）', async () => {
      sandboxWin = await ensureSandboxVisible(client, sandboxWin);
      const handle = String(sandboxWin.handle);
      const shotA = path.join(E2E, 'cmp-a.png');
      const shotB = path.join(E2E, 'cmp-b.png');
      extraShotPaths.push(shotA, shotB);
      const a = await callTool(client, 'screenshot_window', { handle, path: shotA }, 120000);
      const b = await callTool(client, 'screenshot_window', { handle, path: shotB }, 120000);
      assert(a.width > 0 && b.width > 0, '截图尺寸无效');
      const cmp = await callTool(client, 'screenshot_compare', { pathA: shotA, pathB: shotB }, 60000);
      assert(cmp.similarity >= 0.9, '同一窗口连续截图相似度过低');
      const rect = windowRect(sandboxWin);
      const color = await callTool(client, 'pixel_color', {
        x: Math.round((Number(rect.x) || 0) + 40),
        y: Math.round((Number(rect.y) || 0) + 40)
      });
      assert(typeof color.hex === 'string' && color.hex.startsWith('#'), '缺少颜色值');
      const snapPath = path.join(E2E, 'snapshot-window.png');
      extraShotPaths.push(snapPath);
      const snap = await callTool(client, 'snapshot_window', {
        handle,
        path: snapPath,
        maxDepth: 2,
        maxNodes: 20
      }, 180000);
      assert(snap.screenshot && snap.screenshot.width > 0, '快照截图无效');
      assert(snap.uia && snap.uia.count >= 1, '快照未包含控件树');
      if (snap.ocr && snap.ocr.error && /无法创建 OCR 引擎|语言包|OCR 语言/i.test(String(snap.ocr.error))) {
        const skip = new Error('本机缺少可用的 OCR 语言包，窗口快照 OCR 已跳过: ' + snap.ocr.error);
        skip.skip = true;
        throw skip;
      }
      assert(snap.ocr && !snap.ocr.error, '窗口快照 OCR 失败: ' + (snap.ocr && snap.ocr.error ? snap.ocr.error : '缺少 ocr 结果'));
      assert(snap.ocr.lineCount >= 1, '窗口快照 OCR 没有识别到文字');
      const ocrText = String(snap.ocr.text || '');
      assert(/ABU|Test Button|Clicks|Echo/i.test(ocrText), '窗口快照 OCR 未识别到沙盒窗口上的已知文字（不能把黑图或空识别当成成功）');
      return {
        similarity: cmp.similarity,
        color: color.hex,
        snapshotNodes: snap.uia.count,
        ocrLineCount: snap.ocr.lineCount,
        ocrTextLen: ocrText.length,
        ocrHasExpected: true,
        captureMethod: snap.screenshot.method || null,
        screenshotBytes: snap.screenshot.bytes
      };
    });

    await test('等待沙盒按钮出现', async () => {
      assert(sandboxWin, '没有沙盒窗口');
      const data = await callTool(client, 'uia_wait', {
        handle: String(sandboxWin.handle),
        name: 'ABU Test Button',
        timeoutMs: 5000
      }, 20000);
      assert(data.found === true || (data.count >= 1), '未等到测试按钮');
      return { found: true, waitedMs: data.waitedMs };
    });

    await test('后台命令启动并仅回收本测试任务', async () => {
      const started = await callTool(client, 'shell_start', {
        command: 'Start-Sleep -Seconds 60',
        shell: 'powershell'
      });
      assert(started.pid > 0 && started.jobId, '未返回 jobId/pid');
      const mid = await callTool(client, 'shell_check', { jobId: started.jobId });
      assert(mid.running === true || mid.ended === false, '后台任务未在运行');
      const cancelled = await callTool(client, 'shell_cancel', { jobId: started.jobId });
      await sleep(400);
      assert(cancelled.running === false || cancelled.cancelled === true, '未能取消后台任务');
      assert(!isAlive(started.pid), `测试后台进程 ${started.pid} 仍存活`);
      return { jobId: started.jobId, pid: started.pid, cancelled: true };
    });

    await test('录屏编码 MP4/GIF（ffmpeg 可用时）', async () => {
      sandboxWin = await ensureSandboxVisible(client, sandboxWin);
      const dir = path.join(E2E, 'record-encode');
      extraDirs.push(dir);
      try {
        const data = await callTool(client, 'screen_record', {
          mode: 'window',
          handle: String(sandboxWin.handle),
          durationSec: 0.6,
          fps: 3,
          maxFrames: 8,
          dir,
          encode: 'both'
        }, 180000);
        assert(data.videoEncoded === true, 'ffmpeg 可用时 videoEncoded 应为 true');
        assert(Array.isArray(data.videos) && data.videos.length >= 1, '未返回视频文件');
        assert(data.videos.every((v) => fs.existsSync(v.path) && v.bytes > 0), '视频文件缺失或为空');
        assert(data.videos.some((v) => v.format === 'mp4'), '缺少 mp4');
        assert(data.videos.some((v) => v.format === 'gif'), '缺少 gif');
        return { frameCount: data.frameCount, videos: data.videos.map((v) => ({ format: v.format, bytes: v.bytes })), videoEncoded: true };
      } catch (err) {
        const msg = String(err && err.message ? err.message : err);
        if (/FFMPEG_MISSING|未找到本项目内的 ffmpeg|vendor\/ffmpeg/i.test(msg)) {
          const skip = new Error('本项目尚未就绪 ffmpeg，已跳过视频编码（帧序列仍可用）');
          skip.skip = true;
          throw skip;
        }
        throw err;
      }
    });

    return { results, startedAt };
  } finally {
    if (clipboardOwned) {
      try {
        if (originalClipboard) {
          await callTool(client, 'clipboard_set', { text: originalClipboard }, 30000);
        } else {
          clearClipboard();
        }
      } catch {
        try { clearClipboard(); } catch { /* 恢复失败不把原文写入日志 */ }
      }
      originalClipboard = null;
      clipboardOwned = false;
    }
    if (startedPid && isAlive(startedPid)) {
      try {
        await callTool(client, 'proc_kill', { pid: startedPid, force: true }, 30000);
      } catch {
        try {
          process.kill(startedPid);
        } catch {
          /* 忽略 */
        }
      }
    }
    await client.close();
    if (screenshotPath && fs.existsSync(screenshotPath)) {
      fs.rmSync(screenshotPath, { force: true });
    }
    for (const f of extraShotPaths || []) {
      try { if (f && fs.existsSync(f)) fs.rmSync(f, { force: true }); } catch { /* 忽略 */ }
    }
    for (const d of extraDirs || []) {
      try { if (d && fs.existsSync(d)) fs.rmSync(d, { recursive: true, force: true }); } catch { /* 忽略 */ }
    }
    if (startedSandboxPid && isAlive(startedSandboxPid)) {
      try {
        execFileSync('taskkill', ['/PID', String(startedSandboxPid), '/T', '/F'], {
          timeout: 10000,
          windowsHide: true
        });
      } catch {
        try { process.kill(startedSandboxPid); } catch { /* 忽略 */ }
      }
    }

    const summary = {
      total: results.length,
      passed: results.filter((r) => r.status === 'passed').length,
      failed: results.filter((r) => r.status === 'failed').length,
      skipped: results.filter((r) => r.status === 'skipped').length
    };

    const finishedAt = new Date().toISOString();
    const report = {
      name: '阿布的电脑控制台 测试报告',
      version: '2.1.0',
      toolCount: toolNames.length || 73,
      timeZone: 'Asia/Shanghai',
      startedAt,
      finishedAt,
      startedAtBeijing: beijingStamp(startedAt),
      finishedAtBeijing: beijingStamp(finishedAt),
      node: process.version,
      server: 'server.js',
      sandbox: E2E,
      summary,
      results,
      stderrTail: client.stderrLines.slice(-30)
    };
    fs.writeFileSync(REPORT, JSON.stringify(report, null, 2), 'utf8');

    if (summary.failed === 0) {
      fs.rmSync(E2E, { recursive: true, force: true });
    }

    console.log('');
    console.log(`结果：${summary.passed} 通过 / ${summary.failed} 失败 / ${summary.skipped} 跳过（共 ${summary.total}）`);
    console.log(`报告：${REPORT}`);
    if (summary.failed > 0) {
      console.log('');
      console.log('未通过的测试：');
      for (const r of results.filter((x) => x.status === 'failed')) {
        console.log(`- ${r.name}: ${r.detail}`);
      }
      if (client.stderrLines.length) {
        console.log('');
        console.log('服务器 stderr（末尾）：');
        console.log(client.stderrLines.slice(-10).join('\n'));
      }
      process.exitCode = 1;
    }
  }
}

main().catch((err) => {
  console.error('测试运行器异常：', err && err.stack ? err.stack : err);
  process.exitCode = 1;
});
