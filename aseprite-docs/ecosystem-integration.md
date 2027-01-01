# 工具生态与自动化（工作流篇）

2027-01-01。回应「Blender / LDtk / Pixel Composer 之类怎么搭、以及 Adobe 式宏/录制/批处理」。  
定位：fork 不自建孤岛，但也**不跟所有工具做双向深绑**——按数据流向选 3 条主线，其余只在文件层互操作。

## 一、结论先行

| 工具                          | 关系                         | 判断                                                                                                       |
| --------------------------- | -------------------------- | -------------------------------------------------------------------------------------------------------- |
| **Godot 4.8**               | 核心搭档（导出目标 + 真机验收）          | 已闭环：`fxd.autotile_godot`（terrain + 碰撞多边形 + 自定义数据层）、`fxd.godot_sprites`（SpriteFrames kernel 化）均真机验证通过（§二） |
| **LDtk 1.5.3**              | 高价值搭档，语义同构                 | `fxd.autotile_ldtk` 已导出 `AutoRuleDef` JSON 与完整 `.ldtk` 骨架，通过官方 JSON_SCHEMA 校验 + LDtk 1.5.3 真机重存闭环（§三）     |
| **Blender 5.3.1**           | 单向管线（3D→2D 资产生成），不写插件      | 无头渲染 → 像素化/量化 → 导入 Aseprite 帧。加"外部编辑器"往返。脚本级，不做 addon                                                    |
| **Pixel Composer**          | 邻居，不深绑                     | 节点图是它的护城河（拒绝清单已定）。只在文件层（PNG 序列/图集）互操作                                                                    |
| **Resprite / Pixel Studio** | 观察对象                       | 学 UX/规则模型，不做互操作                                                                                          |
| **Spine**                   | 拒绝（见 design-roadmap P4 结论） | 不动                                                                                                       |
| **Unity/Unreal**            | 低优先                        | 通用 sprite sheet JSON 已有，不急                                                                               |

自动化：**从「重复上一个命令」到「录制→Lua 脚本」，再到「对一批文件跑同一动作」**，分三层做。核心判断是：  
**宏的序列化格式就是 Lua（`app.command.XXX{...}`）**——录制产出的是可读可改的脚本，能直接进 Scripts 菜单、CLI 批处理、MCP/AI 通道。

## 二、Godot 真机验证（2027-01-01，4.8.stable.steam）

夹具与复现步骤见 `aseprite-docs/scripts/godot-terrain-verify/README.md`（真 aseprite 生成 `.tres` → Godot `--import` → `verify.gd` → `probe.gd`）。  
实测结论：

1. `fxd.autotile_godot` 产出的 `.tres` 能被 Godot 4.8 正常 `load()` 成 `TileSet`：  
   |  |  |  
   | --- | --- |  
   `terrain_sets=1`、`terrains=2`、名字 `Grass|Dirt`、颜色、`mode=0`、2 个瓦片及全部 peering bit 读回一致。
2. `TileMapLayer.set_cells_terrain_connect()` 真能选中我们的瓦片：四格 blob 的中心格落到 atlas `(0,0)`。
3. **关键语义已探明**：`-1` / 省略的 peering bit 在匹配器里是**通配**（邻居被画上也不阻挡），  
   不是"必须为空"。所以 kernel 的 `pattern 0 -> 省略 bit` 映射成立；`-1 -> bit=-1` 与显式 0 也都不阻挡匹配  
   （`probe.gd`：合成全 -1 与全 0 两个瓦片，无论 atlas 顺序，都选中全 -1 的那个）。
4. **2027-01-01 补齐**：`fxd.autotile_godot` 新增 `collision` / `oneWay` / `oneWayMargin` / `collisionLayer` / `collisionMask` / `customData` 选项，  
   生成 `physics_layer_0`（满格四边形碰撞多边形）与 `custom_data_layer_N` + 每瓦片 `custom_data_N`；  
   真机 `verify.gd` 读回物理层数量、碰撞多边形点数与自定义数据值全部一致。
