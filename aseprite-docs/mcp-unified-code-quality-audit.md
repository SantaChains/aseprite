# aseprite-mcp-unified 代码质量与逻辑/数学/交互审计报告

日期：2026-12-28
审计对象：`aseprite-mcp-unified/`（主力 MCP：41 个非测试 `.ts` 文件约 12,000 行 + `extension/main.lua` 677 行、`sha256.lua` 82 行；28 个测试文件，基线 vitest 208/208 通过）
审计范围说明：按用户指示「阅读主力即可，总结后继续」，本报告只覆盖 unified，不含 gamefx-mcp（后者 B20–B32 已在上一轮单独处理）。

## 1. 方法与判据

1. **逐行阅读 + 交叉追踪**：从 `src/index.ts`、`server.ts`、`backend/{router,live,batch}.ts`、`http.ts` 到全部工具域（`src/tools/*.ts`）、纯函数核心（`src/core/*.ts`）和 Lua 桥（`extension/main.lua`）全量阅读，跟踪参数校验 → Lua 生成 → 传输 → 结果解析 → 副作用/自动备份整条链路。
2. **以本仓库 C++ 源码为 API 语义准绳**：对 `app.color`、`Layer.isImage`、`Image:putPixel`、`app.activeSprite`、`app.transaction`、`Sprite:newCel`、`app.open`、`BlendMode`、`convMatr` 白名单、`Tileset` 索引等争议点逐一查 `src/app/script/*.cpp`、`src/app/context_access.h`、`data/convmatr.def`，不靠记忆猜 API。
3. **区分真 bug、AI 常见坏味道与合理防御**：
   - AI 常见错误在本项目中典型表现为：① 幻觉 API 或错误注释（已被 C++ 证伪的注释却留在代码里误导后人）；② 字符串嗅探代码行为（`body.includes("app.activeSprite =")`）；③ 同一常量/算法复制两份各自漂移（token 路径、`nearest` 调色板查找）；④ 写了半截的死字段/未用 import（`onStatus`、`LiveEndpoint`、两处 `is_related` 之外的冗余判断）；⑤ 伪防御（恒真 else 条件、无意义的逐元素 `pcall`、删完 cel 再判一次删 cel）；⑥ 描述/提示词与实现各说各话（`res://` 路径说明、`rect` 参数名、`save(app.activeSprite)`）。
   - 合理边界防御（schema `min/max`、路径沙箱、Origin/token 校验、`expect` 守卫、`STATUS_MAX` 布局截断、颜色模式白名单）全部保留，不为“看起来干净”而削弱安全或稳定性边界。
4. **数学专项核查**：核对三角函数相位、缩放与分条像素预算公式、HSL/HSV 分量混用、字符像素布局 advance、色彩空间距离与索引映射、SHA-256 常量与位运算填充。

## 2. 结论概览

| 分级 | 数量（台账编号） | 核心风险 |
|---|---|---|
| 高严重度 | B34–B40、B42（8 组） | 未监听 `error` 可崩掉整个 MCP 进程；并发双开无头 Aseprite 子进程泄漏；413 变 ECONNRESET；8MB WS 帧撑爆断桥；只读工具切走画师活动页且 `expect` 守卫被自身嗅探清空而形同虚设；BTA 丢 cel 坐标全错位；按组内层渲染出空白图；`copy_frame` 同帧自删/覆盖失效 |
| 中严重度 | B41、B43–B48（7 组） | 排序/重排漏组内图层或拆成两个撤销事务；quantize 把像素量化成透明索引；`export_godot` packed 重排导致源帧映射错位；`text` 参数无上限卡死 Node 事件循环；`main.lua` `watch` 污染 `_G`、强引用数组泄漏已关闭 sprite；客户端配置 JSON 解析失败被静默清成 `{}` |
| 低严重度 / 冗余 / 伪防御 / 文档漂移 | B49（1 组，多点） | `parseResult` 行中 marker 误匹配、恒真 else 分支、`--noUnusedLocals` 5 处死代码、伪协议日期、raster 内循环海量临时数组、`run_lua` 回退 batch 与过时注释 |
| 核查后排除的误报与设计事实 | 17 项（见 §5） | `putPixel(Color)`、`Layer.isImage`、`app.color` 警告、`newTag` 位置参数警告、`#ts` 索引、卷积 39 项白名单、SHA-256 等均核实无误，不改；另附修复期 C++ 源码核实事实 |

---

## 3. 查实缺陷明细与修复方案

### B34 [高] live 桥 WebSocket 生命周期与跨连接 pending 隔离（`src/backend/live.ts`）

- **位置**：`live.ts:80, 145-147, 157-217, 293`。
- **证据与问题**：
  1. `onConnection` 只监听 `ws.on("message")` / `close`，未监听 `ws.on("error")`。`ws` 是 EventEmitter，未监听的 `error` 事件直接抛成 `uncaughtException` 使 MCP 进程崩溃。
  2. `isConnected` 只看 `this.client !== null`，不看 `readyState === WebSocket.OPEN`；CLOSING 状态的 socket 会接命令，`ws.send` 非 OPEN 且无回调时静默丢弃，命令干等到超时。
  3. `pending` Map 挂在 backend 实例上而非连接上：旧 socket 被新 socket 替换（`this.client.close()`）时旧 pending 不清理；非当前 socket 发来的响应也能 resolve 当前 `pending`（跨连接串话）。
- **修复**：`ws` 挂 `error` 监听并安全关闭；`isConnected` 校验 `readyState`；`pending` 记录所属 `ws` 或按连接隔离，替换/关闭连接只 reject 该连接的 pending，`message` 处理要求 `ws === this.client`。

### B35 [高] BatchBackend 并发初始化与进程管理竞态（`src/backend/batch.ts`）

