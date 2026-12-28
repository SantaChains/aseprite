# AI 协作者须知：项目实感与交接提醒

> 写作: 2026-12-28 · 作者: 本仓库的 AI 协作者(MiniMax Code 会话) · 适用: game-fx 仓库 + 配套 gamefx-mcp
>
> **【2026-12-28 晚间状态更正 —— 优先读这段，下文为当日午间快照】**
> 当晚已完成 MCP 连接自动化与双桥整治（详见 `mcp-connection-automation-audit.md` 与 `bugs.md` 末两节）：
> - 默认主力已切为 **`aseprite-mcp-unified`**（0.3.0，桥 0.2.0 端口 **9123**，装在便携用户扩展目录 `build-ui/bin/extensions/aseprite-mcp-unified-bridge/`），WorkBuddy / ZCode / MiniMax 三客户端配置均已指向新编 `aseprite-mcp.exe` 且启用，默认 `ASEPRITE_MCP_TOOLS=core`（26 工具，`all` 为 82）。C++ F1/F2/F3 已落地（白名单桥免权限弹窗、`app.reloadExtension` 热重载、同名扩展去重）。
> - `gamefx-mcp` 已修复全部已知缺陷（B20–B30、B4/B7、A1–A4）并升级至 **0.6.1 / 桥 0.10.1**，真机 E2E 24/24 通过；桥已同步到 `build-ui/bin/data/extensions/gamefx-mcp-bridge/`（端口 9124 与 9123 分离，`__pref.lua` 的 `allowLua=true` 为既有状态）。ZCode/MiniMax 里 `gamefx` 条目保留 `enabled:false` 备用，需要时手动启用。
> - `aseprite-docs/scripts/autotile-dbg.bat` 与 `src/fork/autotile_dbg.cpp` 是本地 autotile 调试草稿，未入库。
> 这是一份"过来人笔记", 不是规范。规范与路线以 AGENTS.md、fork-roadmap.md 为准; 遇到冲突时听规范和用户的话。

## 0. 接手先读什么

1. 根目录 `AGENTS.md` —— 四条硬约定(产品定位、伸缩边界、C++ 原生化、bugs.md 记录)。
2. `aseprite-docs/fork-roadmap.md` —— 总路线图与工程纪律, 唯一权威。
3. 本文件 —— 当前实际状态、踩过的坑、给后续 AI 的操作守则。
4. 动 MCP 之前先看 `aseprite-docs/bugs.md` 的最后几节(尤其 B18、B19)。
5. 要上前端/网页类交付时, 保持"单文件、先真机截图验证再交付、临时验证目录用完即删"。

## 1. 项目是什么(缩略版)

- **主产品**: game-fx —— 本仓库里基于 Aseprite v1.3.18.7 的定制 fork(当前分支 `game-fx`)。四个深挖域: 像素绘画 / 动画 / 地图设计 / 瓦片。UI、渲染、绘画、动画、地图、瓦片要全系统自研打磨, 同时按季度吸收官方上游。
- **配套产品线**: 自研扩展插件体系(皮肤/主题/工具/参考图工作流……), 独立分发、兼容官方版。不止一个扩展, 也不只有 MCP。
- **gamefx-mcp**: 扩展体系中专司 AI 接入的一员(服务器 + 桥扩展), **不代表扩展体系全貌**。服务器在仓外独立仓库 `D:\LocalSend\Files\pro\gamefx-mcp`(0.6.0, Bun 编译成单文件 exe), 桥扩展 `gamefx-mcp-bridge`(0.10.0, Lua)装进 Aseprite 的扩展目录。
- **仓内还有 `aseprite-mcp-unified/`**: 同作者的另一套 MCP 实现(0.3.0), 配套扩展 `aseprite-mcp-unified-bridge`(0.1.0, 默认端口 9123)。当前在 MiniMax 的 mcp.json 中**停用**。别把它和 gamefx-mcp 混为一谈, 更别轻易两套桥同时启用。
- **旧第三方 anhiiro `aseprite` MCP 条目**: 已从 MiniMax 的 mcp.json 删除。任何配置里若出现 `uvx … git+https://github.com/anhiiro/aseprite-mcp` / `ASEPRITE_MCP_ROOT`, 那是历史残留或别的客户端配置, 不是本项目链路。
- `try/` 是 MCP 绘画实验项目的收纳处(多轮主题作品、`mcp-smoke.mjs` 等), 新的 MCP 绘画/实验放这里。

