# LDtk 真机 / MCP 生态 / 宏线实机测试与「重复上一个操作」分析

日期：2027-01-01 · 分支：`game-fx` · 环境：Windows，LDtk 1.5.3，Godot 4.8，Aseprite `v1.3.18.7-133-gb20b17203-dirty-dev`

---

## 一、结论先给

| # | 问题 | 结论 |
|---|---|---|
| 1 | LDtk 能否真机操作？ | **能**。本机 `C:\Users\Jliu Pureey\AppData\Local\Programs\ldtk\LDtk.exe`（1.5.3）可直接用命令行 `LDtk.exe <project.ldtk>` 打开工程并加载图集/规则/IntGrid。但当前环境有 `ELECTRON_RUN_AS_NODE=1`，启动必须 `env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS`，否则 Electron 降级成 Node 立即退出。 |
| 2 | `fxd.autotile_ldtk` 导出是否被 LDtk 接受？ | **已真机闭环**。LDtk 打开、重存后 `validate_project` 0 错；修复 `autoLayerTiles[].d` 为 `[ruleUid, coordId]` 后，Ctrl+S 重存 5 块自动瓦片全部保留（仅输出顺序按规则倒序）。此前归零根因与修复见 `bugs.md` 与本文 §2.4。 |
| 3 | LDtk MCP 要不要配？ | **已配**。`gazure/ldtk-mcp`（Rust，38 工具）编译、安装到 `~/.cargo/bin/ldtk-mcp.exe`、写入 `~/.workbuddy/mcp.json`；对导出工程 `validate_project` 通过。另两个：GLDtk 是 LDtk 分支+FastAPI 的生成式关卡工具（非 MCP），`generate2dmap` 在 GitHub 无公开仓库，属不可核验项。 |
| 4 | 宏线 MCP 能不能用？ | **能，batch 与 live GUI 两条链路都跑通了**。关键顺序：先起 stdio MCP 服务器（监听 9123），再起 Aseprite GUI，桥在 `init()` 自动连接一次；反过来 GUI 先开会错过握手。live 模式 `run_lua` 在真实 GUI 内完成录制→参数化→写 Scripts 目录。 |
| 5 | 要不要做「像 Word 重复上一个操作」？ | **做 T1（`fxd.repeat.last` + 原生 `RepeatLastCommand`），不做 T2（F9 调整面板）**。T1 直接复用已落地的结构化历史环，~100 行 C++ 即可覆盖「微调上一个命令」；T2 的 GUI 参数面板成本高、收益窄。 |

---

## 二、LDtk 1.5.3 真机导入验证

### 2.1 启动姿势（本机专属坑）

`ELECTRON_RUN_AS_NODE=1` 存在于当前 shell 环境，任何 Electron 应用都会被降级成 Node 解释器：

```bash
# 错误：直接启动 → 806ms 退出，或把 .ldtk 当 JS 报 SyntaxError
"C:/Users/Jliu Pureey/AppData/Local/Programs/ldtk/LDtk.exe" project.ldtk

# 正确：清掉降级变量
cd "C:/Users/Jliu Pureey/AppData/Local/Programs/ldtk"
env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS ./LDtk.exe "D:/.../project.ldtk"
```

LDtk 支持命令行直接打开 `.ldtk`；日志在 `%APPDATA%/LDtk/logs/ldtk.log`，是排查加载错误的首选（比看崩溃弹窗快）。

### 2.2 夹具与对照

- 导出产物：`try/ldtk-out/project.ldtk` + `rules.json`（来自 `try/smoke-autotile-ldtk.lua`）
- 补齐图集：`try/gen-ldtk-atlas.lua` 生成 64×32（4×2 个 16×16）`try/ldtk-out/art/tiles.png`，与 `tilesetDefs[0]` 声明一致
- 原文件备份：`try/ldtk-out/project-before-ldtk.ldtk`
- 语义对比脚本：`try/compare_ldtk.py`；官方样本结构分析：`try/inspect_ldtk_sample.py`

### 2.3 实测结果（LDtk 1.5.3 打开 → Ctrl+S 重存 → 语义 diff）