- **位置**：`batch.ts:106-152` 及 `exec` catch。
- **证据与问题**：
  1. `ensureWorker` 在 `this.worker` 为空后先 `await mkdtemp`、`await writeFile` 再 `spawn`。两个并发首次 `exec` 同时穿过 `if (this.worker) return`，spawn 两个无头 Aseprite，后写的覆盖 `this.worker`，前一个子进程永久泄漏（持有 9123 以外的资源与临时目录）。
  2. `this.inFlight: ChildProcess | null` 单槽被 `cli()` / `execProcess()` 并发覆盖，`close()` 只能杀掉最后一个子进程。
  3. `exec` 的 catch 里任何失败（包括参数/preDispatch 阶段错误）都调 `teardownWorker()`，可能误杀共享的健康 worker。
  4. 小清理：`[...["-b"], ...]`、`join(workerScriptPath, "..")`、内联 `import("./types.js")`、worker 初始化后未查 `this.closed`。
- **修复**：引入 `workerInit: Promise<void> | null` 做单例初始化去重（失败清空允许重试）；`inFlight` 改 `Set<ChildProcess>`，`close` 清理全部；只对确属 worker 通信失败的错误 teardown；修小项。

### B36 [高] HTTP 请求体编码、413 响应与回环/关停（`src/http.ts`、`src/index.ts`）

- **位置**：`http.ts:37-53, 66, 163, 194`；`index.ts:120, 135-138`。
- **证据与问题**：
  1. `data += c`（字符串拼接 Buffer）对每个分块单独做 UTF-8 解码，跨 chunk 的中文/emoji 被切成乱码导致 `JSON.parse` 失败或脚本损坏。
  2. 超限立即 `req.destroy()`：销毁底层 TCP socket 后 `res.end` 无法送达，客户端拿到 `ECONNRESET` 而不是设计的 HTTP 413 JSON。
  3. 回环正则 `/^(127\.0\.0\.1|localhost|\[::1\])$/` 不匹配 Node 实际传入的裸 `::1`（IPv6 localhost 直连时 Host 校验失败）。
  4. `httpServer.close()` 没有 `closeAllConnections()` 兜底，`--http` 模式 SIGINT/SIGTERM shutdown 无超时保护，keep-alive 连接可挂住进程退出；405 的 JSON-RPC code 写成 `-32603`（Internal error）应为 `-32600`（Invalid Request）。
- **修复**：Buffer 数组收集后 `Buffer.concat`；超限置 `tooBig` 标记停止累积（内存有界），在流结束时返回 413 JSON 并正常收尾；抽统一 `isLoopbackHost`（支持 `::1`、`[::1]`、`localhost`、`127.*`）；`closeAllConnections` + 有界 shutdown 超时；405 code 改 `-32600`。

### B37 [高] 像素读取与 `view_sprite` 预算公式（`drawing.ts`、`slices.ts`、`raster.ts`、`view.ts`）

- **位置**：`drawing.ts:117-146`、`slices.ts:128`、`raster.ts:49-51, 60+`、`view.ts:44`。
- **证据与问题**：
  1. `read_pixels` / `get_slice_pixels` 一次 `hex_rows` 拉全区域。1024×1024 每像素 8 字符 hex 约 8.6MB 字符串，超过 live WS `maxPayload: 8MB`（`live.ts:107`）直接以 1009 关闭桥连接；batch 也易顶爆输出缓冲。且没有工具侧像素上限。
  2. `renderRowChunk` 写的是 `MAX_VIEW_PIXELS / (gw * scale)`，但 `renderView` 输出像素数是 `(gw*scale)*(rows*scale)`，分母少乘了一个 `scale`，算出的行块高度会超出 `renderView` 自身预算而报错。
  3. `critiqueSheet` 实际输出宽度约为 `gw*(4*scale + 1) + 24`（5 个面板拼接），`renderRowChunk` 和 `view.ts` 的 `1568` 阈值判断都没算面板放大宽度；4096 宽图在 critique 下会分配上百 MB 并返回大量 base64 图片撑爆模型上下文。
  4. `view.ts` 即使用户显式传了 `scale`，也按 `1568` 阈值静默改小，用户拿到的尺寸与请求不符且无提示。
  5. `view_sprite` 未校验 `frame` 范围。
- **修复**：TS 内部按单条 ≤400k 像素水平分条多次 `runBody` 拉取拼接（工具入参/返回结构不变），并设单工具总像素硬上限与明确报错；`renderRowChunk` 按实际输出宽度（含面板宽与 `scale²`）计算行高；`critiqueSheet` 加像素预算保护；显式 `scale` 不被静默改小（超预算分条返回或明确报错提示）；补 `frame` 校验。

### B38 [高] `luaOpen` 只读副作用与 `target` 字符串嗅探（`common.ts`、`live.ts`）

- **位置**：`src/tools/common.ts:19-31`、`src/backend/live.ts:293`。
- **证据与问题**：
  1. `luaOpen` 每次末尾执行 `app.activeSprite = spr`，未打开时 `app.open(path)` 本身（经 C++ `load_sprite_from_file` → `OpenFile` 核实）也会切走 `ctx->activeDocument()` 并在 GUI 永久留下标签页。因此 `get_sprite_info`、`view_sprite`、`read_pixels`、`get_palette`、`lint_sprite`、`list_layers` 等只读工具会把画师正在看的标签页切走。
  2. `LiveBackend.exec` 用 `body.includes("app.activeSprite =") || body.includes("Sprite(")` 判断要不要清空 `this.target`。因为 `luaOpen` 恒含 `app.activeSprite = spr`，几乎所有 mutating 调用结束后 `this.target` 都被清成 `null`，下一次调用又从 `_info` 重新 adopt 当前活动页——跨调用的 `expect`（防画错画布守卫）基本形同虚设。
