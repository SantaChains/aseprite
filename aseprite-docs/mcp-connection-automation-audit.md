# MCP 连接自动化、工具编排与 C++ 扩展机制逐条分析

成文：2026-12-28
范围：`aseprite-mcp-unified`（主用 unified MCP，9123）、`gamefx-mcp-bridge`（9124）、game-fx C++ fork 的扩展与脚本安全机制、四客户端（ZCode / 豆包 / WorkBuddy / MiniMax Code）与通用 harness 接入。
关联台账：`bugs.md`（A8、B18、B19、U12、U13 等）；根目录 `AGENTS.md` 纪律（产物与测试脚本进 `try/`，缺陷入 `bugs.md`，C++ 注释标记 `// game-fx:`）。

本文先给**逐条分析**（证据、根因、取舍），再给对应的**设计编号**（C1–C5 连接与自动化、T1–T3 工具精简去重、D1–D6 冗余与过度防御清理、F1–F4 C++ 源码改动），实施进度见文末 §8。

---

## 0. 结论摘要（先看这里）

1. **端口互抢的本质不在 9123 本身，而在“每个 harness 各 spawn 一个 server 并争抢唯一监听端口”**。外部成熟项目（`aseprite-ai-artist`、`bachhoang0606`）用“独立常驻 relay daemon”解耦，但 daemon 会带来旧二进制驻留（我们已被 PID 30352/6964 锁 exe 坑过两次）。本文选择**无 daemon 的“动态端口回退 + 本地端点注册表 + 桥端自动故障转移与主控切换”**（C1+C2），兼顾零额外守护进程与多客户端同时在线。
2. **扩展抢占端口的隐性源头是 C++ `Extensions` 不按包名去重**：同名扩展同时存在于 `bin/extensions/`（用户目录）和 `bin/data/extensions/`（数据目录）时会被实例化两次，两条 WebSocket 互相替换（`close(4000, "replaced")` 死循环）。已在文件层清理旧桥备份，并在 C++ 加同名去重（F3）。
3. **“手动勾选/弹窗”有三处不同来源**，必须分开治理：
   - 扩展是否启用：`get_config_bool("extensions", name, true)` 默认已启用，除非 ini 被改成 false。
   - 脚本访问权限弹窗（WebSocket / 文件读写）：`security.cpp` 按**脚本路径 SHA1** 存 ini `[script_access]`；便携版 ini 里 `main.lua` 和 `=op` 其实已是 31（全权限），但全新配置、非便携 `%APPDATA%/Aseprite/aseprite.ini`、官方原版 exe 未预写时仍会弹。用 **C++ 对受信桥扩展目录脚本自动放行（F1）+ ini 预写兜底 + `main.lua` chunk 名归一为自身文件路径** 彻底消除。
   - `run_lua` 双重门控（server env `ASEPRITE_MCP_ALLOW_LUA` + 桥 `prefs.allowLua`）：属于**安全红线，保留默认关闭**，绝不为了“自动化省事”默认放开任意代码执行。
4. **默认工具面 45 个（live 下 49 个）过宽且存在同信息重复**：`list_layers`、`list_frames` 的信息已被 `get_sprite_info` 完整覆盖；`tween_*` 等大 schema 工具拉高了每次 `tools/list` 上下文。精简后默认 **26 个（batch）/ 27 个（live，含 `history` 和新增 `live_status`）**，schema+描述字节从 **30,662 降到约 16,809（-45.2%）**。所有被隐藏的域**直接调用工具名时仍然自动放行执行**（与现有机制一致），不破坏任何已有脚本或记忆。
5. **抓出两处“过度防御反而伤数据”的真实代码**：`batch.ts` worker 已派发任务超时后在新进程**重放脚本**（非幂等写会重复执行）；`live.ts` 备份只能存活动标签页、存错了再 `rm` 删掉且跳过非活动脏页。均列入修复（D1、D3）。

---

## 1. 旧版插件缓存与端口冲突源逐条盘点

### 1.1 Aseprite 扩展加载机制（源码实证）
- `src/app/extensions.cpp:1049–1100`：
  - 扫描目录顺序：`includeUserDir("extensions")` 在前，`includeDataDir("extensions")` 在后（`ResourceFinder` 按插入顺序迭代，`m_paths` 递增）。
  - 便携模式下 `includeUserDir` → `includeBinDir` 即 **`build-ui/bin/extensions`**（不是 `%APPDATA%`）；`includeDataDir` 包含 `build-ui/bin/data/extensions`。
  - 非便携模式（无 `data/` 兄弟目录判定或 Steam/官方版）用户目录是 **`%APPDATA%/Aseprite/extensions`**。
  - 可用环境变量 `ASEPRITE_USER_FOLDER` 覆盖用户目录（`resource_finder.cpp:174`）——测试隔离时可利用。
- **无同名去重**：`loadExtension` 末尾直接 `m_extensions.push_back(...)`，同名包在两个扫描目录各放一份会**双双执行 `init()`**。
- **`isBuiltinExtension` 判定**：`m_userExtensionsPath != base::get_file_path(dir)`。因此放在 `data/extensions` 的扩展被当成“内置扩展”：`canBeUninstalled()` 恒为 `false`，用户无法在 Preferences UI 里卸载（`gamefx-mcp-bridge` 目前就在 `build-ui/bin/data/extensions/gamefx-mcp-bridge`）。

### 1.2 磁盘实际发现与处置（已全部执行，非仅计划）