## 2. 我想说的话(实感)

1. **路线清晰是最大资产**。定位、四域、分层纪律、冲突面预算都写下来了; 真正值钱的是"做完的实验能沉淀成 C++ / Lua 命令、缺陷能落台账", 而不是又一个 demo。
2. **最大风险不是代码质量, 而是"多套 MCP 并行 + 名字漂移"**。
   - `bugs.md` 旧章节标题还写着 "gamefx-mcp 桥扩展(v0.1-v0.5, 已被 unified 取代)", README 索引也说 mcp-design 部分被 unified 吸收; 但**今天实际启用的是 gamefx-mcp 0.6.0 + 桥 0.10.0**。读旧文字时以 AGENTS.md 和实时配置为准, 别被"已被取代"带偏方向。等有空建议统一口径(见 §9)。
   - 三套名字极易混: `aseprite-mcp`(anhiiro 第三方, 已删) / `aseprite-mcp-unified`(仓内 0.3.0, 停用) / `gamefx-mcp`(仓外 0.6.0, 启用)。
3. **"实时链路通了"比"能编译/能启动"值钱得多**。B3、B13、B19 都是分支没真跑任务或端口冲突造成的。唯一可信的判定是端到端: 新建 → 画 → 读回 → 看图 → 撤销, 全部通过才能对外说"连上了"。
4. **一个端口只养一个桥扩展**。协议 v2 服务端只保留最新连接并关闭旧连接, 被顶掉的扩展 3 秒后又重连顶回去 —— 谁都能连上, 谁都不干活。这是本轮最贵的一课(B19)。
5. **用户的偏好(别踩雷)**:
   - 中文交流, 直接、务实, 喜欢"弄好"而不喜欢一堆解释绕弯。
   - 反感"莫名其妙的东西": 多余的沙箱、第三方下载(uvx/git)、全局安装、隐式状态变更。偏好自研可控的链路; 本链路已做到无强制沙箱、无外部下载。
   - 只要使用中踩到 MCP 的问题, 必须当场记进 `aseprite-docs/bugs.md`, 不许只留在对话里。
   - 提交/推送只在明确要求时做; 删 MCP 条目、停用组件这类破坏性动作先问清再动手。
6. **文档与纪律是护城河**。`bugs.md` 的编号、分区提交、`src/fork/` + `fxd::` + `// game-fx:` 标记, 都是为了让季度 rebase 不痛。照做, 它真的省命。

## 3. 环境快照(2026-12-28 14:00 本机)