- **修复**：`luaOpen(path, opts?: { preserveActive?: boolean })` 在只读模式下记录 `prevActive` 并在 Lua 尾部恢复（兼容 body 抛错外的正常路径，只读 body 本身由工具保证不改 active）；只读工具全部传 `preserveActive: true`；`LiveBackend` 弃用字符串嗅探，改由桥 `_eval` 返回权威 `activeSpriteId`（`main.lua` `_eval` 附带 `app.sprite` 的 `idOf`），服务端据此精确同步 `this.target`；当桥未返回该字段（旧测试桩 `FakeExtension`）时保留原 `_info` adopt 兼容路径。

### B39 [高] `export_bta` 丢 cel 偏移与色彩模式错误（`src/tools/export.ts`、`src/core/bta.ts`）

- **位置**：`export.ts:242-315, 337-368`。
- **证据与问题**：
  1. Lua 采集了 `x = cel.position.x, y = cel.position.y` 放进 `cell`，但 TS 打包只用 `cell.w, cell.h`。BTA v2 格式本身没有帧内偏移字段，非全画布或带位移的 cel 重建后全部落在 `(0,0)` 且尺寸缩成 cel 尺寸。
  2. GRAYSCALE 分支用 `app.pixelColor.rgbaR(img:getPixel(...))` 解灰度值（与项目自带 `COLOR_HELPERS` 注释冲突，GRAY 像素打包值与 RGBA 通道语义不同）；INDEXED 分支固定取 `spr.palettes[1]` 且不处理 `spr.transparentColor`。
  3. `parseBta` 自检（`export.ts:377`）未包 `try/catch`，自检异常会把已写好的文件报成整个工具失败且无产物说明。
- **修复**：Lua 侧统一先把 cel 合成到 `spr.width × spr.height` 的全画布 RGB 缓冲（RGB 且 cel 位置 `(0,0)` 尺寸等于画布时直接 `img.bytes` 快路径；其余 `Image` + `drawImage` 或按色彩模式逐像素映射 RGBA），保证 `w==spr.width, h==spr.height`；自检包 `try/catch` 并把自检结果写入返回字段。现有 e2e fixture 为 8×8 全画布 RGB，golden sha256 预期不变（实测验证）。

### B40 [高] `render_layers` 父组可见性、Layer userdata 键身份与异常恢复（`src/lua/snippets.ts:291-338`）

- **问题**：`is_related` 只沿 `parents[l]` 向上查目标层，漏掉祖先链。若目标在某 Group 内，把父 Group 隐藏后，Aseprite 中子层即使 `isVisible = true` 也不会被渲染 → 输出空白图。此外修复过程中真机验证暴露出更深一层根因：原实现 `parents` 以 `Layer` userdata 为表键，而 Aseprite `push_docobj` 每次访问都新建 userdata 包装，Lua 哈希表查找不走 `Layer.__eq`（`layer_class.cpp:65` 比较 `id()`），`find_layer` 返回的 `target` 与 `walk` 收集的 `l` 不是同一 Lua 对象 → `parents[target]` 为 `nil`，仅靠补 `tp` 循环仍会漏掉父组（真机 `GroupA want false` 实证）。另外 `img:drawSprite` 没有 `pcall` 包裹，渲染报错时图层可见性留在临时关闭状态，直接污染画师当前文档。
- **修复**：`flat` 改存 `{ l, parent = parentIdx }` 并按数字下标索引，用 `entry.l == target` 定位 `targetIdx`；`is_related(i)` 用数字下标同时覆盖目标自身、后代链与祖先链；用 `pcall` 包裹渲染，结束后恢复全部原可见性（仅在与当前值不同时赋值以减少脏标记），失败时 `error(err, 0)` 重抛。

### B41 [中] 调色板三处逻辑与事务错误（`src/tools/palette.ts`）

- `sort_palette`（265-353）：只遍历 `spr.layers` 顶层，Group 内子图层像素不重排，导致排序后子层颜色错乱；调色板重排（312-318）和像素重排（323-347）拆成两个 `app.transaction`，用户按一次 Ctrl+Z 只回滚一半（颜色直接错乱）；`remapped` 统计把索引未变的像素也算进去；亮度/饱和度比较混用了 HSV saturation 和 HSL lightness（未防 `mx==0` 除零）。修复：合成一个事务，递归遍历非 group、非 tilemap 图层；仅索引变化时计数；排序键统一用 HSV `(h, s, v)` 或 HSL `(h, s, l)` 同族指标并防除零。
- `quantize_palette`（136-150, 173）：自写 `nearest` 不跳过 `spr.transparentColor`，不透明像素可能被量化成透明索引而“消失”，且与共享 `palette_index` 重复实现。修复：复用跳过透明索引的最近色查找并加像素整数键 cache。
- `remap_colors`（229-230）：源色匹配忽略 alpha、替换后像素 alpha 用源 alpha 而非目标 `m[2].alpha`。修复：匹配含 alpha，输出 alpha 取目标色 alpha，并更新工具描述。

### B42 [高] 动画与帧操作四处缺陷（`src/tools/anim.ts`）

1. `copy_frame`（331-354）：`overwrite=false` 仍调 `Sprite:newCel`（C++ `sprite_class.cpp:455-520` 核实 `newCel` 内部先 `clearCel` 再 `addCel`，必覆盖已有 cel）；`source_frame == target_frame` 时先删目标 cel（即源 cel）再读源，直接清空该帧；`spr:newFrame()` 在 `app.transaction` 外（两步撤销）；`target_frame == nil` 追加帧时返回 `target = nil`。修复：源 cel 先克隆快照到临时表，所有删改和 `newFrame` 放进单个事务；`overwrite=false` 且目标已有 cel 时跳过该层；返回真实目标帧号。
2. `oscillate_cel_position`（248-250）：Y 偏移用 `math.cos(angle)`。结果在 `t=0` 就有满幅 Y 偏移，且与 X（`sin`）相差 90° 相位，画出来是椭圆轨迹而非同相波动。修复：Y 改用 `math.sin(angle)`，相位差交给 `phase_deg` 表达。
3. `tween_cel_scale`（203-219）：`replace=false` 遇已有 cel 静默跳过却按总帧数报告成功。修复：统计 `written` 和 `skipped` 如实返回，schema `replace` 补 `.describe()`。
4. `interpolate_frames`（375-395）：`normalize_cel` 在事务外修改文档破坏单步撤销；默认 `layerRef` 用 `spr.layers[1]` 可能是 Group（`newCel` 到组层报错或行为异常）。修复：移入事务内，默认层改 `resolve_layer(spr, nil)` 找首个非组层。

