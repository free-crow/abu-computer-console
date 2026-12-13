'use strict';

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const readline = require('readline');
const {
  resolvePath,
  assertNotDriveRoot,
  toBool,
  toInt,
  globToRegExp,
  walkDir,
  truncateText,
  DEFAULT_EXCLUDED_DIRS
} = require('../util');
const { runPs } = require('../powershell');

const SERVER_ROOT = path.resolve(__dirname, '..', '..');
const MAX_TEXT_CHARS = 400000;

function assertNotServerRoot(target) {
  const resolved = path.resolve(target);
  const rel = path.relative(resolved, SERVER_ROOT);
  const inside = rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
  if (inside) {
    throw new Error(`拒绝删除包含本服务器自身的目录: ${resolved}`);
  }
}

async function statEntry(fullPath) {
  try {
    const st = await fsp.lstat(fullPath);
    return st;
  } catch {
    return null;
  }
}

async function detectFileEncoding(file) {
  const handle = await fsp.open(file, 'r');
  try {
    const buf = Buffer.alloc(8192);
    const { bytesRead } = await handle.read(buf, 0, buf.length, 0);
    const slice = buf.subarray(0, bytesRead);
    if (bytesRead >= 2 && slice[0] === 0xff && slice[1] === 0xfe) {
      return { encoding: 'utf16le', binary: false, bomBytes: 2 };
    }
    if (bytesRead >= 2 && slice[0] === 0xfe && slice[1] === 0xff) {
      return { encoding: 'utf16be', binary: true, reason: 'UTF-16BE 暂不支持，请用 base64 读取' };
    }
    let bomBytes = 0;
    if (bytesRead >= 3 && slice[0] === 0xef && slice[1] === 0xbb && slice[2] === 0xbf) {
      bomBytes = 3;
    }
    let zeroCount = 0;
    let oddZeroCount = 0;
    for (let i = 0; i < slice.length; i++) {
      if (slice[i] === 0) {
        zeroCount++;
        if (i % 2 === 1) oddZeroCount++;
      }
    }
    if (zeroCount > slice.length * 0.05) {
      if (oddZeroCount > zeroCount * 0.8) {
        return { encoding: 'utf16le', binary: false, bomBytes: 0 };
      }
      return { encoding: 'binary', binary: true, reason: '检测到二进制内容' };
    }
    return { encoding: 'utf8', binary: false, bomBytes };
  } finally {
    await handle.close();
  }
}

async function readTextWindow(file, encoding, offsetLine, limitLines) {
  const stream = fs.createReadStream(file, { encoding });
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
  const collected = [];
  let lineNo = 0;
  let hasMore = false;
  let firstLineExtra = '';
  try {
    for await (const rawLine of rl) {
      let line = rawLine;
      if (lineNo === 0 && line.charCodeAt(0) === 0xfeff) line = line.slice(1);
      lineNo++;
      if (lineNo < offsetLine) continue;
      if (collected.length < limitLines) {
        collected.push(line);
      } else {
        hasMore = true;
        break;
      }
    }
  } finally {
    rl.close();
    stream.destroy();
  }
  if (collected.length === 0 && lineNo === 0) {
    return { lines: [], totalLinesSeen: 0, hasMore: false };
  }
  return { lines: collected, lastLineNumber: lineNo, hasMore };
}

async function hashFile(file) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(file);
    stream.on('error', reject);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

async function fsList(args) {
  const target = resolvePath(args.path);
  const st = await fsp.stat(target);
  if (!st.isDirectory()) throw new Error(`不是目录: ${target}`);
  const limit = toInt(args.limit, 300, 1, 5000);
  const includeHidden = toBool(args.includeHidden, false);

  const dirents = await fsp.readdir(target, { withFileTypes: true });
  const entries = [];
  for (const ent of dirents) {
    if (!includeHidden && ent.name.startsWith('.')) continue;
    const full = path.join(target, ent.name);
    const est = await statEntry(full);
    entries.push({
      name: ent.name,
      path: full,
      type: ent.isDirectory() ? 'directory' : ent.isSymbolicLink() ? 'symlink' : 'file',
      size: est && est.isFile() ? est.size : null,
      modified: est ? est.mtime.toISOString() : null
    });
  }
  entries.sort((a, b) => {
    if (a.type === 'directory' && b.type !== 'directory') return -1;
    if (a.type !== 'directory' && b.type === 'directory') return 1;
    return a.name.localeCompare(b.name, 'zh-CN');
  });

  const total = entries.length;
  const shown = entries.slice(0, limit);
  return {
    path: target,
    total,
    shown: shown.length,
    truncated: total > shown.length,
    entries: shown
  };
}

