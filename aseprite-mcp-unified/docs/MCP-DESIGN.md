# Aseprite MCP 参考实现审计与统一重构设计

日期：2026-12-20（2026-12-21 迁入本仓库 docs/）
范围：四个上游参考实现——diivi/aseprite-mcp、sloplink/aseprite-mcp、ayigityol/aseprite-mcp、ilhamdoanggg/aseprite-mcp（审计时为 `../ref/` 下的干净克隆；**吸收完成后本地克隆已删除**，如需重审从各 GitHub 仓库重新拉取，见 README 致谢）
证据基准：各仓库源码 + 本仓库 Aseprite 本体 `src/app/script/*_class.cpp`（Lua API 绑定层）

---

## 0. 结论摘要

四个实现分属两种执行模型，**互补而非竞争**：

| 仓库 | 上游 | 语言 | 执行模型 | 工具数 | 一句话定位 |
|---|---|---|---|---|---|
| diivi/aseprite-mcp（原 `ref/mcp`） | Python 3.13 + FastMCP | batch 子进程（每调用冷启动） | 123 / 18 类 | 工具面最全的"像素画算法库" |
| sloplink/aseprite-mcp（原 `ref/aseprite-mcp`） | Node + Lua 扩展 | live WebSocket 桥接运行中的编辑器 | 24 | 工程化最好：安全/undo/协作/备份 |
| ayigityol/aseprite-mcp（原 `ref/js-mcp`） | TypeScript | batch 子进程（async execFile） | 43 / 11 类 | 干净的 batch 基线，原生笔刷双路径 |
| ilhamdoanggg/aseprite-mcp（原 `ref/ts-mcp`） | TypeScript | batch（execSync 阻塞 + shell 拼接） | 18 | 缺陷密集，仅 HTTP transport 与全量 inspect 可取 |

**核心判断**：

1. 不做四选一。统一为**一个 TS 服务器 + 双执行后端**（live 桥接优先，batch 无头兜底），工具 schema、像素文本协议、颜色引擎、安全策略全部共享。
2. `ts-mcp` 的实现退役（致命 bug 见 §3.1，测试全 mock 所以从未暴露）；`js-mcp` 单体退役但保留三处设计；Python 版保留为**算法参考与 batch 测试 oracle**，不并入运行时；sloplink 桥接作为 **live 骨架与安全模型**。
3. 增强方向对标付费 aseprite-mcp-pro（129 工具，产品页快照已提炼为 §5.1）：开源侧缺口集中在 **Godot/LDtk 导出、tilemap/text/tween 的 live 化、持久 batch worker、MCP resources/prompts**。

---

## 1. 现状盘点

### 1.1 ref/mcp（Python，diivi）— aseprite_mcp

```
MCP stdio ⇄ FastMCP ⇄ 生成 Lua 脚本 ⇄ aseprite --batch --script tmp.lua ⇄ 解析 stdout
```

- 执行器 `core/commands.py`：subprocess.run + 60s 超时（可配 `ASEPRITE_TIMEOUT_SECONDS`，对 inf/nan 回退默认值）；stdin=DEVNULL 防止吞掉 MCP stdio 管道；错误协议为脚本内 `print("ERROR:...")` 行（batch 模式 Lua 无法影响进程退出码，这是正确的变通）。
- 共享 Lua 片段库 `core/lua.py`，四个仓库中设计最讲究：
  - `FIND_LAYER`：BFS 全名精确匹配优先，再按 `group/child` 路径**最长前缀回溯**解析——正确处理 Aseprite 允许层名含 `/` 的边界（js-mcp 的递归查找做不到）。
  - `NORMALIZE_CEL`：把 cel 图像重锚定为画布尺寸 (0,0)，使所有工具可用 sprite 全局坐标，免 cel 偏移换算。
  - `ISOLATE_LAYER`：在克隆上隐藏其余层再 flatten，实现单层渲染。