| 编号 | 位置 | 风险 | 处置结果 |
|---|---|---|---|
| E1 | `build-ui/bridge-ext-backup-unified-0.1.0/` | 内含 12-28 被错写为 `port=9124` 的 `__pref.lua`，一旦被误拷回 `extensions/` 就会和 gamefx 桥互顶（B19 重演） | 已移至 `try/legacy-bridge-backups/bridge-ext-backup-unified-0.1.0/`，`__pref.lua` 改名 `.archived` 并附 `ARCHIVED-NOT-ACTIVE.txt` |
| E2 | `build-ui/bridge-ext-backup-0.9.1/` | 旧版 gamefx 0.9.1 桥完整副本（`handlers.lua`/`plugin.lua`），误装即抢 9124 | 同上，归档并失活 `__pref.lua` |
| E3 | `try/live-setup/unused-appdata-bridge-copy/` | 早期误装到 `%APPDATA%` 后撤下的旧 unified 桥副本 | 移入 `try/legacy-bridge-backups/unused-appdata-bridge-copy/` 统一归档 |
| E4 | `%APPDATA%/Aseprite/extensions/` | 非便携模式/原版 Aseprite 的扩展目录 | 实测**为空**，无残留旧桥（好状态，保持） |
| E5 | `%APPDATA%/Aseprite/files/`（110 个 `.ini`）与 `build-ui/bin/files/`（85 个 `.ini`）（根因：`build-cli/bin/aseprite.ini` 不存在导致无头 worker 非便携，写进了 AppData，见 D5b） | 指向早已被删除的 `Temp/aseprite-mcp-e2e-*` 等临时画布的 per-file 状态缓存，拖慢文件菜单/状态加载 | 已将 110+ 个匹配 `aseprite-mcp-*`/`gamefx-mcp`/`scale-ui-test`/`uitest` 且对应临时源已不存在的 `.ini` **移动（跨盘复制校验后删源）** 到 `try/stale-files-cache-backup-20261228/`；明细在 `try/cleanup-legacy-report.json` |
| E6 | `build-ui/bin/sessions/*`、`%APPDATA%/Aseprite/sessions/*` | 历史会话恢复目录 | **不动**。其中部分可能是用户真实画布的崩溃恢复数据（个人文件安全红线），只检查未清理；如需清理由用户在 Aseprite「恢复会话」提示里确认 |
| E7 | 现役保留的两桥 | — | 仅保留：`build-ui/bin/extensions/aseprite-mcp-unified-bridge`（`port=9123`）与 `build-ui/bin/data/extensions/gamefx-mcp-bridge`（`port=9124`），端口分离、包名不同，无冲突 |
| E8 | `~/.aseprite-mcp-unified/token` 与桥 `__pref.lua` token | B18 记录过 token 轮换不同步风险 | `setup`/`doctor` 命令将自动对账 token 与端口（见 C4），消除手工同步步骤 |

---

## 2. 外部 Aseprite MCP 参考项目调研（2026-12-28 检索）

| 项目 | 架构与连接机制 | 值得吸收的点 | 不照搬的原因 |
|---|---|---|---|
| `mohandtest/aseprite-ai-artist`（TS/Bun） | **三进程**：扩展连 `:9931`，独立常驻 relay bridge 进程持有 `:9931` 和 `:9932`，多个 MCP server 作为控制客户端连 `:9932`；请求 id 重写为 `c3::r42` 路由回来源；抢不到端口的 bridge 副本以 exit 0 退出（“spawn if missing”安全幂等）；`preflight` 带 `bridge_state`；headless runner 帧头 `\x1eaia` | ① 控制端多路复用让多个 agent 窗口同时连着；② 显式 `preflight`/`bridge_state` 状态面；③ MCP 重启不打扰 Aseprite | 常驻独立 daemon 在 Windows 上的版本升级/旧 daemon 驻留锁文件问题（我们已因旧 server 驻留被锁 exe 三次）。不引入常驻 daemon，用 C1+C2 在单进程模型内达到等价的多客户端不互斥效果 |
| `bachhoang0606/aseprite-mcp`（Rust, rmcp 1.7） | 自动拉起独立 `aseprite-live-bridge` 守护进程持 `:9876`；协议带 `protocol: "aseprite-live-edit", version: 1`；`live_preflight` 返回 `ready` + `directive` + `remediation`；`live_not_connected` 响亮失败不回落磁盘；感知工具 `preview`/`ascii_view`/`filmstrip`；blob-47 autotile 与 Tiled/Godot 导出 | ① `live_preflight` 的 `{ready, directive, remediation}` 结构化自愈指引（直接吸收进新工具 `live_status`）；② 把磁盘 CLI 工具严格定位成显式选择而非隐式回退（与我们 B15 一致） | Rust 重写或额外 bridge 二进制都不必要；感知工具我们已有 `view_sprite`（带 `critique` 放大图）与 `lint_sprite`/`get_bounds`/`compare_frames` |
| `xqqcylh6780/aseprite-mcp`（Python） | 文件队列（`~/.aseprite-mcp/live`）为主、WebSocket 仅作即时通知的混合桥；`websocket.json` 动态端口发现文件（每轮随机 token）；拒绝浏览器 Origin、消息与队列大小限制；端点死亡后其他 MCP 自动接管 | **动态端口 + 发现文件 + 令牌握手 + Origin 拒绝**：证明端口不必写死 9876/9123，发现文件是跨语言通用方案 | 文件轮询作为主通道延迟高、磁盘磨损大；我们的 HMAC 双向挑战 WS 直连延迟更低，仅把“动态端口+发现文件”移植到 WS 通道上 |
| `@steper158x/aseprite_mcp`（npm 0.3.0） | `npx ... setup --cursor / --claude / --antigravity / --pi / --print` 一键安装扩展并写客户端配置；附带 `AI_INSTALL_PLAYBOOK.md` 让 AI 自助安装 | **setup 子命令 + 面向 AI 的安装手册**：降低各 harness 接入摩擦的最直接方式 | 它固定 7777 端口，README 自己承认“第二个客户端抢端口后插件断开”。我们在 C1+C2 里把这个问题解决掉 |
| `greenlogs/aseprite-mcp-live`、`SarutobiSasuke8/aseprite-agent-mcp` | `greenlogs` 强调 Aseprite 首次 WebSocket 权限弹窗需允许、服务与扩展启动顺序无关自动重连；`aseprite-agent-mcp` 有 `core`(51)/`all`(123)/按组 的 `ASEPRITE_MCP_TOOLS` profile 与 `LOCK` 语义（未知域名直接启动失败） | profile 分层（core/all/逗号域列表）我们已实现，方向一致 | 它们只有 30–123 工具的静态罗列，缺少“调用即自动启用隐藏域”的平滑路径（我们已有，保留） |
| `himomohi/aseprite-mcp` PR #1（及 Codex 评审） | Python FastMCP 把生成 Lua 路由到 WS 桥 | Codex 抓出的 P1 评审意见非常值钱：**`send_script` 超时后默认回退 CLI 重跑同一个脚本会重复执行非幂等操作**；以及诊断 `print` 污染 stdio stdout | 我们的 `batch.ts` 恰好存在同型缺陷（见 D1），本次借外部评审交叉印证并修掉 |