async function fsRead(args) {
  const target = resolvePath(args.path);
  const st = await fsp.stat(target);
  if (st.isDirectory()) throw new Error(`路径是目录，不能按文件读取: ${target}`);
  if (st.size > 2 * 1024 * 1024 * 1024) throw new Error('文件超过 2GB，拒绝读取');

  const encodingArg = String(args.encoding || 'auto').toLowerCase();
  if (encodingArg === 'base64') {
    if (st.size > 64 * 1024 * 1024) throw new Error('base64 读取上限为 64MB');
    const buf = await fsp.readFile(target);
    return { path: target, size: st.size, encoding: 'base64', content: buf.toString('base64') };
  }

  const detected = await detectFileEncoding(target);
  if (detected.binary) {
    return {
      path: target,
      size: st.size,
      binary: true,
      encoding: detected.encoding,
      message: `${detected.reason || '二进制文件'}；如需原始字节请传 encoding="base64"`
    };
  }

  let encoding = detected.encoding;
  if (encodingArg === 'utf8' || encodingArg === 'utf16le') encoding = encodingArg;

  const offset = toInt(args.offset, 1, 1, 100000000);
  const limitLines = toInt(args.limitLines, 500, 1, 5000);
  const result = await readTextWindow(target, encoding, offset, limitLines);
  let content = result.lines.join('\n');
  const truncated = truncateText(content, MAX_TEXT_CHARS);
  content = truncated.text;

  return {
    path: target,
    size: st.size,
    encoding,
    offset,
    returnedLines: result.lines.length,
    lastLineNumber: result.lastLineNumber,
    hasMore: result.hasMore,
    truncatedBySize: truncated.truncated,
    content
  };
}

async function fsWrite(args, append) {
  const target = resolvePath(args.path);
  const encoding = String(args.encoding || 'utf8').toLowerCase();
  if (!['utf8', 'utf16le', 'base64'].includes(encoding)) {
    throw new Error('encoding 仅支持 utf8 / utf16le / base64');
  }
  if (typeof args.content !== 'string') throw new Error('content 必须是字符串');
  const createDirs = toBool(args.createDirs, true);
  const overwrite = toBool(args.overwrite, true);

  if (createDirs) await fsp.mkdir(path.dirname(target), { recursive: true });
  if (!append && !overwrite && fs.existsSync(target)) {
    throw new Error(`文件已存在且 overwrite=false: ${target}`);
  }
  const existing = fs.existsSync(target) ? await fsp.stat(target) : null;
  if (existing && existing.isDirectory()) throw new Error(`目标是目录: ${target}`);

  const data = encoding === 'base64'
    ? Buffer.from(args.content, 'base64')
    : Buffer.from(args.content, encoding);
  if (append) {
    await fsp.appendFile(target, data);
  } else {
    await fsp.writeFile(target, data);
  }
  const after = await fsp.stat(target);
  return {
    path: target,
    mode: append ? 'append' : 'write',
    encoding,
    bytesWritten: data.length,
    size: after.size
  };
}

async function fsMkdir(args) {
  const target = resolvePath(args.path);
  const recursive = toBool(args.recursive, true);
  const existed = fs.existsSync(target);
  await fsp.mkdir(target, { recursive });
  const st = await fsp.stat(target);
  if (!st.isDirectory()) throw new Error(`路径已存在但不是目录: ${target}`);
  return { path: target, created: !existed, recursive };
}

async function fsCopy(args) {
  const src = resolvePath(args.source);
  const dst = resolvePath(args.destination);
  const overwrite = toBool(args.overwrite, false);
  const st = await fsp.stat(src);

  if (st.isDirectory()) {
    await fsp.mkdir(path.dirname(dst), { recursive: true });
    await fsp.cp(src, dst, {
      recursive: true,
      force: overwrite,
      errorOnExist: !overwrite,
      dereference: false
    });
    return { source: src, destination: dst, type: 'directory', overwrite };
  }

  if (!overwrite && fs.existsSync(dst)) {
    throw new Error(`目标已存在且 overwrite=false: ${dst}`);
  }
  await fsp.mkdir(path.dirname(dst), { recursive: true });
  await fsp.copyFile(src, dst);
  const after = await fsp.stat(dst);
  return { source: src, destination: dst, type: 'file', bytes: after.size, overwrite };
}