- 独有工具面（其余三家均无）：
  - **文本**：`draw_text/measure_text/list_text_fonts`，位图 sprite-sheet 字体（font.json，多 sheet 共享基线、逐字形 override）+ TTF 无抗锯齿渲染，PIL 在服务端光栅化后合成（Aseprite Lua 无文本 API，这是唯一正解）。
  - **动画补间**：`tween_cel_positions_eased / tween_cel_opacity_eased / tween_cel_scale_eased / oscillate_cel_positions`（easing + 锚点缩放 + 正弦摆动）。
  - **抖动**：Bayer 4×4 有序抖动渐变/图案。
  - **质量**：`lint_sprite`（孤像素/离群块坐标）、`get_bounds`、`compare_frames`、`get_color_stats`、`audit_animation`、`animation_sanitize`。
  - **tilemap / slices / 9-patch / pivot**、原生滤镜（卷积/HSL/亮度对比度/反色/量化）、`render_onion_skin`、跨文件 `copy_layers_between_sprites`、本地 HTTP 预览服务器。
- 视觉反馈 `tools/view.py`：CLI 导出 sheet → PIL 合成**多帧 + 坐标标尺 + 像素网格**，以 MCP image content 直接回给模型；`MAX_SHEET_PX=1568` 防止客户端下采样糊化像素——这个常量是对 MCP 客户端图像管线的实测适配，值得保留。
- instructions 内嵌完整像素画规则（轮廓/光源/抖动禁用阈值/动画原则），连接即生效。
- 测试：pytest **对真实 Aseprite** 跑集成（conftest.py 明示 smoke/integration），31 个测试文件覆盖全部工具域。
- 弱点：每调用冷启动进程（Windows 实测约 300–800ms/次）；无 batch 合并工具（`run_lua_script` 是唯一逃逸口）；HSL 色阶感知均匀性差；无 live/undo/协作；`export_sprite` 默认 PNG 与输出扩展名不一致（README:310 自认的坑）。

### 1.2 ref/aseprite-mcp（sloplink）— live 桥接

```
MCP stdio ⇄ server.mjs ⇄ WS 127.0.0.1:9123 ⇄ Aseprite 扩展(plugin.lua+handlers.lua) ⇄ 运行中的编辑器
```

- **安全模型是四家最强**，逐条可移植：
  - 双向 HMAC-SHA256 challenge-response（`server.mjs:67` / `plugin.lua:96-136`），token 永不上 socket；token 文件 mode 600。
  - `run_lua` **双重 opt-in**：服务端 env `ASEPRITE_MCP_ALLOW_LUA=1` + 扩展 UI 勾选，缺一不可。
  - 路径策略：open/save 仅限图像扩展名 + 绝对路径；`file` 侧信道仅读 temp/白名单目录的 .json，先解析 symlink，错误信息不回显文件内容（`server.mjs:539-596`）。
  - **sprite guard**（`server.mjs:227-234`）：记住目标 sprite，艺术家切 tab 后下一次调用报错而非画错文件。
- **token 效率设计**：`pixel_map` = 单字符 palette + 文本 rows（约 1 token/2–4px，对比逐像素 set_pixels 的 ~10 token/px）；`stamps/place` 复用部件（可翻转）；`file` 侧信道让脚本生成的 rows 完全不过对话；`animation` 一次调用画全部帧、新帧默认拷贝前帧所以只传 delta rows；`batch` 把多操作合一次调用且**每 op 独立 undo step**。
- **颜色引擎 OKLCH**（`server.mjs:714-779`）：感知均匀色阶，阴影向 290°（紫）偏移、高光向 100°（黄）偏移，黄/橙经红转紫不经过绿——比 Python 的 HSL hue-shift 更符合像素画传统。selective outline（`server.mjs:887-931`）按左上光源方向决定描边明暗与色相。
- **视觉反馈**：零依赖 PNG 编码器（手写 CRC32+IDAT，`server.mjs:782-813`）；`view critique:true` 输出五联评审图（彩色/灰度/剪影/红绿色盲 deutan/1x 原大，`server.mjs:819-884`）——一张小图完成价值判断，比大图省 token。
- **协作与可靠性**：watch mode `changes`（只回艺术家自上次调用后改动的像素）、selection 集成（`rect:"selection"`）、自动备份（每 sprite 5 份/14 天/200MB 上限，只清理自己命名的文件）、undo/redo 进编辑器历史、版本握手（PROTOCOL=2 + MIN_EXTENSION 检查 + 扩展过旧警告）。
- 测试三层：mock Aseprite 里跑**真实 plugin.lua**（lua5.4+dkjson）的 e2e；真实 Aseprite batch 里跑**每个 extension handler**；server/package/CHANGELOG/extension 版本一致性。CI 覆盖 Node 20–24 × 三平台。
- 弱点：工具面窄（无 tilemap/slices/text/tween/dither/spritesheet CLI 导出/量化）；单客户端端口独占；依赖 GUI 运行 + 扩展安装 + 桥窗口保持打开；rows≤4096、WS payload 8MB（沙盒 Flatpak 下 >128×128 需 rect 分块）；无 HTTP transport。

