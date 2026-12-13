# 阿布的电脑控制台（2.1.0）

**Windows 本机 MCP · 78 个工具 · Node.js 18+ · MIT 许可证**

让支持本机 MCP 的 AI 客户端操作 Windows：读取屏幕、控制窗口、操作文件、OCR 和录屏。不需要安装 npm 依赖。

**[下载 v2.1.0 源码 ZIP][zip]** ｜ [按客户端配置](#3-mcp-客户端配置) ｜ [验证连接](#验证连接) ｜ [完整工具清单](#4-工具清单共-78-个)

> **安全提示：** 这个工具能读取本机内容、修改文件和运行命令。只接入你信任的客户端，保留操作审批。不需要开启公网端口；HTTP 默认关闭。

## 快速开始

1. 安装 [Node.js](https://nodejs.org/) 18 或更新版本。在 PowerShell 运行 `node --version` 确认安装成功。
2. [下载 ZIP][zip] 并解压到固定目录，例如 `C:\Tools\abu-computer-console`。确认该目录里有 `server.js`（不要只复制这一个文件）。
3. 选下面对应的客户端配置。客户端会自行启动 MCP，不用开着 PowerShell，也不用执行 `npm install`。

[zip]: https://github.com/free-crow/abu-computer-console/releases/download/v2.1.0/abu-computer-console-v2.1.0.zip


一个运行在 Windows 本机的 **MCP（Model Context Protocol）stdio 服务器**。可选的 HTTP 传输默认关闭，仅用于本机回环或已确认的私网，并要求 Bearer 令牌，**不会开放未认证公网**。

- 版本：**2.1.0**，共 **78** 个工具（由 `getTools()` 核对）
- 零 npm 依赖，只用 Node.js 内置模块 + Windows 自带的 PowerShell 5.1 / .NET
- 所有日志只写 stderr（可选写日志文件），**绝不污染 stdout 的 JSON-RPC 通道**
- 不自动提权、不绕过 UAC
- 录屏默认保存 PNG 帧序列；若项目内存在 `vendor/ffmpeg` 或环境变量 `ABU_FFMPEG`，可编码真正的 MP4/GIF。只有文件校验通过后，才把 `videoEncoded` 设为 true
- 托盘：`tray_list` 仍只读登记项（`clickSupported=false`）。`tray_uia_list` 用 UIA 列出任务栏与 Win11 溢出中的实时按钮；`tray_invoke` / `tray_menu` 只对精确且唯一的已命名图标操作，必须 `confirm=I_CONFIRM_UI`，**不会点击未命名图标**
- 虚拟桌面：公开 `IVirtualDesktopManager` 仍用于查询/移窗。`virtual_desktop_list` 通过官方任务视图尝试列出名称，若 UIA 未暴露节点则 `listIncomplete=true`，不编造清单。`virtual_desktop_switch` 用官方 `Win+Ctrl+Left/Right` 做相邻切换（必须 `confirm=I_CONFIRM_SWITCH`）；按名称选择仅在任务视图暴露节点时可用。不使用未公开 COM


---

## 1. 环境要求

| 项目 | 要求 |
| --- | --- |
| 操作系统 | Windows 10 / 11（本机已在 Windows 11 25H2 核实） |
| Node.js | 要求 18+；发布包在 Node.js 24 上完成连接冒烟测试 |
| PowerShell | Windows 自带的 5.1（自动调用，无需配置） |
| 可选：OCR | 需要已安装的 Windows OCR 语言包（如 `zh-Hans-CN`）；没有则 `ocr_image` 返回明确错误 |
| 可选：ffmpeg | 项目内 `vendor/ffmpeg/ffmpeg.exe` 或 `ABU_FFMPEG`；用于 MP4/GIF。不安装全局驱动，也不把 PNG 帧假装成视频 |
| 依赖安装 | **不需要** 执行 `npm install` |

---

## 2. 启动方式

### 2.1 手动验证

```bat
node .\server.js
```

启动后进程会等待 stdin，这是正常现象。按 `Ctrl+C` 退出。更直观的方式是运行自带测试（见第 8 节）。

### 2.2 环境变量（均可选）

| 变量 | 说明 | 默认 |
| --- | --- | --- |
| `ABU_LOG` | 设为 `0` 关闭 stderr 日志 | 开启 |
| `ABU_LOG_FILE` | 追加写入日志文件的路径 | 不写文件 |
| `ABU_SCREENSHOT_DIR` | 截图默认保存目录 | 项目下 `screenshots` |
| `ABU_RECORD_DIR` | 录屏帧序列默认父目录 | 项目下 `recordings` |
| `ABU_FFMPEG` / `ABU_FFMPEG_DIR` | 指定 ffmpeg 可执行文件或目录 | 项目 `vendor/ffmpeg` |
| `ABU_NODE` | 测试运行器使用的 Node 路径 | 当前 `node` |
| `ABU_HTTP_ENABLE` | 设为 `1` 才启用 HTTP 传输 | 关闭 |
| `ABU_HTTP_BIND` | HTTP 绑定地址。默认 `127.0.0.1`。拒绝 `0.0.0.0`；`100.x` 还需确认词 | `127.0.0.1` |
| `ABU_HTTP_PORT` | HTTP 端口 | `8787` |
| `ABU_HTTP_TOKEN` | Bearer 令牌，长度不少于 16。启用 HTTP 时必填，不会写入日志 | 无 |
| `ABU_HTTP_CONFIRM` | 绑定 Tailscale 等 `100.64-127.x` 地址时必须为 `I_CONFIRM_PRIVATE_HTTP` | 无 |

---

## 3. MCP 客户端配置

### Codex（推荐先测试）

在 PowerShell 进入包含 `server.js` 的目录，再注册：

```powershell
cd 'C:\Tools\abu-computer-console'
codex mcp add abu_console -- node (Resolve-Path -LiteralPath '.\server.js').Path
codex mcp get abu_console
```

如果解压到了其他地方，先改第一行。已注册过的用户不用重复添加；用 `codex mcp get abu_console` 核对路径。服务器标识请用 `abu_console`，项目名仍然叫「阿布的电脑控制台」。

### Cursor、Claude、Gemini CLI、TRAE

将下方 `abu_console` 条目合并到客户端已有的 `mcpServers` 对象里，**不要覆盖其他 MCP**：

| 客户端 | 配置位置 |
| --- | --- |
| Cursor | 用户目录下的 `.cursor/mcp.json` |
| Claude Desktop | Windows 的 `%APPDATA%\Claude\claude_desktop_config.json` |
| Gemini CLI | 用户目录下的 `.gemini/settings.json` |
| TRAE / TRAE SOLO | 设置 → MCP → 原始配置（JSON） |

```json
{
  "mcpServers": {
    "abu_console": {
      "command": "node",
      "args": ["C:\\Tools\\abu-computer-console\\server.js"]
    }
  }
}
```

### VS Code（Copilot）

在命令面板运行 **MCP: Open User Configuration**，在 `mcp.json` 的 `servers` 下合并这个条目：

```json
{
  "servers": {
    "abu_console": {
      "type": "stdio",
      "command": "node",
      "args": ["C:\\Tools\\abu-computer-console\\server.js"]
    }
  }
}
```

两份 JSON 中的路径都是示例，换成你自己的 `server.js` 绝对路径。JSON 里的反斜杠写两次（`\\`）。如果客户端提示找不到 `node`，在 PowerShell 用 `(Get-Command node).Source` 查到完整路径，再填进 `command`。

### 验证连接

保存后开一个新会话；旧会话没刷新时，退出并重新打开客户端。打开客户端 MCP 工具列表，看 `abu_console` 是否已连接。也可以在会话里输入：

> 请用 abu_console 的 console_capabilities 检查连接，只做只读查询。

发布验证：Windows 上通过协议握手、识别到 **78 个工具**，并成功调用了 `console_capabilities`；没有逐个执行所有工具或验证所有客户端。普通网页 AI 不会读取这些本机配置；Muse、豆包网页和 ChatGPT 的 Dot 不能直接启动此 stdio 服务。

支持的协议版本：`2025-06-18`、`2025-03-26`、`2024-11-05`（默认协商 `2024-11-05`）。
实现方法：`initialize`、`notifications/initialized`、`ping`、`tools/list`、`tools/call`，以及空的 `resources/list`、`prompts/list`。

可选 HTTP：`POST /mcp` 与 `GET /health`，必须带 `Authorization: Bearer`。默认不启动。

---

## 4. 工具清单（共 78 个）

**文件（14）**  
`fs_list` `fs_read` `fs_write` `fs_append` `fs_mkdir` `fs_copy` `fs_move` `fs_delete` `fs_search` `fs_grep` `fs_info` `fs_tree` `fs_open` `fs_reveal`

**进程与命令（7）**  
`proc_list` `proc_start` `proc_kill` `shell_run` `shell_start` `shell_check` `shell_cancel`

**系统信息（2）**  
`system_info` `console_capabilities`

**窗口与桌面（14）**  
`window_list` `window_focus` `window_state` `window_move` `window_foreground` `window_show_desktop` `virtual_desktop_query` `virtual_desktop_move_window` `virtual_desktop_list` `virtual_desktop_switch` `tray_list` `tray_uia_list` `tray_invoke` `tray_menu`

**剪贴板（3）**  
`clipboard_get` `clipboard_set` `clipboard_clear`

**截图与视觉（8）**  
`screenshot_full` `screenshot_window` `screenshot_region` `pixel_color` `screenshot_compare` `snapshot_window` `ocr_image` `screen_record`

**鼠标（7）**  
`mouse_position` `mouse_move` `mouse_click` `mouse_click_background` `mouse_drag` `mouse_scroll` `mouse_hover`

**键盘（3）**  
`keyboard_type` `keyboard_key` `keyboard_hotkey`

**UI Automation（6）**  
`uia_tree` `uia_find` `uia_click` `uia_set_value` `uia_focus` `uia_wait`

**注册表与启动项（4）**  
`registry_read` `startup_list` `registry_write` `startup_set`

**服务、任务、网络与其它（10）**  
`env_list` `env_get` `net_ping` `net_check_port` `service_list` `service_control` `scheduled_task_list` `notify_send` `event_log_read` `sound_beep`

写入类工具（`registry_write`、`startup_set`、`service_control`）必须把 `confirm` 设为 `I_CONFIRM_WRITE`；`tray_invoke` / `tray_menu` 必须 `I_CONFIRM_UI`；`virtual_desktop_switch` 必须 `I_CONFIRM_SWITCH`，否则会被拒绝。

---

## 5. 已实现、受限与未实现（摘要）

已实现的能力详见各工具描述和 `console_capabilities`。以下事项保持诚实：

| 项目 | 状态 |
| --- | --- |
| MP4/GIF 录屏 | 有项目内 ffmpeg 时实现；没有则只保留 PNG 帧，`videoEncoded=false` |
| 托盘点击/菜单 | **有限实现**。`tray_list` 仍只读登记项；实时按钮用 `tray_uia_list`；点击/菜单只接受精确已命名图标，需 `I_CONFIRM_UI` |
| 虚拟桌面列出/切换 | **有限实现**。列出依赖任务视图 UIA，未暴露则 `listIncomplete`；相邻切换用官方快捷键，需 `I_CONFIRM_SWITCH` |
| 锁定屏幕自动测试 | 不自动测，以免把无人值守的会话锁死 |
| 显示桌面 | 工具已提供，但不自动测（会打断当前桌面） |
| Cookie / 密码库 / 明文账号存储 | **明确不实现** |
| 未认证公网端口或隧道 | **明确不实现** |
| 自动提权 / 绕过 UAC | **明确不实现** |
| 接入本助手 / 云电脑部署 | **尚未完成**（缺认证或未指定目标） |
| 旧 MCP 迁移 | **尚未执行**（需客户端实际连上并完成覆盖验证） |

---

## 7. 安全约定

- 键鼠和界面测试只针对专用沙盒窗口 `ABU-MCP-UIA-SANDBOX-c7d938db`
- 剪贴板测试会在内存中保存原文并恢复，结果里不打印剪贴板内容
- 截图与 OCR 只针对本任务的测试图像/窗口
- 不会抓取浏览器 Cookie，不会解密或保存明文密码
- HTTP 默认关闭；启用后拒绝绑定全部网卡，并要求令牌

---

## 8. 测试（仅在可操作的 Windows 测试环境运行）

```bat
npm test
```

测试报告写入 `test-sandbox/test-report.json`。交互测试只操作沙盒窗口。服务控制、注册表写入不会携带确认词。不自动测试锁定屏幕、显示桌面，也不会把窗口移出当前虚拟桌面。缺少 OCR 语言包或尚未就绪 ffmpeg 时，对应项会标明跳过，而不是把失败假装成通过。