5. `fxd.godot_sprites` 把 TS `buildGodotTres` 下沉 C++ kernel，与 TS 输出逐字节一致（`try/compare-godot-frames.mjs` 比对通过），  
   生成 `art/sprites.tres` 由 Godot 4.8 真机 `load()` 成功。

后续（未做）：

- 导出对话框串成一条命令（aseprite 内一键出 `.tres` + 图集）。

## 三、LDtk（次高价值）

字段对照（`AutoTileRule` ↔ LDtk 1.5.3 `AutoRuleDef`，schema 见 `ref/ldtk/docs/JSON_SCHEMA.json`）：

| fxd::AutoTileRule                       | LDtk AutoRuleDef                        |
| --------------------------------------- | --------------------------------------- |
| `pw` / `ph`                             | `size`（正方形）/ pattern 长度                 |
| `pattern[]`（0 通配, -1 空, n 地形 n-1）       | `pattern[]`（LDtk 用同语义整数）                |
| `chance`                                | `chance`                                |
| `checker`                               | `checker`                               |
| `modX`/`modY`/`modOffsetX`/`modOffsetY` | `xModulo`/`yModulo`/`xOffset`/`yOffset` |
| `outValue`                              | `tileRectsIds`（图集瓦片 id 集合）              |
| `matchValue`                            | 规则所在 IntGrid 值 / 图层约束                   |

**已落地（2027-01-01）**：`fxd.autotile_ldtk(rules, opts)` 在 C++ kernel 实现（`autotileToLdtk`），  
输出 `AutoRuleDef` JSON 数组，并可选 `project=true` 输出完整 `.ldtk` 1.5.3 工程骨架  
（`defs.layers[].autoRuleGroups` / `autoLayerRules` / `tilesetDefs` / `levels[].layerInstances`）。

- `pattern` 映射：`0`（通配/忽略）→ LDtk `0`、`-1`（要求空）→ `-1000001`（`-AUTO_LAYER_ANYTHING`）、`n>0` → `n`；  
  `outValue` → `tileRectsIds` 行主序图集索引（`outValue - 1`）；`chance`/`checker`/`modX`/`modY`/`modOffsetX`/`modOffsetY`  
  一一对应 `chance`/`checker`/`xModulo`/`yModulo`/`xOffset`/`yOffset`。
  `autoLayerTiles[].d` 必须为 `[ruleUid, coordId]`（LDtk 据此建 `autoTilesCache` 并按规则 uid 回写）。
- **验证**：`try/smoke-autotile-ldtk.lua` 真 aseprite 冒烟；`try/validate_ldtk_schema.py` 用 `ref/ldtk/docs/JSON_SCHEMA.json`  
  对 `rules.json`（AutoRuleDef 数组）与 `project.ldtk`（整工程）逐条校验通过。
- **真机验证（2027-01-01，LDtk 1.5.3，详见 `ldtk-mcp-and-macro-analysis.md` §2）**：
  - LDtk 1.5.3 可直接命令行打开 `project.ldtk`；图层/规则组/IntGrid 值/图集全部加载，Ctrl+S 重存后结构无错，  
    第三方 `ldtk-mcp` `validate_project` 亦报 0 错 0 schema 警告。
  - **已闭环**：修复 `autoLayerTiles[].d` 为 `[ruleUid, coordId]` 后真机 Ctrl+S 重存，5 块自动瓦片全部保留（仅输出顺序按规则倒序变化）；规则 2 的 3×3 全通配被归一化为 1×1 `[2]`（语义等价）。此前归零的根因与修复见 `bugs.md`。
  - 环境坑：`ELECTRON_RUN_AS_NODE=1` 会让 LDtk 启动即退，须 `env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS`。
- **MCP 生态（2027-01-01）**：已编译安装 `gazure/ldtk-mcp`（Rust，38 工具）到 `~/.cargo/bin/ldtk-mcp.exe`  
  并写入 `~/.workbuddy/mcp.json`（待 Trust 激活）；`validate_project` 对导出工程通过。  
  `bekiryan/GLDtk` 已克隆研究（非 MCP，神经符号关卡生成，Windows 有安装包）；`generate2dmap` 无公开仓库。

## 四、Blender（单向管线，不做 addon）