### 1.3 ref/js-mcp（ayigityol）

```
MCP stdio ⇄ TS Server ⇄ async execFile(aseprite, ["-b", file, "--script", tmp]) ⇄ __RESULT__ JSON
```

- 执行器干净：execFile 参数数组（无 shell）、pcall 包裹、`__RESULT__` JSON 协议、30s 超时、10MB maxBuffer、临时文件 finally 清理。
- **笔刷双路径**（独有亮点）：thickness=1 走像素算法（Bresenham 线/中点圆，pixel-perfect）；thickness>1 走 `app.useTool{brush=Brush{size=N}}` 原生笔刷（`index.ts:1574-1832`）——细线保像素锐利、粗线保原生质感，是正确的取舍。
- 递归 findLayer 支持组；参数 snake/camel 双兼容（`index.ts:255-287`）；错误响应附 "Possible solutions" 列表（`index.ts:242-253`）——对 LLM 自修复友好。
- 弱点：101KB 单文件单体；`run_script` 无门控（任意 Lua 常开，`index.ts:963,2438`）；`luaEscape` 漏 `\0`（`index.ts:36-42`，Python 版有）；命名颜色走 `Color(name)` 是非法 Lua（`index.ts:300`）；**无视觉反馈工具**（模型看不到自己的作品）；无 pixel_map 文本协议；无 batch；74 个单测全 mock execFile，无真实 Aseprite 验证。

### 1.4 ref/ts-mcp（ilhamdoanggg）

```
MCP stdio / --port HTTP ⇄ dispatch map ⇄ execSync(`"${path}" -b --script "${tmp}"`) ⇄ [[OK]]/[[DATA]] 标记
```

- 仅两处可取：
  - **stdio + StreamableHTTP 双 transport**（`index.ts:588-629`），四家中唯一支持远程 MCP 客户端的思路（实现有缺陷，见 §3.1）。
  - `inspect_sprite` 全量状态 dump（层/帧/cel/调色板逐字段，`aseprite.ts:417-469`），比 get_sprite_info 更完整，适合做统一服务器的 verbose 模式。
- 其余实现质量问题密集，见 §3.1。**不建议作为任何基线。**

---

## 2. 同一功能的不同实现：取舍矩阵