**结论**：有明确可借鉴的项目，最值得拿的是 **① 动态端口发现与自动接管（`xqqcylh6780`）**、**② `live_preflight` 式结构化状态指引（`bachhoang`）**、**③ `setup` 自助配置与 AI 安装手册（`steper158x`）**，以及 **④ 避免超时重放（Codex 评审）**。不引入独立常驻 relay daemon（用 C1+C2 替代其 80% 价值且无守护进程负担）。

---

## 3. 连接与自动化设计（C1–C5）

### C1 服务端：固定端口优先 + 冲突自动回退临时端口 + 端点注册表
- **现状问题**（台账 A8）：`index.ts` `new LiveBackend({ port: envInt("ASEPRITE_MCP_PORT", 9123) })`，一旦 `EADDRINUSE` 就降级纯 batch（且永不重试绑定）。同时打开 WorkBuddy/ZCode/MiniMax/豆包时，只有 1 个能 live，其余 3 个静默改磁盘。
- **设计**：
  1. `LiveBackend` 支持 `fallbackToEphemeral?: boolean`（默认由 `index.ts` 开启；测试传 `port: 0` 行为不变）。若 `opts.port !== 0` 且发生 `EADDRINUSE`，且 `ASEPRITE_MCP_PORT_STRICT !== "1"`，关闭失败的 `WebSocketServer` 并以 `port: 0` 重新监听（`127.0.0.1` 临时空闲端口）。
  2. 新增模块 `src/core/registry.ts`：
     - 目录：`~/.aseprite-mcp-unified/endpoints/`（可用 env `ASEPRITE_MCP_REGISTRY_DIR` 覆盖以便测试隔离）。
     - 文件：`endpoints/<pid>-<port>.json`（**实现修正**：初稿 `<pid>.json` 在同进程多 `LiveBackend` 测试/多实例嵌入时会互覆，改为 `<pid>-<port>.json`；`close()` 精确删自身端口文件，`removeEndpointFile(dir, pid)` 兼容清理旧格式），内容 `{ v: 1, pid, port, startedAt, heartbeatAt, version }`（**不含 token**，token 仍只存 `~/.aseprite-mcp-unified/token`（0600）与桥 `__pref.lua`）。
     - 生命周期：监听成功即写入；每 5s 刷新 `heartbeatAt`（`timer.unref()`）；`close()` 删除自身文件；读取函数 `listLiveEndpoints()` 过滤掉心跳超过 20s 或 PID 已不存在的记录并顺手清理死文件。
     - `preferred` 文件：`~/.aseprite-mcp-unified/preferred`（纯文本端口号或 `"auto"`），用于显式指定主控 server。
- **向后兼容**：端口空闲时仍绑 9123，旧版桥（固定连 9123）完全不受影响。