已有定稿（design-roadmap P4）：`blender -b scene.blend -P export.py` 无头 EEVEE 低分辨率渲染 → 像素化 + 最近邻放大 → 量化 →  
Aseprite 里导入为参考层/带 tag 的帧序列。可复用的先例是 blendlorama（MIT，WebSocket 同步 Blender↔Pixelorama 的 layers.json 协议）。  
**判断：搭，但不写 Blender 插件**——插件要跟进 Blender 每版 API，维护成本远高于收益。只做两段脚本：

1. Blender 侧 `export.py`（渲染 + 输出原始帧）；
2. Aseprite 侧脚本（导入 + 锁调色板量化 + 描边 + tag 帧），走 `aseprite -b --script`，MCP 可以直接驱动。  
   另有一条近乎零代码的互补：Blender 图像编辑器 `Image → Edit Externally`（`image.external_edit`）会用外部程序打开贴图，  
   改完存盘 Blender 检测到改动自动重载——把系统关联指向 `aseprite.exe -b --save-as` 之外的 GUI 会话即可做贴图往返（具体外部程序选择以 Blender 5.3 实测为准）。  
   本地环境：Blender 5.3.1（Steam），`D:\Steam\steamapps\common\Blender\blender.exe`。

## 五、自动化：宏 / 录制 / 批处理（Adobe Actions 的等价物）

### 现状与差距

| 能力   | Aseprite 现有                                                                 | 差距                                      |
| ---- | --------------------------------------------------------------------------- | --------------------------------------- |
| 命令系统 | `Command` + `Params`（`NewParams`，20+ 类型各有 `fromString`）                     | **只进不出**：参数进得去、读不回来                     |
| 脚本   | Lua `app.command.XXX{...}`（`script/app_command_object.cpp`），MCP 也走它         | 录制目标语言现成                                |
| 重复   | `RepeatLastExport`（从 `DocumentPreferences` 取上次设置，`ui=0` 重跑）                 | 只有导出这一个特例（`cmd_repeat_last_export.cpp`） |
| 批处理  | CLI `-b --script`、`--save-as`、`--sheet/--data/--split-*`、`--layer/--tag` 过滤 | GUI 没有"对这一批文件跑同一动作"                     |
| 快捷键  | 命令可绑快捷键                                                                     | 脚本不可绑（待确认）                              |

差距的代码根因（`src/app/commands/new_params.h/.cpp`、`cmd_outline.cpp`）：

1. `ParamBase` 只有 `fromString`/`fromLua`，**没有 `toString`** → 命令参数无法序列化，没法「记录」。
2. **对话框命令不回写 `params()`**：`OutlineCommand::onExecute` 的 UI 路径从 ini / `ColorBar` / `FilterWindow` 取值，  
   `params().place.isSet()` 只在编程调用时覆盖；关窗后只把 `Place/Matrix` 写回 `ConfigSection`。  
   所以 UI 执行的命令，`Params` 是空的——录不到有效值。

### 三层渐进设计与落地状态

**T1 参数可序列化 ✅（2027-01-01 已落地）**

- `ParamBase::toString()` + `toLuaLiteral()` 全类型配平：`new_params.cpp` 覆盖全部 20+ 特化  
  （`bool`/`int`/`double`/`string`/`Size`/`Rect`/`Color`/`ColorCurve`/`InkType` 与全部枚举），  
  命令局部类型 `AddColorSource`、`ConvertLayerParam` 在各自 cpp 特化；  
  `NewParams::forEachParam(fn)` 去重别名、`CommandWithNewParamsBase::serializeParamsLua(&anySet)` 按参数 id 字典序输出 Lua 表体；  
  `double` 走 `std::to_chars` 最短往返表示（如 `0.47619047619047616`），字符串走 `\000` 安全转义。
- `m_lastLoadProgrammatic` 标记区分 Lua/显式传参与裸菜单调用；部分命令（如 `SpriteSize`）自身会把计算出的  
  `scaleX`/`scaleY` 写回 `params()`，录制时一并捕获。

**T2 宏记录器 ✅（2027-01-01 已落地）**

- `src/fork/macro_recorder.{h,cpp}`，钩子在 `Context::executeCommand` 成功执行后  
  （`command->execute(this)` 之后，仅记录成功且未被禁用的命令）；挂接点标 `// game-fx:`。