| 功能 | Python mcp | sloplink 桥接 | js-mcp | ts-mcp | 采纳 | 理由 |
|---|---|---|---|---|---|---|
| 执行通道 | batch 子进程/调用 | live WS | batch execFile | batch execSync | **双后端**：live 优先 + 持久 batch worker | live 有 undo/协作；batch 可无头 CI/Docker |
| 像素文本协议 | draw_rows/read_rows（legend+outline） | pixel_map（palette+rows+stamps+place+file+erase 键） | 无 | 无 | **桥接格式**，并入 Python 的 outline 参数 | 桥接是超集；read↔draw 同格式往返两家都有 |
| 细线算法 | Bresenham+方形印章加粗 | app.useTool 原生 | Bresenham/中点圆 + useTool 双路径 | Bresenham（无加粗） | **js-mcp 双路径** | 细线 pixel-perfect、粗线原生笔刷 |
| 层查找 | BFS+组路径回溯 | 递归 findLayer | 递归 findLayer | 仅顶层索引 | **Python FIND_LAYER** | 唯一正确处理层名含 `/` |
| 色阶生成 | HSL hue-shift | OKLCH（阴影 290°/高光 100°） | 无 | 无 | **OKLCH** | 感知均匀，色相路径不经过绿 |
| 描边 | outline_cel + native 命令 | selout（光源方向感知）+ solid | outline 工具 | 无 | **selout 默认 + solid + native 兜底** | 选择性描边是像素画正解 |
| 视觉反馈 | 多帧 sheet+标尺+网格（PIL） | critique 五联图（零依赖 PNG） | 无 | 无 | **合并**：多帧+标尺+critique 面板 | 定位像素靠标尺，判断价值靠 critique |
| 错误协议 | ERROR: 行 | RPC ok/error JSON | __RESULT__ JSON | [[OK]] 标记 | **结构化 JSON + isError + solutions** | 行/标记协议无法携带结构化数据 |
| 安全 | escape(含\0)+traversal+超时 | HMAC+双 opt-in+目录白名单+guard | escape+execFile+pcall | shell 拼接（注入） | **桥接模型全套** | 见 §1.2 |
| 并发 | async subprocess | 单连接 pending map | async execFile | execSync 阻塞 | async + 每后端串行队列 | batch 同文件操作必须串行防写冲突 |
| 传输 | stdio | stdio | stdio | stdio+HTTP（缺陷） | **stdio + 修正版 per-session HTTP** | 远程客户端需要 HTTP |
| 测试 | 真实 Aseprite pytest | 三层（mock Lua/真实 batch/版本） | mock vitest | mock vitest | **桥接三层 + Python 真实集成** | mock 测不出 §3.1 那类 bug |
| 调色板预设 | 8 复古预设 | 命名持久化 + ramp | load_palette 文件 | 无 | **合并 + Lospec 导入** | 预设+持久化+社区生态 |
| tilemap/slices/text/tween/dither/lint | 有 | 无 | 仅 slices CRUD | 无 | **Python 算法移植到双后端** | 工具面最大的增量来源 |
| undo/备份/watch/guard/selection | 无 | 有 | 无 | 无 | **桥接** | live 独有，batch 用 checkpoint 近似 |

---

## 3. 缺陷清单（证据到行）

### 3.1 ts-mcp — 致命级，建议退役

1. **Image 构造参数序颠倒**。`aseprite.ts:219,243` 生成 `Image(colorMode, w, h)`；Aseprite 绑定为 `Image(width, height, colorMode)`（本体 `src/app/script/image_class.cpp:181-186`：`lua_tointeger(L,1)=w, (L,2)=h, (L,3)=mode`）。ColorMode.RGB=0 → width=0 被钳到 1、colorMode=画布高度值（非法枚举）→ 生成 1×N 残图或 nil。create_sprite 与所有补 cel 分支全坏。
2. **`app.useNewAlpha` 不存在**（`aseprite.ts:221`）。本体 script 目录无此属性（grep 0 命中），transparentBg 参数无效或触发 __newindex 报错。
3. **cel 空引用**。`aseprite.ts:240-245` 等：`local cel = layer:cel(f); local img = cel.image` —— cel 为 nil 时先崩，`if not img` 补救分支不可达。对无 cel 的层/帧绘画必崩。
4. **execSync + shell 字符串拼接**。`aseprite.ts:534,555`：`"${path}" -b --script "${tmp}"`；export 更把**用户可控的 file/output 路径**拼进 shell（`index.ts:480,490`）——路径含 `"` 或 `$(…)` 即命令注入（POSIX sh / Windows cmd 均成立）。且 execSync 阻塞事件循环 30–60s，HTTP 模式下整服务停摆。
5. **临时目录泄漏**。`aseprite.ts:546` 用 `unlinkSync` 删目录必失败，被 catch 吞掉 → 每次调用泄漏一个 mkdtemp 目录。
6. **参数静默失效**：floodFill 的 tolerance 未使用（`aseprite.ts:176-200`）；resizeCanvas 的 anchorX/anchorY 未使用（`aseprite.ts:391-402`）。
7. `which aseprite` 在 Windows 无效（`aseprite.ts:37`，应为 `where`）；get_pixel_color 默认 layer=0 → 恒返回 none（`index.ts:517`）。
8. **HTTP 多会话破损**：单个 StreamableHTTPServerTransport 实例共享给所有请求（`index.ts:605-617`），无 GET/DELETE 路由（SSE 通知流与会话终止缺失）。
9. 测试全 mock（`tests/aseprite.test.ts:9-17` mock 掉 child_process/fs），上述 bug 全部漏网——**这是"mock 测不出 API 契约错误"的典型案例**。

