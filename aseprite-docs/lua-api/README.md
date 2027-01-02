# Aseprite Lua API 权威参考与静态检查体系（game-fx fork）

本目录是仓库内 Aseprite Lua API 的**单一真源（single source of truth）**。解决两类高频事故：

1. AI 凭印象编 Lua 脚本：写了不存在的字段/方法（如 `app.os.getenv`、`brush.color`、`app.color`、`ColorMode.RGBA`、`img:drawRect`）、用错索引约定（色板 0-based vs 图层/集合 1-based）、用错调用约定（`json:encode` 冒号调用、`app.useTool` 传 `from/to`）。
2. 改了 C++ 绑定或 Lua 生成模板后，只靠 mock 单测测不出 Lua 层的字段拼写与语法问题。

覆盖版本：本仓库 game-fx fork（同源 Aseprite 1.3.18 + `fxd`/`reloadExtension` 等自研扩展）。数据由**真机 `debug.getregistry()` 元表快照**（63 个元表）与 **C++ `src/app/script/*.cpp` 绑定源码逐项核对**共同生成，并经过 **LuaLS 3.15 `--check`（0 告警）** 与 **真机 Aseprite `-b` 实际执行**双重验证。

---

## 1. 文件清单

| 文件 | 性质 | 用途 |
| --- | --- | --- |
| `aseprite.d.lua` | **生成**（`---@meta`） | LuaLS / IDE 悬停与补全类型定义：55 个主类 + `PixelColorLib`/`JsonModule`/`FxdModule` 3 个辅助类 + `ColorSpec`、19 个枚举表、17 个全局构造器（154 方法、280 属性）。 |
| `luacheck-globals.lua` | **生成** | Luacheck `read_globals` 精确字段表。对 `app`、`app.fs`、`app.os`、`app.pixelColor`、`json`、`fxd` 和全部枚举设 `other_fields = false`，拼错字段直接报 `W143`/`W142`。 |
| `reference.md` | **生成** | 全量中文表格参考：构造函数重载、枚举常量及数值、`app` 及其子对象、每个类的属性 R/W 与方法签名说明。 |
| `api-runtime.json` | 真机导出快照 | `dump_runtime_api.lua` 在真机 Aseprite 中跑出的元表/全局/`app` 子对象快照。入库保证离线可重复生成。 |
| `dump_runtime_api.lua` | 手写脚本 | 真机导出 `api-runtime.json` 的脚本（改 C++ 绑定后重跑）。 |
| `scripts/api-curated.mjs` | 人工核对源数据 | 类名映射、中文坑点说明、构造器重载、方法签名（参数/返回类型）、属性类型、集合元素类型。 |
| `scripts/build-lua-api.mjs` | 生成器 | 校验运行时字段/方法与 curated 数据**双向 0 缺失、0 陈旧**，生成上述 3 个文件。无时间戳，字节级确定。 |
| `scripts/extract-cpp-bindings.mjs` | 辅助扫描器 | 扫描 `src/app/script/*.cpp` 的 `luaL_Reg`/`Property`/栈位参数，辅助审计 C++ 签名（生成器用于交叉统计）。 |
| `scripts/check-luals.mjs` | 验证脚本 | 调 LuaLS CLI 检查 `aseprite.d.lua` + `test/usage-spec.lua`，要求 **0 problems 且不禁用任何诊断**。 |
| `test/usage-spec.lua` + `test/.luarc.json` | 正向样例 | 全部调用均为合法 Aseprite Lua，既过 LuaLS 0 告警，也真机 `-b` 执行通过（退出码 0）。 |

> **边界说明**：`aseprite.d.lua` 与 `luacheck-globals.lua` 描述的是**原生 Aseprite 宿主 API**。通过 `aseprite-mcp-unified` 执行脚本时由 `PRELUDE` 注入的辅助函数（`find_layer`、`pset`、`pixel_value`、`ok_result`、`save` 等）只在 MCP 脚本上下文存在，已列在 `reference.md` 末尾附录，**不要混进通用 `read_globals`**。