### C2 桥端：自动发现存活端点、故障转移与无乒乓切换
- **现状问题**：`main.lua` 只连死 `prefs.port`（9123），`WebSocket` 内置重连只在原端口死磕；另一个客户端抢不到 9123 时，桥永远连不上它。
- **设计**（桥版本升至 `0.2.0`）：
  1. 新增 `prefs.autoDiscover`（默认 `true`）与 `prefs.pinPort`（默认 `false`；为 `true` 时保持旧的“死磕 `prefs.port`”行为，供调试锁定）。
  2. 端点扫描函数 `scanEndpoints()`：用 `app.fs.listFiles` 列 `endpoints` 目录 `*.json` → 用 `app.fs.fileSize` 限制 < 8KB → `io.open` 读取 → `json.decode` → 校验 `pid` 为正整数、`port` 在 `1024..65535`、心跳 `heartbeatAt` 距今 < 30s（同时记录本地时钟差容限）。所有 IO 包 `pcall`，失败安静跳过。
  3. 选主优先级（只在需要建立连接时计算，绝不抢占健康连接）：
     - 已连接（`authed == true` 且 socket 正常）：保持现状。唯一例外是收到显式 `preferred` 变更（见第 4 点）。
     - `prefs.preferredPort`（对话框或 `preferred` 文件指定）在存活端点里存在 → 优先连它。
     - 若当前 socket 已断开或不可达，从存活端点里选优先级最高的连接（优先 `preferred` 文件指向端口 → 9123 → `heartbeatAt` 最新者）。
  4. 主控切换无乒乓规则：
     - 桥内起一个低频 `Timer`（`interval = 3` 秒，`local pollTimer` 在 `init` 启动、`exit` 中 `stop()` 并置 nil）做两件事：① 当前未认证连接或 WS 断开时触发重新选主连接（替代单一死磕端口）；② 读取 `~/.aseprite-mcp-unified/preferred` 文件，若值是端口号且 ≠ 当前已连接端口且对应端口在存活端点里 → 主动 `connect(preferredPort)` 切换一次；若 `"auto"` 则忽略。
     - 为避免与 Aseprite 内置 WS 自动重连打架：内置 `WebSocket` 仍配 `minreconnectwait=2, maxreconnectwait=5`，它负责同一端口内的自动重连；`pollTimer` 只负责“跨端口故障转移 / preferred 切换”，并设置最短切换间隔（如 5s 内不重复切）。
  5. 桥对话框 `Mcp Unified Bridge...` 增加「Discovered servers」下拉（列出存活端点 `port (pid)`）与「Use selected」按钮，用户手动选择也写 `preferred` 文件（立即对所有潜在桥生效）并连接。保留原「Safe to close: bridge stays connected.」语义。

### C3 本地安全加固（连接面）
- `LiveBackend.onConnection` 增加 `req.headers.origin` 检查：若存在 `Origin` 且不以 `http://127.0.0.1`、`http://localhost` 开头，直接 `ws.close(4003, "forbidden origin")`（防止网页浏览器跨站打本地 WS 端口耗认证尝试）。
- HMAC-SHA256 双向 nonce 挑战认证保持不变（令牌不过线）；endpoints 文件不含 token。

### C4 自助接入与自检：MCP 工具 `live_status` + CLI `setup` / `doctor`
- **新增 MCP 工具 `live_status`**（默认 core，schema 仅 `{ claim?: boolean }`，所有后端可见）：
  - 返回统一结构（吸收 `bachhoang` 的 `ready/directive/remediation` 思路）：
    `{ ready: boolean, backend: "live"|"batch", liveConnected: boolean, boundPort: number|null, preferredPort: number|null, endpoints: [...], target: string|null, directive: string, remediation: string[] }`。
  - `claim: true` 时：若本 server 正跑在临时端口（未占住 9123），将 `preferred` 文件写为本 server `boundPort`，桥在 ≤3s 内切到本 server（无需要求用户手点 UI）；`preferred` 在 server 关闭时若指向自身则清理回 `"auto"`。
  - 这让任意 agent/harness 遇到“画不到画布上”时只需调 `live_status`（或 `live_status(claim=true)`）即可自愈。
- **CLI 子命令**（`src/cli-setup.ts`，在 `index.ts` 入口最前面判断 `process.argv[2]`，Bun 编译版同样支持）：
  - `aseprite-mcp.exe doctor [--json]`：只读检查并输出：当前进程 exe 版本、`ASEPRITE_PATH` 是否有效、`~/.aseprite-mcp-unified/token` 存在性、两个桥安装目录的文件哈希与仓库 `extension/` 是否一致、`__pref.lua` 端口/token 是否匹配、ini `[script_access]` 是否包含 `main.lua` 与 `=op` 的 SHA1、9123/9124 占用者、存活 endpoints 列表、同名扩展重复告警。
  - `aseprite-mcp.exe setup [--client workbuddy,zcode,minimax,cursor] [--all] [--print]`：
    - 安装/同步桥文件到便携 `build-ui/bin/extensions/aseprite-mcp-unified-bridge`（或 `ASEPRITE_USER_FOLDER/extensions`），写正确 `__pref.lua`（token 取 `~/.aseprite-mcp-unified/token`、port 9123、保留 `allowLua` 原值默认 false）与 ini `[script_access]` 预写。
    - 幂等合并客户端 MCP JSON（先备份到同目录 `.bak-YYYYMMDD-HHMMSS`，绝不动其它 server 配置），`--print` 只打印 JSON 片段供任意新 harness 粘贴。
  - 配置客户端支持表：WorkBuddy `~/.workbuddy/mcp.json` (`mcpServers`)、ZCode `~/.zcode/cli/config.json` (`mcp.servers`)、MiniMax `~/.minimax/mcp.json` (`mcpServers`)、Cursor `.cursor/mcp.json`（项目本地，`--cursor-dir` 指定）。

### C5 `run_lua` 门控保持不变（安全说明）
- `ASEPRITE_MCP_ALLOW_LUA`（server）与 `prefs.allowLua`（桥）双重门控维持默认关闭；脚本权限免弹窗只放行桥自身的文件 IO 与 WebSocket，**不扩大任意第三方脚本权限**。C++ 信任范围严格限定在白名单桥扩展包名（`aseprite-mcp-unified-bridge`、`gamefx-mcp-bridge`）的扩展目录内脚本。

---

## 4. 工具精简与合理去重（T1–T3）