### B43 [中] 导出工具返回值、帧映射与 LDtk 边界（`src/tools/export.ts`、`prompts.ts`）

- `export_image` live 分支（44-48）只渲染第 1 帧（schema 加可选 `frame` 默认 1 并在描述写明），且 `img:saveAs(output)` 返回值不检查，`existsSync(output)` 可能命中上次残留的旧文件而误报成功；`export_layer`（160）、`export_ldtk`（534）同样不查 `saveAs` 返回值。修复：检查 `saveAs` 返回真值并验证目标文件存在/大小（导出前先删旧目标文件或比对 mtime 不可靠，直接 Lua 检查 `ok` 与 `app.fs.isFile`）。
- `export_layer`（163）只读导出却传 `{ mutating: true }` → 触发多余自动备份。修复：改 `{ mutating: false }`（配合 B38 只读 `luaOpen`）。
- `export_godot`（422-440）使用 `--sheet-type packed`，但 TS 按数组下标 `n-1` 映射源帧号。Aseprite packed 打包器会重排或合并重复帧，导致 Godot `SpriteFrames` 动画指向错误贴图区域，或 `frames.length !== d.frames` 直接报错。修复：改用顺序确定的 `"horizontal"`（每帧独立 AtlasTexture，可承受不同 trim 尺寸），同步 description 与 `prompts.ts` 字样。`godot.ts` 的 `res://${basename}` 仅在 `.tres` 位于 Godot 项目根目录时成立，修正 `prompts.ts` “按相对路径引用”的错误说法（保留 `batch.e2e.test.ts:614` 断言的 `path` 格式）。
- `export_ldtk`：非正方形 tile（`gw ~= gh`）无法被 LDtk 单标量 `gridSize` 表达，前置明确报错；默认查找 tilemap 层改递归支持组内层。

### B44 [中] 跨画布复制、位移空洞、删唯一帧、选区污染（`scene.ts`、`transform.ts`、`layers.ts`、`drawing.ts`、`fx.ts`）

- `scene.ts copy_layers_between_sprites`：直接两次 `app.open` 而不复用已打开的同名文档；事务前未显式钉 `app.activeSprite = spr_dst`，事务后也不恢复画师原活动页；45-48 已全量删目标 cel，53-57 又重复判断删一次（死代码）；`replace=false` 逻辑需与跳过一次对应。修复：复用已打开路径匹配 sprite，事务内钉住 `spr_dst` 并在事务后恢复原活动页，删重复代码，`replace=false` 跳过已有 cel。新建层扁平化到顶层属已知限制，写入描述。
- `transform.ts shift_cel`（118）：非环绕空洞填字面量 `0`。INDEXED 模式透明索引非 0 时，空洞被填成实色块。修复：按 `spr.colorMode` 填 `spr.transparentColor`（INDEXED）/ `app.pixelColor.graya(0,0)`（GRAY）/ `0`（RGBA 透明）。`rawCelLua` 补 `frame` 越界明确报错。
- `layers.ts remove_frame`：允许删掉唯一一帧。修复：`#spr.frames <= 1` 时拒绝并给出清晰提示。
- `drawing.ts activeLua`（23）：默认 `"spr.layers[1]"` 可能是 Group → 改 `resolve_layer(spr, nil)`。
- `fx.ts nativeBody`（19-32）：第 21 行 `app.activeSprite = spr` 与 `luaOpen` 重复；`region` 临时选区覆盖画师原选区，事务外 `deselect()` 既不还原旧选区，报错时也不清理。修复：Lua 保存原选区，`pcall` 包裹事务，结束恢复原选区（原无选区才 deselect），异常重抛。

### B45 [中] 文本/字体参数无上限与统计误差（`src/tools/text.ts`、`src/core/font.ts`）

- `size`、`bold`、`outline_width`、`letter_spacing` 无 `.max()`。`bold=1e6` 或 `size=10000` 进入 `dilate`/`layout` 循环直接吃光内存、卡死 Node 事件循环。修复：加合理上限（`size` ≤ 32、`bold` ≤ 8、`outline_width` ≤ 16，文本长度上限），并在工具描述写明。
- `font.ts:155` `charCodeAt(col)` 与 `layout` 的 codePoint 迭代不一致（增补平面字符不匹配）；`readCell:216` `"box"` advance 分支漏加 `letterGap`；`dilate` 注释“keeping counters open”与实际膨胀行为不符（修注释）。
- `text.ts:151` `drawn = #pts` 把越界未画的像素也算进 `drawn` → 改 `drawn = #pts - oob`（或累加实际落笔数）。

### B46 [中] `gridToPixelMap` 超 62 色静默丢色（`src/core/pixelmap.ts`、`drawing.ts`）

- 单字符键最多 62 个（字母数字等），第 63 种及以后颜色被静默映射为 `"."`。在 `pixel_map` 协议里 `"."` 表示“保持原像素不动”：原地回贴侥幸不变，一旦模型按图改位置或搬移，这些颜色直接变洞，且没有任何告警。
- 修复：`gridToPixelMap` 返回增加 `omittedColors` 计数；`read_pixels` 在 `omittedColors > 0` 时附 `warning` 明确提示已超 62 色、pixel-map 为有损近似、建议改用 `hex_rows`。不破坏现有 `pixelmap.test.ts` 解构断言。