---

## 2. LuaLS（IDE 补全 / hover / 类型检查）接入

### 用户项目 `.luarc.json`

```json
{
  "runtime.version": "Lua 5.4",
  "workspace.library": ["D:/LocalSend/Files/pro/aseprite/aseprite-docs/lua-api"],
  "workspace.checkThirdParty": false
}
```

把路径换成你的仓库绝对路径或相对路径即可。LuaLS 会自动加载目录下的 `aseprite.d.lua`，获得 `app`、构造器、枚举、方法参数与返回类型的补全和报错。

### 仓库自检（改 `api-curated.mjs` 后必跑）

```bash
node aseprite-docs/lua-api/scripts/build-lua-api.mjs
node aseprite-docs/lua-api/scripts/check-luals.mjs
```

- `check-luals.mjs` 自动从 `LUA_LANGUAGE_SERVER` 环境变量、`PATH` 或本机 Zed 扩展目录查找 `lua-language-server`；找不到时设 `LUA_LANGUAGE_SERVER` 绝对路径。
- 要求 0 warning / 0 error，且**不依赖 `diagnostics.disable`**。
- 验证真机可执行（可选但推荐）：

```bash
mkdir -p try/lua-api-verify/user
ASEPRITE_USER_FOLDER="$PWD/try/lua-api-verify/user" build-ui/bin/aseprite.exe -b --script aseprite-docs/lua-api/test/usage-spec.lua
```

---

## 3. Luacheck 接入

本仓库 `aseprite-mcp-unified` 已完整接入（`npm run check:lua`，并已并入 `npm run check`）：

- 二进制：官方独立单文件 `luacheck.exe` v1.2.0（内嵌 Lua 5.4，无需 LuaRocks），自动下载到 `aseprite-mcp-unified/.tools/`（已 gitignore），下载后强校验 Scoop 官方固定 SHA256。
- 配置：`aseprite-mcp-unified/.luacheckrc` 加载本目录 `luacheck-globals.lua` 到 `read_globals`。
- 检查对象：`extension/main.lua`、`extension/sha256.lua`，以及 `scripts/dump-lua-snippets.mjs` 用 `tsx` 直接从 TS 源码调工具 handler 收集的真实生成脚本（75/90 工具产出的去重 Lua body 共 203 个片段 + `PRELUDE` 辅助函数探针 + `WORKER_SCRIPT`，连同桥扩展 2 个文件共 207 个 Lua 文件）。
- 防“摆设门禁”：`run-luacheck.mjs` 每次运行后额外跑一个**负向自测**，植入 `app.os.getenv`、`app.openn`、`ColorMode.RGBA`、`fxd.unknownOp`、未声明全局变量 5 处错误，确认全部被拦下才判 PASS。
- 单独调用 Luacheck 时设环境变量 `ASEPRITE_LUA_API_DIR` 指向本目录（或直接在 `aseprite-mcp-unified/` 下跑，`.luacheckrc` 默认回退 `../aseprite-docs/lua-api`）。

给其他纯 Lua 项目配 Luacheck：

```lua
std = "lua54"
read_globals = dofile("D:/LocalSend/Files/pro/aseprite/aseprite-docs/lua-api/luacheck-globals.lua")
```

---

## 4. 更新 API 真源（改了 C++ 绑定之后）

1. 重跑运行时快照（隔离用户目录，不污染真实配置）：

```bash
mkdir -p try/api-dump/user
ASEPRITE_USER_FOLDER="$PWD/try/api-dump/user" build-cli/bin/aseprite.exe -b \
  --script-param out="$PWD/aseprite-docs/lua-api/api-runtime.json" \
  --script aseprite-docs/lua-api/dump_runtime_api.lua
```

> 用 `build-cli` 而非便携 `build-ui` 的原因：便携模式目录存在时会自动加载本机已安装的扩展，扩展脚本残留的 `init`/`exit` 全局会混进 `_G` 快照。另：`api-runtime.json` 经 `json.encode` 输出，Lua table 键遍历顺序每次进程随机，所以**重导出的 JSON 文本键顺序可能不同（语义相同）**；`build-lua-api.mjs` 对所有键排序，故生成物字节级确定。