| 项 | 我们导出 | LDtk 重存后 | 判定 |
|---|---|---|---|
| `__header__` / `jsonVersion` | `1.5.3` | `1.5.3`，`appBuildId=473703` | 接受（仅升级 buildId） |
| `defs.layers[0]` | IntGrid + `autoRuleGroups` + `tilesetDefUid=1` | 原样保留 | 接受 |
| `intGridValues` | Grass(1) / Dirt(2) | 原样保留 | 接受 |
| `tilesets[0]` | `relPath=art/tiles.png` | 补 `cachedPixelData`（8 块平均色/不透明位） | 图集加载成功 |
| 规则 1 `pattern` | `[-1000001,-1000001,0,-1000001,1,0,0,0,0]` size=3 | 原样保留 | 接受 |
| 规则 2 `pattern` | `[0,0,0,0,2,0,0,0,0]` size=3 | **归一化为 `[2]`，size=1** | 语义等价（0=忽略），LDtk 自动收缩冗余通配 |
| `levels[0].layerInstances[0].intGridCsv` | `[1,1,0,0,1,1,0,0,0,0,2,2,0,0,2,2]` | 原样保留 | IntGrid 数据加载正确（Shift+R 可看到 2×2 Grass + 2×2 Dirt） |
| `autoLayerTiles` | 5 块（1×t0 + 4×t3），`d=[ruleUid, coordId]` | **5 块全部保留**（仅顺序按规则倒序） | **已闭环** |

### 2.4 根因（已坐实并修复）

不再依赖 GUI 点击猜测，直接从 `C:\Users\Jliu Pureey\AppData\Local\Programs\ldtk\resources\app.asar` 提取 `assets/js/renderer.js`（`try/extract_asar.py` → `try/ldtk-renderer.js`，Haxe 4.3.3 生成、11.9 MB 未压缩）：

- `data_inst_LayerInstance.fromJson`（renderer.js:49712-49740）：`var ruleId = at.d[0]; var coordId = at.d[1];` 把 `autoLayerTiles` 逐条装入 `li.autoTilesCache.h[ruleUid][coordId]`。
- 保存路径（renderer.js:50655-50693）：只按 `defs.layers[].autoRuleGroups[].rules[].uid` 遍历 `autoTilesCache` 输出 `autoLayerTiles`，并写回 `d : [r.uid, allTiles_key]`。
- 我们此前导出 `"d": [coordId]`（单元素），5 块瓦片被挂在 ruleId=0/10/11/14/15 下，而真实规则 uid 是 1/2；LDtk 加载时不重算自动层，Ctrl+S 按真实 uid 取 cache 全空 → `[]`。

**修复**（`src/fork/fx_op.h` / `fx_op.cpp`）：`autotileApply` 增加可选 `outRuleIndex` 记录每格命中规则索引，`autotileToLdtk` 建 `ruleToConv` 映射后发出 `"d": [conv[ci].uid, x + y*levelW]`。`try/smoke-autotile-ldtk.lua` 断言更新为 `d: [1,0]` / `d: [2,10]`；LDtk 1.5.3 真机打开修复后工程并 Ctrl+S，5 块瓦片逐块保留，`fx-op-tests` 全过。

**对照确认无误的项**：规则组/规则 UID 冲突非根因；pattern 编码 `0=忽略`、`+v=要求值 v`、`-v=禁止值 v`、`-1000001=要求空`（`Const.AUTO_LAYER_ANYTHING=1000001`，renderer.js:39021-39061）与我们的映射一致；图集 `cachedPixelData` 与 IntGrid 均正确。规则 2 的 3×3 全通配被归一化为 1×1 `[2]` 属 LDtk 的等价收缩。

---

## 三、LDtk MCP 生态核查与配置

### 3.1 三个对象的真实性与定位