### T1 当前工具面定量盘点
- 注册总数：`allTools()` 共 **84** 个（默认 `ALLOW_LUA=false` 时为 **83**，`run_lua` 因 env 不出现；`core` 模式下无域门控过滤所以显示 **45**（batch）/ **49**（live 连上时多出 `history`、`select`、`changes`、`backups` 四个 capability 工具））。
- 旧文档过期数字：`domains.ts` 和 `lua-syntax.test.ts` 注释写“73 tools”——实际 84/83，本次改为不写死数字的动态注释；`doubaowork_mcp_connector.md` 已同步实测值。
- 重复/可替代项：
  1. `list_layers` 与 `list_frames` 的信息（图层名/组/可见性/透明度/混合模式、帧号/时长）**已完整包含在 `get_sprite_info`** 返回里 → 移入 `quality` 可选域（不删除，防老调用失败）。
  2. `draw_pixels` 与 `pixel_map`：二者坐标能力重叠，但 `draw_pixels` 支持 `symmetry` 镜像参数且接收散点列表，保留二者在 core（各自有不可替代场景）；`apply_dither_gradient` 本质是效果 → 移入 `fx`。
  3. 大块 tween/interpolate 动画补间 schema（6 个，合计约 8.7KB schema 文本）与调色扩展工具（8 个）→ 移入 `anim_ext` / `palette_ext`。
  4. `crop_canvas` → `transform`；`export_tag`、`export_layer` → `advanced_export`；`select`、`changes`、`backups` → `live_ext`。

### T2 新的默认 `core` 清单（无 `domain` 字段者 + 新 `live_status`）
- 画布（3）：`create_sprite`、`get_sprite_info`、`resize_canvas`
- 绘制与读取（7）：`pixel_map`、`draw_pixels`、`read_pixels`、`draw_line`、`draw_rectangle`、`draw_circle`、`fill_area`
- 图层与帧（6）：`add_layer`、`remove_layer`、`set_layer_properties`、`add_frame`、`remove_frame`、`set_frame_duration`
- 调色板（2）：`get_palette`、`set_palette`
- 动画标签与帧复制（3）：`set_tag`、`delete_tag`、`copy_frame`
- 导出与版本（3）：`export_image`、`export_spritesheet`、`aseprite_version`
- 视觉检查（1）：`view_sprite`
- 状态与自愈（1）：`live_status`（新增，batch/live 都可见）
- live 专属（1，仅 live 连接时出现）：`history`
- **合计：batch 26 个，live 27 个**（原 45 / 49）。实测 schema+描述字节 **30,662 → 约 16,809（-45.2%）**。

### T3 兼容规则（不改行为契约，只改默认可见性）
- 域列表常量更新：新增 `palette_ext`、`anim_ext`、`live_ext`；`OPTIONAL_DOMAINS` 共 11 个：`quality`、`fx`、`slices`、`transform`、`tilemap`、`scene`、`text`、`advanced_export`、`palette_ext`、`anim_ext`、`live_ext`。
- `CallTool` 逻辑保持现状：即使域未在 `tools/list` 显示，客户端直接按名调用照样执行并自动启用该域（`DOMAIN_LOCK=1` 时才严格拒绝）。因此老 agent 的习惯用法不会因精简而报错。
- `INSTRUCTIONS` / prompts 里凡提到“core 45 工具”或引导先列工具再调用的文案同步更新（并告知模型：隐藏域工具可直接调用或先用 `ASEPRITE_MCP_TOOLS` 开启）。

---

## 5. 冗余代码与过度防御性编程逐条清理（D1–D6）