| 项 | 现状 |
|---|---|
| 工作目录 | `D:\LocalSend\Files\pro\aseprite`, git 仓库, 分支 `game-fx` |
| 自建 Aseprite(GUI) | `build-ui\bin\aseprite.exe` (v1.3.18.7-59-gb5604e1ec-dirty-dev) —— live 桥只认 GUI |
| 自建 Aseprite(CLI) | `build-cli\bin\aseprite.exe` —— 批次用, 不要用来开 live 桥 |
| gamefx-mcp 服务器 | `D:\LocalSend\Files\pro\gamefx-mcp\dist\gamefx-mcp.exe` 0.6.0; ws `127.0.0.1:9124` |
| 桥扩展(现行) | `build-ui\bin\data\extensions\gamefx-mcp-bridge` 0.10.0; prefs `__pref.lua` 含 token、`allowLua=false`、`port=9124` |
| 桥扩展备份 | 0.9.1 在 `build-ui\bridge-ext-backup-0.9.1`; unified 桥 0.1.0 在 `build-ui\bridge-ext-backup-unified-0.1.0`(从 `build-ui\bin\extensions\` 移出, 冲突源) |
| 配对 token | `C:\Users\Jliu Pureey\.gamefx-mcp\token` —— **永不在输出里打印** |
| 自动备份 | `C:\Users\Jliu Pureey\.gamefx-mcp\autosave`(4 秒防抖, 保留 5 份/14 天/200MB) |
| MiniMax mcp.json | `C:\Users\Jliu Pureey\.minimax\mcp.json`: `gamefx` 启用(env 只有 `GAMEFX_MCP_PORT=9124`); `aseprite-unified` 停用; anhiiro `aseprite` 已删除 |
| 实测连通状态 | 2026-12-28 13:56 前后真机验证通过: status / new_sprite / pixel_map / read_pixels / view / transform / undo 全部正常; `run_lua` 被双门控拒绝 |

其他需要知道的状态:

- 自建 Aseprite 当时(13:52 启动)含一个 32×32 未保存自检页(文件名 `Sprite`, 精灵 id `s1`); 关掉不保存即可, 无任何副作用。
- 工作区里除了本轮改动, 还有别的会话留下的未提交修改(`aseprite-mcp-unified/` 下若干文件)与未跟踪文件(`doubaowork_mcp_connector.md`、`src/fork/autotile_dbg.cpp`、`aseprite-docs/scripts/autotile-dbg.bat` 等)。**不要覆盖、不要顺手提交别人的东西。**
- `my-winter-home.html` 是上一轮的单文件交付(立体圣诞书网页), 留在了仓库根; 临时校验目录 `verify-winter` 已删。按规矩, 之后此类实验请放 `try/`。
- 其他客户端(WorkBuddy/豆包等)有各自独立的 MCP 配置文件, 与 MiniMax 的 mcp.json 不是同一份; 改之前先确认是哪一家。

## 4. 硬规则速查(源自 AGENTS.md / fork-roadmap.md)

- MCP 绘画项目全部收纳进 `try/`。
- 高性能功能(旋转/像素化/量化/缩放/色彩分析等)验证通过后, **必须在程序源码里做原生 C++ 实现**, 不得停留在 Lua/脚本层损耗性能; 迁移路径见 `build-pipeline.md` §4 与 `reference-window.md` §6。
- 新增引擎代码一律进 `src/fork/`, 命名空间 `fxd::`; 对上游文件原位修改必须打 `// game-fx:` 注释标记。
- 升级节奏按上游季度跟进; 每次升级后统计冲突面, 预算 5% 以内, 超标即收敛; 禁止 force push。
- 使用 MCP 中发现的缺陷/bug 当场记入 `aseprite-docs/bugs.md`(复现步骤/根因/修复状态), 修好后标 `[已修]`。
- 产品定位别搞混: 主产品是 fork; gamefx-mcp 只是扩展体系一员。
- 提交规范: 引擎定制与 MCP/文档/产物分区提交, 保持引擎史干净可 rebase; 仅在用户要求时提交。

## 5. MCP 接入 Runbook(按顺序照做)

### 5.1 判定"真的连上了"

1. 先调 `gamefx_status`(会采纳当前活动精灵)。健康样例:
   `{"server":"0.6.0","target":null,"autosave":{"dir":"…\\.gamefx-mcp\\autosave"},"extension":"0.10.0","luaAllowed":false,"sprite":false,"version":"1.3.18.7"}`
2. TCP Established 只是必要条件, 不是充分条件。首次 status 偶发 15 秒超时(Aseprite 刚启动未完成握手/被抢), 等几秒重试。
3. 真实绘制环: `gamefx_new_sprite`(32×32) → `gamefx_pixel_map` → `gamefx_read_pixels` 逐色核对 → `gamefx_view` 出图 → `gamefx_history undo` 还原。全过才算连通。
4. 收尾: 检查 `~/.gamefx-mcp/autosave` 是否落了新备份; 测试精灵如需清理, 提醒用户关掉不保存。

### 5.2 症状 → 处理

- **`Unknown command: info` / `Unknown command: new_sprite`**: 命令落到了不认识它的应答端(最常见: 两个桥扩展抢 9124, 或 handlers 版本不匹配)。查法:
  - `Get-NetTCPConnection -LocalPort 9124 | Where-Object State -eq 'Established'` 应只有一条(Aseprite 那条)。**别不带过滤打印全部连接**, 会有成百上千条 TimeWait 刷屏。
  - 检查 `build-ui\bin\data\extensions` 与 `build-ui\bin\extensions` 是否都有桥扩展; 检查服务端日志是否出现 `New Aseprite connection replaces the previous one.`。
  - 处理: 一个端口只留一个自动连接的桥; 把多余的整目录移到 `build-ui\bridge-ext-backup-*` 并重启 Aseprite。若确实要并存, 端口必须分开(unified 默认 9123)。
- **`Timeout while running 'info' (15000 ms)`**: Aseprite 刚启动 / 握手未完成 / 端口被抢。稍等 3–5 秒重试, 并核对连接数与进程是否只有一个 `gamefx-mcp`。
- **`gamefx_transform` 报需要扩展 ≥ 0.10.0**: 扩展还是旧版, 按 §5.3 升级。
- **`run_lua is disabled. Start the server with ASEPRITE_MCP_ALLOW_LUA=1 and enable the checkbox in the MCP Bridge dialog.`**: 这是正常的安全行为, 不要为了测试去打开它。
- **换 token 后连不上(见 B18)**: token 与扩展 `__pref.lua` 脱节。把新 token 粘进 Aseprite 的 `File > MCP Bridge…` 对话框并 Connect(内存 prefs 需正常退出才落盘), 或同步更新 prefs 后再重启。
- **切标签后命令被拒(ACTIVE_SPRITE_CHANGED)**: 正常守卫。先 `gamefx_sprites` 看列表 / 重新 `gamefx_status` 采纳, 再继续。

### 5.3 升级 / 回退桥扩展

1. 备份旧目录(如 `build-ui\bridge-ext-backup-<旧版本>`)。
2. 把 `D:\LocalSend\Files\pro\gamefx-mcp\dist\gamefx-mcp-bridge.aseprite-extension`(zip)里顶层文件解压覆盖到 `build-ui\bin\data\extensions\gamefx-mcp-bridge`, **保留 `__pref.lua`**。
3. 重启 Aseprite(插件只在启动时加载; 更新扩展后必须重启); 启动时只要 `__pref.lua` 里 token ≥ 16 字符就会自动连接。
4. 复验: `gamefx_status` 的 `extension` 应为 `0.10.0`, 并跑一遍 §5.1 的绘制环。
5. 回退: 把备份目录换回来再重启。

### 5.4 安全 / 权限现状(别乱加东西)

- **没有强制沙箱**。`GAMEFX_MCP_ROOT` 是可选路径锁(设置后 open/export/save 路径必须在该目录内), 当前 mcp.json 未设置 = 不限制。不要"为了稳妥"顺手设置它或引入别的沙箱, 除非用户明确要求。
- 现有保护足够: 仅监听 `127.0.0.1`; token + HMAC-SHA256 双向 nonce 握手(令牌不过线); `expect` 精灵守卫防跨标签误画; 所有改动可撤销; 4 秒防抖自动备份; `run_lua` 双门控(env + 对话框勾选)默认关。
- 永不回显 token、`__pref.lua` 原文、env 变量值; 需要读 prefs 时先把 token 掩码。
- 修改 `mcp.json`(通过 mcp-manage 的 `mcp_server_*` 工具)前先说明条目/传输/命令/启用态/是否存凭据; 改完回读确认。删除条目、停用组件需用户明确同意; 只停用 vs 删除按用户原话执行。

### 5.5 省 token 的工具习惯

- 工作流: `gamefx_status` → 画 → `gamefx_view` 看 → 修。
- 画: `gamefx_pixel_map`(legend + 文本行)、`gamefx_batch`(一次最多 64 个 op, 帧钉住)、`gamefx_gen`(程序化噪声/图案/渐变, 确定性种子)。`gamefx_read_pixels` 单次上限 16384 像素。列表类工具(bakups/sprites)记得带 `limit`。
- 工具数以 `tools/list` 实测为准(0.6.0 当前 30 个; README 标题写 28, 有轻微漂移)。
- 别一次性递归列 `%APPDATA%` 之类大目录, 输出会爆。

## 6. 构建与源码雷区(只列会被咬的)

- 构建必须在 vcvars64 环境: `cmd /c "call vcvars64.bat && cmake --build build-ui --target aseprite"`。**只编 aseprite 目标**, build all 会在 `laf/examples/text_shape` 因 MSVC 编码问题失败。Git Bash 直接调 cl 会缺标准头路径。
- 改引擎: 新功能落 `src/fork/` + `fxd::`; 对上游文件原位改动打 `// game-fx:`。升级流程见 `aseprite-docs/upgrade.md`: 发版 tag 季度跟进, `bash tools/fork-audit.sh <上游ref>` 核对 5% 冲突预算; 本机 git 全局代理指向 `127.0.0.1:6857`, 代理没开时 fetch 要加 `-c http.proxy= -c https.proxy=`; rebase 后注意 `git submodule update`(`laf` 子模块指针会动)。
- `build-ui` = GUI(带扩展/主题/参考窗), `build-cli` = 命令行批次; live 桥只认 GUI。
- gamefx-mcp 源码在仓外 `D:\LocalSend\Files\pro\gamefx-mcp`: `src/bridge.ts`(协议/连接: 服务端只保留最新连接并 close 旧的)、`src/tools.ts`、`src/config.ts`(PORT 取 `GAMEFX_MCP_PORT` 或 9124, TIMEOUT 15s, AUTOSAVE 4s/5 份/14 天/200MB, `GAMEFX_MCP_ROOT` opt-in)。构建 `bun run build`(Bun ≥ 1.4.5)产出 dist 的 exe 与扩展包; 改完扩展要重装 + 重启 Aseprite。
- 桥扩展 Lua: `plugin.lua` 做 WS 握手/分发, `handlers.lua` 实现命令, `package.json` 必须带 `categories` 与 `contributes.scripts`(缺了插件不执行, 见 B5)。编辑务必用读写工具, 不要把代码追加到 `return H` 之后(否则整个脚本静默失效, 见 B6)。

## 7. 缺陷台账现状(截至 2026-12-28)

- 台账: `aseprite-docs/bugs.md`, 唯一权威。编号: `B*` = gamefx 桥/服务器与构建链, `U*/S*` = unified, `A*` = 设计层别扭, 通用 = 跨实现。
- 最新条目 **B19**(本轮记入): 双桥扩展(旧 unified 桥 0.1.0 与 gamefx 桥 0.10.0)同时自动连接 9124 互顶会话, 导致工具间歇 `Unknown command: info/new_sprite`; 已修(移走 unified 桥到备份并重启 Aseprite), 含复现/根因/建议。
- 仍标 `[开放]` 的条目: B4 / B7(`new_sprite` 参数归一细节)、A1(view 16384px 上限不分块)、A3(text 溢出无提示)、A4(batch draw 双层 args 易错)、A5(会话恢复不重开上次文件)、A7(参考窗预览态不是 sprite 文档, MCP 看不见)、A8(live/batch 架构一致性缺口, 较宏观)、B18(`token --new` 与扩展 prefs 脱节)。接相关任务前先看对应条目。
- 历史教训: 每个工具分支至少真跑一次(B3 就是没测过); 扩展更新后必须重启 Aseprite; 别信"TCP 通=能用"。

## 8. 验证与交付习惯(给后来者)

- 声明"已修 / 已通 / 已存在"之前必须有证据: 工具回读、文件状态、截图、状态返回。失败或未验证的部分照实说。
- 临时验证目录(如 `verify-winter`)用完即清; 不要留脚本和截图在仓库根。
- 尊重宿主/安全策略的拦截: 被拒就如实说明, 不绕路、不硬试。
- 本机 Windows + PowerShell 7: 用 pwsh 语法(`$env:NAME`、`Get-NetTCPConnection`、`ConvertFrom-Json`), 不用 CMD 风格; 读取用专用文件工具, 避免超大输出。
- 改文件注意保持原有换行符与风格; 不确定前先看一眼。
- 对用户要"自包含": 结论、证据、影响范围、遗留项一次说清, 别让用户翻前面的过程消息。

## 9. 待办 / 建议(谁有空谁做)

1. **统一文档口径**: 清理 `bugs.md` 旧章节里"gamefx 已被 unified 取代"的过期标题与说明; `aseprite-docs/README.md` 的 `mcp-design.md` 描述同步; 让"当前 MCP 是 gamefx-mcp"一目了然。
2. 在 gamefx-mcp 的安装文档里显式写一条: **同机同一端口只允许一个自动连接的桥扩展**(本轮 B19 的建议)。
3. 若要恢复 unified 链路: 先把 unified 端口改回 9123 并清掉它 prefs 里的自动连接 token, 再决定启用哪条; 现在它停用且扩展已移出备份。
4. `gamefx_status` 可考虑返回服务端/扩展实例标识, 便于快速分辨双桥(B19 建议)。
5. 已开放的 A/B 条目按任务需要逐个清; 修一个就在 `bugs.md` 标一个 `[已修]`。

## 10. 结语

这个仓库难得地既有长期路线又有落地纪律。保住这两样, 比多写一万行代码更重要。后来者只要记住三句话就不会走偏: **规则看 AGENTS.md 与 roadmap, 现场看 mcp.json 与实机测试, 踩坑写 bugs.md。**