| 项目 | 仓库 | 真实性 | 技术栈 | 与本项目关系 |
|---|---|---|---|---|
| **ldtk-mcp** | `github.com/gazure/ldtk-mcp` | ✅ 真实，7 stars，39 commits | Rust / rmcp 1.7 / stdio MCP | **直接可配**。38 个工具，读写 `.ldtk` JSON，不驱动 GUI；有 `validate_project`、`preview_changes`、`undo/redo`、`render_level`、`set_intgrid` |
| **GLDtk** | `github.com/bekiryan/GLDtk` | ✅ 真实，468 文件，含论文 PDF | Python FastAPI(:8765) + LDtk 1.5.3 Haxe/Electron 分支 | **不是 MCP**。文本→可通关平台跳跃关卡；LLM 出 `LevelSpec`，确定性地形雕刻 + 运动学物理 oracle + Tarjan SCC 防死锁；Windows 有 x64 NSIS 安装包（`GLDtk-1.5.3-x64.exe`，未签名），主要用于验证「神经符号关卡生成」思路 |
| **generate2dmap** | — | ❌ GitHub 搜索 0 结果 | 未知 | 不可核验，属对话里被转述的泛化概念，不克隆、不配置 |

补充发现：`helloworldiesc/ldtk-mcp-lite`（MIT、Node 零依赖、只读 7 工具：open_project / get_level / find_entities / render_level / render_world / render_tileset / validate）已克隆 `try/ldtk-mcp-lite` 核查。它**不含规则引擎**，README 所指「按 LDtk 官方规则引擎逐瓦片校验的移植」属于付费闭源 full edition（`strelizas.itch.io/ldtk-mcp`），无法克隆或复用。因此本项目的 `autoLayerTiles` 排查改为直接从 LDtk 1.5.3 `app.asar` 提取官方 `renderer.js`（§2.4），比第三方移植更权威。

### 3.2 已完成的安装与配置

```bash
# 源码克隆到 try/（不入库）
git clone --depth 1 https://github.com/gazure/ldtk-mcp.git try/ldtk-mcp
cd try/ldtk-mcp && cargo build --release
cp target/release/ldtk-mcp.exe "C:/Users/Jliu Pureey/.cargo/bin/ldtk-mcp.exe"
```

`~/.workbuddy/mcp.json` 新增：

```json
"ldtk": {
  "type": "stdio",
  "command": "C:\\Users\\Jliu Pureey\\.cargo\\bin\\ldtk-mcp.exe",
  "disabled": false
}
```

**激活方式**：按 MCP 配置规范，新服务器不会自动生效——需要在连接器管理页右上角的自定义连接器入口对 `ldtk` 点「Trust」才能启用。

端到端验证（`try/ldtk-mcp-probe.mjs`）：

- `tools/list` = **38 个工具**
- `open_project` 打开我们的导出工程 OK
- `describe_defs` 正确读出 AutoLayer / Grass / Dirt / Tiles
- `validate_project` → `OK: no structural issues found. Schema (v1.5.3): no warnings.`

这给 `fxd.autotile_ldtk` 提供了独立第三方校验源（与 `try/validate_ldtk_schema.py` 互补）。

---

## 四、宏线实际使用测试（MCP 驱动）

### 4.1 关键顺序：服务器先起，GUI 后起

`build-ui/bin/extensions/aseprite-mcp-unified-bridge/main.lua` 的 `init()` 只在启动时自动连接一次（`chooseAndConnect(true)`），3 秒 `pollTimer` 只做端口故障切换、不会无条件重连。因此：

1. 先起 stdio MCP 服务器 `node aseprite-mcp-unified/dist/index.js`（`ASEPRITE_MCP_ALLOW_LUA=1`），它绑定 `127.0.0.1:9123`；
2. 再起 `build-ui/bin/aseprite.exe`，桥自动握手；
3. `live_status` 返回 `ready: true, backend: "live", liveConnected: true, extensionVersion: "0.2.1"`。

反序（GUI 先开）会停在 `backend: "batch"`、`liveConnected: false`，虽然桥进程在 `SYN_SENT` 重试，但不会自动附着。

> 便携版 `doctor` 必须带 `ASEPRITE_PATH=D:/.../build-ui/bin/aseprite.exe`，否则去查 `%APPDATA%/Aseprite` 误报 `bridgeFilesInSync: false`；带上后 `ok: true`（桥文件同步、token 匹配、脚本权限已开）。