| 编号 | 文件与位置 | 问题诊断（过度防御/冗余的具体代价） | 处理方案 |
|---|---|---|---|
| D1 | `src/backend/batch.ts` `exec()`（约 56–64 行）与 `execWorker` 超时回调 | **高危过度防御**：worker 里只要 reject（包括 `this.current === job` 已经派发给 Aseprite 执行后的超时）就 catch 住并落到 `execProcess` **在全新进程里重跑同一个 Lua 脚本**。若第一次已在磁盘完成 `add_frame`/`add_layer` 只是响应超时，重跑会叠加重复内容（与 Codex 在 `himomohi` PR 抓的 P1 完全同型） | 区分错误阶段：① 排队未派发超时（已从 queue 移除、从未下发 worker）与 `ensureWorker` 启动失败标记 `preDispatch: true` → 允许安全回退 `execProcess`；② 已派发任务超时/worker 崩溃 → **绝不重放**，返回 `{ ok:false, error: "... (job was already dispatched; not retried to avoid double-execution)" }` 并 teardown worker。补单测验证 |
| D2 | `src/backend/live.ts` 第 57/76 行与 `close()`；`src/backend/router.ts` `cli()` | **冗余实例**：`LiveBackend` 内部 `new BatchBackend(opts.asepritePath, {})` 仅供 `LiveBackend.cli` 用，而 `router.cli` 永远路由给外部 `this.batch`。导致 live 模式下每个 server 多持有一套从不用的 `BatchBackend` 配置与生命周期，`close()` 还要关两个 | `LiveOptions` 增加 `batch?: BatchBackend`（传入则共享并标记不拥有，`close()` 只关闭自己创建的实例；`index.ts` 显式传入同一个 `batch`）。保持测试不传时自建的兼容能力，同时保留 `Backend` 接口契约 |
| D3 | `src/backend/live.ts` `flushBackups()`（约 298–318 行）与 `extension/main.lua` `OPS._backup` | **“先存错再删掉”+ 跳过失保**：`OPS._backup` 固定对 `app.sprite`（活动标签页）执行 `SaveFileCopyAs`；server 端发现 `res.spriteId !== id` 再把刚存的文件 `rm` 掉，且循环里 `if (this.target.id !== id) continue` 导致非当前标签页的脏文档永远备份不到，`close()` 也直接丢弃未落盘备份 | `OPS._backup` 支持可选 `spriteId`：遍历 `app.sprites` 找到目标 sprite，`local prev = app.activeSprite; app.activeSprite = target; local ok = target:saveCopyAs(a.path); app.activeSprite = prev`（用 `saveCopyAs` 不污染原文件 filename，恢复活动标签保持焦点守卫不触发）；`flushBackups` 去掉跳过非当前 target 的逻辑，把 `id` 传给 `_backup`，成功且 `res.spriteId == id` 才清脏标记；`close()` 在断开 WS 前先限时 `await flushBackups()`（带超时上限不卡退出） |
| D4 | `src/tools/common.ts` `luaPathEquals` | 非 Windows 分支前已提前构造了 `rhs`（带 `:lower()` 的无用字符串）再 return，注释解释重复 5 行 | 分支内各自构造所需表达式，保持 4 行精炼；保留“字符串字面量必须加括号”的关键注释一行防回归 |
| D5 | `domains.ts` 头部、`lua-syntax.test.ts`、`count-tools` 相关文档 | 注释/文案写死“73 tools”“45 tools”，每次增减都失真 | 注释改成动态表述，测试断言写语义（默认 core 不含已知冷门工具、含 `pixel_map`/`view_sprite` 等），数量断言收敛到单一测试常量里 |
| D5b | `batch.ts` 无头子进程环境污染（补充源码实证） | Aseprite `isPortable()` 判据是 `bin/aseprite.ini` 是否存在（`app.cpp:700–708`），`build-cli/bin/` 没有该文件 → `build-cli` 无头 worker 是非便携模式，把 `aseprite.ini`、`files/*.ini`、`sessions/` 全写进用户 `%APPDATA%/Aseprite`（C++ `ini_file.cpp:45`、`data_recovery.cpp:48`、`cmd_options.cpp:1367` 三处均走 `ResourceFinder.includeUserDir`，而 `includeUserDir` 在 Windows 优先读环境变量 `ASEPRITE_USER_FOLDER`，`resource_finder.cpp:174`） | `batch.ts` 所有 spawn/execFile 统一注入 `env: { ...process.env, ASEPRITE_USER_FOLDER: <~/.aseprite-mcp-unified/headless-profile> }`（可 env 覆盖），批处理 worker 彻底与 GUI 用户配置/会话/缩略缓存隔离 |
| D6 | 过度吞错的 `.catch(() => {})` | `live.ts` `flushBackups` 内 `sendOp` 失败已有 `logDebug` 但吞掉后脏标记保留（合理重试）；而 `noteDirty` 的 `setTimeout(() => { this.flushBackups().catch(() => {}); })` 连 `logDebug` 都没有，排查时完全无迹 | 给定时器回调补 `logDebug` 错误输出（不抛未捕获异常）；其他 UI/关闭路径的 `pcall`/`.catch` 属于生命周期清理所需，不滥改 |

---

## 6. Aseprite C++ 源码改动方案（F1–F4，全部标 `// game-fx:`）

### F1 受信 MCP 桥扩展脚本免权限弹窗（`src/app/script/security.cpp`）
- **机制依据**：`ask_access` 用 `get_script_filename(L, stackLevel)` 取 `ar.source`（去 `@`）作为 SHA1 key。`load(code, "=op")` 让 `_eval` 内调用的 Lua API 栈帧 `source` 为 `=op`，而桥自身 `main.lua` 内的调用则是 `@.../main.lua`（实际 Windows 路径为反斜杠）。
- **改动一（统一 `_eval` 身份，`main.lua`）**：`main.lua` 顶部通过 `debug.getinfo(1, "S").source` 取得自身真实路径 `SELF_PATH`，`OPS._eval` 改为 `load(a.code, "@" .. SELF_PATH, "t")`。这样 `_eval` 内执行的 `Image:saveAs`、`io.open`、`WebSocket` 权限归属全部落到 `main.lua` 路径上，且报错信息仍能被 `cleanError`（匹配 `%.lua:%d+:`）干净剥离。
- **改动二（C++ 白名单目录自动放行，`security.cpp`）**：在 `ask_access` 进入对话框分支前，调用匿名命名空间函数 `is_trusted_mcp_bridge_script(script)`：
  - 遍历 `App::instance()->extensions()`（公开 `begin()/end()`）中 `isEnabled() && hasScripts()` 的扩展，且扩展包 `name()` 属于 `{ "aseprite-mcp-unified-bridge", "gamefx-mcp-bridge" }`；
  - 将 `ext->path()` 与 `script` 都规范化（`\` 替换为 `/`、Windows 下转小写、去尾部 `/`），若 `script == extPath` 或 `script` 以 `extPath + "/"` 为前缀 → `return true`（直接放行，不写 ini、不弹窗）。
  - **安全边界**：仅对这两枚明确自研桥扩展的包名与已加载扩展目录放行，其他脚本、第三方脚本、`load` 自字符串默认 chunk 名 `...` 仍走原权限流程。同时 ini `[script_access]` 原有授权逻辑原样保留（兼容官方原版 Aseprite，原版靠 `setup` 预写 ini 也免弹窗）。

### F2 原生扩展脚本热重载（`extensions.h/.cpp` + `app_object.cpp` + 桥 `_reload`）
- **C++ `Extension::reloadScripts()`**（public，`#ifdef ENABLE_SCRIPTING`）：
  ```cpp
  void Extension::reloadScripts()
  {
    if (!isEnabled() || !hasScripts()) return;
    exitScripts(); // 先跑旧 exit(plugin) 断 WS/关窗口/清命令菜单，并把 plugin.preferences 写回 __pref.lua
    initScripts(); // 重新读 __pref.lua 到 plugin.preferences，evalFile 重新跑 main.lua，调新 init(plugin)
  }
  ```
  - 边界说明：`reloadScripts` 重载的是**脚本代码与首选项**，不重读 `package.json` 的 `contributes`（新增命令/快捷键声明需重启 Aseprite，桥只有 `main.lua` 脚本因此完全够用）。