### 3.2 js-mcp — 可修级

1. `run_script` 无门控，任意 Lua 常开（`index.ts:963,2438`）。对照桥接双 opt-in。
2. `luaEscape` 漏 `\0`（`index.ts:36-42`）。
3. 命名颜色生成 `Color(red)` 非法 Lua（`index.ts:300`）；应仅接受 hex/数值/RGBA 对象。
4. 无视觉反馈、无 pixel_map、无 batch → token 效率与自迭代能力弱。
5. 30s 超时硬编码；`open_sprite` 实为 get_sprite_info 别名（`index.ts:1031-1034`），batch 无状态下可接受但需文档明示。

### 3.3 Python mcp — 设计级短板

1. 每调用冷启动子进程，无会话/常驻 worker；动画类工具逐帧调用时延迟线性放大。
2. 无 batch 合并（run_lua_script 是唯一逃逸口，且无门控——与 js-mcp 同病）。
3. HSL 色阶 → 换 OKLCH。
4. `reject_traversal` 只防 `..` 分量，绝对路径不限（`core/commands.py:22-37`，文档自认"targets traversal only, not access scoping"）→ 统一服务器应加目录策略。
5. `export_sprite` 格式默认 PNG 与扩展名脱节（README:310）→ 按扩展名推断格式。

### 3.4 sloplink 桥接 — 能力边界

1. 工具面窄（§1.2）；单客户端端口独占；GUI + 扩展 + 窗口常开依赖；rows≤4096 / WS 8MB；无 HTTP。
2. 这些是**边界而非 bug**，统一架构中由 batch 后端与 HTTP transport 补齐。

---

## 4. 统一架构提案

### 4.1 设计原则

1. **一个工具 schema 层，两个执行后端，能力协商**。工具声明所需 capability，服务器按当前后端过滤工具列表；live 已连接时优先 live，否则 batch 兜底（可配置强制）。
2. **像素协议 / 颜色引擎 / 光栅化 / 安全策略与后端无关**，抽为 core 共享。
3. **Lua 算法单源**：batch 脚本与扩展 handlers 引用同一份 snippet 库（Python `core/lua.py` + 桥接 `handlers.lua` 合并），杜绝两套实现漂移。
4. 语言选 **TypeScript**：桥接协议资产在 JS/Lua；MCP TS SDK 成熟；Python 算法主体是 Lua 字符串，移植成本低；唯一真实迁移成本是 PIL（view 合成/TTF）→ 零依赖 PNG 编码器（桥接已有）+ 位图字体先行，TTF 可选 opentype.js。Rust/C++ 重写此 IO 密集胶水层无收益——像素热循环本来就在 Aseprite 的 C++/Lua 内。

### 4.2 结构

```
aseprite-mcp-unified/
├─ src/
│  ├─ protocol/        # MCP server；stdio + per-session StreamableHTTP（token 鉴权）
│  ├─ core/
│  │  ├─ pixelmap.ts   # rows/palette/stamps/place/file 编解码 + read↔draw 往返
│  │  ├─ color.ts      # OKLCH ramp / 量化 / Lospec 预设
│  │  ├─ raster.ts     # 零依赖 PNG；view(多帧+标尺+网格) / critique / onion / lint
│  │  └─ security.ts   # 路径策略 / luaEscape(含\0) / token+HMAC / run_lua 双 opt-in
│  ├─ backend/
│  │  ├─ types.ts      # Backend 接口 + capability flags + 每后端串行队列
│  │  ├─ live/         # WS 协议 v2+（桥接移植）+ 版本握手 + sprite guard
│  │  └─ batch/        # 持久 worker（首选）+ per-call fallback + checkpoint 事务
│  ├─ tools/           # canvas/draw/layer/frame/palette/fx/anim/tilemap/slice/text/export/inspect/quality/session
│  └─ lua/             # 共享 snippet 库（FIND_LAYER/NORMALIZE_CEL/ISOLATE_LAYER/HSL→OKLCH…）
├─ extension/          # Aseprite Lua 扩展（桥接 handlers + 移植算法）
└─ test/               # 三层：mock-Lua e2e / 真实 Aseprite batch / 版本一致性 + golden image
```