2. 若新增了类、方法、属性或全局构造器，在 `scripts/api-curated.mjs` 补齐 `MT_TO_CLASS` / `METHOD_SIGS` / `PROP_TYPES` / `CONSTRUCTORS`。缺任一项生成器都会**报错中止并列出名字**；curated 里残留已删除的成员同样报错（防止陈旧定义）。
3. 重新生成并验证：

```bash
node aseprite-docs/lua-api/scripts/build-lua-api.mjs
node aseprite-docs/lua-api/scripts/check-luals.mjs
cd aseprite-mcp-unified && npm run check:lua
```

---

## 5. LuaLS 定义写法约定（改 `build-lua-api.mjs` 时别踩）

- 类方法统一写成 `---@field method fun(self: ClassName, p1: T, p2?: U): Ret`，不写 `function Class:method()`（当类名同时是全局构造函数如 `Sprite`/`Color` 时，`function Sprite:foo()` 会被 LuaLS 挂到全局函数 `Sprite` 上导致 `Undefined global Sprite`）。
- 点号调用子对象（`App`/`AppFS`）的字段方法不带 `self`（如 `app.open(path)`）。`app` 的方法在 C++ 里从栈位 1 读参数，绝大多数用点号（`app.alert(...)` 若冒号传参会把 `app` 表当参数导致出错）。
- `---@operator` 括号内只写类型不写参数名（`---@operator add(Point): Point`），不支持 `tostring`/`eq`/`lt`/`le` 操作符名。
- 内联表 `{ ... }` 内层不要直接嵌 `fun(): T` 返回类型或裸 `, ...`（触发 LuaLS 解析器报错），生成器的 `cleanInlineType` 已做清洗。
- 构造器表字面量参数用专门的**全可选字段类**（如 `ColorSpec`），不要只写 `fun(c: Color)`，否则 `Color{r=1,g=2,b=3}` 会被拿去匹配 `Color` 实例属性而报 `missing-fields`。

---

## 6. 高频坑点与反直觉事实（全部经 C++ 源码 + 真机实测核实）

下面每一条都对应真实报错或静默错结果，详情见 `reference.md`。

### 6.1 图层层级、集合与帧/标签

| 主题 | 真相 |
| --- | --- |
| 图层栈顺序 | `spr.layers[1]` 与 `layer.stackIndex = 1` 是**视觉最底层**；`spr:newLayer()` / `newGroup()` 追加到**顶部**（表尾）。按视觉顺序合成请用 `for i = 1, #layers` 从 1 往上画，别倒序画反遮挡关系。 |
| `layers` 索引 | 支持 1-based 整数与**大小写不敏感**的名称字符串（`spr.layers["bg"]`）。其它集合（`Tags`/`Slices`/`Sprites`/`Tilesets`/`Cels`/`Images`/`Frames`/`Palettes`）只支持数字索引。 |
| `Cels` | `layer.cels` 是该层内 `1..#cels` 的**稠密列表**，下标不是帧号。按帧取要用 `layer:cel(frameNumber)`。 |
| `Palettes` 越界 | `spr.palettes[i]` 越界**抛 Lua 错误**（不是返回 `nil`）。 |
| `Layer.parent` | 顶层图层返回 `Sprite`，组内图层返回父 `Layer`（判类型用 `parent.isGroup` 前先看是不是 `Sprite`）。 |
| `Tag.frames` | 是**帧数整数**，不是帧集合！帧区间用 `tag.fromFrame` / `tag.toFrame`（getter 返回 `Frame` 对象，可 `.frameNumber`；setter 接受 `Frame` 或 1-based 整数，但 LuaLS 字段类型为 `Frame`，强类型脚本里赋 `spr.frames[i]`）。 |
| `Tag` 方向与循环 | 循环次数属性叫 **`repeats`**（`repeat` 是 Lua 关键字），`repeats = 0` 表示无限循环；方向 `aniDir` 取 `AniDir.*`。 |
| `spr:newTag(from, to)` | 只读前两个参数，名字恒为默认 `"Tag"`——**传第三参数 `"idle"` 不会生效**，要 `local t = spr:newTag(1, 4); t.name = "idle"`。 |

