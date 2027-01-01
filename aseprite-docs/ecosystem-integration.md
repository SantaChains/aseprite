# 工具生态与自动化（工作流篇）

2027-01-01。回应「Blender / LDtk / Pixel Composer 之类怎么搭、以及 Adobe 式宏/录制/批处理」。
定位：fork 不自建孤岛，但也**不跟所有工具做双向深绑**——按数据流向选 3 条主线，其余只在文件层互操作。

## 一、结论先行

| 工具 | 关系 | 判断 |
|---|---|---|
| **Godot 4.8** | 核心搭档（导出目标 + 真机验收） | 已在跑。`.tres` 真机验证通过（§二）。下一步是 TileSet 碰撞/自定义数据层 + SpriteFrames 从 TS 下沉 kernel |
| **LDtk 1.5.3** | 高价值搭档，语义同构 | 我们的 `fxd::AutoTileRule` 字段与 LDtk `AutoRuleDef` 几乎一一对应。做「规则 → LDtk 规则 JSON」导出，成本 S-M |
| **Blender 5.3.1** | 单向管线（3D→2D 资产生成），不写插件 | 无头渲染 → 像素化/量化 → 导入 Aseprite 帧。加"外部编辑器"往返。脚本级，不做 addon |
| **Pixel Composer** | 邻居，不深绑 | 节点图是它的护城河（拒绝清单已定）。只在文件层（PNG 序列/图集）互操作 |
| **Resprite / Pixel Studio** | 观察对象 | 学 UX/规则模型，不做互操作 |
| **Spine** | 拒绝（见 design-roadmap P4 结论） | 不动 |
| **Unity/Unreal** | 低优先 | 通用 sprite sheet JSON 已有，不急 |

自动化：**从「重复上一个命令」到「录制→Lua 脚本」，再到「对一批文件跑同一动作」**，分三层做。核心判断是：
**宏的序列化格式就是 Lua（`app.command.XXX{...}`）**——录制产出的是可读可改的脚本，能直接进 Scripts 菜单、CLI 批处理、MCP/AI 通道。

## 二、Godot 真机验证（2027-01-01，4.8.stable.steam）

夹具与复现步骤见 `aseprite-docs/scripts/godot-terrain-verify/README.md`（真 aseprite 生成 `.tres` → Godot `--import` → `verify.gd` → `probe.gd`）。
实测结论：

1. `fxd.autotile_godot` 产出的 `.tres` 能被 Godot 4.8 正常 `load()` 成 `TileSet`：
   `terrain_sets=1`、`terrains=2`、名字 `Grass|Dirt`、颜色、`mode=0`、2 个瓦片及全部 peering bit 读回一致。
2. `TileMapLayer.set_cells_terrain_connect()` 真能选中我们的瓦片：四格 blob 的中心格落到 atlas `(0,0)`。
3. **关键语义已探明**：`-1` / 省略的 peering bit 在匹配器里是**通配**（邻居被画上也不阻挡），
   不是"必须为空"。所以 kernel 的 `pattern 0 -> 省略 bit` 映射成立；`-1 -> bit=-1` 与显式 0 也都不阻挡匹配
   （`probe.gd`：合成全 -1 与全 0 两个瓦片，无论 atlas 顺序，都选中全 -1 的那个）。

后续（未做）：
- TileSet 的碰撞多边形 / 自定义数据层（`TileData` 里 per-tile 的 `custom_data_*`）——写入 `tres` 是纯文本追加，kernel 侧成本小；
- SpriteFrames `.tres`：TS 侧 `buildGodotTres` 已有，按"双实现收敛"纪律下沉 kernel；
- 导出对话框串成一条命令（aseprite 内一键出 `.tres` + 图集）。

## 三、LDtk（次高价值）

字段对照（`AutoTileRule` ↔ LDtk 1.5.3 `AutoRuleDef`，schema 见 `ref/ldtk/docs/JSON_SCHEMA.json`）：

| fxd::AutoTileRule | LDtk AutoRuleDef |
|---|---|
| `pw` / `ph` | `size`（正方形）/ pattern 长度 |
| `pattern[]`（0 通配, -1 空, n 地形 n-1） | `pattern[]`（LDtk 用同语义整数） |
| `chance` | `chance` |
| `checker` | `checker` |
| `modX`/`modY`/`modOffsetX`/`modOffsetY` | `xModulo`/`yModulo`/`xOffset`/`yOffset` |
| `outValue` | `tileRectsIds`（图集瓦片 id 集合） |
| `matchValue` | 规则所在 IntGrid 值 / 图层约束 |

建议落点：`fxd.autotile_ldtk(rules, opts)` 输出 LDtk 规则 JSON（以及可选的 `.ldtk` 工程骨架：`defs.layers[].autoRuleGroups` + `levelFields`）。
**注意**：LDtk 文档注明 `autoLayerRules` 是编辑器内部解析后写回的——手写规则段能否被 LDtk 1.5.3 接受必须真机导入验证（本机未装 LDtk）。
MCP 侧 `buildLdtkProject`（TS）已能出 `.ldtk` 工程，两个产物可以互相校对。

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