### B47 [中] Lua 桥全局污染、内存泄漏、备份与变化检测（`extension/main.lua`、`live.ts`）

1. `watch` 在 `main.lua:154` 裸赋值未声明 `local`，成为 `_G.watch`：既污染全局，又会与用户在 `run_lua` 里写的 `watch = ...` 冲突导致 `_changes` 崩溃。修复：顶部声明 `local watch`。
2. `idOf`（107-118）用普通数组 `known` 强引用持有所有历史 sprite userdata：文档关闭后永不 GC（内存泄漏），每次查找 O(n) 且对每个元素包一层 `pcall(function() return s == sprite end)`（userdata `==` 不会抛错，`pcall` 纯冗余）。修复：直接用 C++ 稳定文档 id `sprite.id`（`sprite_class.cpp:762-766,1123`，`doc::ObjectId`），`idOf(sprite)` 无状态返回 `"s" .. tostring(sprite.id)`，零缓存零引用零泄漏。**坑（已由真机扩展测试证伪并修正）**：不能改用 `known[sprite]` 弱键表——`push_docobj` 每次访问都新建 userdata（`docobj.h:21-26`），而 Lua 表键查找不走 `Sprite.__eq`，会每次返回不同 id 并误触 `ACTIVE_SPRITE_CHANGED`。
3. `OPS._backup`（268-271）调 `s:saveCopyAs(a.path)` 后不检查 `app.fs.isFile(a.path)` 就返回 `saved = a.path`：写盘失败也会让 `live.ts` 清掉 `dirty` 标记，丢失备份。修复：`isFile` 校验失败时 `error(...)`。
4. `doChanges`（178）直接比较 packed RGBA 整数：两边 alpha 都为 0 时 RGB 隐藏分量不同也误报“变化”（与 `compare_frames` 的 alpha==0 等价规则不一致）。修复：两边 `rgbaA == 0` 视为相等；工具描述补 `"........"` 表示未变化单元；`main.lua:191` 错误提示 `read_pixels with rect` 参数名不存在 → 改 `read_pixels with x, y, width, height`。
5. `live.ts` 备份文件名 `stamp()` 精度到秒，同一秒内多次备份同目录会互相覆盖。修复：重名时追加 `-1`、`-2` 序号，`BACKUP_FILE` 正则放宽为 `/^\d{4}-\d{2}-\d{2}-\d{6}(?:-\d+)?\.aseprite$/`（向后兼容旧文件名，字典序仍单调）。

### B48 [中] CLI setup 配置破坏风险与 token 双实现（`src/cli-setup.ts`、`src/index.ts`）

- `cli-setup.ts` `setup`（308-310）客户端配置文件 JSON 解析失败时 `catch { jsonObj = {}; }`：如果用户的 `mcp.json` 只是少了个逗号或带注释，执行 `setup` 会把文件里其它所有 MCP server 全部静默清掉（虽有 `.bak` 但主配置已被毁）。修复：解析失败直接跳过该客户端并在结果中给出明确错误，绝不覆写为 `{}`。
- `serverEntry`（294-298）`isNode` 不含 `bun`：用 `bun run src/index.ts setup` 执行时写出 `command: bun.exe, args: []`（空跑无入口脚本）。修复：把 `bun` 纳入需要附带入口脚本路径的运行时判断。
- token 逻辑双实现：`index.ts token()` 与 `cli-setup.ts ensureToken()` 各写一份环境变量与路径规则（B33 就是这么漏出来的）。修复：新建 `src/core/token.ts` 导出 `tokenFilePath()` 与 `getOrCreateToken(renew?)`（统一支持 `ASEPRITE_MCP_TOKEN`、`ASEPRITE_MCP_TOKEN_FILE`），两处共用；`join(TOKEN_FILE, "..")` 改 `dirname(...)`。

### B49 [低] 协议解析、冗余/伪防御、性能与文档漂移