- Lua API（`fxd.macro.*`，见 `aseprite-docs/lua-api/reference.md`）：
  ```lua
  fxd.macro.start()
  app.command.NewFile{ width = 16, height = 10, colorMode = "rgb", ui = false }
  app.command.SpriteSize{ width = 10, height = 8, method = "nearest", ui = false }
  local src = fxd.macro.generateLua()      -- 预览
  fxd.macro.save("macro.lua")              -- 写文件并停止录制
  ```
- 生成脚本示例（`try/smoke-macro.lua` 真机产出）：
  ```lua
  app.command.NewFile{ colorMode = "rgb", height = 10, ui = false, width = 16 }
  app.command.CanvasSize{ bottom = 4, left = 2, right = 3, top = 1, ui = false }
  app.command.SpriteSize{ height = 8, method = "nearest", scaleX = 0.47619047619047616, scaleY = 0.5333333333333333, ui = false, width = 10 }
  ```
- GUI 对话框命令未捕获到参数时降级为**交互步骤**（`ui = true` + 显式注释说明回放会重开原对话框），不静默伪造数值。  
  这与 Photoshop Actions 的"打开某对话框"步骤同构。
- **已验证**：`try/smoke-macro.lua` 在真 CLI 录制 → 保存 → `dofile` 回放，精灵尺寸与 cel 字节校验一致；  
  UI 版与 headless 版均编译通过。
- **范围边界**：只录命令，不录像素/笔刷轨迹、选区拖拽或直接 Lua `Image` 编辑；  
  没有自动写 Scripts 目录或绑定快捷键（写文件路径由调用方指定）。
- 回放 = 普通 Lua 脚本：Scripts 菜单直接跑；`aseprite -b --script macro.lua` 批处理；MCP `run_lua` 送进实时会话。

**T3 批处理与动作面板（2027-01-01 已落地）**

- 原生命令 `BatchProcess`（`src/fork/cmd_batch_process.cpp`，`isListed` → 可在 Edit > Keyboard Shortcuts 绑定快捷键）；  
  File > Scripts 菜单新增 **Batch Process...**（gui.xml 一行，字面文本）。  
  |  |  |  
  | --- | --- |
- GUI：选脚本 / 输入文件夹 / 通配模式（`;` 或 `|` 分隔多模式）/ 输出文件夹 / 输出格式（png jpg bmp gif aseprite webp），  
  逐文件 `load_document → setActiveDocument → evalFile(script) → saveCopyAs → closeDocument`，结束弹摘要（成功数/错误列表）。
- **输出文件夹留空 = 脚本自管保存**（导出雪碧图等场景），循环只负责 open→run→close。
- 编程等价（headless/CLI 可跑）：
  ```lua
  app.command.BatchProcess{
    script = "my-batch.lua",        -- 绝对路径，或 Scripts 目录内相对路径
    input  = "D:/sprites",          -- 输入文件夹
    pattern = "*.aseprite;*.ase",   -- 通配模式，多模式用 ; 分隔
    output = "D:/out",              -- 留空 = 脚本自己保存
    format = "png",
  }
  ```
  命令行等价：`for %%f in (*.aseprite) do aseprite -b --script macro.lua --save-as out\%%~nf.png "%%f"`（BatchProcess 是它的 GUI 化 + 脚本可编程化）。
- 真机验证：`try/smoke-batch.lua`——模式 A（导出反色 PNG，像素级校验）+ 模式 B（脚本自存）各 2 文件全过。
- 边界：脚本在 UI 上下文执行（会拿到活动精灵），不要在批处理脚本里开对话框；单文件失败不中断批次，错误进摘要。
- **宏 → Scripts 菜单闭环（同日落地）**：`fxd.macro.saveToScripts(name, {transaction=...}) -> path|nil` 写用户 Scripts 目录
  （`%APPDATA%/Aseprite/scripts`，即 OpenScriptFolder 同款），同名自动 `-2`/`-3` 后缀不覆盖；
  GUI 命令 **File > Scripts > Save Recording as Script...**（`SaveMacroAsScript`，无步骤时禁用，可绑快捷键）：
  名字 + "包进 app.transaction" 复选框 → 保存后自动执行 Refresh 重扫菜单，宏立刻出现在 File > Scripts。
  真机验证：`try/smoke-save-macro.lua`（7 断言：路径/内容/去重后缀/怪名净化/命令模式/回放尺寸）。
  途中修了个真 bug：唯一路径循环从 i=2 起步导致首个候选就带 `-2` 后缀。

