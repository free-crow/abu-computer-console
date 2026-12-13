'use strict';

const { runPs } = require('../powershell');
const { toInt } = require('../util');

const UI_CONFIRM = 'I_CONFIRM_UI';
const SWITCH_CONFIRM = 'I_CONFIRM_SWITCH';

function targetArgs(args) {
  return {
    handle: args.handle === undefined || args.handle === null ? '' : String(args.handle),
    title: args.title ? String(args.title) : '',
    pid: toInt(args.pid, 0, 0)
  };
}

function assertConfirm(value, expected, message) {
  if (String(value || '') !== expected) {
    throw new Error(message);
  }
}

function buildTools() {
  return [
    {
      name: 'window_foreground',
      title: '获取前台窗口',
      risk: 'low',
      readOnly: true,
      description: '返回当前前台窗口的句柄、标题、进程和位置。',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      handler: () => runPs('desktop.ps1', { action: 'foreground' }, { timeoutMs: 30000 })
    },
    {
      name: 'window_show_desktop',
      title: '显示/还原桌面',
      risk: 'medium',
      description: '调用公开的 IShellDispatch.ToggleDesktop，显示或还原桌面。⚠️ 会改变当前窗口的可见状态；本项目自动测试不会调用此项，以免把正在使用的窗口全部最小化。',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      handler: () => runPs('desktop.ps1', { action: 'showDesktop' }, { timeoutMs: 30000 })
    },
    {
      name: 'virtual_desktop_query',
      title: '查询窗口所在虚拟桌面',
      risk: 'low',
      readOnly: true,
      description: '使用公开的 IVirtualDesktopManager 查询窗口是否在当前虚拟桌面，以及其桌面 GUID。不能单独列出全部桌面名称。列出请用 virtual_desktop_list（任务视图 UIA，若本机未暴露桌面节点会诚实返回 listIncomplete）。',
      inputSchema: {
        type: 'object',
        properties: {
          handle: { anyOf: [{ type: 'string' }, { type: 'integer' }], description: '窗口句柄' },
          title: { type: 'string', description: '窗口标题正则' },
          pid: { type: 'integer', description: '按 PID 查找', minimum: 1 }
        },
        additionalProperties: false
      },
      handler: (args) => runPs('desktop.ps1', { action: 'virtualDesktopQuery', ...targetArgs(args) }, { timeoutMs: 30000 })
    },
    {
      name: 'virtual_desktop_move_window',
      title: '将窗口移到指定虚拟桌面',
      risk: 'medium',
      description: '使用公开的 IVirtualDesktopManager.MoveWindowToDesktop，把窗口移到已知 desktopId（通常来自 virtual_desktop_query）。不能切换当前桌面。⚠️ 窗口可能从当前桌面消失。自动测试只做同桌面查询，不会把窗口移走。',
      inputSchema: {
        type: 'object',
        properties: {
          handle: { anyOf: [{ type: 'string' }, { type: 'integer' }], description: '窗口句柄' },
          title: { type: 'string', description: '窗口标题正则' },
          pid: { type: 'integer', description: '按 PID 查找', minimum: 1 },
          desktopId: { type: 'string', description: '目标桌面 GUID' }
        },
        required: ['desktopId'],
        additionalProperties: false
      },
      handler: (args) => runPs('desktop.ps1', { action: 'virtualDesktopMove', ...targetArgs(args), desktopId: String(args.desktopId || '') }, { timeoutMs: 30000 })
    },
    {
      name: 'virtual_desktop_list',
      title: '列出虚拟桌面（任务视图 UIA）',
      risk: 'medium',
      description: '通过官方任务视图（优先 UIA TogglePattern 点击任务视图按钮，回退为 SendInput 的 Win+Tab）尝试读取「桌面 N」节点。若本机任务视图不向 UI Automation 暴露桌面名称，会返回 listIncomplete=true 和原因，不会假装已列出全部桌面。不使用未公开 COM。结束后关闭任务视图并尽量恢复前台窗口。',
      inputSchema: {
        type: 'object',
        properties: {
          handle: { anyOf: [{ type: 'string' }, { type: 'integer' }], description: '可选，用于附带当前 desktopId 的探测窗口' },
          title: { type: 'string', description: '探测窗口标题正则' },
          pid: { type: 'integer', description: '按 PID 查找探测窗口', minimum: 1 }
        },
        additionalProperties: false
      },
      handler: (args) => runPs('virtual-desktop-ui.ps1', { action: 'list', ...targetArgs(args) }, { timeoutMs: 45000 })
    },
    {
      name: 'virtual_desktop_switch',
      title: '切换虚拟桌面',
      risk: 'high',
      destructive: true,
      description: '【危险】切换当前虚拟桌面。必须把 confirm 设为精确字符串 I_CONFIRM_SWITCH。direction=left|right 使用官方快捷键 Win+Ctrl+Left/Right。name 仅在任务视图能列出桌面名称时按精确名称选择。用公开 IVirtualDesktopManager 核对探测窗口是否仍在当前桌面。不使用未公开 COM。⚠️ 会改变用户看到的桌面；自动测试若执行相邻切换，必须再切回原桌面。',
      inputSchema: {
        type: 'object',
        properties: {
          direction: { type: 'string', enum: ['left', 'right', 'previous', 'next'], description: '相邻切换方向' },
          name: { type: 'string', description: '任务视图中的精确桌面名称（列出不完整时会失败）' },
          handle: { anyOf: [{ type: 'string' }, { type: 'integer' }], description: '可选探测窗口' },
          title: { type: 'string', description: '探测窗口标题正则' },
          pid: { type: 'integer', description: '按 PID 查找探测窗口', minimum: 1 },
          confirm: { type: 'string', description: `必须精确等于 ${SWITCH_CONFIRM}` }
        },
        required: ['confirm'],
        additionalProperties: false
      },
      handler: (args) => {
        assertConfirm(args.confirm, SWITCH_CONFIRM, '必须把 confirm 设为精确字符串 I_CONFIRM_SWITCH，否则拒绝切换虚拟桌面。');
        return runPs('virtual-desktop-ui.ps1', {
          action: 'switch',
          ...targetArgs(args),
          direction: args.direction ? String(args.direction) : '',
          name: args.name ? String(args.name) : '',
          confirm: SWITCH_CONFIRM
        }, { timeoutMs: 45000 });
      }
    },
    {
      name: 'tray_list',
      title: '列出已登记的托盘图标（只读）',
      risk: 'low',
      readOnly: true,
      description: '只读列出当前用户 HKCU\\Control Panel\\NotifyIconSettings 中的通知区域登记项（路径、提示、发布者、是否常驻）。这不是实时可点击的托盘按钮。实时按钮请用 tray_uia_list；点击/菜单请用 tray_invoke / tray_menu（必须名称精确匹配且 confirm=I_CONFIRM_UI）。本接口的 clickSupported 仍为 false。不返回图标位图。',
      inputSchema: {
        type: 'object',
        properties: {
          limit: { type: 'integer', description: '最多返回条数，默认 80', minimum: 1, maximum: 300 }
        },
        additionalProperties: false
      },
      handler: (args) => runPs('desktop.ps1', { action: 'trayList', limit: toInt(args.limit, 80, 1, 300) }, { timeoutMs: 30000 })
    },
    {
      name: 'tray_uia_list',
      title: '列出实时托盘按钮（UIA）',
      risk: 'medium',
      description: '用 UI Automation 列出任务栏通知区域以及（如需）Win11 溢出窗口中的按钮。可能短暂打开「显示隐藏的图标」，结束后关闭溢出并恢复前台/光标。未命名图标会标为 role=unnamed 且 clickable=false。',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      handler: () => runPs('tray-uia.ps1', { action: 'list' }, { timeoutMs: 45000 })
    },
    {
      name: 'tray_invoke',
      title: '点击已命名的托盘按钮',
      risk: 'high',
      destructive: true,
      openWorld: true,
      description: '【危险】按精确名称（不区分大小写，必须唯一）点击任务栏或 Win11 溢出窗口中的托盘按钮。必须把 confirm 设为 I_CONFIRM_UI。优先 Invoke/Toggle/Expand；仅当图标已命名且有有效边界时才回退为坐标点击。空名称、未命名图标、多个同名匹配一律拒绝，不会猜测点击。结束后关闭溢出并恢复前台。',
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', description: '托盘按钮的精确名称（通常是提示文本）' },
          confirm: { type: 'string', description: `必须精确等于 ${UI_CONFIRM}` }
        },
        required: ['name', 'confirm'],
        additionalProperties: false
      },
      handler: (args) => {
        assertConfirm(args.confirm, UI_CONFIRM, '必须把 confirm 设为精确字符串 I_CONFIRM_UI，否则拒绝点击托盘图标。');
        const name = String(args.name || '').trim();
        if (!name) throw new Error('必须提供非空的精确名称。不会点击未命名托盘图标。');
        return runPs('tray-uia.ps1', { action: 'invoke', name, confirm: UI_CONFIRM }, { timeoutMs: 45000 });
      }
    },
    {
      name: 'tray_menu',
      title: '打开已命名托盘图标的菜单',
      risk: 'high',
      destructive: true,
      openWorld: true,
      description: '【危险】按精确名称右键打开托盘菜单，可选再按精确菜单项名称选择。必须 confirm=I_CONFIRM_UI。空名称或未命名图标一律拒绝。若未提供 menuItem，只列出菜单项并关闭菜单。结束后关闭溢出/菜单并恢复前台。',
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', description: '托盘按钮的精确名称' },
          menuItem: { type: 'string', description: '可选，要选择的精确菜单项名称' },
          confirm: { type: 'string', description: `必须精确等于 ${UI_CONFIRM}` }
        },
        required: ['name', 'confirm'],
        additionalProperties: false
      },
      handler: (args) => {
        assertConfirm(args.confirm, UI_CONFIRM, '必须把 confirm 设为精确字符串 I_CONFIRM_UI，否则拒绝打开托盘菜单。');
        const name = String(args.name || '').trim();
        if (!name) throw new Error('必须提供非空的精确名称。不会点击未命名托盘图标。');
        return runPs('tray-uia.ps1', {
          action: 'menu',
          name,
          menuItem: args.menuItem ? String(args.menuItem) : '',
          confirm: UI_CONFIRM
        }, { timeoutMs: 45000 });
      }
    }
  ];
}

module.exports = buildTools;
