'use strict';

const os = require('os');
const path = require('path');
const pkg = require('../../package.json');
const { runPs } = require('../powershell');

const SERVER_DIR = path.resolve(__dirname, '..', '..');

async function systemInfo() {
  const data = await runPs('system.ps1', {}, { timeoutMs: 60000 });
  data.runtime = {
    node: process.version,
    server: pkg.name,
    serverVersion: pkg.version,
    serverPid: process.pid,
    serverDir: SERVER_DIR,
    workdir: process.cwd(),
    platform: process.platform,
    arch: process.arch,
    nodeCpuCount: os.cpus().length,
    nodeTotalMemory: os.totalmem(),
    nodeFreeMemory: os.freemem()
  };
  return data;
}

async function consoleCapabilities() {
  return {
    name: '阿布的电脑控制台',
    version: pkg.version,
    scope: '本机 Windows，默认 MCP stdio；可选本机/私网 HTTP（默认关闭，需令牌，不开放未认证公网）',
    implemented: [
      { capability: '文件读写/追加/目录/复制/移动/删除（默认回收站）/搜索/信息/目录树，以及用默认程序打开、在资源管理器中显示', tools: ['fs_*'] },
      { capability: '进程列表与过滤、启动程序、结束进程', tools: ['proc_list', 'proc_start', 'proc_kill'] },
      { capability: '带超时的 PowerShell / CMD 执行，以及本服务器启动的后台任务查询/取消', tools: ['shell_run', 'shell_start', 'shell_check', 'shell_cancel'] },
      { capability: '系统信息（OS/CPU/内存/磁盘/GPU/电池/显示器）', tools: ['system_info'] },
      { capability: '窗口列出、前台查询、聚焦、最小化/最大化/还原/关闭、移动', tools: ['window_*'] },
      { capability: '剪贴板文本读取、写入与清空', tools: ['clipboard_get', 'clipboard_set', 'clipboard_clear'] },
      { capability: '截图：全屏/指定窗口/区域；像素颜色；截图相似度；窗口快照（截图+OCR+UI 树）', tools: ['screenshot_*', 'pixel_color', 'screenshot_compare', 'snapshot_window'] },
      { capability: '鼠标位置、移动、悬停、点击、拖拽、垂直/水平滚轮', tools: ['mouse_*'] },
      { capability: '后台点击（PostMessage，不移动光标、不抢前台；部分窗口会忽略）', tools: ['mouse_click_background'] },
      { capability: '键盘文本输入、单键、快捷键', tools: ['keyboard_type', 'keyboard_key', 'keyboard_hotkey'] },
      { capability: 'UI Automation 树读取、查找、等待、点击、写值、聚焦', tools: ['uia_*'] },
      { capability: '本机 OCR（Windows.Media.Ocr，不联网；依赖已安装的识别语言包）', tools: ['ocr_image'] },
      { capability: '屏幕录制为 PNG 帧序列；若项目内存在 vendor/ffmpeg 或 ABU_FFMPEG，可编码 MP4/GIF（成功才把 videoEncoded 设为 true）', tools: ['screen_record'] },
      { capability: '注册表只读查询、启动项只读枚举', tools: ['registry_read', 'startup_list'] },
      { capability: 'HKCU\\Software 写入与当前用户启动项变更（必须显式 confirm=I_CONFIRM_WRITE）', tools: ['registry_write', 'startup_set'] },
      { capability: '查询窗口所在虚拟桌面、把窗口移到已知 desktopId（公开 IVirtualDesktopManager）；用官方任务视图尝试列出桌面名称（若 UIA 未暴露节点则 listIncomplete=true）；用 Win+Ctrl+Left/Right 做相邻切换（需 confirm=I_CONFIRM_SWITCH）', tools: ['virtual_desktop_query', 'virtual_desktop_move_window', 'virtual_desktop_list', 'virtual_desktop_switch'] },
      { capability: '只读列出当前用户已登记的托盘记录（tray_list，clickSupported=false）；用 UIA 列出任务栏与 Win11 溢出中的实时按钮；按精确名称点击或打开菜单（需 confirm=I_CONFIRM_UI，不点击未命名图标）', tools: ['tray_list', 'tray_uia_list', 'tray_invoke', 'tray_menu'] },
      { capability: '环境变量名列表与单个取值、Ping、单端口检查、服务列表、计划任务列表、事件日志摘要、蜂鸣、系统通知', tools: ['env_list', 'env_get', 'net_ping', 'net_check_port', 'service_list', 'scheduled_task_list', 'event_log_read', 'sound_beep', 'notify_send'] },
      { capability: '启动/停止/重启服务（必须 confirm=I_CONFIRM_WRITE）', tools: ['service_control'] }
    ],
    unimplemented: [
      { capability: '在没有 ffmpeg 时生成 MP4', reason: 'MP4 依赖项目内 vendor/ffmpeg 或 ABU_FFMPEG；缺失时只保留 PNG 帧，videoEncoded=false' },

      { capability: '云盘/第三方软件深度集成', reason: '未接入任何云盘 SDK；不会抓取浏览器 Cookie 来访问云盘' },
      { capability: '浏览器 Cookie 提取', reason: '明确不实现' },
      { capability: '密码库 / 明文账号密码存储', reason: '明确不实现' },
      { capability: '自动提权 / 绕过 UAC', reason: '明确不实现，所有操作以当前用户权限运行' },
      { capability: '未认证的公网端口监听或隧道', reason: '默认仅 stdio；可选 HTTP 只绑定回环或已确认的私网地址，并要求 Bearer 令牌' },
      { capability: 'Grok Bot 接入完成', reason: '本助手私网接入取决于 Tailscale 认证与本机客户端加入同一 tailnet；未完成前不能声称已接入' },
      { capability: '云电脑部署', reason: '目标云电脑未确定，未部署' },
      { capability: '锁定屏幕的自动测试', reason: 'lock_screen 未作为自动测试项，以免把无人值守的电脑锁死；如需可另增工具但默认不测' }
    ],
    limitations: [
      '截图与鼠标坐标使用物理像素，且已启用 DPI 感知；不同缩放比例下请以窗口 bounds 为准',
      '部分硬件加速窗口使用 PrintWindow 可能得到黑图，此时会回退为屏幕区域复制',
      'UI Automation 依赖目标程序自身支持；WinForms 的 AutomationId 可能是运行时数值，Name 也可能为空',
      'keyboard_type 使用 SendInput Unicode；emoji 等代理对已尽量发送，仍不保证所有程序都能接收',
      '剪贴板工具只处理文本（可清空）',
      'OCR 依赖 Windows 已安装的识别语言包；未安装时会返回明确错误',
      'screen_record 默认只写 PNG 帧；encode 成功生成 MP4/GIF 后 videoEncoded 才为 true',
      'mouse_click_background 使用公开的 PostMessage，对部分 UWP/Chromium/游戏窗口可能无效',
      'registry_write / startup_set / service_control 必须提供 confirm=I_CONFIRM_WRITE',
      'HTTP 传输默认关闭；启用后仍拒绝 0.0.0.0，且必须设置令牌',
      'tray_invoke / tray_menu 只接受精确且唯一的名称，不会点击未命名图标；可能短暂打开 Win11 溢出窗口，结束后会关闭',
      'virtual_desktop_list 依赖任务视图向 UI Automation 暴露「桌面 N」节点。本机若未暴露，会返回 listIncomplete 而不是编造清单。相邻切换使用官方 Win+Ctrl+Left/Right'
    ]
  };
}

function buildTools() {
  return [
    {
      name: 'system_info',
      title: '系统信息',
      risk: 'low',
      readOnly: true,
      description: '读取主机名、用户、操作系统、CPU、内存、磁盘、GPU、电池、显示器、时区和运行环境信息。',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      handler: systemInfo
    },
    {
      name: 'console_capabilities',
      title: '能力清单',
      risk: 'low',
      readOnly: true,
      description: '返回本服务器已实现与未实现的能力清单及已知限制，避免对未接入功能的误判。',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      handler: consoleCapabilities
    }
  ];
}

module.exports = buildTools;