### 4.3 关键机制

**持久 batch worker（四家皆无，最大性能增量）**

```
aseprite -b --script worker.lua
worker.lua: while true do local line = io.read("*l"); if not line then break end
            local cmd = json.decode(line); dispatch(cmd); print(json.encode(result)) end
```

- 消除每调用冷启动；sprite 常驻内存，显式 save；服务器侧 supervisor 管理超时/崩溃重启。
- 崩溃恢复：worker 死亡 → 重启 → 未 save 的内存态丢失 → 返回明确错误而非静默；配合 checkpoint（save-copy 到 temp）实现 batch 侧"原子事务"近似。
- 风险：io.read 阻塞与 Aseprite batch 事件循环的交互需实测验证（M1 第一个 spike）。

**能力协商**

| capability | live | batch | 工具示例 |
|---|---|---|---|
| undo/history | ✓ | ✗（checkpoint 近似） | history |
| watch/selection/guard | ✓ | ✗ | changes, selection |
| autosave 备份 | ✓ | ✗（checkpoint 替代） | backups |
| headless CI/Docker | ✗ | ✓ | 全部 drawing/export |
| 实时预览 | ✓ | 导出文件 | view |

**安全（桥接模型全套）**：live 走 HMAC；batch 走 execFile + luaEscape(含\0) + 目录策略；`run_lua` 双 opt-in；file 侧信道白名单 + symlink 解析 + 错误不回显内容。

**错误协议**：统一 `{ok, result|error}` → MCP `isError` + solutions 提示（js-mcp 风格），错误消息携带可执行的下一步（如"层不存在 → 先 list_layers"）。

### 4.4 工具面规划（约 90–110 个）

- 以桥接 24 工具为 live 基座（pixel_map/set_pixels/draw/clear/layer/frame/copy/animation/outline/history/save/batch/read_pixels/palette/sprites/backups/selection/changes/view/status/help/open/new_sprite/run_lua）。
- 从 Python 移植：text(3)、tween/easing/oscillate(5)、dither(2)、quality/lint/bounds/diff/stats(6)、tilemap(5)、slices(5)、native fx(7)、scene copy(1)、export spritesheet/layers/tag/animation(4)、palette presets/quantize/remap(4)。
- 命名去 `aseprite_` 前缀（MCP 服务器名已隔离命名空间），域分组与桥接 ops 对齐，batch 内 op 名与工具名一致。
- 每个工具 zod schema + capability 标注 + 双后端一致性测试。

---

## 5. 功能增强清单（四家皆无）

按价值排序，结合本地游戏管线（Godot/Vulkan、ref/ldtk 已在参考集）：

1. **Godot 导出**：SpriteFrames .tres + atlas、AnimationPlayer、TileSet .tres；保存即同步（对标付费 Pro 的核心卖点，开源缺口）。
2. **LDtk / Tiled tilemap 导出**：tilemap 层 + tileset → .ldtk / .tmj，接 ref/ldtk 工作流。
3. **持久 batch worker**（§4.3）。
4. **Lospec 调色板导入**：按名称拉取 + 离线包内置（PICO-8/Endesga-32/Sweetie-16 等），与命名持久化合并。
5. **MCP resources / prompts**：四家都只用了 instructions。暴露 `sprite://` 资源（打开的 sprite 列表/缩略图）、调色板库资源；prompts 提供像素画工作流模板（角色/_tileset/图标/动画）。
6. **对称绘画模式**：live 侧 symmetry 轴（不只是 copy 镜像），画一半实时镜像。
7. **HTTP 多会话修正**：per-session transport + GET/DELETE SSE 路由 + token 鉴权（ts-mcp 的思路，正确实现）。
8. **原子事务**：live 用 app.transaction 包裹 batch 内多 op 可选合并为单 undo step；batch 用 checkpoint 回滚。
9. **进度通知**：长导出/多帧动画走 MCP progress notifications。
10. **text/tween/dither/onion/lint/tilemap/slices 的 live 化**（§4.4 移植的自然结果）。
11. **Aseprite 1.3.18 权限弹窗适配**（Pro v1.3.0 已处理；扩展首次联网许可）。
12. **跨 sprite 场景拷贝 live 版**（Python 有 batch 版，live 无）。