### 4.2 两条链路的实测结果

| 链路 | 脚本 | 结果 |
|---|---|---|
| Batch（headless） | `try/mcp-live-macro.mjs` | `run_lua` 成功；`fxd.macro.start` → `Fill{}` → `SpriteSize{width=48,height=24}` → `stop()`；`saveToScripts` 写到 `C:\Users\Jliu Pureey\.aseprite-mcp-unified\headless-profile\scripts\mcp_live_macro_probe.lua` |
| **Live GUI** | `try/mcp-live-macro2.mjs` | `liveConnected: true`；同一套宏 API 在真实 GUI 内执行，精灵变 48×24，脚本写到 `D:\LocalSend\Files\pro\aseprite\build-ui\bin\scripts\mcp_live_macro_probe-2.lua`（便携版 Scripts 目录，与 File > Scripts 一致） |

生成的脚本包含三段，全部按预期工作：

```lua
-- restore state captured when recording started
do
  local spr = app.activeSprite
  if spr then
    app.fgColor = Color{ index = 4, a = 255 }   -- GUI: Indexed；batch: RGB
    if #spr.layers >= 1 then app.activeLayer = spr.layers[1] end
    if #spr.frames >= 1 then app.activeFrame = spr.frames[1] end
    spr.selection = Selection()
  end
end

-- parameters recorded with this macro (edit values, re-run)
local P = { height = 24, scaleX = 3, scaleY = 1.5, width = 48 }

app.command.Fill{}
app.command.SpriteSize{ height = P.height, scaleX = P.scaleX, scaleY = P.scaleY, ui = false, width = P.width }
```

注意：`SpriteSize` 的 `scaleX/scaleY` 被自动补进 `P` 表——这是 `NewParams` 的同一次命令多参数展开，属预期行为（缩放算法联动）。

**效果评价**：宏线的录制→状态归一化→参数化→写 Scripts 目录整条链路，在 headless 和真实 GUI 两侧都成立；GUI 侧 `Color{ index = 4 }` 也验证了前景色快照对 Indexed 模式的分支正确。唯一未自动验证的是 GUI 对话框回写的实际点击体验（headless 与 `run_lua` 均走 `ui=false` 编程路径，无法替代人手点一次 Sprite Size 对话框）。

---

## 五、「微调命令 / 重复上一个操作」分析与决策

用户问题拆解：微调一个命令时，不要被迫录一段完整宏；希望像 Word `Ctrl+Y`（Repeat Last Action）那样重复上一次操作，但要保留一定灵活性。

### 5.1 参照系：Word 与 Blender 的差别

| 模型 | 行为 | 优点 | 缺陷 |
|---|---|---|---|
| Word「重复上一个操作」(F4/Ctrl+Y) | 以完全相同参数再执行一次 | 零成本、肌肉记忆 | 盲重复；改一个数值必须重新打开原对话框 |
| Blender「Adjust Last Operation」(F9) | 弹出上次操作的参数面板，改完重跑 | 微调体验最佳，参数即改即见 | 需要参数元数据 + 面板 UI + 预览，维护成本高 |
| **本项目现状（T0）** | `fxd.macro.history(1)` → `fromHistory(1)` → `generateLua{parameterize=true}` → 改 `P.<id>` | **今天就能用**，已有结构化参数和 64 条常驻历史 | 要写/改 Lua 脚本，不是一键动作 |

### 5.2 分级方案与决策

**T0（已落地，零成本）**：不改代码。常驻 history 环 + 参数化已经覆盖「事后微调」——只要愿意跑一段脚本。

**T1（已落地，提交见下）**：新增「重复上一个命令，可带覆盖参数」。