- `src/core/result.ts:27`：`line.indexOf(RESULT_MARKER)` 会匹配普通 print 中间出现的 marker 子串 → 改 `line.trimStart().startsWith(RESULT_MARKER)`（确认 worker 与测试兼容）。
- `src/core/registry.ts:80-87`：`else` 分支条件 `ep === null || now - (ep?.heartbeatAt ?? 0) > maxAgeMs` 与前面 `if` 互补恒真（伪防御逻辑）→ 化简为清晰死亡/过期端点清理条件，保持行为不变。
- `src/tools/domains.ts`：`CORE_DOMAINS` 写入 `"canvas"` 等不存在的 domain（core 工具 `domain` 为 `undefined`）属死代码；~~注释 `"2026-07-28 spec"` 是 AI 编造的伪规范日期~~ **[勘误 2026-12-28]**：该判断未经检索核实，系误判。MCP `2026-07-28` 正式规范与 SEP-2567（列表不得按连接变化）确实存在；当前 SDK 1.x 的 `LATEST_PROTOCOL_VERSION` 仍为 `2025-11-25`，故现阶段按会话揭示 + `listChanged` 合规，`ASEPRITE_MCP_TOOLS_LOCK=1` 满足 2026-07-28 静态列表约束。`domains.ts` 已恢复准确注释，详见 `bugs.md` B49 勘误与 `mcp-dynamic-to-static-and-fuzz-research.md` §8.1。
- `src/server.ts`：`TOOLS.find` 线性查找改模块级 `TOOL_MAP: Map`；catch 兼容非 `Error` throw（`err instanceof Error ? err.message : String(err)`）。
- `src/core/raster.ts`：`renderView`/`critiqueSheet` 内循环每像素分配多个临时数组（`[...].map`、RGB 字面量数组、`out.set`），1024×1024 下产生数千万次小对象 GC 分配 → 改为直接下标写入 `out[o]`，保持输出像素值逐位一致。
- `src/lua/snippets.ts`：`pixel_rgba` INDEXED 分支 alpha 固定返回 `255` → 改 `c.alpha`（若 `palette` 含 alpha；Aseprite 调色板条目透明通常由 transparentColor 表达，单独核实 `c.alpha` 行为后谨慎处理，避免把透明索引变不透明——若调色板 alpha 语义有风险则保留 255 并在注释说明）。`gen.ts luaTable` 不支持嵌套数组属潜在限制（当前 `pickKeys` 全标量不触发），文档注明即可。
- `src/tools/script.ts` `run_lua`：
  - 删除被 C++ 证伪的错误注释（“batch backend has no UI to make sprites active”，`app.activeSprite` 无头同样有效）。
  - `luaOpen(args.file)` 路径先过 `spritePath(args.file)` 沙箱检查；`exec` opts 改 `{ lua: true, mutating: true }`（`lua: true` 防 live 断开时静默回退 batch 去跑需要交互/内存上下文的任意脚本并触发桥 `watch` 快照刷新；`mutating: true` 触发自动备份保护）。
  - 更新 `run_lua` description 与 `INSTRUCTIONS`：live 模式 `SAVE_FILE=false` 下 `save(app.activeSprite)` 只标脏不写盘（由自动备份和用户 Ctrl+S 落盘），`view_sprite` 对已打开页读内存画面，去掉硬编码 `(headless batch backend)` 首句；保留已核实的 `app.color` 不存在、`newTag` 只收位置参数两条正确警告。

---

## 4. 重构建议（本轮落地边界）

1. **本轮直接落地的去重/收敛**：
   - token 路径与生成收敛到 `core/token.ts`；
   - loopback 判定收敛到 `http.ts` 导出 helper 供 `index.ts` 复用；
   - BTA 读取像素统一走全画布 RGBA 合成，删除分散且错误的 GRAY/INDEXED 分支重复代码；
   - `LiveBackend` target 同步从字符串嗅探改为桥返回结构化 `activeSpriteId`（数据驱动替代字符串启发式，典型 AI 坏味道清除）；
   - `raster.ts` 热循环去临时数组分配。
2. **记录但不盲目大改的结构项**（避免一次性大重构引入回归）：
   - 工具 schema 与 Lua body 混写（`z.string()` 描述 + 大段模板字符串）：当前 22 个工具文件约 8k 行，拆成“纯 Lua 模板模块 + schema 模块”收益可观但改动面大，建议下一轮按域逐步迁移，迁移时必须保持 `FakeExtension` 单测断言的字符串特征。
   - `Lua 代码里反复拼 resolve_layer / pixel_rgba / COLOR_HELPERS`：`common.ts` 已集中导出 snippet，部分工具手抄了变体（如 `palette.ts nearest`），本轮把已查实出错的重复实现收敛到共享 snippet。

## 5. 核查后确认“非 bug”的清单（防后续 AI 重复误报误改）

| 疑似点 | 核查证据 | 结论 |
|---|---|---|
| `img:putPixel(x, y, Color(r,g,b,a))` 传对象报错 | `src/app/script/image_class.cpp:263-284` `Image_drawPixel`：`lua_isinteger` 直接取值，否则走 `convert_args_into_pixel_color` | **合法**，不改 |
| `layer.isImage` 是幻觉属性 | `src/app/script/layer_class.cpp:510` 明确注册 `isImage` | **存在**，不改 |
| 提示词警告 `app.color` 不存在 | 全 `src/app/script/` 检索 `{ "color"` 仅挂在 Dialog/GraphicsContext/Theme/UserData/Sprite/Tag/Tileset/Layer/Tile 上 | **警告属实**，保留 |
| 提示词警告 `spr:newTag{name=...}` 不支持表参数 | `Sprite_newTag`（`sprite_class.cpp:536-549`）只读位置参数 `from, to` | **警告属实**，保留 |
| `tilemap.ts` `#ts` 与 `#ts-1` 混用越界 | `tileset_class.cpp:43,58`：`#ts` 为 `size()`，`ts:tile(i)` 合法范围 `0 <= i < size()`；`spr:newTile` 存在于 `sprite_class.cpp:709` | **自洽**，不改 |
| `CONVOLUTION_MATRICES` 白名单多出 `blur-5x5-diagonal(\)` | 初次核对是 JS 正则转义把 `/` 写坏的误判；直接 `rg` 核对 `data/convmatr.def` 39 项与白名单 39 项完全一致 | **完全一致**，不改 |
| `app.activeSprite` 无头模式不可靠（`script.ts` 原注释） | `app_object.cpp:599,808` 直接读写 `ctx->activeDocument()`，与有无 UI 无关 | **原注释错误**，删注释但保留 API 用法 |
| `app.transaction(spr, fn)` 可锁指定 sprite | `app_object.cpp:132-180` 只支持 `fn` 或 `label, fn`；`context_access.h` 明确 `ContextWriter` 锁 active document | **不支持传 sprite**，跨文档事务前必须先切 `app.activeSprite`（已在 B44 修复中落实） |
| `oscillate_cel_position` 累加位置漂移 | Lua 循环内 `cel` 是每帧各自的 cel 对象，不存在跨帧共享累加 | 漂移**不成立**；只有 Y 用 `cos` 相位错误成立（B42） |
| `critiqueSheet` alpha 通道未写入导致透明 PNG | `raster.ts` line 99 预填 `out[o+3] = 255`（预算内 alpha 均置 255） | 输出 alpha **正确**；仅写法脆弱+性能差，优化时保持数值不变 |
| `composeStamp` 坐标 `originX + minX + (x - minX)` 冗余抵消 | 数学上恒等于 `originX + x`，是绝对画布坐标落笔公式 | **数学正确**，不改语义 |
| `STATUS_MAX = 28` 截断长错误信息是 bug | 桥状态栏宽度固定，为防 UI 布局挤压的刻意截断（`"Auth failed: wrong token"` 23 字符已专门适配） | **设计取舍**，不改 |
| `sha256.lua` 填充与位运算 | 核对 `(55-len)%64` 长度域位置、`rotr`、XOR 用 `~`（Lua 5.3+ 位运算，`~` 为一元非/`~` 二元异或正确）、`& 0xffffffff`、HMAC 内外 pad 均符合 FIPS 180-4 / RFC 2104 | **数学正确**，不改 |
| 以 `Layer`/`Sprite` userdata 作 Lua 表键跨遍历/跨调用查对象（`parents[target]`、`known[sprite]`） | `push_docobj` 每次 `lua_newuserdata` 新建包装只存 `ObjectId`（`docobj.h:21-26`）；`__eq`（`Layer_eq`/`Sprite_eq` 比 `id()`）不参与 Lua 表哈希键查找（B40/B47 两次真机实测证伪）；且顶层 `layer.parent` 返回 `Sprite` 而非 `nil`（`layer_class.cpp:101-103`） | **不能用 userdata 做表键**：层级用数组数字下标 `parentIdx`，sprite 身份直接用无状态 `sprite.id` |
| `layer.isGroup = true` 可建组层 | `layer_class.cpp:511` `isGroup` setter 为 `nullptr`（只读）；建组层 API 是 `spr:newGroup()`（`sprite_class.cpp:357,1099`） | **只读属性**，测试/脚本须用 `spr:newGroup()` |
| 在 INDEXED 图上用普通单色像素验证 quantize 不量化到透明槽 | 对 palette 内正常像素 `v`，`pixel_rgba` 取其调色板色后 `palette_index` 最近色距离为 0（`d==0` 即 break）必返回 `v` 自身；只有调色板中槽 0 与槽 1 同为黑色 RGB（透明黑 vs 不透明黑）时，`d=0` 平局在“不跳过透明槽”下才会先命中槽 0 | **测试设计须构造同 RGB 平局场景**，已按此写真机回归测试 |
| `Palette:getColor(v)` 对越界像素索引静默返回默认色 | `palette_class.cpp:178-179` 对 `i < 0 \|\| i >= size()` 直接 `luaL_error("index out of bounds")` | 像素索引超调色板长度时会抛错；已在 `pixel_rgba`/`hex_rows` 加范围守卫按透明降级 |