### 5.1 aseprite-mcp-pro 对标（129 工具/16 类目，自 list.txt 提炼后源文件已删除）

对标基准：付费产品 $10 买断，Node/TS + WS 扩展桥接，与本项目同架构（v1.3.0 增 Godot 自动同步）。当前 56 工具逐类目核对结果：

| Pro 类目 | 我们现状 | 剩余缺口 |
|---|---|---|
| Sprite（create/save/resize/crop/screenshot） | 全覆盖（create_sprite/resize/crop + view） | 无 |
| Drawing（像素/线/矩形/椭圆/填充） | 全覆盖 | **对称绘画、抖动、笔刷描边** |
| Layer（增删/透明度/混合/组） | 增删+属性覆盖 | **层重排序、混合模式** |
| Animation（帧/标签/时长） | 全覆盖（含 tween/oscillate） | **帧间插值**（GhostFrames 式） |
| Palette（10 Lospec 预设/ramp/量化/取色） | 全覆盖（预设/ramp/extract/quantize/remap） | **调色板排序** |
| Selection | live select 覆盖矩形/椭圆 | **按颜色选择**（batch 无选择能力，维持现状） |
| Export（PNG/sheet/GIF/层/标签） | 全覆盖 | 无 |
| Godot（.tres/TileSet/自动同步） | 无 | **M4 首项**（含 AtlasTexture/TileSet/自动同步） |
| Analysis（统计/帧对比/动画审计） | stats/compare/lint 覆盖 | 动画审计并入 lint 即可，不单开 |
| Transform（flip/rotate/shift 环绕） | 无 | **flip/rotate/shift（平移环绕边）** |
| Templates（角色模板/瓦片网格模板） | 无 | 可用 prompts 技能替代，低优先 |
| Editor（run_lua） | 已有（双重 opt-in 门控更严） | 无 |

**结论**：真正剩余的增量 = Godot 导出（M4）+ Transform 三件套 + dither/symmetry/palette sort/层重排/帧插值（各一小批）。模板类与 screenshot 类不值得做。

---

## 6. 取舍总结

| 对象 | 处置 | 保留什么 | 丢弃什么 |
|---|---|---|---|
| ts-mcp | **退役** | HTTP transport 思路、inspect_sprite 全量 dump | 全部执行层（§3.1 九项） |
| js-mcp | **退役单体** | useTool 双路径、snake/camel 兼容、错误 solutions | 101KB 单体、无门控 run_script |
| Python mcp | **算法参考 + 测试 oracle** | 全部 Lua 算法、FIND_LAYER、view 标尺、真实集成测试法 | Python 运行时、PIL 依赖、HSL ramp |
| sloplink 桥接 | **live 骨架** | 协议/安全/guard/autosave/watch/critique/OKLCH/三层测试 | 单客户端限制（HTTP 补）、窄工具面（移植补） |

统一功能裁决见 §2 矩阵。原则：**像素协议与颜色取桥接，算法广度取 Python，笔刷路径取 js-mcp，传输思路取 ts-mcp，安全与测试取桥接**。

---

## 7. 重构路线图

| 阶段 | 内容 | 验收 |
|---|---|---|
| M0 | 本文档 + 方向确认 | 用户确认双后端路线 |
| M1 | 骨架：统一 server + batch worker（含 io.read spike）+ core(pixelmap/color/security) + 20 核心工具 + 三层测试脚手架 | 真实 Aseprite e2e 全绿；worker 冷启动消除实测 |
| M2 | live 后端：协议/扩展移植 + guard/autosave/watch/undo + 能力协商 + 双后端路由 | 同一工具双后端结果一致性测试 |
| M3 | 算法移植：fx/anim/tilemap/slices/text/quality → 共享 Lua + TS raster | 逐工具 golden image 回归 |
| M4 | 特色：Godot/LDtk 导出、Lospec、resources/prompts、HTTP 多会话、对称绘画 | 各特性端到端 demo |
| M5 | 打包：npm + .aseprite-extension + Docker（batch CI 模式） | 三平台安装冒烟 |

