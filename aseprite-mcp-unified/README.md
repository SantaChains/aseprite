# aseprite-mcp-unified

让 AI 助手通过 [MCP](https://modelcontextprotocol.io/) 驱动 [Aseprite](https://www.aseprite.org/) 绘制像素画、动画与精灵表。

统一 facade + 双执行后端：**live 桥接**（操作运行中的编辑器，带 undo/协作）优先，**batch 无头**（持久 worker，可无头 CI）兜底。工具 schema、像素文本协议、OKLCH 颜色引擎、安全策略全部共享。

> 设计依据见本仓库 `docs/MCP-DESIGN.md`（四参考实现审计与取舍矩阵）。

## 状态

M1（batch 后端 + 核心工具）与 M2（live 桥接 + 能力协商 + undo/autosave/watch）已落地，对真实 Aseprite 1.3.18 通过 e2e（GUI 构建实测）。M3a 调色板域 5 工具（预设/量化/重映射/颜色模式，颜色入口函数自 handlers.lua 吸收进 Lua 单源）；M3b 质量域 4 工具（lint/边界/帧对比/颜色直方图，连通性分析在 TS core 可单测）；M3d 动画域 8 工具（内容锚定 tween 位置/透明度/缩放、正弦摆动、cel 定位、tag CRUD、帧复制，easing 曲线入单源）+ 帧插值；M3e 原生滤镜域 7 工具（描边/HSL/亮度对比度/反色/卷积/最优调色板提取，激活目标 + 选区作用域）；M3f slices 域 4 工具（CRUD + 9-patch/pivot/data + slice 区域像素读取）；M3g 导出域 2 工具（export_layer 引擎内单层渲染导出、export_tag 按 tag 导出帧序列/sheet）。M3 收尾批 16 工具：transform 域 4（翻转/旋转/平移环绕/层重排）、tilemap 域 5（tilemap 层/tileset 编辑/铺格/读取/信息，引擎绑定逐一核实）、scene 1（跨 sprite 层拷贝）、text 域 3（位图字体 TS 光栅化，内置 5×7 ASCII 字体 `builtin5x7` 开箱即用 + font.json 引擎零依赖 + node:zlib PNG 解码）、drawing 域 3（Bayer 4x4 抖动渐变、draw_pixels 对称绘画）。billybasso 升级：export_bta——BTA v2 运行时二进制导出（magic/版本/段表/deflate RGBA/层元数据/帧层索引去重/tag/CRC32 尾，见 docs/../BTA-EXPORT-GUIDE.md §6 与 aseprite-docs/BTA-EXPORT-GUIDE.md §10），自研引擎资产管线的运行时格式。共 89 个内建工具（启用 `ASEPRITE_MCP_ALLOW_LUA=1` 时另注册 `run_lua`），默认只暴露 core 域（batch `tools/list` 实测 27 个工具、34,435 B JSON），冷门域按需自动启用（`ASEPRITE_MCP_TOOLS`，见环境变量表）。Godot/LDtk 导出等见路线图。

## 快速开始

```bash
npm install
npm run build
# 指定 Aseprite 可执行文件（自建 CLI 或官方安装）
$env:ASEPRITE_PATH = "D:\path\to\aseprite.exe"   # PowerShell
npm start                                         # stdio MCP 服务器
```

### live 模式（操作运行中的编辑器）

1. 生成配对令牌：`node dist/index.js token`（写入 `~/.aseprite-mcp-unified/token`，或运行 `aseprite-mcp-unified token` 查看）
2. Aseprite：Preferences > Extensions 安装 `extension/`（或把 `extension/` 目录放入扩展目录），重启。扩展目录位置以 `aseprite.ini` 实际落盘位置为准——若 exe 旁存在 `data/` 目录（便携模式），用户目录是 exe 所在目录而非 `%APPDATA%\aseprite`（本项目 `build-ui/bin` 即如此）。
3. 令牌填入一次并 Connect 后，token 持久化在扩展目录的 `__pref.lua`（Aseprite 退出时自动写回）。**此后每次启动 Aseprite 自动连接，无需再开窗口**；`File > MCP Unified Bridge...` 对话框可随时关闭，不会断开桥接。想免手动粘贴可在安装时预写 `__pref.lua`（Lua 表 `return { token = "...", port = 9123, allowLua = false }`）。也可参考 `try/live-setup/install-extension.mjs`。
4. 服务器启动时自动监听（默认 127.0.0.1:9123）；编辑器连上后 `tools/list` 自动追加 `history / select / changes / backups` 并切换到 live 后端（**所有 `exec` 核心工具自动走 live**，与客户端是否刷新 `tools/list` 无关），断开则回落 batch。live 模式 `SAVE_FILE=false` 且绘制保留撤销栈，改动只进编辑器内存，需用户在编辑器里保存（另有 autosave 备份）。

扩展窗口另有 "Allow arbitrary Lua" 开关，是 `run_lua` 的第二重 opt-in（第一重是服务端 `ASEPRITE_MCP_ALLOW_LUA=1`）。

对话框布局是预算式设计：两条静态提示行固定窗口最小宽度，动态状态行限长（超宽省略号截断）且总长小于提示行，因此运行中改文本不会被窗口裁剪；勾选框等控件的说明文字拆到独立整行标签，避免双列布局挤压。

MCP 客户端配置（Claude Desktop / Cursor / VS Code 等）：

```json
{
  "mcpServers": {
    "aseprite": {
      "command": "node",
      "args": ["D:/path/to/aseprite-mcp-unified/dist/index.js"],
      "env": { "ASEPRITE_PATH": "D:/path/to/aseprite.exe" }
    }
  }
}
```

### 环境变量

| 变量 | 默认 | 含义 |
|---|---|---|
| `ASEPRITE_PATH` | 自动探测 | Aseprite 可执行文件路径（batch 后端 / CLI 导出用） |
| `ASEPRITE_MCP_PORT` | `9123` | live WebSocket 端口 |
| `ASEPRITE_MCP_TOKEN` / `ASEPRITE_MCP_TOKEN_FILE` | `~/.aseprite-mcp-unified/token` | live 配对令牌 |
| `ASEPRITE_MCP_AUTOSAVE` | 系统 tmp 下 | live 自动备份目录；`off` 关闭；改动的 sprite 2s 后存副本，按 `KEEP`/`DAYS` 清理 |
| `ASEPRITE_MCP_FORCE_BATCH` | unset | `1` 禁用 live 桥接（纯无头） |
| `ASEPRITE_MCP_WORKER` | `1` | batch 下用持久 worker（`0` 回退每调用子进程） |
| `ASEPRITE_MCP_TIMEOUT` | `60000` | 单次操作超时（ms） |
| `ASEPRITE_MCP_ALLOW_LUA` | unset | `1` 才注册 `run_lua`（另需客户端确认，双重 opt-in） |
| `ASEPRITE_MCP_TOOLS` | `core` | 初始工具域：`core`（canvas/drawing/layers/palette/anim/export/view/script） / `all` / 逗号列表（quality fx slices transform tilemap scene text advanced_export）；隐藏域首次调用时自动启用 |
| `ASEPRITE_MCP_TOOLS_LOCK` | unset | `1` 锁死自动启用：隐藏域调用返回错误与启用指引，需重启才生效 |
| `DEBUG` | unset | `true` 输出 stderr 调试日志 |
| `ASEPRITE_MCP_DUMP_LUA` | unset | `1` 时 batch 脚本执行失败自动把生成的完整 Lua 写到系统临时目录 `aseprite-mcp-dump-*.lua`，并在错误尾部附路径 |

`aseprite-mcp-unified token [--new]` 子命令打印/轮换配对令牌。

### 排查错误与质量门禁

- **报错行号直接定位到工具参数体**：batch worker / 单次进程 / live 桥的 Lua 运行时报错都会映射回工具 body 的第 N 行并附源码摘录（含 `PRELUDE` helper 内部抛错时从 traceback 找最内层调用行），同时保留 traceback。
- **批处理缓存不读脏**：常驻 worker 用 `size + 4×4KB` 内容指纹跟踪磁盘文件；外部进程改写 `.aseprite` 后下一次工具调用自动关闭旧内存副本并重开，绝不覆盖别人新增的帧（live 模式永不自动关闭画师标签页）。
- **运行时构建指纹**：`live_status` 返回 `runtime`（pid、node/bun 版本、入口路径、`entryMtimeMs`、`entrySize`、启动时间），排查“改了代码但进程还在跑旧 dist/exe”一眼可辨。
- **一键门禁**：`npm run check` = `typecheck`（含 `test/` + `tsconfig.strict-core.json` 渐进 `noUncheckedIndexedAccess` 试点）+ `check:static`（`scripts/static-check.mjs` 9 组规则：参数 `.describe()` **0 缺失硬门禁**（533 参数含 opt-in 100%）、时间参数单位显式、core JSON 字节预算（33500 B 硬上限，相对 35000 B 上下文顶留 ≥1.5 KB 余量；加 core 参数/描述前必须先压缩现有文案）、Lua 模板反模式与 `_G` 白名单、`readOnlyHint` 实测不变异、`annotations` 4 项布尔 100% 显式且只读不与破坏性同真等）+ `check:lua`（Luacheck + 真机导出的 Aseprite 宿主字段表）+ `lint:fast`（oxlint `--deny-warnings`）+ `test:all`（Vitest projects：unit 4 worker 并行，e2e 单 worker 串行）。
- **Lua 静态检查（Luacheck）**：`npm run check:lua` 自动引导下载固定 SHA256 校验的官方独立 `luacheck.exe` 到 `.tools/`，加载 `../aseprite-docs/lua-api/luacheck-globals.lua` 精确字段表，检查 `extension/*.lua` 与从 TS handler 经共享变体矩阵（`test/helpers/lua-probe.ts`）收集并 `innerScript` 包裹的 Lua 片段（**192 个片段文件，覆盖 75/91 工具，连同 prelude/worker 与桥扩展共 194 个文件受检（其余 16 个为纯 CLI/TS 计算/RPC、共享 `applyPaletteLua` 模板或探针参数在早期校验返回，见 dump-lua-snippets 输出）**），并附 5 个植入错误负向自测防假绿；同一变体矩阵也接入 `lua-syntax.test.ts` 跑真机 `load()` 编译。
- **Aseprite Lua API 单一真源**：`../aseprite-docs/lua-api/`（`aseprite.d.lua` LuaCATS 定义、`luacheck-globals.lua`、`reference.md` 中文全量表、`README.md` 坑点指南）。可用 `node ../aseprite-docs/lua-api/scripts/check-luals.mjs` 跑 LuaLS 0 告警验证。
- **单次排错调用**：不启动 IDE、不长期占用连接即可调任意工具：
  `node scripts/mcp-call.mjs --tool pixel_map --args-file payload.json --save-images tmp/`（或用 `--bin ./aseprite-mcp.exe` 测编译产物，`--list-tools` 列工具）。

## 架构

```
MCP client ⇄ stdio ⇄ unified server
                       ├─ tools/      统一 schema + capability 标注（tools/list 按后端动态过滤）
                       ├─ core/       pixelmap / color(OKLCH) / raster(PNG) / security
                       ├─ lua/        共享 snippet 库（live 与 batch 单源，杜绝双实现漂移）
                       └─ backend/
                           ├─ batch   持久 worker（io.read 循环）/ 每调用子进程
                           ├─ live    WS ⇄ Aseprite 扩展（HMAC 协议 v2、sprite guard、autosave、watch）
                           └─ router  能力协商：live 已连接优先，batch 兜底；CLI 导出恒走 batch
```

**eval 单源模型**：live 扩展是薄壳（auth + `_eval`/`_info`/`_backup`/`_changes` 四个内部 op），服务端把与 batch 完全相同的 Lua 体经 WS 发给编辑器内 `load()` 执行——同一工具在两个后端跑同一份 Lua，一致性几乎免费。guard 按编辑器内 sprite id 断言防切 tab；变更类操作 2s 后由服务端触发 `_backup` 写副本。

batch 持久 worker 已验证：单 Aseprite 进程经 stdin 逐行接收 JSON 命令、stdout 回 `__MCP_RESULT__` 结果，消除每调用 300–800ms 冷启动。

### 兼容性要点（对照 Aseprite 本体源码核实）

- **调色板 API 跨版本**：1.3.18+ 暴露 `spr.palettes`（按帧列表，1-based），旧版为 `spr.palette` 单数。`get_palette(spr)` helper 先 `pcall` 试单数、失败回退 `palettes[1]`，两版皆可。
- **`json.decode` 返回 userdata**：Aseprite 的 JSON 解码结果是 userdata 而非 table，worker 命令校验须同时接受 `table`/`userdata`（与 sloplink `plugin.lua` 一致），否则误判 "bad command"。
- **静态导出单文件**：多帧 sprite `--save-as out.png` 会写 `out1.png/out2.png`。`export_image` 对 png/jpg/bmp 前置 `--frame-range 1,1`（必须在 `--save-as` 之前）取首帧单图；GIF 保留全帧动画。
- **`Image(w,h,mode)` 参数序**、`Sprite(w,h,mode)` 自动建默认层+cel、`tostring(blendMode)` 返回数字串——均按本体 `src/app/script/*_class.cpp` 核实，规避了 ts-mcp 的参数序颠倒缺陷。

### undo 语义（实测 1.3.18，三家参考实现均未覆盖的坑）

- **`app.transaction` 会吞掉就地 `cel.image:putPixel` 的 undo 记录**；事务外修改反而入栈。因此 live 下 `_eval` 不包事务，像素修改统一走 **copy-modify-writeback**（画在 `Image(cel.image)` 副本上，最后 `cel.image = img` setter 提交，单 undo step）。
- **`spr:saveAs` 之后，新 sprite 预置 cel 上的就地修改不再可撤销**。live 后端把共享 `save(spr)` helper 降级为 no-op（`SAVE_FILE=false`，由扩展注入）：编辑器内存即真相，落盘交给用户保存与 autosave 副本；batch 语义不受影响。
- 绘制一律经 `cel_img(cel)` helper：画在副本、写回 setter。`app.useTool` 原生笔刷路径本就由编辑器记录 undo，不需此处理。

## 测试

```bash
npm test              # 单元测试（pixelmap/color/security/raster + live 协议/router 协商）
npm run test:e2e      # 对真实 Aseprite：batch 18 项 + live 6 项
npm run compile       # Bun 1.5 单文件编译 → aseprite-mcp.exe（bytecode 模式）
```

## Bun 单文件编译（可选）

装有 Bun ≥1.5 时 `npm run compile` 产出自包含的 `aseprite-mcp.exe`（约 161 MB，内嵌运行时与依赖，无需 Node/npm）。实测（Windows，本仓库）：冷启动到 `tools/list` 返回，node 3.1 s / bun JIT 2.6 s / 编译 exe **0.4–0.5 s**。注意事项：

- 编译产物不读盘上文件：`worker.lua`/临时脚本在运行时写入 tmpdir，不受影响；用户字体目录、ASEPRITE_PATH 等照常经 env 传入。
- AOT（`bun compile` 机器码模式）是实验特性，且 zod 4 需 `z.config({ jitless: true })`，本仓库只用 bytecode 模式，无此坑。
- `aseprite-mcp.exe` 已 gitignore，属本地产物；发布前用 MCP stdio 客户端核验编译产物的 `tools/list`、域开关与内置字体。

live e2e 会启动 **GUI 构建** 的 Aseprite（`build-ui/bin/aseprite.exe` 或官方安装版）运行脚本化伪扩展：WS 回调经 `ui::execute_from_ui_thread` 派发，`-b` 无头模式没有消息泵、回调永不触发，因此 live 链路只能用 GUI 进程验证（已实测）。覆盖：认证握手、guard 切换检测、双后端同一 op 结果一致性、undo、selection、autosave 落盘、客户端死亡后 batch 兜底。

## 路线图

- M1 batch 后端 + 核心工具 + 三层测试脚手架 ✓
- M2 live 后端（eval 单源 + guard/autosave/watch/undo + 能力协商 + 双后端一致性） ✓
- M3 算法移植：M3a 调色板 ✓；M3b 质量 ✓；M3d 动画 ✓；M3e 原生滤镜 ✓；M3f slices ✓；M3g 导出 ✓ ← 当前，余 tilemap/text
- M4 Godot/LDtk 导出、Lospec、MCP resources/prompts、HTTP 多会话、对称绘画
- M5 能力冻结，v0.4 tag，MCP 作为 game-fx fork 的远程控制面

---

## 致谢 / Acknowledgements

本项目站在四个开源参考实现的肩膀上，审计与取舍详见 `docs/MCP-DESIGN.md`（审计时的本地克隆吸收完成后已删除，需要重审可从下列 GitHub 地址重新拉取）。衷心感谢以下作者与社区（均为 MIT 许可）：

- **[diivi/aseprite-mcp](https://github.com/diivi/aseprite-mcp)**（Python，包名 `aseprite_mcp`）
  借鉴：共享 Lua 片段库（`FIND_LAYER` 组路径回溯解析、`NORMALIZE_CEL` 全局坐标重锚定、`ISOLATE_LAYER` 单层隔离）、`draw_rows/read_rows` 像素文本往返、色阶/抖动/补间/lint/tilemap/slices/文本渲染的算法思路、`view_sprite` 多帧标尺网格与 1568px 客户端适配常量、内嵌像素画规则的 instructions、对真实 Aseprite 跑集成测试的方法。

- **[sloplink/aseprite-mcp](https://github.com/sloplink/aseprite-mcp)**（Node + Lua 扩展）
  借鉴：live WebSocket 桥接协议与双向 HMAC-SHA256 认证（协议 v2 原样沿用）、sprite guard、自动备份、watch 协作、selection 集成；`extension/sha256.lua` 与认证/dialog 流程逐段移植自其 `plugin.lua`/`handlers.lua`；`pixel_map`（palette + rows + stamps + place + file 侧信道）token 高效协议；OKLCH 感知均匀色阶与光源方向感知的选择性描边；零依赖 PNG 编码器与 critique 五联评审图；server/extension/protocol 版本握手；三层测试体系。本项目的颜色引擎与 PNG 光栅化直接移植自此。其 `run_lua` 的 `load()` 路径还证明了扩展内 eval 的可行性，是 M2 eval 单源模型的前提。

- **[ayigityol/aseprite-mcp](https://github.com/ayigityol/aseprite-mcp)**（TypeScript）
  借鉴：细线像素算法（Bresenham/中点圆）与粗线 `app.useTool` 原生笔刷的双路径取舍、`execFile` 参数数组无 shell 执行、pcall 包裹与结构化结果协议、snake/camel 参数兼容、附 "Possible solutions" 的错误响应。

- **[ilhamdoanggg/aseprite-mcp](https://github.com/ilhamdoanggg/aseprite-mcp)**（TypeScript）
  借鉴：stdio + StreamableHTTP 双传输思路、`inspect_sprite` 全量状态 dump。其执行层缺陷（Image 参数序、shell 注入等）已在设计文档中记录并规避。

同时感谢：

- **[Igara Studio](https://www.aseprite.org/)** 的 Aseprite 及其 Lua Scripting API——所有能力的根基。
- **Lj Miranda** 的 [Draw Me a Swordsman](https://ljvmiranda921.github.io/notebook/2025/07/20/draw-me-a-swordsman/) 基准，启发了面向 LLM 的像素画工具面设计。
- **[Lospec](https://lospec.com/palette-list)** 社区调色板生态。
- **Pixel Composer（Tanasart）**：gen_noise、gen_quantize、gen_displace 与参数周期化驱动器的设计参考了其周期噪声、边界感知 Bayer 量化与置换算子的参数化思路，C++ 实现为 fork 内独立重写，详见根目录 `src/fork/fx_op.cpp`。
- 付费 [aseprite-mcp-pro](https://y1uda.itch.io/aseprite-mcp-pro) 展示了 Godot 同步等特性方向（本项目独立实现，未使用其代码）。

若本项目复用了上述仓库的代码片段，均遵循其 MIT 许可并在此署名。如有遗漏或署名不当，欢迎提 issue 修正。

## License

MIT