async function fsMove(args) {
  const src = resolvePath(args.source);
  const dst = resolvePath(args.destination);
  const overwrite = toBool(args.overwrite, false);
  const st = await fsp.stat(src);

  if (!overwrite && fs.existsSync(dst)) {
    throw new Error(`目标已存在且 overwrite=false: ${dst}`);
  }
  await fsp.mkdir(path.dirname(dst), { recursive: true });

  if (overwrite && fs.existsSync(dst)) {
    await fsp.rm(dst, { recursive: true, force: true });
  }

  try {
    await fsp.rename(src, dst);
  } catch (err) {
    if (err.code !== 'EXDEV') throw err;
    await fsp.cp(src, dst, { recursive: true, force: true, dereference: false });
    await fsp.rm(src, { recursive: true, force: true });
  }

  return {
    source: src,
    destination: dst,
    type: st.isDirectory() ? 'directory' : 'file',
    overwrite
  };
}

async function fsDelete(args) {
  const target = resolvePath(args.path);
  assertNotDriveRoot(target);
  assertNotServerRoot(target);

  const st = await fsp.lstat(target);
  const isDir = st.isDirectory();
  const recursive = toBool(args.recursive, false);
  const permanent = toBool(args.permanent, false);

  if (isDir) {
    if (!recursive) throw new Error('目录必须显式传 recursive=true 才能删除');
  }

  if (permanent) {
    await fsp.rm(target, { recursive, force: false });
    const exists = fs.existsSync(target);
    return {
      path: target,
      type: isDir ? 'directory' : 'file',
      method: 'permanent',
      existsAfter: exists,
      success: !exists
    };
  }

  return runPs('recycle.ps1', { path: target }, { timeoutMs: 60000 });
}

async function fsSearch(args) {
  const root = resolvePath(args.path || '.');
  const pattern = String(args.pattern || '*');
  if (/[\\/]/.test(pattern)) throw new Error('pattern 仅匹配名称，不能包含路径分隔符');
  const includeDirs = toBool(args.includeDirs, false);
  const maxResults = toInt(args.maxResults, 200, 1, 5000);
  const maxDepth = toInt(args.maxDepth, 12, 0, 60);
  const excludeDirs = Array.isArray(args.excludeDirs) && args.excludeDirs.length
    ? args.excludeDirs.map(String)
    : DEFAULT_EXCLUDED_DIRS;

  const regex = globToRegExp(pattern);
  const matched = [];
  let truncated = false;

  await walkDir(root, {
    maxDepth,
    excludeDirs,
    onEntry(entry) {
      if (entry.isDir && !includeDirs) return false;
      if (!regex.test(entry.name)) return false;
      matched.push(entry);
      if (matched.length >= maxResults) {
        truncated = true;
        return true;
      }
      return false;
    },
    onError() {}
  });

  const results = [];
  for (const item of matched) {
    const st = await statEntry(item.fullPath);
    results.push({
      path: item.fullPath,
      relative: path.relative(root, item.fullPath),
      type: item.isDir ? 'directory' : item.isSymlink ? 'symlink' : 'file',
      size: st && st.isFile() ? st.size : null,
      modified: st ? st.mtime.toISOString() : null
    });
  }

  return { root, pattern, count: results.length, truncated, results };
}