## 6. 修复与回归验证记录

全部 B34–B49 已修复并落地（仅改主力 `aseprite-mcp-unified` 与对应文档/记忆，未混入 gamefx 改动）。

### 6.1 最终实现与原方案的差异（如实记录）

1. **B38 `preserveActive` 放在桥 `_eval` 集中恢复，而非给 `luaOpen` 逐工具加参数**：
   桥 `OPS._eval` 在 `pcall(chunk)` 前记录 `prevActive = app.activeSprite`，当 `a.preserveActive` 为真时（服务端
   `opts.preserveActive ?? !opts.mutating`，即非 mutating 默认开启），执行完（**包括 chunk 抛错**、`error(e, 0)` 重抛前）
   检查 `prevActive` 仍在 `app.sprites` 且当前活动页不同则恢复。桥同时返回权威 `activeSpriteId`（空串代表无活动页）与
   `activeSpriteName`，`LiveBackend` 据此同步 `this.target`（彻底删除字符串嗅探；未返回该字段的旧测试桩走原兼容路径）。
   比逐个工具改 `luaOpen` 覆盖更全（连工具里非 `luaOpen` 的切页与异常路径也兜住）。`read_pixels` 另去掉会建 cel 的
   `target_cel(..., true)`，改纯读 `__l:cel(frame)`。
2. **B37 `get_slice_pixels` 保持原有返回 shape**：仍返回 `{ x, y, width, height, rows: string[][] }`（8 字符 hex，`dotted=true`
   时透明为 `"."`），只改内部 `readHexRowsChunked` 分条传输并把工具描述改成与实际一致——避免破坏既有 `batch.e2e.test.ts`
   `px.rows[3].join(",")` 契约。`view_sprite` 单条放得下时保持返回单张 PNG（既有行为），多条时返回带行号文本的 strip 序列。
3. **B47 `idOf` 最终用无状态 `sprite.id` 而非弱键表**：见 §3 B47 与 §5 第 15 行，弱键表按 userdata 键缓存被真机证伪。
4. **B39 `export_bta` 改用二进制临时 dump 文件**而非 hex JSON：避免 BTA 图像数据撑大 JSON/WS 帧；全画布 `(0,0)` RGB 仍走
   `img.bytes` 快路径，因此既有 BTA golden 完全不变。`export_bta` 本身仍是顶层非组图层（组层扁平化留作后续专项，不在本轮改格式）。

### 6.2 验证过程中发现并当场修正的新问题（真机证据）

- **`read_pixels` cel 偏移符号写反**：首轮 `batch.e2e.test.ts` `applies native fx filters and extracts a palette` 失败
  （`read_pixels` palette 为空）。调试复现（`invert_colors` 后 Aseprite 把 cel 裁剪成 `position=(2,2)` 的 2×2 小图）确认：
  画布 `(px,py)` 对应图内局部坐标是 `(px - cel.position.x, py - cel.position.y)`，必须把偏移 `OX, OY = -CX, -CY` **加上**
  画布坐标（即减 `cel.position`），而非加正偏移。修正后 `batch.e2e.test.ts` 59/59 通过。新增 `read_pixels` 对 `Point(5,3)`
  偏移 cel 与无 cel 空层的专项 e2e。
