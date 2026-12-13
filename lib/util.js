'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const DEFAULT_EXCLUDED_DIRS = [
  'node_modules',
  '.git',
  '.svn',
  '$Recycle.Bin',
  'System Volume Information',
  'Windows.old'
];

/** 解析用户传入路径：支持 %ENV%、~ 和相对路径（相对于服务器工作目录）。 */
function resolvePath(input) {
  if (typeof input !== 'string' || !input.trim()) {
    throw new Error('path 必须是非空字符串');
  }
  let s = input.trim();
  s = s.replace(/%([^%]+)%/g, (m, name) => {
    const v = process.env[name];
    return v === undefined ? m : v;
  });
  if (s === '~' || s.startsWith('~/') || s.startsWith('~\\')) {
    s = path.join(os.homedir(), s.slice(1));
  }
  return path.resolve(s);
}

function assertNotDriveRoot(target) {
  const parsed = path.parse(target);
  if (!parsed.dir || parsed.dir === target) {
    throw new Error(`拒绝操作磁盘根目录: ${target}`);
  }
  const normalized = path.resolve(target);
  if (/^[a-zA-Z]:\\?$/.test(normalized)) {
    throw new Error(`拒绝操作磁盘根目录: ${target}`);
  }
}

function toBool(v, fallback = false) {
  if (v === undefined || v === null) return fallback;
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  if (typeof v === 'string') return ['1', 'true', 'yes', 'on'].includes(v.toLowerCase());
  return fallback;
}

function toInt(v, fallback, min, max) {
  let n = typeof v === 'number' ? v : parseInt(v, 10);
  if (!Number.isFinite(n)) n = fallback;
  n = Math.trunc(n);
  if (min !== undefined) n = Math.max(min, n);
  if (max !== undefined) n = Math.min(max, n);
  return n;
}

function formatBytes(n) {
  if (!Number.isFinite(n)) return null;
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

function globToRegExp(pattern) {
  const escaped = String(pattern)
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.');
  return new RegExp(`^${escaped}$`, 'i');
}

/** 递归遍历，不跟随符号链接/目录联接，避免循环。 */
async function walkDir(root, opts = {}) {
  const maxDepth = opts.maxDepth === undefined ? Infinity : opts.maxDepth;
  const excluded = new Set((opts.excludeDirs || DEFAULT_EXCLUDED_DIRS).map((s) => s.toLowerCase()));
  const onEntry = opts.onEntry || (() => {});
  const onError = opts.onError || (() => {});
  const results = [];
  const stack = [{ dir: root, depth: 0 }];
  while (stack.length) {
    const { dir, depth } = stack.pop();
    let entries;
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch (err) {
      onError(err, dir);
      continue;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
    for (const ent of entries) {
      const full = path.join(dir, ent.name);
      const isDir = ent.isDirectory();
      const isSymlink = ent.isSymbolicLink();
      const stop = onEntry({
        fullPath: full,
        name: ent.name,
        isDir,
        isSymlink,
        depth: depth + 1
      });
      if (stop === true) return results;
      if (isDir && !isSymlink && depth + 1 < maxDepth) {
        if (!excluded.has(ent.name.toLowerCase())) {
          stack.push({ dir: full, depth: depth + 1 });
        }
      }
    }
  }
  return results;
}

function truncateText(text, maxChars) {
  if (typeof text !== 'string') return { text: '', truncated: false };
  if (text.length <= maxChars) return { text, truncated: false };
  return {
    text: text.slice(0, maxChars),
    truncated: true,
    note: `输出已截断，仅保留前 ${maxChars} 个字符`
  };
}

module.exports = {
  DEFAULT_EXCLUDED_DIRS,
  resolvePath,
  assertNotDriveRoot,
  toBool,
  toInt,
  formatBytes,
  globToRegExp,
  walkDir,
  truncateText
};