每阶段独立可交付；M1/M2 完成即已超越任一单家实现。

进度（2026-12-21）：M0–M3 完成（82 工具）；M4 进行中——Lospec 导入（lospec_import）、Godot 4 SpriteFrames 导出（export_godot，含逐帧时长倍率）、LDtk 1.5.3 导出（export_ldtk，tileId 与 tileset PNG 格位对齐）、MCP resources（像素画规则 + 调色板预设）与 prompts（critique/animation/game_export 三工作流）已交付；剩余 HTTP 多会话。M5 未开始。运行时架构裁决见 RUNTIME-ARCH.md（不引入 Python sidecar）。

---

## 8. 风险与兼容性

- **WebSocket Lua API** 需 Aseprite 1.3.14+；本仓库源码含 `src/app/script/websocket_class.cpp`，自建版本可用。官方旧版只能走 batch 后端——能力协商正好覆盖。
- **Lua 5.3/5.4 差异**：桥接已处理 randomseed（plugin.lua:27-30）；共享 snippet 库需保持双版本兼容。
- **batch worker 阻塞**：io.read 与 batch 事件循环交互需 M1 spike 验证；失败则回退 per-call + 进程池预热。
- **大图传输**：WS maxPayload 8MB / rows 4096 上限 → file 侧信道 + rect 分块（桥接已有方案，沿用）。
- **Windows 路径**：一律 execFile 参数数组，杜绝 ts-mcp 式 shell 拼接；luaPath 统一正斜杠。
- **单客户端端口独占**：HTTP transport 或 WS 多路复用解决；M4 前文档明示限制。
- **上游同步**：四仓库均为干净克隆，重构在独立新目录进行，ref/ 保持只读参考，便于 diff 上游更新。

---

## 附录：证据索引

| 论断 | 位置 |
|---|---|
| Image(w,h,mode) 绑定 | 本体 src/app/script/image_class.cpp:181-186 |
| newCel position 缺省落 (0,0) | 本体 src/app/script/sprite_class.cpp:470 + point_class.cpp:54-57 |
| ts-mcp Image 参数序颠倒 | ref/ts-mcp/src/aseprite.ts:219,243 |
| ts-mcp app.useNewAlpha 不存在 | ref/ts-mcp/src/aseprite.ts:221；本体 script 目录 grep 0 命中 |
| ts-mcp shell 注入 | ref/ts-mcp/src/aseprite.ts:534,555 + index.ts:480,490 |
| ts-mcp 测试全 mock | ref/ts-mcp/tests/aseprite.test.ts:9-17 |
| js-mcp 双路径笔刷 | ref/js-mcp/src/index.ts:1574-1832 |
| js-mcp run_script 无门控 | ref/js-mcp/src/index.ts:963,2438 |
| Python FIND_LAYER 回溯 | ref/mcp/aseprite_mcp/core/lua.py:22-55 |
| Python 真实集成测试 | ref/mcp/tests/conftest.py:1-10 |
| Python view 1568px 适配 | ref/mcp/aseprite_mcp/tools/view.py:22 |
| 桥接 HMAC 双向 | ref/aseprite-mcp/server.mjs:67 + extension/plugin.lua:96-136 |
| 桥接 OKLCH ramp | ref/aseprite-mcp/server.mjs:714-779 |
| 桥接 critique 五联 | ref/aseprite-mcp/server.mjs:819-884 |
| 桥接 sprite guard | ref/aseprite-mcp/server.mjs:227-234 |
| 桥接 file 侧信道策略 | ref/aseprite-mcp/server.mjs:539-596 |
| 桥接三层测试 | ref/aseprite-mcp/README.md:265-283 |
| 付费 Pro 对标 | ref/list.txt（129 工具/Godot 同步/10 Lospec） |