| 能力 | Aseprite 现有 | 差距 |
|---|---|---|
| 命令系统 | `Command` + `Params`（`NewParams`，20+ 类型各有 `fromString`） | **只进不出**：参数进得去、读不回来 |
| 脚本 | Lua `app.command.XXX{...}`（`script/app_command_object.cpp`），MCP 也走它 | 录制目标语言现成 |
| 重复 | `RepeatLastExport`（从 `DocumentPreferences` 取上次设置，`ui=0` 重跑） | 只有导出这一个特例（`cmd_repeat_last_export.cpp`） |
| 批处理 | CLI `-b --script`、`--save-as`、`--sheet/--data/--split-*`、`--layer/--tag` 过滤 | GUI 没有"对这一批文件跑同一动作" |
| 快捷键 | 命令可绑快捷键 | 脚本不可绑（待确认） |

差距的代码根因（`src/app/commands/new_params.h/.cpp`、`cmd_outline.cpp`）：
1. `ParamBase` 只有 `fromString`/`fromLua`，**没有 `toString`** → 命令参数无法序列化，没法「记录」。
2. **对话框命令不回写 `params()`**：`OutlineCommand::onExecute` 的 UI 路径从 ini / `ColorBar` / `FilterWindow` 取值，
   `params().place.isSet()` 只在编程调用时覆盖；关窗后只把 `Place/Matrix` 写回 `ConfigSection`。
   所以 UI 执行的命令，`Params` 是空的——录不到有效值。

### 三层渐进设计

**T1 参数可序列化 + 回写（S-M，L2 + 少量 L3 标记）**
- `ParamBase` 加 `virtual std::string toString() const = 0`，按 `fromString` 的特化表（`new_params.cpp`）逐一配平，保证 `fromString(toString(x)) == x`；
- `NewParams` 暴露枚举（`forEachParam(fn)`），`CommandWithNewParamsBase` 提供 `serializeParams()`；
- 高频对话框命令在"确定/生效"时把实际值写进 `params()`（先做 outline / sprite_size / canvas_size / export_sprite_sheet / invert_color / hue_saturation / brightness_contrast / despeckle…），其余按清单推进。

**T2 宏记录器（M，`src/fork/macro_recorder.{h,cpp}` 挂 L3 `// game-fx:` 钩子）**
- 钩子点：`Context::executeCommand`（`BeforeCommandExecution(ev)` 已携带 command+params；`AfterCommandExecution` 判定成功）；
- 开始录制 → 执行若干命令 → 停止 → 生成 Lua 写入 Scripts 目录（自动出现在菜单里），并可直接绑定/拖进 MCP：
  ```lua
  -- macro: 录制于 2027-01-01
  app.command.Outline{ ui=false, place="outside", matrix="circle", color="#000000ff" }
  app.command.InvertColor{ ui=false }
  ```
- 录制的是**生效参数**（T1 回写后）。没回写的命令降级为**交互步骤**（回放时弹原对话框）——
  生成脚本里显式注释标出，不静默。这与 Photoshop Actions 里"打开某对话框"的交互步骤同构。
- 回放 = 普通 Lua 脚本：Scripts 菜单直接跑；`aseprite -b --script macro.lua` 批处理；MCP `run_lua` 送进实时会话。

**T3 批处理与动作面板（M，UI 层）**
- CLI 等价（Windows 一行）：`for %%f in (*.aseprite) do aseprite -b --script macro.lua --save-as out\%%~nf.png "%%f"`；
- GUI：Scripts 菜单已有目录扫描；补"对文件夹批量跑选中脚本"对话框 + 脚本快捷键绑定（若 keys 机制不支持脚本，则 Macro 菜单放最近动作）。

### 为什么不录"像素/事务级"

录 undo step 或像素变更太碎、不可读、依赖当时选区/图层状态，且体积大；命令级宏像 Photoshop Actions：可读、可改、可参数化、能加循环，
生成的 Lua 还能让 MCP/AI 直接改写——"录一半让 AI 补全"是 fork 独有的路线（竞品没有任何一家有动作录制 + AI 可编辑宏）。

## 六、优先级

| 项 | 收益 | 成本 | 建议 |
|---|---|---|---|
| LDtk 规则 JSON 导出（`fxd.autotile_ldtk`） | 高（竞品卖点；语义已对齐） | S-M | 先做，随后真机 LDtk 导入验证 |
| Godot TileSet 碰撞/自定义数据层；SpriteFrames `.tres` 下沉 kernel | 高（补齐 Godot 闭环） | M | 紧随其后 |
| T1 参数 `toString` + T2 宏记录器 | 高（全市场空白；Adobe Actions 等价且更强） | M | 值得做，是差异化 |
| Blender 3D→2D 两段脚本样例 | 中 | S | 有空就出 |
| Pixel Composer 深绑、Unity/Unreal 导出 | 低 | L | 不做 |

本地环境备忘：Godot `D:\Steam\steamapps\common\Godot Engine\godot.windows.opt.tools.64_console.exe`（4.8，**用 console 版抓 stdout**）；
Blender 5.3.1（Steam）；Pixel Composer、Resprite 本机 Steam 已装；LDtk 本机未装。
