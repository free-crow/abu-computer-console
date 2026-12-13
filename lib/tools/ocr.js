'use strict';

const fs = require('fs');
const { runPs } = require('../powershell');
const { resolvePath, toInt, toBool } = require('../util');

async function ocrImage(args) {
  const target = resolvePath(args.path);
  const st = fs.statSync(target, { throwIfNoEntry: false });
  if (!st) throw new Error(`图片文件不存在: ${target}`);
  if (!st.isFile()) throw new Error(`path 不是文件: ${target}`);
  return runPs('ocr.ps1', {
    path: target,
    language: args.language ? String(args.language) : '',
    includeWords: toBool(args.includeWords, false),
    maxLines: toInt(args.maxLines, 500, 1, 2000)
  }, { timeoutMs: 120000 });
}

function buildTools() {
  return [
    {
      name: 'ocr_image',
      title: 'OCR 文字识别',
      risk: 'low',
      readOnly: true,
      description: '使用本机 Windows.Media.Ocr 对图片文件做文字识别（不联网、不调用云 OCR），返回识别文本、行和可选词框坐标。依赖 Windows 已安装的 OCR 语言包（如 zh-Hans-CN）；未安装时返回明确错误，不会假装识别成功。手写体、艺术字或低分辨率图片可能识别失败。',
      inputSchema: {
        type: 'object',
        properties: {
          path: { type: 'string', description: '图片文件路径（PNG/JPG/BMP 等）' },
          language: { type: 'string', description: 'OCR 语言标签，例如 zh-Hans-CN；省略则使用当前用户语言' },
          includeWords: { type: 'boolean', description: '是否返回每个词的边界框，默认 false' },
          maxLines: { type: 'integer', description: '最多返回多少行，默认 500', minimum: 1, maximum: 2000 }
        },
        required: ['path'],
        additionalProperties: false
      },
      handler: ocrImage
    }
  ];
}

module.exports = buildTools;