- **`render_layers` 漏祖先 + `Layer` userdata 键身份双重问题**：补 `tp = parents[target]` 循环后真机仍出空白图，定位到
  `parents[target]` 因 userdata 表键不走 `__eq` 恒为 `nil`。改为数字下标 `flat[i].parent` 后真机 e2e 断言红点精确渲染、父组
  不被隐藏、隐藏兄弟层与可见性事后完全恢复。
- **`idOf` 弱键 userdata 表误改 sprite 身份**：原 e2e `live.e2e.test.ts` 用的是自带极简测试桩 client，覆盖不到 `main.lua`
  改动。补写 `test/e2e/bridge-main.e2e.test.ts`（隔离 `ASEPRITE_USER_FOLDER` 真装扩展跑真 `main.lua`）当场抓到
  `now s4 'sprite-a.aseprite', expected s3`（同一文件被分配新 id）。改 `sprite.id` 后 6/6 通过。
- **`quantize_palette` 测试 fixture 平局设计**：INDEXED 正常像素 `v` 的调色板色最近邻距离为 0 就是 `v` 自身；只有槽 0（透明黑）
  与槽 1（不透明黑）RGB 相同时，跳过 `transparentColor` 才体现区别。按此设计真机验证 `v=1` 不被量化成透明槽 0。
- **`Palette:getColor` 越界 Lua 错误守卫**：真机核查 `palette_class.cpp:178` 发现像素索引超出缩小后的调色板大小时
  `pal:getColor(v)` 直接 `luaL_error`。在 `pixel_rgba` 与 `hex_rows` INDEXED 分支加 `v < 0 or v >= #pal` 守卫按透明降级，
  `hex_rows` 同时对调色板 alpha==0 的非透明槽输出透明 token，与透明语义一致。

### 6.3 回归测试、构建与部署结果（全部实测）

| 检查项 | 结果 |
|---|---|
| `npx tsc -p tsconfig.json --noEmit --noUnusedLocals --noUnusedParameters` | **0 错误 0 告警**（修掉了原 5 处未用符号/死 import） |
| `luac -p extension/main.lua extension/sha256.lua` | 通过 |
| 单测 `npm run test`（中途独立跑） | 23 文件 **142/142** 通过（含新增 `test/unit/audit-b34-b49.test.ts` 12 条） |
| 新增真机回归 `test/e2e/audit-regressions.e2e.test.ts`（真实 CLI worker） | **9/9** 通过（`render_layers`、`copy_frame`、`read_pixels` 只读/偏移、`quantize`、`remap`、`export_bta` 偏移+灰度、`shift_cel` 非 0 透明索引+`remove_frame`、`view_sprite` 显式 scale、`sort_palette` 组内重排+单次 `app.undo()` 完整回滚） |
| 新增真实扩展 e2e `test/e2e/bridge-main.e2e.test.ts`（真 GUI 加载 `extension/main.lua`） | **6/6** 通过 |
| 全量 `npm run test:all`（指定真实 `ASEPRITE_PATH` 与 `ASEPRITE_GUI_PATH`） | **29 文件 235/235 全部通过**（75.34s）；BTA golden sha256 `d7eed14a542fda2d42e66d4f848886e962823a70f50d907b5c349840579e6346` 未变 |
| 进程清理核查 | 测试后 `Get-Process` 无任何残留 `aseprite*` 进程；清理全程只按自身 spawn PID `taskkill /PID <pid> /T /F` |
| 工具数量与暴露面 | `count-tools.mjs`：default/core **26**、`run_lua` 默认不暴露；`all` **82**；`git diff` 无任何工具 `name:` 增删 |
| 重编与部署 | `npm run build` + `npm run compile`（bun compile）重出 `aseprite-mcp.exe`；重跑 `setup --aseprite .../build-ui/bin/aseprite.exe --client workbuddy,zcode,minimax` 与 `doctor --json`：`ok:true`、`bridgeFilesInSync:true`、`prefTokenMatches:true`、`iniScriptAccessGranted:true`；`__pref.lua` 原 token、`port=9123`、`allowLua=false` 原样保留；9123 端口空闲可供 WorkBuddy 重连 `aseprite` 连接器时使用 |

### 6.4 仍保留的设计边界（非缺陷，不在本轮强改）

- 新建顶层工具 schema/Lua 模板混写的结构拆分留待按域渐进迁移（§4 已述理由）。
- `copy_layers_between_sprites` 新建层平铺到目标根（描述已写明），`copy_frame`/`export_bta` 目前只处理顶层非组层（与原行为一致，未夸大承诺）。
- WorkBuddy 原生连接器要用新版 `aseprite-mcp.exe` 与 live 桥：用户在 WorkBuddy 里重连一次 `aseprite` 连接器（或重启 WorkBuddy），扩展会在 1–5s 内自动连上。

## 7. 后续复核（2026-12-28 第二轮）

- 勘误：本报告 §B49 中关于 `"2026-07-28 spec"` 系编造注释的判断错误，已在正文加删除线与勘误，并在 `bugs.md` B49 补记官方 changelog / SEP-2567 依据。
- 新发现并已修复 **B50–B53**（`luaEscape` 的 `\0` 贪婪转义吞数字、工具参数未 `.strict()` 拒未知键、worker 固定 DONE 哨兵可伪造跨任务串台、`parseBta` 截断/计数 OOM），另对 `packBta` 补了入参一致性校验（二进制输出布局不变）。
- 新增属性测试（fast-check）、B50–B53 回归单测、真 Aseprite 协议完整性 e2e 与 `scripts/fuzz/` 两套 BTA fuzz 工具。全量 `npm run test:all` **32 文件 252/252 通过**，详见 `mcp-dynamic-to-static-and-fuzz-research.md` §6–§7 与 `bugs.md` B50–B53。