- 原生命令 `RepeatLastCommand`（`src/fork/cmd_repeat_last.cpp`），Edit > Repeat Last Command + 快捷键 `Ctrl+Shift+Y`（避开 Aseprite 的 Ctrl+Y=Redo）；`isListed=true`，支持 `app.command.RepeatLastCommand{width=48}` 覆盖参数。
- Lua API：`fxd.again.last([overrides]) -> true | false, error`、`fxd.again.lastN(n[, overrides])`、`fxd.again.info() -> commandId|nil`、`fxd.again.clear()`。**`repeat` 是 Lua 保留字**，不能写 `fxd.repeat.last`，故命名空间定为 `again`。
- 实现复用 `MacroRecorder::history()` 的 `Step`（NewParams 用结构化 `params`，legacy/manual 用 `parseParamsLua` 解析 `paramsLua`），按 id 查 `Commands::instance()->byId()`，合并覆盖表后以 `Params::set` 走 `ParamBase::fromString` → `Context::executeCommand`（与 `app.command.X{...}` 等价的程序化路径，NewParams 自动补 `ui = false`）。
- 行为约定：
  - **不做状态归一化**：微调是在当前文档/当前选区/当前前景色上原地重跑，restore 块会破坏这个意图；
  - `ui = true` 的交互步骤（未回写参数的旧对话框命令）不盲重放，返回 `false, "... requires interactive dialog input"`；
  - 默认每次重复产生一个独立 undo 步（与 Aseprite 撤销栈一致）；不做 Blender 式「替换上一步 undo」；
  - **重复动作本身不入 history 环**（`onCommandExecuted` 过滤 `RepeatLastCommand`、`CommandPalette` 与瞬态手势 `Cancel`，`2027-01-02` 补入 `Cancel`），避免连按快捷键重放 `RepeatLastCommand` 自身造成自指递归或按一次 Esc 就让重复目标退化成取消；被重复的命令仍正常入环（每重复一次 history 追加 1 条相同命令的条目），所以连按即再次重复同一真实命令。

**T2（暂不做，成本 M–L）**：Blender F9 式「调整上次操作」面板。需要给每个 NewParams 命令生成参数元数据（id/类型/范围/标签）并维护一个可编辑浮窗，还要处理 legacy 命令无参数元数据的降级。当前 Aseprite 每次命令的原生对话框本来就承担了「调参」职责，T2 的边际收益低，等 T1 用一段时间再评估。

**决策：做 T1，不做 T2。** 理由：T1 复用已建成的结构化历史骨架，几乎无新架构；它把「微调」从脚本层提到一键层，直接命中高频场景；T2 的 GUI 维护面与收益不成比例。

### 5.3 风险与边界

1. **历史来源**：history 环记录所有成功执行的命令（含脚本/API 调用），`fxd.again.last` 可能重放一条由别的脚本发起的隐蔽命令。已提供 `fxd.again.info()` 核对 commandId 与 `fxd.again.clear()` 清空。
2. **文档切换**：历史是进程级的，不含文档绑定。跨文档后按重复可能把命令打到另一个精灵上——这是 Word 也有的语义，靠 undo 兜底；可选加 `docId` 校验。
3. **`ui = true` 交互步骤**：不能静默失败，已显式返回 `false, error`；目前 6 个 NewParams 对话框已回写，剩余 legacy 对话框仍属此类。
4. **录制互斥**：`RepeatLastCommand` 本身不入 history、不入录制步骤（避免自指递归）；被重复执行的那条命令正常入环与入步骤。

---

## 六、下一步清单

1. ✅【已完成】`autoLayerTiles` 归零根因：提取 LDtk renderer.js 确证 `d=[ruleUid, coordId]`，修 `autotileToLdtk` 并真机 Ctrl+S 闭环。
2. ✅【已完成】实现 T1 `RepeatLastCommand` + `fxd.again.last/lastN/info/clear`，`try/smoke-repeat-last.lua` 22 断言全过（覆盖参数合并、独立 undo 步、不归一化状态、ui=true 降级、连按重复、不自指入环）。
3. 【S】GUI 真人验证一次 Sprite Size 对话框录制，确认回写参数精确无 `ui=true` 降级。
4. ✅【已评估，不需要】`helloworldiesc/ldtk-mcp-lite` 开源版只读、无规则引擎；含规则引擎移植的 full edition 为付费闭源。已从 LDtk 1.5.3 `app.asar` 提取官方 `renderer.js`，权威性与可核验性更高，无需引入第三方。