### 6.2 构造与绘制对象

| 主题 | 真相 |
| --- | --- |
| 颜色属性名 | `Color` **实例**属性只有 `.red`/`.green`/`.blue`/`.alpha`（以及 `hsvHue` 等），**没有 `.r`/`.g`/`.b`/`.a`**！`r/g/b/a` 只是 `Color{ r=.., g=.. }` 构造表输入键。实例用错 `c.r` 报 `Field r does not exist`。 |
| `Color(n)` 单整数 | 按当前像素格式解释（INDEXED 下是色板索引、RGBA 下是打包像素）。跨格式安全写法用 `Color{r,g,b,a}` 或 `app.pixelColor` 编解码。 |
| `Brush` 无 `.color` | `Brush` 只有只读 `angle, center, image, pattern, patternOrigin, size, type`，颜色用 `b:setFgColor(color)` / `b:setBgColor(color)`（返回 0 值）。构造表键是 `image/type/size/angle/center/pattern/patternOrigin`。 |
| `Palette` 0-based | `pal:getColor(i)` / `pal:setColor(i, c)` 索引是 **0 到 `#pal - 1`**，越界抛错；`#pal` 是颜色数；`pal[i]` 不返回颜色。 |
| `Image` 不可链式 | `putPixel`/`drawPixel`/`putImage`/`drawImage`/`putSprite`/`drawSprite`/`flip`/`resize`/`clear` 均**返回 0 个值**（`put*` 是同一 C 函数的弃用别名）。`drawPixel(x, y, color)` 的 `x,y` 只收数字，但 `color` 收整数像素值或 `Color`。`saveAs` 返回 boolean。 |
| `Image` 无 `drawRect` | 原生 `Image` 没有 `drawRect`/`fillRect` 方法，画矩形用像素循环或 `app.useTool`/`app.command`。 |
| `pixels()` 迭代协议 | `img:pixels()` 返回**一个步进闭包**；循环变量才是迭代器 userdata：`for it in img:pixels() do local v = it(); it(newVal); local x, y = it.x, it.y end`。写 `local it = img:pixels(); it.x` 会报 `attempt to index a function value`。 |
| `Rectangle:contains` | 只接受 `Rectangle` 或 `Point` 参数；传 `contains(1, 1)` 返回 `false` 而非报错。 |
| `Slice` 中心/轴心 | `slice.center` 与 `slice.pivot` 均**相对 `bounds` 左上角**，未设置时为 `nil`。 |
| Tilemap 与 Tileset | **没有 `newTilemapLayer` 方法**。建瓦片图层用 `app.command.NewLayer{ tilemap = true }`。`spr:newTileset(gridOrRectOrTileset?, ntiles?)` 第 2 参不是 `Image`；网格 `origin` 必须 `(0,0)` 否则抛错，`ntiles` 默认 1 且须正整数。`ts:tile(i)` 返回 `Tile?`（`.image` 可写），`ts:getTile(i)` 直接返回 `Image`；瓦片 0 保留，`baseIndex` 默认 1。 |

### 6.3 `app`、命令、系统与 `json`