async function fsGrep(args) {
  const root = resolvePath(args.path || '.');
  const query = String(args.query || '');
  if (!query) throw new Error('query 不能为空');
  const ignoreCase = toBool(args.ignoreCase, true);
  const maxResults = toInt(args.maxResults, 100, 1, 2000);
  const maxFileSize = toInt(args.maxFileSize, 2 * 1024 * 1024, 1024, 64 * 1024 * 1024);
  const maxDepth = toInt(args.maxDepth, 12, 0, 60);
  const glob = args.glob ? String(args.glob) : null;
  const globRegex = glob ? globToRegExp(glob) : null;
  const needle = ignoreCase ? query.toLowerCase() : query;

  const hits = [];
  let scannedFiles = 0;
  let truncated = false;
  const files = [];

  await walkDir(root, {
    maxDepth,
    onEntry(entry) {
      if (entry.isDir || entry.isSymlink) return false;
      if (globRegex && !globRegex.test(entry.name)) return false;
      files.push(entry.fullPath);
      if (files.length >= 20000) return true;
      return false;
    },
    onError() {}
  });

  outer: for (const file of files) {
    if (hits.length >= maxResults) {
      truncated = true;
      break;
    }
    let st;
    try {
      st = await fsp.stat(file);
    } catch {
      continue;
    }
    if (st.size > maxFileSize) continue;
    try {
      const detected = await detectFileEncoding(file);
      if (detected.binary) continue;
      scannedFiles++;
      const stream = fs.createReadStream(file, { encoding: detected.encoding === 'utf16le' ? 'utf16le' : 'utf8' });
      const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
      let lineNo = 0;
      try {
        for await (const line of rl) {
          lineNo++;
          const haystack = ignoreCase ? line.toLowerCase() : line;
          if (haystack.includes(needle)) {
            hits.push({
              path: file,
              relative: path.relative(root, file),
              line: lineNo,
              text: line.length > 400 ? line.slice(0, 400) + '…' : line
            });
            if (hits.length >= maxResults) {
              truncated = true;
              break outer;
            }
          }
        }
      } finally {
        rl.close();
        stream.destroy();
      }
    } catch {
      /* 跳过不可读文件 */
    }
  }

  return { root, query, scannedFiles, count: hits.length, truncated, hits };
}

async function fsInfo(args) {
  const target = resolvePath(args.path);
  const st = await fsp.lstat(target);
  const info = {
    path: target,
    name: path.basename(target),
    type: st.isDirectory() ? 'directory' : st.isSymbolicLink() ? 'symlink' : 'file',
    size: st.size,
    created: st.birthtime.toISOString(),
    modified: st.mtime.toISOString(),
    accessed: st.atime.toISOString(),
    changed: st.ctime.toISOString(),
    readonly: !(st.mode & 0o200)
  };
  if (st.isSymbolicLink()) {
    try {
      info.linkTarget = await fsp.readlink(target);
    } catch {
      info.linkTarget = null;
    }
  }
  if (st.isDirectory()) {
    try {
      info.entryCount = (await fsp.readdir(target)).length;
    } catch {
      info.entryCount = null;
    }
  }
  if (toBool(args.hash, false)) {
    if (!st.isFile()) throw new Error('hash 仅支持文件');
    info.sha256 = await hashFile(target);
  }
  return info;
}