### 深化第一批（2027-01-01 晚已落地，提交随宏 T1/T2 之后）

1. **常驻命令日志（抄 Blender Info 编辑器，成本 S）✅**  
   `MacroRecorder` 加 64 条环形 history，**不按录制键也记录**每次成功执行的命令；  
   `fxd.macro.history([n])` 取最近条目（oldest→newest 的 `app.command.X{...}` 字符串，可直接复制成宏），  
   `fxd.macro.fromHistory(n)` 把最后 n 条复制进步骤表——没按录制键做的工作事后也能存成宏。  
   它同时补上了命令发现能力：`fxd.commands()` 能枚举 id，但日志展示的是「真实用过、带真实参数」的调用。
2. **回放加固 ✅**
   - 上下文注释：`start()` 时快照精灵尺寸/颜色模式/图层名/帧号/选区，写进脚本头（`-- context when recording started: sprite 16x10 rgb, layer "图层 1", frame 1`）；
   - 步骤编号：每步前加 `-- step N: CommandId` 注释，报错行号可直接对回步骤；
   - `generateLua{ transaction = true }` / `save(path, { transaction = true })`：整体包进 `app.transaction(function() ... end)`，**整个回放 = 一个 undo 步**。仅对单文档步骤序列有效（含 `NewFile` 的宏不要包）——冒烟已验证事务包裹回放产物与录制一致。
   - **回放状态归一化 ✅（同日第二批）**：快照从注释升级为结构化（fgColor/图层索引/帧号/选区包围盒），`generateLua{ restore = true }`（默认开，`restore = false` 关）在步骤前发出可执行恢复代码——`app.fgColor = Color{...}`（RGB/Gray/Index 三态）、按索引恢复活动图层与帧（`spr.layers[N]`，与根组直接子层自底向上对齐）、`Selection(Rectangle{...})` 恢复选区或 `Selection()` 清除杂散选区，全部包在 `if app.activeSprite then` 守卫内（NewFile 类宏不受影响）。真机 18 断言全过（`try/smoke-macro-restore.lua`）：改乱状态后回放，fgColor/图层/帧/选区全部复原且重放的 Fill 恰好落在恢复出的选区内。过程中揪出并绕开上游陷阱 `Selection{ bounds=... }` 静默空选区（见 bugs.md）。

### 剩余候选（宏线）→ 已全部落地（2027-01-01 深夜，第三批）

1. **宏参数化 ✅**：`generateLua{ parameterize = true }` 把标量参数（bool/int/double，`ui` 除外）提到脚本顶部共享表 `local P = { ... }`（默认值 = 录制值），步骤以 `P.<id>` 引用——改一个值重跑即生效；同 id 跨步骤共享；无标量时静默退化。实现走结构化路线：`CommandWithNewParamsBase::serializedParamsList()` 产出 id/literal/scalar 列表，`Step.params` 持结构化数据（legacy/手工步骤仍用原始字符串，不参与参数化）。真机 12 断言全过（`try/smoke-macro-params.lua`）：含「改 P.width 32→48 重放 48x8」的核心闭环。
2. **对话框参数回写 ✅（NewParams 命令全量清点）**：对话框确认后把实际值写回 `params()`，录制得到精确步骤并自动补 `ui = false`（不再降级为 `ui = true` 交互步骤）。审计全部对话框命令：CanvasSize、ChangePixelFormat 原本就回写；本轮补 SpriteSize（width/height/method）、ColorQuantization（maxColors/withAlpha/algorithm）、PasteText（text/color/fontName/fontSize）、NewLayer（name）；ConvertLayer 的 tileset 高级选项无参数表示，维持交互步骤（已知边界）。过滤类对话框（HueSaturation 等）走 filter prefs 非 NewParams，属另一体系不在此列。