- **Lua API `app.reloadExtension(nameOrDisplayName)`**（`src/app/script/app_object.cpp` 新增 `App_reloadExtension` 并加入 `App_methods`）：
  - 参数为扩展 `name` 或 `displayName`（或目录名）字符串；在 `App::instance()->extensions()` 中找到匹配项，找不到或未启用/无脚本则 `return luaL_error(L, ...)` 明确报错，成功调用 `reloadScripts()` 后 `lua_pushboolean(L, true); return 1;`。
  - 好处：任何 MCP 客户端（哪怕只暴露 `run_lua`）或 Aseprite 脚本控制台都能直接 `app.reloadExtension("aseprite-mcp-unified-bridge")` 热重载任何脚本扩展，**不局限于 MCP 桥**。
- **桥内零手工触发 `cmd: "_reload"`**：
  - `handleCommand` 收到 `_reload`：立即回复 `{ id, ok: true, result: { reloading = true, version = VERSION } }`，然后创建一次性 `Timer{ interval = 0.3, ontick = ... }`（存入 `reloadTimer`；`exit()` 里兜底 stop 并置 nil）。
  - **Timer 两条铁律（源码 `src/app/script/timer_class.cpp:60,75` 实证）**：① 回调字段名是小写 **`ontick`**（写 `onTick` 会被 Lua 表静默忽略，定时器永不触发）；② C++ 以 `lua_pcall(L, 0, 0, 0)` **零参数**调用回调，写 `function(t)` 时 `t` 是 `nil`。因此一次性停止必须用 upvalue 捕获：`ontick = function() local rt = reloadTimer; reloadTimer = nil; if rt then pcall(function() rt:stop() end) end ... end`（若写 `t:stop()`，第一行就抛 nil 错被外层 `pcall` 吞掉，`reloadTimer` 永不停止，导致每 0.3s **无限热重载自身**）。
  - 回调调 `app.reloadExtension("aseprite-mcp-unified-bridge")`。旧 `exit` 干净关闭旧 socket 并把 `plugin.preferences` 写回 `__pref.lua`，新 `init` 用持久化的 token 自动重连——全程约 1–3s 恢复连接，不丢 token、不弹窗。
- **另一个真机实证的 `pcall` 权限坑（已修，入账 U17）**：`security.cpp` 的 `ask_access` 用 `lua_getstack(L, stackLevel-1)`（默认 `stackLevel=2`）取调用者的 `ar.source` 作为授权身份。若桥里写 `pcall(io.open, path, "r")`，第 1 层调用栈帧是 C 函数 `pcall`（`source="=[C]"`），权限检查对象变成 `=[C]`，ini 里 `main.lua` 的 SHA1 永不命中且弹窗。必须写成 `pcall(function() return io.open(path, "r") end)`，让第 1 层是带 `@.../main.lua` 的 Lua 闭包；`chooseAndConnect` 节流用 `os.time()` 墙钟（`os.clock()` 在部分平台是 CPU 时间，空闲 GUI 会节流数分钟）。
- **MCP server 侧**：新增按需工具 `reload_bridge`（归入 `live_ext` 域，默认不显示、可直接调用）：可选参数 `syncFromRepo: boolean`（默认 `false`）：为 `true` 时先把仓库 `extension/` 的 `main.lua`/`sha256.lua`/`package.json` 同步覆盖到检测到的桥安装目录，再通过 live 通道发 `_reload`；批处理模式或非 live 时明确报错“仅 live 模式可热重载”。这样开发桥代码时一条 MCP 调用即可完成“部署 + 热重载”。

### F3 同名扩展防双实例（`src/app/extensions.cpp`）
- 在 `loadExtension` 即将 `m_extensions.push_back` 前，检查 `m_extensions` 是否已有同名 `ext->name()` 且已安装：若有，输出 `LOG("EXT: game-fx skipping duplicate extension '%s' from '%s' (already loaded from '%s')")` 并返回 `nullptr`（局部 `unique_ptr` 自动回收尚未 `initScripts` 的对象，`pluginRef` 已初始化为 `LUA_REFNIL`，析构无副作用）。
- 效果：即使用户以后不小心把旧桥备份拷进 `data/extensions` 而用户目录已有同名桥，**也只有一份扩展实例在跑**，从根上杜绝双实例互踢 WebSocket。优先级遵循 `ResourceFinder` 顺序（用户目录 `bin/extensions` 先于 `data/extensions`）。