async function fsTree(args) {
  const root = resolvePath(args.path || '.');
  const st = await fsp.stat(root);
  if (!st.isDirectory()) throw new Error(`不是目录: ${root}`);
  const maxDepth = toInt(args.depth, 2, 0, 20);
  const maxEntries = toInt(args.maxEntries, 500, 1, 10000);
  const includeFiles = toBool(args.includeFiles, true);
  const excludeDirs = Array.isArray(args.excludeDirs) && args.excludeDirs.length
    ? args.excludeDirs.map(String)
    : DEFAULT_EXCLUDED_DIRS;
  const excluded = new Set(excludeDirs.map((s) => s.toLowerCase()));

  const state = { count: 0, truncated: false };
  const lines = [root];
  const tree = { name: path.basename(root) || root, type: 'directory', children: [] };

  async function walk(dir, depth, prefix, parentChildren) {
    if (state.count >= maxEntries) {
      state.truncated = true;
      return;
    }
    let dirents;
    try {
      dirents = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    dirents.sort((a, b) => {
      if (a.isDirectory() && !b.isDirectory()) return -1;
      if (!a.isDirectory() && b.isDirectory()) return 1;
      return a.name.localeCompare(b.name, 'zh-CN');
    });

    for (let i = 0; i < dirents.length; i++) {
      if (state.count >= maxEntries) {
        state.truncated = true;
        break;
      }
      const ent = dirents[i];
      const isDir = ent.isDirectory();
      if (isDir && excluded.has(ent.name.toLowerCase())) continue;
      if (!isDir && !includeFiles) continue;

      state.count++;
      const last = i === dirents.length - 1;
      const branch = last ? '└─ ' : '├─ ';
      if (isDir) {
        lines.push(prefix + branch + ent.name + '\\');
        const node = { name: ent.name, type: 'directory', children: [] };
        parentChildren.push(node);
        if (depth < maxDepth) {
          await walk(path.join(dir, ent.name), depth + 1, prefix + (last ? '   ' : '│  '), node.children);
        }
      } else {
        lines.push(prefix + branch + ent.name);
        parentChildren.push({ name: ent.name, type: 'file' });
      }
    }
  }

  await walk(root, 0, '', tree.children);

  return {
    root,
    depth: maxDepth,
    count: state.count,
    truncated: state.truncated,
    tree,
    text: lines.join('\n')
  };
}

const pathProp = { type: 'string', description: '文件或目录路径，支持相对路径、%ENV% 和 ~' };

function buildTools() {
  return [
    {
      name: 'fs_list',
      title: '列出目录',
      risk: 'low',
      readOnly: true,
      description: '列出目录内文件与子目录（含大小和修改时间），默认隐藏点文件。',
      inputSchema: {
        type: 'object',
        properties: {
          path: pathProp,
          includeHidden: { type: 'boolean', description: '是否包含以点开头的隐藏项，默认 false' },
          limit: { type: 'integer', description: '最多返回条目数，默认 300', minimum: 1, maximum: 5000 }
        },
        required: ['path'],
        additionalProperties: false
      },
      handler: fsList
    },
    {
      name: 'fs_read',
      title: '读取文本文件',
      risk: 'low',
      readOnly: true,
      description: '按行读取文本文件，支持 UTF-8 / UTF-16LE / base64；自动识别二进制并拒绝直接展示。',
      inputSchema: {
        type: 'object',
        properties: {
          path: pathProp,
          offset: { type: 'integer', description: '起始行号（1 开始），默认 1', minimum: 1 },
          limitLines: { type: 'integer', description: '最多读取行数，默认 500，最大 5000', minimum: 1, maximum: 5000 },
          encoding: { type: 'string', enum: ['auto', 'utf8', 'utf16le', 'base64'], description: '编码，默认 auto' }
        },
        required: ['path'],
        additionalProperties: false
      },
      handler: fsRead
    },
    {
      name: 'fs_write',
      title: '写入文件',
      risk: 'medium',
      destructive: true,
      description: '写入（默认覆盖）文本或 base64 内容，可自动创建父目录。',
      inputSchema: {
        type: 'object',
        properties: {
          path: pathProp,
          content: { type: 'string', description: '要写入的内容' },
          encoding: { type: 'string', enum: ['utf8', 'utf16le', 'base64'], description: '内容编码，默认 utf8' },
          createDirs: { type: 'boolean', description: '自动创建父目录，默认 true' },
          overwrite: { type: 'boolean', description: '允许覆盖已有文件，默认 true' }
        },
        required: ['path', 'content'],
        additionalProperties: false
      },
      handler: (args) => fsWrite(args, false)
    },
    {
      name: 'fs_append',
      title: '追加文件',
      risk: 'medium',
      description: '在文件末尾追加文本或 base64 内容，不存在则创建。',
      inputSchema: {
        type: 'object',
        properties: {
          path: pathProp,
          content: { type: 'string', description: '要追加的内容' },
          encoding: { type: 'string', enum: ['utf8', 'utf16le', 'base64'], description: '内容编码，默认 utf8' },
          createDirs: { type: 'boolean', description: '自动创建父目录，默认 true' }
        },
        required: ['path', 'content'],
        additionalProperties: false
      },
      handler: (args) => fsWrite(args, true)
    },
    {
      name: 'fs_mkdir',
      title: '创建目录',
      risk: 'low',
      description: '创建目录（默认递归创建），已存在时返回 existed 状态。',
      inputSchema: {
        type: 'object',
        properties: {
          path: pathProp,
          recursive: { type: 'boolean', description: '递归创建，默认 true' }
        },
        required: ['path'],
        additionalProperties: false
      },
      handler: fsMkdir
    },
    {
      name: 'fs_copy',
      title: '复制文件/目录',
      risk: 'medium',
      description: '复制文件或整个目录；目录默认要求目标不存在，overwrite=true 时合并覆盖。',
      inputSchema: {
        type: 'object',
        properties: {
          source: pathProp,
          destination: { type: 'string', description: '目标路径' },
          overwrite: { type: 'boolean', description: '允许覆盖，默认 false' }
        },
        required: ['source', 'destination'],
        additionalProperties: false
      },
      handler: fsCopy
    },
    {
      name: 'fs_move',
      title: '移动/重命名',
      risk: 'high',
      destructive: true,
      description: '移动或重命名文件/目录。⚠️ 覆盖目标不可撤销；跨磁盘时自动退化为复制后删除。',
      inputSchema: {
        type: 'object',
        properties: {
          source: pathProp,
          destination: { type: 'string', description: '目标路径' },
          overwrite: { type: 'boolean', description: '允许覆盖已存在目标，默认 false' }
        },
        required: ['source', 'destination'],
        additionalProperties: false
      },
      handler: fsMove
    },
    {
      name: 'fs_delete',
      title: '删除文件/目录',
      risk: 'high',
      destructive: true,
      description: '删除文件或目录。默认移入回收站（不可恢复的部分由系统决定）；permanent=true 时永久删除。⚠️ 拒绝磁盘根目录和本服务器自身目录。',
      inputSchema: {
        type: 'object',
        properties: {
          path: pathProp,
          recursive: { type: 'boolean', description: '删除目录时必须为 true', default: false },
          permanent: { type: 'boolean', description: '永久删除而非移入回收站，默认 false', default: false }
        },
        required: ['path'],
        additionalProperties: false
      },
      handler: fsDelete
    },
    {
      name: 'fs_search',
      title: '按名称搜索文件',
      risk: 'low',
      readOnly: true,
      description: '在目录下递归按名称通配符搜索（如 *.log、report?.docx），默认跳过 node_modules/.git 等目录。',
      inputSchema: {
        type: 'object',
        properties: {
          path: { type: 'string', description: '搜索根目录，默认当前工作目录' },
          pattern: { type: 'string', description: '名称通配符，默认 *（支持 * 和 ?）' },
          includeDirs: { type: 'boolean', description: '是否匹配目录名，默认 false' },
          maxResults: { type: 'integer', description: '最多结果数，默认 200', minimum: 1, maximum: 5000 },
          maxDepth: { type: 'integer', description: '最大递归深度，默认 12', minimum: 0, maximum: 60 },
          excludeDirs: { type: 'array', items: { type: 'string' }, description: '额外排除的目录名列表（会替换默认列表）' }
        },
        additionalProperties: false
      },
      handler: fsSearch
    },
    {
      name: 'fs_grep',
      title: '搜索文件内容',
      risk: 'low',
      readOnly: true,
      description: '递归搜索文本文件内容（纯文本匹配，非正则），返回文件、行号和该行文本。',
      inputSchema: {
        type: 'object',
        properties: {
          path: { type: 'string', description: '搜索根目录，默认当前工作目录' },
          query: { type: 'string', description: '要查找的文本' },
          glob: { type: 'string', description: '只搜索名称匹配的文件，如 *.js' },
          ignoreCase: { type: 'boolean', description: '忽略大小写，默认 true' },
          maxResults: { type: 'integer', description: '最多命中数，默认 100', minimum: 1, maximum: 2000 },
          maxFileSize: { type: 'integer', description: '单个文件最大字节数，默认 2MB' },
          maxDepth: { type: 'integer', description: '最大递归深度，默认 12', minimum: 0, maximum: 60 }
        },
        required: ['query'],
        additionalProperties: false
      },
      handler: fsGrep
    },
    {
      name: 'fs_info',
      title: '文件信息',
      risk: 'low',
      readOnly: true,
      description: '返回文件/目录的类型、大小、创建/修改/访问时间，可选 SHA-256。',
      inputSchema: {
        type: 'object',
        properties: {
          path: pathProp,
          hash: { type: 'boolean', description: '计算 SHA-256（仅文件），默认 false' }
        },
        required: ['path'],
        additionalProperties: false
      },
      handler: fsInfo
    },
    {
      name: 'fs_tree',
      title: '目录树',
      risk: 'low',
      readOnly: true,
      description: '生成目录树（文本 + 结构化），可限制深度和条目数。',
      inputSchema: {
        type: 'object',
        properties: {
          path: { type: 'string', description: '根目录，默认当前工作目录' },
          depth: { type: 'integer', description: '最大深度，默认 2', minimum: 0, maximum: 20 },
          maxEntries: { type: 'integer', description: '最多条目数，默认 500', minimum: 1, maximum: 10000 },
          includeFiles: { type: 'boolean', description: '是否包含文件，默认 true' },
          excludeDirs: { type: 'array', items: { type: 'string' }, description: '排除的目录名列表（会替换默认列表）' }
        },
        additionalProperties: false
      },
      handler: fsTree
    }
  ];
}

module.exports = buildTools;