### T1 重复上一个命令（Word 式微调，第四批 ✅）

- 原生命令 `RepeatLastCommand`（`src/fork/cmd_repeat_last.cpp`）：Edit > Repeat Last Command，快捷键 `Ctrl+Shift+Y`，可 `app.command.RepeatLastCommand{[overrides]}` 带覆盖参数。
- Lua API `fxd.again.*`（`repeat` 是 Lua 保留字）：`last([overrides]) -> true|false, error`、`lastN(n[, overrides])`、`info() -> commandId|nil`、`clear()`。
- 复用常驻结构化 history 环，按 id 查命令、合并覆盖参数后走 `ParamBase::fromString` + `Context::executeCommand`；**不做状态归一化**（在当前选区/前景色原地重跑），`ui = true` 交互步骤显式失败，独立 undo 步，重复动作本身不入 history（避免连按自指递归）。
- 真机 22 断言全过（`try/smoke-repeat-last.lua`）：覆盖参数合并、独立 undo 步、当前 fgColor 生效、lastN、ui=true 降级、连按重复。方案与取舍见 `ldtk-mcp-and-macro-analysis.md` §五（T2 F9 面板不做）。

### 原生命令面板 Command Palette（Ctrl+Shift+P，第五批 ✅，2027-01-02）

- **入口**：`Edit > Command Palette`（菜单文本 `Command Palette`，快捷键 `Ctrl+Shift+P` / macOS `Cmd+Shift+P`），命令 id `CommandPalette`；Lua/MCP 可调 `app.command.CommandPalette{}` 或 `app.command.CommandPalette{ query = "网格" }` 预填搜索词。批量模式（`-b`）下安全降级打印一行提示并返回，不弹窗不挂死。
- **候选收集**（`src/fork/cmd_command_palette.cpp`）：遍历 `AppMenus` 递归子菜单得到带参数菜单项（去重键 = `commandId + 参数键`，跳过 `CommandPalette` 自身、`RunScript` 用户脚本项、最近文件项）+ 补齐菜单外 `isListed && !needsParams()` 命令；所有 `loadParams`/`isEnabled` 包在 `try/catch` 内防单条坏命令中断枚举。只收录当前 `isEnabled` 的命令（禁用的直接隐藏，避免选中无效项）。快捷键从菜单项 `key()` / `KeyboardShortcuts` 解析。
- **匹配与排序内核**（`src/fork/command_palette.{h,cpp}`，纯 C++ 无 UI/app 依赖，可单测）：
  - 多词 AND、UTF-8 安全标签清洗（去 `&` 助记符并还原 `&&`、剥尾部快捷键提示括号如 `文件 (&F)`→`文件`）、大小写折叠。
  - 打分优先级：前缀 > 首字母缩写（camelCase/词首，如 `ss` 命中 `Sprite Size`）> 词边界子串 > 子串 > 子序列 > 长度≥4 词的有界 Levenshtein 容错；字段权重 title 100% / commandId 92% / menuPath 70%（支持用菜单路径词搜命令）。
  - 中英文混排边界自动切词（`精灵size` 拆成 `精灵` + `size`）；MRU 在空查询时置顶最近使用（上限 12 条，MRU 种子 = 本次会话面板执行记录 + `MacroRecorder::history()` 逆序），非空查询只在命中项间加有界 MRU 偏置，绝不把不匹配项塞进结果。