| 主题 | 真相 |
| --- | --- |
| 本 fork 无 `app.color` | 前景/背景色用 `app.fgColor` / `app.bgColor`。 |
| `app.os` 无方法 | 只有 9 个只读属性：`name/version/fullName`（string）与 `windows/macos/linux/x64/x86/arm64`（boolean）。`app.os.getenv` 报错，环境变量用标准库 `os.getenv`。 |
| 版本号 | `app.version` 是 `Version` userdata（`.major/.minor/.patch` 可比较，`tostring` 转字符串）；`app.apiVersion` 是整数。 |
| `app.tool` | 返回 `Tool` 对象（`.id` 为字符串），setter 接受 `Tool` 或字符串 id。 |
| headless 下 nil | `-b` 下 `app.window` 与 `app.editor` 为 `nil`（GUI 才有）；`app.theme` 非 nil（`push_app_theme` 总是 push 新 `Theme`），`Image.context` 为 nil。 |
| `app.alert` | 读栈位 1：**点号调用** `app.alert("...")` 或 `app.alert{ title=, text=string|string[], buttons=string|string[] }`。返回按钮序号 integer；headless 返回 0 个值。 |
| `app.open` | 只收 1 个路径参数（`app.open(path)`），不接收选项表。 |
| `app.useTool` | **必须点号传表**，且表内**必须含非空 `points` 数组**（`{ Point(0,0), Point(3,3) }`），**不支持 `from`/`to`**！支持 `tool`（id 或 `Tool`）、`layer`、`frame`、`cel`、`button`、`ink`、`color`、`bgColor`、`opacity`、`brush` 等。普通工具返回 0 值，吸管工具返回吸取的 `Color`。 |
| `app.command` | **命令 ID 区分大小写**；访问不存在的命令 `app.command.FooBar` **直接抛 Lua 错误**（不是返回 `nil`，`if app.command.X then` 判存无效），要用 `pcall(function() return app.command.FooBar end)`。调用返回 boolean（是否 `CommandResult == kOk`），`.enabled` 只读。 |
| `json` 冒号灾难 | `json` 是空 table + metatable `Json`。**必须点号** `json.decode(s)` / `json.encode(v)`！冒号 `json:decode(s)` **返回 0 个值**（赋给 `local x` 得 `nil`）；冒号 `json:encode({x=5})` 把 `json` 空表自身编码，**静默返回 `"[]"`**。 |
| `JsonObject` | `json.decode` 返回 `JsonObject` userdata（不是普通 table，连数字 `42` 解出来也是 userdata，`#` 为 1）；数组索引 **1-based**，数字解码为 Lua float；支持 `d.k`、`d[i]` 读写与 `tostring(d)` 输出 JSON。`ipairs(d.arr)` 正常，但 `pairs` 遍历数组为空循环（C++ 实现瑕疵），遍历对象时 JSON `null` 键以 `k, nil` 迭代出来。 |

### 6.4 定时器、权限与标准库

- **`Timer` 三大坑**：① 构造键是小写 **`ontick`**（写 `onTick` 永不触发）；② `interval` 单位是**秒**（float，内部乘 1000 转 ms，最小 1ms）；③ C++ 以 `lua_pcall(L, 0, 0, 0)` **零参数**调用回调，`ontick = function(t) t:stop() end` 里的 `t` 恒为 `nil`——必须闭包捕获外层变量：
  ```lua
  local t
  t = Timer{ interval = 0.1, ontick = function() t:stop() end }
  t:start()
  ```
- **权限检查与 `pcall` 陷阱**：`io.open`/`io.popen`/`os.execute` 等经 `security.cpp` 权限包装，靠 `debug.getinfo` 源路径匹配权限哈希。写 `pcall(io.open, path, "r")` 会让调用者变成 `=[C]` 导致权限失配或弹窗；必须写 `pcall(function() return io.open(path, "r") end)`。在 Aseprite 扩展目录/白名单桥目录内的脚本已享免弹窗策略（见本 fork `security.cpp` game-fx 改动）。
- **标准库安全改写**：Lua 版本 5.4；`os.exit` 与 `os.tmpname` 被禁用；`os.clock`/`print`/`dofile`/`loadfile`/`require` 有自定义实现。
- **跑无头批处理务必隔离用户目录**：传 `ASEPRITE_USER_FOLDER` 环境变量指向临时目录，避免污染 `%APPDATA%/aseprite`（或在便携模式下污染 `build-ui/bin/` 里的用户配置/权限哈希）。