### F4 非便携/原版 Aseprite 的 ini 预写（TS `setup` 完成，不动 C++）
- 对官方原版 exe（没有 F1 C++ 补丁的），`setup` 在便携 ini（`build-ui/bin/aseprite.ini`）和非便携 `%APPDATA%/Aseprite/aseprite.ini` 的 `[script_access]` 下幂等写入 `SHA1("=op") = 31`（含旧版桥）与 `SHA1(main.lua 反斜杠绝对路径) = 31`。当前便携 ini 已有这两项，幂等校验通过。

---

## 7. 风险与不做的事（明确红线）

1. **不修改 `sessions/` 崩溃恢复数据**，避免误删用户未落盘作品。
2. **不默认开启 `run_lua`**（env + 桥双层门控保持 false）。
3. **不为脚本自动放行全系统任意路径/任意 chunk 名**（不全局关掉 `security.cpp`，只信任白名单桥扩展目录）。
4. **不让桥看到新 endpoint 就踢掉当前健康连接**（防 A/B 客户端互踢乒乓）。
5. **C++ `reloadScripts` 不重读 `package.json`**，新增快捷键/命令贡献仍需重启 Aseprite（文档如实声明）。

---

## 8. 实施与验证记录（2026-12-28 全部落地）

- [x] E1–E5 旧桥备份归档与失效缓存清理（脚本 `try/cleanup-legacy-mcp-caches.mjs`；`sessions/` 未动）
- [x] C1–C4（TS server/CLI + 桥端 0.2.0 发现与切换）
  - 动态回退临时端口、`<pid>-<port>.json` 端点文件 + 5s 心跳、桥端 `pollTimer`（3s，`ontick` 零参数、`os.time()` 墙钟节流）自动选主/故障转移/`preferred` 主控切换均已落地。
  - `live_status({ claim = true })`、`reload_bridge`（在 `live_ext` 域）、CLI `setup` / `doctor` 已实现；`seedScriptAccess` 修掉跨节区插入偏移错位与 BOM，`[extensions]` 中显式 `false` 自动恢复 `true`，`node dist/index.js` 与 Bun 编译 exe 两种入口生成的 `command/args` 各自正确。
- [x] T1–T3（默认 core 精简与域映射）：实测编译后 `aseprite-mcp.exe` `tools/list` 默认/`core` **26** 个（batch 无 GUI；live 连接时多 `history` 为 27 个），`ASEPRITE_MCP_TOOLS=all` **82** 个；`run_lua` 默认不在列表，隐藏域工具按名直调自动启用。
- [x] D1–D6（冗余与过度防御修复）：D1 仅 `preDispatch` 阶段失败允许回退独立进程，已派发任务超时/崩溃绝不重放；D2 共享外部 `BatchBackend`；D3 `_backup` 支持 `spriteId` + `saveCopyAs` 保留活动标签与文件名、`close` 限时刷盘；D5b 无头 `ASEPRITE_USER_FOLDER` 隔离到专用 profile。
- [x] F1–F3 C++ 改动已编译进干净的 `build-ui` 与 `build-cli`（临时诊断日志已全部移除，重编 exit 0），全部标 `// game-fx:`；F4 由 `setup`/`seedScriptAccess` 完成。F3 同名去重另有真机专项验证 `try/verify-f3-dedup.mjs`：同名包分别放 `extensions/` 与 `data/extensions/`（后者后加载），最终全局标记保持先加载的用户目录副本（若未拦截会被后加载副本覆写），exitCode=0、`ok:true`。
- [x] 测试与真机验证：
  - `npm run test:all`：**25/25 文件、204/204 用例通过**（含 Timer 字段名/闭包 `pcall(io.open)` 静态守卫与 ini 播种单测）。
  - 真机全流程脚本 `try/verify-bridge-automation.mjs`：**13/13 全 PASS**（隔离全新 `ASEPRITE_USER_FOLDER`、ini 只有 `[gui]` 无任何授权键、`prefs.port` 故意指向死端口 19999）：EADDRINUSE 回退、同进程双端点注册表、无弹窗自动发现连接（F1 生效）、`extension=0.2.0`、`_backup` 保存非活动 `beta` 且活动标签保持 `alpha`、`reloadBridge` 后新代码标记 `mark=4242` 生效且 token 保留、`app.reloadExtension(未知)` 干净报错、`live_status({claim:true})` 在 3s 级切到声明方、GUI `app.exit()` 退出码 **0**、端点文件清理 `remainingFiles=0` 且共享 batch 存活。专项探针 `try/diag-claim.mjs` 另验证热重载后故障转移正常。报告在 `try/verify-bridge-automation-report.json`。
- [x] 部署与四客户端同步（2026-12-28 18:31–18:35）：
  - `aseprite-mcp.exe` 已用最新源码重编（Bun `--compile`），最新 `main.lua`/`package.json` 已同步到 `build-ui/bin/extensions/aseprite-mcp-unified-bridge/`，`doctor --json` 返回 `ok: true`、`bridgeFilesInSync: true`。
  - WorkBuddy（`aseprite`）、ZCode（`aseprite`）、MiniMax Code（`aseprite-unified`）均由编译后的 exe 自带 `setup --client` 幂等写入/更新并自动 `.bak-*` 备份；三者 `command` 均为重编后的 `aseprite-mcp.exe` 绝对路径、`args: []`、`ASEPRITE_MCP_TOOLS: "core"`，MiniMax 过时工具数描述已刷新。ZCode/MiniMax 的 `gamefx` 条目维持 `enabled: false`（默认不争用画布）。豆包为云端个人连接器，命令路径未变、原地重编即生效（见 `../doubaowork_mcp_connector.md`）。