- **执行与安全**：栈上 `CommandPaletteWindow`（`Window::WithoutTitleBar`）以 `openWindowInForeground()` 模态运行；用户确认后**先关窗退出模态循环，再调 `context->executeCommand(target, params)`**——避开 `executeCommandFromMenuOrShortcut` 的内部命令互斥守卫、拥有干净 undo 步与 `MacroRecorder` 录制。`g_paletteOpen` RAII 守卫拒绝嵌套打开（连按 `Ctrl+Shift+P` 只会有一个面板）。`MacroRecorder` 排除 `CommandPalette` 与 `RepeatLastCommand` 自录制。
- **交互细节**：`Up/Down/PageUp/PageDown` 从搜索框转发给列表（搜索框保留文本光标焦点），`Home/End/Left/Right` 留给文本编辑；`Enter` 执行、`Esc` 取消、双击执行；无匹配显示占位提示且 `Enter` 不执行任何东西；底部页脚显示 `命令id (参数摘要) | 真实总匹配数`。列表视口高度固定 12 行，不随按键缩窗外框；行控件走「保持挂载、复用改内容、多余尾部直接 delete」行池，规避 `removeAllChildren()` 只摘除不析构/不标脏旧矩形造成的残影与泄漏。
- **验证**：纯内核单测 `src/fork/command_palette_test.cpp` **73/73 通过**（MSVC `cl /utf-8` 独立编译，CMake `ENABLE_TESTS` 下注册为 `command-palette-tests`）；`build-ui`（GUI）与 `build-cli`（`ENABLE_UI=OFF`）均编译链接通过。真机 Win32 `SendInput` 黑盒测试 14/14 步通过：连按 3 次只开一个面板、`Esc` 关闭、`"Show Grid"`→`Enter` 真实执行（ini `[show] grid` 实测翻转两次）、MRU 置顶且不含 `CommandPalette`、`Down/PgDn` 跨视口滚动、中文 `"网格"` 命中 4 项、无匹配→回宽零残影、Lua `query="网格"` 预填截图验证。真机测试中修掉的关键 UI 陷阱见 `bugs.md`（`setAutoRemap(false)` 导致 0×0 隐形窗口、`loadParams` 抛 `invalid stoi`）。

**宏线到此收口**。可后续按需追加：把回写模式推广到更多 legacy 对话框命令、宏步骤的 UI 管理面板（列表/删除/重排）、T2 F9 参数面板。

### 为什么不录"像素/事务级"

录 undo step 或像素变更太碎、不可读、依赖当时选区/图层状态，且体积大；命令级宏像 Photoshop Actions：可读、可改、可参数化、能加循环，  
生成的 Lua 还能让 MCP/AI 直接改写——"录一半让 AI 补全"是 fork 独有的路线（竞品没有任何一家有动作录制 + AI 可编辑宏）。

## 六、优先级

| 项                                                            | 收益                           | 成本  | 建议                                                    |
| ------------------------------------------------------------ | ---------------------------- | --- | ----------------------------------------------------- |
| ~~LDtk 规则 JSON 导出（`fxd.autotile_ldtk`）~~ ✅                   | 高（竞品卖点；语义已对齐）                | S-M | 已落地 + schema 校验 + LDtk 1.5.3 真机重存闭环                     |
| ~~Godot TileSet 碰撞/自定义数据层；SpriteFrames `.tres` 下沉 kernel~~ ✅ | 高（补齐 Godot 闭环）               | M   | 已落地 + Godot 4.8 真机验证                                  |
| ~~T1 参数 `toString` + T2 宏记录器~~ ✅                             | 高（全市场空白；Adobe Actions 等价且更强） | M   | 已落地 + CLI 录制→回放验证                                     |
| ~~T3 批处理动作面板 / 宏自动写 Scripts 目录与快捷键~~                         | 中                            | M   | ✅ BatchProcess + SaveMacroAsScript 已落地（对话框 + 编程调用 + 快捷键可绑 + 自动刷新菜单） |
| ~~LDtk 真机导入验证（装 LDtk 后）~~ ✅                                  | 高（闭环）                        | S   | LDtk 1.5.3 真机打开/Ctrl+S 重存，5 块自动瓦片保留                    |
| Blender 3D→2D 两段脚本样例                                         | 中                            | S   | 有空就出                                                  |
| Pixel Composer 深绑、Unity/Unreal 导出                            | 低                            | L   | 不做                                                    |

本地环境备忘：Godot `D:\Steam\steamapps\common\Godot Engine\godot.windows.opt.tools.64_console.exe`（4.8，**用 console 版抓 stdout**）；  
Blender 5.3.1（Steam）；Pixel Composer、Resprite 本机 Steam 已装；LDtk 1.5.3 在 `C:\Users\Jliu Pureey\AppData\Local\Programs\ldtk\LDtk.exe`。
