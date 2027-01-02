# Aseprite Lua API 全量参考表

> 本文件由 `aseprite-docs/lua-api/scripts/build-lua-api.mjs` 自动生成（字段与方法清单来自真机 `debug.getregistry()` 元表快照 `api-runtime.json`，共 **63 个元表**（映射为 55 个类）；参数与返回类型经 `src/app/script/*.cpp` C++ 源码核对）。勿手改生成表格；改类型与说明请改 `scripts/api-curated.mjs` 后重新生成。
>
> 配套文件：中文上手与坑点指南 `README.md`、LuaLS 类型定义 `aseprite.d.lua`、Luacheck 全局字段表 `luacheck-globals.lua`。

## 目录

- [全局构造函数](#全局构造函数)
- [枚举常量表](#枚举常量表)
- [`app` 全局对象与 `app.*` 子对象](#app-全局对象与子对象)
- [`app.pixelColor` 像素值编解码](#apppixelcolor-像素值编解码)
- [`json` 模块与 `JsonObject`](#json-模块与-jsonobject)
- [`fxd` 程序化生成器（本 fork 扩展）](#fxd-程序化生成器本-fork-扩展)
- [各类型成员详表](#各类型成员详表)
- [标准库安全改写与 MCP 脚本辅助全局](#标准库安全改写与-mcp-脚本辅助全局)

## 全局构造函数

| 全局函数 | 支持的调用形式（重载） | 说明 |
| --- | --- | --- |
| `Brush` | `fun(size?: integer): Brush`<br>`fun(img: Image): Brush`<br>`fun(t: { image?: Image, type?: integer, size?: integer, angle?: integer, center?: Point, pattern?: integer, patternOrigin?: Point }): Brush`<br>`fun(b: Brush): Brush`<br>`fun(sizeOrTable?: integer|table): Brush` | 颜色不在构造器里设置；之后用 `b:setFgColor(...)` 设置主色（仅影响带 color 的笔刷图像如 `BrushType.IMAGE`）。 |
| `Color` | `fun(r: integer, g: integer, b: integer, a?: integer): Color`<br>`fun(pixelOrIndex: integer): Color`<br>`fun(spec: ColorSpec): Color`<br>`fun(c: Color): Color`<br>`fun(specOrR?: ColorSpec|integer, g?: integer, b?: integer, a?: integer): Color` | table 支持 `{r,g,b,a}` / `{red,green,blue,alpha}` / `{h,s,v,a}` / `{hue,saturation,value,alpha}`（HSV）/ `{h,s,l,a}` / `{hue,saturation,lightness,alpha}`（HSL）/ `{gray,alpha}` / `{index}`（色板索引色）/ `{tile}`。 |
| `ColorSpace` | `fun(): ColorSpace`<br>`fun(t: { fromFile?: string }): ColorSpace`<br>`fun(opts?: { fromFile?: string }): ColorSpace` | `fromFile` 为 ICC 文件路径。 |
| `Dialog` | `fun(opts?: { title?: string, notitlebar?: boolean, resizeable?: boolean, autofit?: boolean, parent?: Window, onclose?: fun(), onresize?: fun() }): Dialog`<br>`fun(opts?: { title?: string, notitlebar?: boolean, resizeable?: boolean, autofit?: boolean, onclose?: fun(), onresize?: fun() }): Dialog` |  |
| `Grid` | `fun(rect: Rectangle): Grid`<br>`fun(originOrX: Point|integer, tileSizeOrY?: Size|integer): Grid`<br>`fun(rectTable?: table, tileSizeOrY?: integer): Grid` | 常用 `Grid(Rectangle(0, 0, tileW, tileH))`。 |
| `Image` | `fun(width: integer, height: integer, colorMode?: integer): Image`<br>`fun(spec: ImageSpec): Image`<br>`fun(t: { width: integer, height: integer, colorMode?: integer, fromFile?: string }): Image`<br>`fun(filename: string): Image`<br>`fun(other: Image): Image`<br>`fun(wOrTableOrFile?: integer|string|table, height?: integer, colorMode?: integer): Image` | `colorMode` 取 `ColorMode.RGB`(0)/`GRAY`(1)/`INDEXED`(2)（默认跟随当前上下文，建议显式传）。`{ fromFile = '...' }` 或字符串路径从文件加载单帧图像。 |
| `ImageSpec` | `fun(colorMode: integer, width: integer, height: integer): ImageSpec`<br>`fun(t: { colorMode?: integer, width: integer, height: integer, transparentColor?: integer }): ImageSpec`<br>`fun(s: ImageSpec): ImageSpec`<br>`fun(colorModeOrTable?: integer|table, width?: integer, height?: integer): ImageSpec` |  |
| `Palette` | `fun(numColors?: integer): Palette`<br>`fun(t: { fromFile?: string, fromResource?: string }): Palette`<br>`fun(p: Palette): Palette`<br>`fun(numColorsOrTable?: integer|table): Palette` | `Palette()` 默认 256 色；`Palette(32)` 创建 32 色；`fromResource` 可传内建预设名（如 `"default"`）。 |
| `Point` | `fun(x: integer, y: integer): Point`<br>`fun(t: Point): Point`<br>`fun(t: { [1]: integer, [2]: integer }|{ x: integer, y: integer }): Point`<br>`fun(xOrPointOrTable?: integer|table, y?: integer): Point` | 支持 `{x,y}`、`{x=,y=}` 与两个连续参数。作为其它方法的位置参数时，多数方法同时接受两个整数 `(x, y)`、`Point` 或表。 |
| `Rectangle` | `fun(x: integer, y: integer, width: integer, height: integer): Rectangle`<br>`fun(pos: Point, size: Size): Rectangle`<br>`fun(r: Rectangle): Rectangle`<br>`fun(t: table): Rectangle`<br>`fun(xOrTable?: integer|table, y?: integer, width?: integer, height?: integer): Rectangle` | 表键支持 `{x,y,width,height}` 或 `{x,y,w,h}` 或 `{x,y,w0,h0}` 或 `{1,2,3,4}`。 |
| `Selection` | `fun(): Selection`<br>`fun(rect: Rectangle): Selection`<br>`fun(t: { x: integer, y: integer, width?: integer, height?: integer, w?: integer, h?: integer }): Selection`<br>`fun(s: Selection): Selection`<br>`fun(rectOrTable?: table): Selection` |  |
| `Size` | `fun(w: integer, h: integer): Size`<br>`fun(t: Size): Size`<br>`fun(t: { width: integer, height: integer }): Size`<br>`fun(wOrTableOrSize?: integer|table, h?: integer): Size` | 表键支持 `{width, height}` 或 `{w, h}` 或 `{w0, h0}` 位置索引 `{1, 2}`。 |
| `Sprite` | `fun(width: integer, height: integer, colorMode?: integer): Sprite`<br>`fun(t: { width: integer, height: integer, colorMode?: integer, fromFile?: string }): Sprite`<br>`fun(filename: string): Sprite`<br>`fun(widthOrSpecOrFile?: integer|string|table, height?: integer, colorMode?: integer): Sprite` | 新建精灵初始含 1 个图层（透明层，非背景层）和 1 帧；`fromFile` 打开已存文件。 |
| `Timer` | `fun(t: { interval: number, ontick: fun() }): Timer`<br>`fun(opts: { interval: number, ontick: fun() }): Timer` | `interval` 秒，`ontick` 小写键。 |
| `Uuid` | `fun(): Uuid`<br>`fun(str: string): Uuid`<br>`fun(str?: string): Uuid` | 构造名是 `Uuid`（非全大写）。 |
| `Version` | `fun(): Version`<br>`fun(major: integer, minor: integer, patch?: integer, prereleaseLabel?: string, prereleaseNumber?: integer): Version`<br>`fun(v: string): Version`<br>`fun(majorOrStr?: integer|string, minor?: integer, patch?: integer): Version` |  |
| `WebSocket` | `fun(opts: { url: string, deflate?: boolean, minreconnectwait?: integer, maxreconnectwait?: integer, onreceive?: fun(ev: table) }): WebSocket`<br>`fun(opts: { url: string, deflate?: boolean, minreconnectwait?: integer, maxreconnectwait?: integer, onreceive?: fun(ev: table) }): WebSocket` | `onreceive` 回调收到含 `type`（`WebSocketMessageType`）与数据字段的表；沙箱要求 WebSocket 权限。 |

## 枚举常量表

### `Align`

对齐常量（位掩码：LEFT/CENTER/RIGHT/TOP/BOTTOM）。

| 常量与值 | 常量与值 |
| --- | --- |
| `Align.BOTTOM` = `8388608` | `Align.CENTER` = `524288` |
| `Align.LEFT` = `262144` | `Align.RIGHT` = `1048576` |
| `Align.TOP` = `2097152` |  |

### `AniDir`

动画方向常量：FORWARD=0, REVERSE=1, PING_PONG=2, PING_PONG_REVERSE=3。

| 常量与值 | 常量与值 |
| --- | --- |
| `AniDir.FORWARD` = `0` | `AniDir.PING_PONG` = `2` |
| `AniDir.PING_PONG_REVERSE` = `3` | `AniDir.REVERSE` = `1` |

### `BlendMode`

图层/画布混合模式（NORMAL=3 为普通 Alpha 合成，PLUS=12、SRC_OVER=3、DST_OVER=4 等）。

| 常量与值 | 常量与值 |
| --- | --- |
| `BlendMode.ADDITION` = `29` | `BlendMode.CLEAR` = `0` |
| `BlendMode.COLOR` = `27` | `BlendMode.COLOR_BURN` = `20` |
| `BlendMode.COLOR_DODGE` = `19` | `BlendMode.DARKEN` = `17` |
| `BlendMode.DIFFERENCE` = `23` | `BlendMode.DIVIDE` = `31` |
| `BlendMode.DST` = `2` | `BlendMode.DST_ATOP` = `10` |
| `BlendMode.DST_IN` = `6` | `BlendMode.DST_OUT` = `8` |
| `BlendMode.DST_OVER` = `4` | `BlendMode.EXCLUSION` = `24` |
| `BlendMode.HARD_LIGHT` = `21` | `BlendMode.HSL_COLOR` = `27` |
| `BlendMode.HSL_HUE` = `25` | `BlendMode.HSL_LUMINOSITY` = `28` |
| `BlendMode.HSL_SATURATION` = `26` | `BlendMode.HUE` = `25` |
| `BlendMode.LIGHTEN` = `18` | `BlendMode.LUMINOSITY` = `28` |
| `BlendMode.MODULATE` = `13` | `BlendMode.MULTIPLY` = `14` |
| `BlendMode.NORMAL` = `3` | `BlendMode.OVERLAY` = `16` |
| `BlendMode.PLUS` = `12` | `BlendMode.SATURATION` = `26` |
| `BlendMode.SCREEN` = `15` | `BlendMode.SOFT_LIGHT` = `22` |
| `BlendMode.SRC` = `1` | `BlendMode.SRC_ATOP` = `9` |
| `BlendMode.SRC_IN` = `5` | `BlendMode.SRC_OUT` = `7` |
| `BlendMode.SRC_OVER` = `3` | `BlendMode.SUBTRACT` = `30` |
| `BlendMode.XOR` = `11` |  |

### `BrushPattern`

笔刷图案对齐方式（ORIGIN=0, TARGET=1, NONE=2）。

| 常量与值 | 常量与值 |
| --- | --- |
| `BrushPattern.NONE` = `2` | `BrushPattern.ORIGIN` = `0` |
| `BrushPattern.TARGET` = `1` |  |

### `BrushType`

笔刷类型（CIRCLE=0, SQUARE=1, LINE=2, IMAGE=3）。

| 常量与值 | 常量与值 |
| --- | --- |
| `BrushType.CIRCLE` = `0` | `BrushType.IMAGE` = `3` |
| `BrushType.LINE` = `2` | `BrushType.SQUARE` = `1` |

### `ColorMode`

色彩模式（RGB=0, GRAY=1, GRAYSCALE=1（GRAY 的别名）, INDEXED=2, TILEMAP=4）。**没有 `ColorMode.RGBA`**！

| 常量与值 | 常量与值 |
| --- | --- |
| `ColorMode.GRAY` = `1` | `ColorMode.GRAYSCALE` = `1` |
| `ColorMode.INDEXED` = `2` | `ColorMode.RGB` = `0` |
| `ColorMode.TILEMAP` = `4` |  |

### `FilterChannels`

卷积/通道滤波掩码（RED=1, GREEN=2, BLUE=4, ALPHA=8, RGB=7, RGBA=15 等位组合）。

| 常量与值 | 常量与值 |
| --- | --- |
| `FilterChannels.ALPHA` = `8` | `FilterChannels.BLUE` = `4` |
| `FilterChannels.GRAY` = `16` | `FilterChannels.GRAYA` = `24` |
| `FilterChannels.GREEN` = `2` | `FilterChannels.INDEX` = `32` |
| `FilterChannels.RED` = `1` | `FilterChannels.RGB` = `7` |
| `FilterChannels.RGBA` = `15` |  |

### `FlipType`

翻转类型（HORIZONTAL=0, VERTICAL=1, DIAGONAL=2）。

| 常量与值 | 常量与值 |
| --- | --- |
| `FlipType.DIAGONAL` = `2` | `FlipType.HORIZONTAL` = `0` |
| `FlipType.VERTICAL` = `1` |  |

### `FormatSupport`

文件格式支持特性位标志（RGB/RGBA/LAYER/FRAME 等位组合，PALETTE=8704 等预组合值）。

| 常量与值 | 常量与值 |
| --- | --- |
| `FormatSupport.FRAME` = `256` | `FormatSupport.GRAY` = `16` |
| `FormatSupport.GRAYA` = `32` | `FormatSupport.INDEXED` = `64` |
| `FormatSupport.LAYER` = `128` | `FormatSupport.PALETTE` = `8704` |
| `FormatSupport.PALETTE_ALPHA` = `16384` | `FormatSupport.RGB` = `4` |
| `FormatSupport.RGBA` = `8` |  |

### `Ink`

墨迹混合类型（SIMPLE=0, ALPHA_COMPOSITING=1, COPY_COLOR=2, LOCK_ALPHA=3, SHADING=4）。

| 常量与值 | 常量与值 |
| --- | --- |
| `Ink.ALPHA_COMPOSITING` = `1` | `Ink.COPY_COLOR` = `2` |
| `Ink.LOCK_ALPHA` = `3` | `Ink.SHADING` = `4` |
| `Ink.SIMPLE` = `0` |  |

### `MouseButton`

鼠标按键（NONE=0, LEFT=1, RIGHT=2, MIDDLE=3, X1=4, X2=5）。

| 常量与值 | 常量与值 |
| --- | --- |
| `MouseButton.LEFT` = `1` | `MouseButton.MIDDLE` = `3` |
| `MouseButton.NONE` = `0` | `MouseButton.RIGHT` = `2` |
| `MouseButton.X1` = `4` | `MouseButton.X2` = `5` |

### `MouseCursor`

鼠标光标样式常量。

| 常量与值 | 常量与值 |
| --- | --- |
| `MouseCursor.ARROW` = `1` | `MouseCursor.CROSSHAIR` = `3` |
| `MouseCursor.E_RESIZE` = `12` | `MouseCursor.GRAB` = `6` |
| `MouseCursor.GRABBING` = `6` | `MouseCursor.MOVE` = `7` |
| `MouseCursor.NE_RESIZE` = `11` | `MouseCursor.NONE` = `0` |
| `MouseCursor.NOT_ALLOWED` = `4` | `MouseCursor.NS_RESIZE` = `8` |
| `MouseCursor.NW_RESIZE` = `17` | `MouseCursor.N_RESIZE` = `10` |
| `MouseCursor.POINTER` = `5` | `MouseCursor.SE_RESIZE` = `13` |
| `MouseCursor.SW_RESIZE` = `15` | `MouseCursor.S_RESIZE` = `14` |
| `MouseCursor.WE_RESIZE` = `9` | `MouseCursor.W_RESIZE` = `16` |

### `RangeType`

范围类型（EMPTY=0, CELS=1, FRAMES=2, LAYERS=4）。

| 常量与值 | 常量与值 |
| --- | --- |
| `RangeType.CELS` = `1` | `RangeType.EMPTY` = `0` |
| `RangeType.FRAMES` = `2` | `RangeType.LAYERS` = `4` |

### `SelectionMode`

选区模式（REPLACE=0, ADD=1, SUBTRACT=2, INTERSECT=3）。

| 常量与值 | 常量与值 |
| --- | --- |
| `SelectionMode.ADD` = `1` | `SelectionMode.INTERSECT` = `3` |
| `SelectionMode.REPLACE` = `0` | `SelectionMode.SUBTRACT` = `2` |

### `SpriteSheetDataFormat`

精灵表数据格式（JSON_HASH=0, JSON_ARRAY=1）。

| 常量与值 | 常量与值 |
| --- | --- |
| `SpriteSheetDataFormat.JSON_ARRAY` = `1` | `SpriteSheetDataFormat.JSON_HASH` = `0` |

### `SpriteSheetType`

精灵表排布类型（ROWS=3, COLUMNS=4, HORIZONTAL=1, VERTICAL=2, PACKED=5）。

| 常量与值 | 常量与值 |
| --- | --- |
| `SpriteSheetType.COLUMNS` = `4` | `SpriteSheetType.HORIZONTAL` = `1` |
| `SpriteSheetType.PACKED` = `5` | `SpriteSheetType.ROWS` = `3` |
| `SpriteSheetType.VERTICAL` = `2` |  |

### `TilemapMode`

瓦片地图绘制模式（PIXELS=0, TILES=1）。

| 常量与值 | 常量与值 |
| --- | --- |
| `TilemapMode.PIXELS` = `0` | `TilemapMode.TILES` = `1` |

### `TilesetMode`

瓦片集管理模式（MANUAL=0, AUTO=1, STACK=2）。

| 常量与值 | 常量与值 |
| --- | --- |
| `TilesetMode.AUTO` = `1` | `TilesetMode.MANUAL` = `0` |
| `TilesetMode.STACK` = `2` |  |

### `WebSocketMessageType`

WebSocket 消息类型（TEXT=0, OPEN=1, CLOSE=2, ERROR=3, PING=4, PONG=5, FRAGMENT=6, BINARY=16）。

| 常量与值 | 常量与值 |
| --- | --- |
| `WebSocketMessageType.BINARY` = `16` | `WebSocketMessageType.CLOSE` = `2` |
| `WebSocketMessageType.ERROR` = `3` | `WebSocketMessageType.FRAGMENT` = `6` |
| `WebSocketMessageType.OPEN` = `1` | `WebSocketMessageType.PING` = `4` |
| `WebSocketMessageType.PONG` = `5` | `WebSocketMessageType.TEXT` = `0` |

## `app` 全局对象与子对象

### `app` 自有原始字段（不是 getter）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `app.command` | `AppCommand` | 按命令 ID 取 `Command`（命令 ID 区分大小写；不存在抛错） |
| `app.fs` | `AppFS` | 文件系统方法集（点号调用） |
| `app.os` | `AppOS` | 系统信息（9 个只读属性，**无方法**） |
| `app.params` | `table<string, any>` | `--script-param k=v` 传入的参数表 |
| `app.pixelColor` | `PixelColorLib` | 像素值编码工具表（**点号调用**） |
| `app.preferences` | `AppPreferences` | 偏好动态对象 |

### `app` 属性与方法（metatable `__getters`/`__setters`/`App_methods`）

| 属性 | 类型 | 读写 | 说明 |
| --- | --- | --- | --- |
| `app.activeBrush` | `Brush` | R/W |  |
| `app.activeCel` | `Cel` | R/W |  |
| `app.activeFrame` | `Frame` | R/W |  |
| `app.activeImage` | `Image` | R/W |  |
| `app.activeLayer` | `Layer` | R/W |  |
| `app.activeSprite` | `Sprite` | R/W |  |
| `app.activeTag` | `Tag?` | R |  |
| `app.activeTool` | `Tool` | R/W | setter 也接受工具 id 字符串（如 `app.activeTool = 'pencil'`） |
| `app.apiVersion` | `integer` | R | 整数脚本 API 版本号 |
| `app.bgColor` | `Color` | R/W |  |
| `app.bgTile` | `integer` | R/W |  |
| `app.brush` | `Brush` | R/W | `activeBrush` 的短别名 |
| `app.cel` | `Cel` | R/W | `activeCel` 的短别名 |
| `app.clipboard` | `Clipboard` | R |  |
| `app.defaultPalette` | `Palette` | R/W |  |
| `app.editor` | `Editor?` | R | 仅 GUI 模式非 nil，headless `-b` 下为 nil |
| `app.events` | `Events` | R | 应用级事件（`sitechange`/`fgcolorchange` 等） |
| `app.fgColor` | `Color` | R/W |  |
| `app.fgTile` | `integer` | R/W |  |
| `app.frame` | `Frame` | R/W | `activeFrame` 的短别名 |
| `app.image` | `Image?` | R/W | `activeImage` 的短别名 |
| `app.isUIAvailable` | `boolean` | R |  |
| `app.layer` | `Layer` | R/W | `activeLayer` 的短别名 |
| `app.range` | `Range` | R |  |
| `app.site` | `Site` | R |  |
| `app.sprite` | `Sprite` | R/W | `activeSprite` 的短别名 |
| `app.sprites` | `Sprites` | R | 所有已打开精灵集合 |
| `app.tag` | `Tag?` | R |  |
| `app.theme` | `Theme` | R |  |
| `app.tool` | `Tool` | R/W | `activeTool` 的短别名 |
| `app.uiScale` | `number` | R |  |
| `app.version` | `Version` | R | 返回 `Version` userdata（不是 string），`tostring(app.version)` 转字符串 |
| `app.window` | `Window?` | R | 仅 GUI 模式非 nil，headless `-b` 下为 nil |

| 方法（点号调用） | 参数 | 返回 | 说明 |
| --- | --- | --- | --- |
| `app.alert(...)` | `msgOrOpts: string|{ title?: string, text?: string|string[], buttons?: string|string[] }` | `integer` | **点号调用** `app.alert(...)`（C++ 从栈位 1 读参，冒号 `app:alert` 会把 `app` 当表参数传错）。字符串弹出单按钮提示；表形式可设 `title`/`text`（字符串或字符串数组多行）/`buttons`，返回所点按钮的序号；无 UI（headless）返回 0 个值。 |
| `app.exit(...)` | `—` | 无 | 退出 Aseprite 应用（立即结束进程）。 |
| `app.open(...)` | `filename: string` | `Sprite?` | 打开文件为活动 Sprite（FullAniAsSprite），返回新打开的 `Sprite`（仅传文件路径一个参数）。 |
| `app.redo(...)` | `—` | 无 | 重做当前文档上一步撤销。 |
| `app.refresh(...)` | `—` | 无 | 请求刷新 UI 视图（批量绘制循环中手动触发一次刷新）。 |
| `app.reloadExtension(...)` | `nameOrDisplayNameOrPath: string` | `boolean?` | 本 fork 扩展热重载 API（F2）：按扩展 name/displayName/目录路径重载其 Lua 脚本与偏好（保留 token/`__pref.lua`）。 |
| `app.tip(...)` | `text: string, duration?: number` | 无 | 在状态栏显示提示（duration 单位秒，内部默认 duration）。 |
| `app.transaction(...)` | `fnOrLabel: fun()|string, fn?: fun()` | 无 | 事务包裹：`app.transaction(function() ... end)` 或 `app.transaction('label', function() ... end)`。注意：事务会吞掉原地像素编辑的 undo 记录（见 bridge/run_lua 设计）。 |
| `app.undo(...)` | `—` | 无 | 撤销当前文档上一步操作。 |
| `app.useTool(...)` | `opts: { tool?: string|Tool, points: table[], button?: integer, ink?: integer, layer?: Layer, frame?: integer|Frame, cel?: Cel, color?: Color, bgColor?: Color, opacity?: integer, tolerance?: integer, brush?: Brush, contiguous?: boolean, tilemapMode?: integer, tilesetMode?: integer, freehandAlgorithm?: integer, selection?: integer }` | 无 | **必须传表且必须含非空 `points` 数组**（C++ 只读 `points` 列表，**不支持 `from`/`to`**！每个点元素可为 `Point`、`{x=,y=}` 或 `{x,y}` 表）。点号调用 `app.useTool{ ... }`。`tool` 传工具 id 字符串或 `Tool` 对象（不传则用当前活动工具）；`color`/`bgColor` 不设则用当前前景/背景色；无 UI 时默认 1px 圆刷。普通工具返回 0 值；吸管工具返回吸取的 `Color`（只取 `points[1]`）。 |

### `app.os` 9 个只读属性

`arm64`、`fullName`、`linux`、`macos`、`name`、`version`、`windows`、`x64`、`x86`（类型见 `aseprite.d.lua` 的 `AppOS`）。**没有 `app.os.getenv`**，环境变量用标准库 `os.getenv`。

## `app.pixelColor` 像素值编解码

**必须用点号调用**：`app.pixelColor.rgba(r, g, b, a)`，冒号 `app.pixelColor:rgba(...)` 会把整个表当第一个参数 `r` 导致报错或全 0。

| 函数 / 常量 | 参数 | 返回 | 说明 |
| --- | --- | --- | --- |
| `app.pixelColor.rgba` | `r: integer, g: integer, b: integer, a?: integer` | `integer` | 打包为 RGBA 32-bit pixel 值（a 默认 255）。 |
| `app.pixelColor.rgbaR` | `v: integer` | `integer` | 取 RGBA 值的 R 分量（0..255）。 |
| `app.pixelColor.rgbaG` | `v: integer` | `integer` | 取 RGBA 值的 G 分量（0..255）。 |
| `app.pixelColor.rgbaB` | `v: integer` | `integer` | 取 RGBA 值的 B 分量（0..255）。 |
| `app.pixelColor.rgbaA` | `v: integer` | `integer` | 取 RGBA 值的 A 分量（0..255）。 |
| `app.pixelColor.graya` | `v: integer, a?: integer` | `integer` | 打包灰度+alpha 为 GRAYA pixel 值（a 默认 255）。 |
| `app.pixelColor.grayaV` | `pv: integer` | `integer` | 取 GRAYA 灰度分量。 |
| `app.pixelColor.grayaA` | `pv: integer` | `integer` | 取 GRAYA alpha 分量。 |
| `app.pixelColor.tile` | `i: integer, flags?: integer` | `integer` | 打包瓦片索引与翻转标志（`TILE_XFLIP`/`TILE_YFLIP`/`TILE_DFLIP`）。 |
| `app.pixelColor.tileI` | `t: integer` | `integer` | 取瓦片值的索引部分。 |
| `app.pixelColor.tileF` | `t: integer` | `integer` | 取瓦片值的翻转标志位。 |
| `app.pixelColor.TILE_XFLIP` | — | `integer` | 瓦片翻转位标志常量 |
| `app.pixelColor.TILE_YFLIP` | — | `integer` | 瓦片翻转位标志常量 |
| `app.pixelColor.TILE_DFLIP` | — | `integer` | 瓦片翻转位标志常量 |

## `json` 模块与 `JsonObject`

- `json.decode(text: string): JsonObject`：**必须点号调用** `json.decode(str)`。冒号 `json:decode(str)` 因 C++ 从栈位 1 取字符串而拿不到参数，**返回 0 个值**（赋给变量为 `nil`，放进 `type(json:decode(...))` 会直接报 `bad argument #1 to 'type' (value expected)`）。
- `json.encode(value): string`：**必须点号调用**。冒号 `json:encode(t)` 会把 `json` 全局空表自身编码为字符串 `'[]'`（静默产出错误数据！）。
- `json.decode` 返回的 `JsonObject` 是 `userdata`（不是 Lua table）：对象键 `d.k`/`d['k']` 或写 `d.k = v`、数组 1-based 索引 `d[i]`（支持写 `d[i] = v`），数字解码为 Lua float；`pairs` 可遍历（对象的 JSON `null` 键会以 `key, nil` 返回，而 Lua `for k, v in pairs` 只检查第一个返回值 `key` 非 nil，所以 `null` 键**也会被迭代出来**）；`tostring(d)` 返回紧凑 JSON 文本。

## `fxd` 程序化生成器（本 fork 扩展）

`fxd` 是 game-fx fork 注入的纯 Lua/原生辅助函数表（官方原版 Aseprite 没有 `fxd`），29 个函数键 + 4 个命名空间。命名空间：

- **`fxd.again`**（子表）：`fxd.again.last`、`fxd.again.lastN`、`fxd.again.info`、`fxd.again.clear`
- **`fxd.color`**（子表）：`fxd.color.toOklab`、`fxd.color.fromOklab`、`fxd.color.toHsv`、`fxd.color.fromHsv`、`fxd.color.deltaE`、`fxd.color.deltaE2000`、`fxd.color.gamutMapOklch`、`fxd.color.luminance`、`fxd.color.nearest`
- **`fxd.macro`**（子表）：`fxd.macro.start`、`fxd.macro.stop`、`fxd.macro.isRecording`、`fxd.macro.stepCount`、`fxd.macro.history`、`fxd.macro.fromHistory`、`fxd.macro.generateLua`、`fxd.macro.save`、`fxd.macro.saveToScripts`、`fxd.macro.clear`、`fxd.macro.recordManual`
- **`fxd.palette`**（子表）：`fxd.palette.sortPermutation`、`fxd.palette.mergePalettes`、`fxd.palette.remapIndexed`、`fxd.palette.remapRgb`

| 函数 | 参数 | 返回 | 说明 |
| --- | --- | --- | --- |
| `fxd.autotile` | `grid: table, rules: table, seed?: integer, opts?: table` | `table` | IntGrid 自动瓦片规则引擎（LDtk 式；返回输出后的 cells 数组）。grid = `{ w, h, cells = {...}, outsideValue? }`：w/h 1..8192 且 w·h ≤ 2^22，cells 长度必须等于 w·h（0=空）；`outsideValue`（整数默认 0，也可写在第 4 个参数 opts.outsideValue）指定越界格读取到的值，用于「地图外视为实心/泥土」自动包边。rules 数组每项 `{ matchValue, outValue, pattern, pw, ph, chance, checker, modX, modY, modOffsetX, modOffsetY, groupId }`：pattern 长度必须等于 pw·ph（pw/ph 1..31，乘积 ≤ 961；0=通配、-1=必须为空、n>0=必须等于 n，且中心格必须等于 matchValue；无 pattern 时默认 3×3 通配），chance 0..1。seed 0..4294967295 默认 1。规则按顺序逐格判定，首个匹配生效并写入 outValue。 |
| `fxd.autotile_godot` | `rules: table, opts?: table` | `table` | 把 autotile 规则导出为 **Godot 4 TileSet `.tres` 文本 + terrain peering bits**（2027-01-01）。3×3 规则 pattern 直接映射 peering bit：0 通配=不写（无约束）、-1=空白空格、n>0=地形 n-1（terrain set 0；中心地形 = matchValue-1；outValue n → 图集索引 n-1，按 `columns` 排）。opts：`texture`（默认 `"res://tiles.png"`；**原样写入 `.tres` 的 ExtResource path，必须自带完整 `res://` 前缀**如 `"res://art/tiles.png"`——传 `"art/tiles.png"` 会被 Godot 按相对 `.tres` 所在目录解析成 `res://art/art/tiles.png` 导致 Parse Error）、`tileW`/`tileH`（16）、`columns`（8，≥1）、`margin`/`separation`（0，≥0）、`terrainNames`（数组，索引 0=值 1）；物理与自定义数据：`collision`（默认 false，每个瓦片写满格四边形碰撞多边形到 `physics_layer_0`）、`oneWay`（默认 false）、`oneWayMargin`（默认 1）、`collisionLayer`/`collisionMask`（默认 1）、`customData`（`{ name, type, values = { [outValue] = 字面量 }, default }` 数组，type 为 `int`/`bool`/`float`/`string`/`color`/`vector2i`）。返回 `{ tres = 完整 .tres 文本, warnings = {字符串...}, tiles = { { outValue, x, y, terrain, bits = { top_side/top_right_corner/right_side/bottom_right_corner/bottom_side/bottom_left_corner/left_side/top_left_corner } } } }`（bits 只含写入位，通配为 nil）。规则限制：非 3×3 跳过并警告；chance<1、checker、modX/modY 无法用 Godot 静态地形位表达，仍导出静态位并各出一条警告；同一 outValue 两条规则位型不同时首条生效并警告，完全相同的重复静默去重；输出按 outValue 升序。 |
| `fxd.autotile_ldtk` | `rules: table, opts?: table` | `table` | 把 autotile 规则导出为 **LDtk 1.5.3 `AutoRuleDef` JSON 数组**（以及可选的完整 `.ldtk` 工程骨架，已通过官方 JSON_SCHEMA 校验，2027-01-01）。pattern 映射：0 通配/忽略 → LDtk `0`、-1 要求空 → `-1000001`（`-AUTO_LAYER_ANYTHING`，常量值 1000001）、n>0 → `n`；`outValue` → `tileRectsIds`（行主序图集索引 `outValue-1`，按 columns 排）；`project=true` 时预计算 `autoLayerTiles[].d = [ruleUid, coordId]`（LDtk 1.5.3 据此建 `autoTilesCache`，缺失会在 Ctrl+S 时清空自动瓦片）；`chance`/`checker`/`modX`/`modY`/`modOffsetX`/`modOffsetY` 一一对应 `chance`/`checker`/`xModulo`/`yModulo`/`xOffset`/`yOffset`。opts：`groupName`("Rules")、`groupUid`/`firstRuleUid`(1)、`project`(false，true 时返回 `project` 字段)、`identifier`/`levelIdentifier`/`layerIdentifier`/`tilesetIdentifier`/`tilesetRelPath`、`gridSize`(16)、`tilesetUid`/`layerUid`/`levelUid`、`columns`/`rows`(8)、`levelW`/`levelH`(16)、`intGrid`(行主序数组)、`intGridNames`。返回 `{ rules = JSON 数组字符串, count = 规则数, warnings = {...}, project = 完整 .ldtk JSON（仅 project=true） }`。同一规则组按 uid 升序输出；冲突首条生效并警告；非 3×3/chance<1/checker/mod 警告但仍静态导出。 |
| `fxd.blue_noise_map` | `opts?: table` | `table` | Ulichney void-and-cluster 蓝噪声阈值矩阵生成器（C++ 纯内核，周期 toroidal 能量场，σ=1.5 高斯核 ±4σ 截断，固定 seed 完全确定）。opts：`w`（别名 `width`，1..256 默认 64）、`h`（别名 `height`，1..256 默认 = w）、`seed`（整数默认 12345）。返回 `{ w, h, values, ranks }`：`ranks` 是 1-based 整数数组，严格构成 `0..w*h-1` 的排列；`values` 是对应阈值 `(rank+0.5)/(w*h)`（∈(0,1)，1-based 行主序），整个返回表可直接作为 `fxd.map_palette(img, pal, { mode='bayer', ditherMap = bn, amount = 255, space = 'rgb' })` 或 `quantize`/`gradient_map` 的 `ditherMap` 使用（也可喂给溶解遮罩等程序化阈值场）。注意单位与均值契约：`map_palette` 的 bayer 模式是在 RGB 上加 `(thr-0.5)*amount` 线性偏移再最近色匹配，要复现精确的线性亮度阈值面积占比（如黑白 50% 灰全图均值 ≈ 128）须配 `space='rgb', amount=255`；若用默认 `space='oklab'`，阈值以调色板 OkLab L 中点为界（黑白 L=0.5 对应线性灰约 103），是感知亮度阈值效果而非线性 50% 面积。 |
| `fxd.cable` | `opts: table, frame: integer, totalFrames: integer` | `Image` | 解析式缆绳/摆动条带单帧生成（周期 totalFrames 无缝；frame 0-based，totalFrames ≥ 1）。opts: `width`/`height`（1..8192 默认 64）、`x0`/`y0`/`x1`/`y1`（默认 0.15·w、0.25·h、0.85·w、y0）、`cables`（1..64 默认 1）、`seed`、`spread`（端点垂直散布像素默认 0）、`sag`（沿重力方向垂度像素默认 0.2·w）、`gravityAngle`（重力方向角度，**度**，默认 90 = 向下）、`anchorMode`（`'both'` 默认或 `'start'`）、`swing`（**像素位移幅度**默认 4，不是角度！）、`cycles`（默认 1）、`phase`（**圈数 turns**，默认 0，0.25 = 1/4 周期）、`segments`（2..1024 默认 32）、`thickness`（0.25..256 默认 2）、`thicknessEnd`（<0 用 thickness）、`color`/`outlineColor`（`'#rgb'`/`'#rrggbb'`/`'#rrggbbaa'` 或 `{r,g,b,a}` 表）、`outline`（默认 false）。 |
| `fxd.clahe` | `src: Image, opts?: table` | `Image` | CIELAB L* 通道对比度受限自适应直方图均衡 CLAHE（G7 阶段①独立算子，RGB Image → 同尺寸新 Image，不修改输入）。先把像素转 CIELAB（D65），只对 L*（0..100）做处理并保留 a*、b*，因此不会改变色相 hue 与色度方向（色域外经 sRGB gamut 截断到最近字节色）。先施加全局对比度增益 `L_g = clamp01(((L-meanL)*(1+contrast)+meanL)/100)*100`；`clipLimit > 0` 时再按 `tiles` 网格计算各 tile 256-bin L* 直方图，超过 `max(1, clipLimit*N/256)` 的柱削峰均摊后求累积分布 CDF（扣除首非空 bin 前的质量 cdfMin 做端点归一化），最后按像素位置对相邻 4 个 tile 中心的双线性插值映射值（消除 tile 网格接缝块效应）。**窄色域/平坦保护**：非空 bin 跨度 `bMax-bMin <= 1` 的平坦 tile 用恒等映射（返回实际 `L_g`），防止纯色块被直方图均衡拉到中间灰。`opts.clipLimit`（0..10 默认 1.8，0 = 关闭局部均衡只做全局对比度，甜区 1.5–2.0）；`opts.tiles`（1..64 默认 8，每轴 tile 数，内部钳到不超过宽高像素数）；`opts.contrast`（-0.9..2 默认 0.10，全局 L* 对比度增益偏移）。 |
| `fxd.commandEnabled` | `id: string` | `boolean|nil` | 查询命令当前是否可用（菜单灰置等价物）：返回 `boolean`；id 不存在或无 GUI 上下文返回 `nil`（区别于 false：`nil`=不存在，`false`=存在但禁用）。id 为数字时按 `luaL_checkstring` 语义转字符串（'5' 不存在 → nil）。 |
| `fxd.commands` | `` | `table` | 返回**全部已注册命令 id** 的字节数序数组（2027-01-02 实测 188 个，含滤镜/导出/变换/CommandPalette 等 `app.command` 可调用的一切）。`app.command` 的 `__index` 是函数，脚本无法枚举——本函数是唯一的发现途径。全部 id 均可经 `app.command[id]{params}` 调用。 |
| `fxd.despeckle` | `src: Image, opts?: table` | `Image` | 连通域去孤岛/碎点清理（K11 / G1，RGB Image → 同尺寸新 RGBA Image，不修改输入图）。把**完全相同 RGBA** 的非透明像素聚成连通分量（`connectivity` = `4` 默认或 `8`，亦可用 `connectivity8` 布尔），面积严格 `< minArea`（1..4096 默认 2；`minArea=1` 原样返回）的分量作为候选：① 开启 `keepSharpCorners`（默认 true）时，45° 细斜线（含端点）与尖角凸点会被保护不被削平；② 其余候选替换为**周围 8 邻域外圈出现次数最多的已有颜色**（平票按与自身 OkLab 距离更近者取胜，仍平则按 RGBA 字典序），**所有替换统一基于原始快照计算，无顺序级联**；③ 完全被透明包围的孤立点（外圈无任何不透明邻居）在 `eraseOrphans=true`（默认）下擦为全透明，传 false 则保留。严格保证：**输出颜色集合 ⊆ 输入颜色集合**，且不透明输入永远不会产生透明像素，输入中的透明像素位置永不改动。常用于 `quantize`/`map_palette` 之后清理抖动碎点、照片转像素清理毛边、拼豆图纸去杂豆。 |
| `fxd.displace` | `src: Image, map: Image, opts?: table` | `Image` | 置换扭曲：用 map 驱动 src 采样，返回 src 同尺寸新图（两张图都必须是 RGB 模式）。opts: `mode`（`'linear'` 默认、`'vector'`、`'angle'`、`'gradient'`、`'radial'`、`'zoom'`，或 `'0'`..`'5'`）、`strength`（像素默认 16，作为 strengthX/strengthY 缺省）、`strengthX`/`strengthY`（绝对值 ≤ 1e6；angle/radial/zoom 只用 strengthX；Linear/Vector/Gradient 用 strengthY）、`mid`（默认 0.5）、`angleOffset`（单位**度**，默认 0）、`centerX`/`centerY`（默认 0.5）、`wrap`（默认 true）、`nearest`（默认 true；false 为双线性采样）。 |
| `fxd.driver` | `type: string, opts?: table, frame: integer, totalFrames: integer` | `number` | 参数驱动曲线（严格以 totalFrames 为周期）。type = `'sine'` 或 `'wiggle'`；opts 可省略/表：`base`（默认 0）、`amplitude`（默认 1）、`cycles`（默认 1）、`phase`（默认 0）、`seed`（wiggle 用，默认 1）；frame 0-based，totalFrames ≥ 1。 |
| `fxd.errdiffuse` | `src: Image, palette: table, opts?: table` | `Image` | 误差扩散抖动到精确调色板（RGB Image 返回同尺寸新图）。palette：整数数组（1..1024 条），每项是 Aseprite 打包 RGBA 像素值，低字节为 R（即 `app.pixelColor.rgba(r,g,b,a)` / `palette:getColor(i)`，十六进制写作 `0xAABBGGRR`），范围 0..4294967295。opts: `kernel`（`'fs'` 默认 Floyd–Steinberg、`'jjn'`、`'atkinson'`、`'stucki'`（/42 保真误差、比 JJN 更锐）、`'burkes'`（/32 两行核）、`'sierra'`（/32 三行核））、`serpentine`（默认 true）、`noserpentine`（旧参数，true 关闭蛇形扫描，与 serpentine 取 AND）。Alpha 通道也参与扩散并与调色板 alpha 匹配。若需要 OkLab 感知最近色或 Bayer 调色板抖动，改用 `fxd.map_palette`。 |
| `fxd.extract_palette` | `src: Image, maxColors: integer, opts?: table` | `table` | 确定性调色板提取（G5b，C++ 纯内核，不修改输入 RGB Image）。先把源像素聚合为按 packed RGBA 规范排序的带权重唯一色集合，再做初切与可选 K-means 精修。opts：`method`（`'varbox'` 默认：贪心选择精确三维簇心 SSD 减量（方差缩减收益）最大的盒子与最佳切点，只在真实坐标边界下刀——深暗纹理背景中 1% 面积的亮红强调色在 `maxColors=4` 下可被单独分出，即使 `kmeans=0` 不精修也不丢，而朴素像素频次中位切分 `'median'` 基线在同一用例会丢失该强调色；`'median'` 也是标准对照基线）、`space`（`'oklab'` 默认或 `'rgb'` 聚类距离空间）、`snapToSource`（默认 true：代表色取最接近簇重心的真实源像素色（centroid-nearest medoid），若撞车则顺延该簇次近未占用源色，保证每色都是源图真实像素；false 用簇重心四舍五入色）、`skipTransparent`（默认 true：忽略 alpha=0 像素）、`kmeans`（精修迭代数 0..32 默认 6，0 为纯初切）、`packed`（默认 false；true 时 `colors` 元素为打包 RGBA 整数）。返回 `{ colors = {...}, counts = {...} }`：`colors` 两两不重复、按覆盖像素频次降序排列，数量为 1..`maxColors`（若无有效像素则两个数组皆空）；`counts` 是把全部参与统计的像素重分配给最近返回色后的覆盖数，总和恒等于参与统计的像素总数。注意：K-means 迭代（默认 6 次）有时也能从 `'median'` 初切结果里救回小簇，做算法对比演示时设 `kmeans = 0` 可对比纯初切能力。 |
| `fxd.godot_sprites` | `opts: table` | `table` | Godot 4 `SpriteFrames` `.tres` 文本生成（C++ kernel 版，与 TS `buildGodotTres` 输出字节一致；2027-01-01）。opts：`sheet`（默认 `"sheet.png"`；**传不含 `res://` 前缀、相对项目根的路径**如 `"art/slime_sheet.png"`，C++ 会自动拼 `"res://" + sheet`——传 `"res://art/..."` 会生成 `res://res://...` 双前缀，与 `autotile_godot.texture` 约定相反，真机已踩坑确认）、`rects = { { x=, y=, w=, h= }, ... }`、`anims = { { name=, frames={1-based 索引...}, durations={毫秒...}, loop=true }, ... }`（durations 省略时每帧 100ms，loop 默认 true；`frames` 为 1-based rect 序号，Lua 绑定层自动 -1 转 0-based）。每个被引用到的不同 rect 生成一个 `AtlasTexture_<rectIndex>` 子资源（按 rect 索引升序）；动画 fps = 1000 / min(durationMs)，每帧 duration 倍率 = durationMs / min(durationMs)；`load_steps` = 不同 rect 数 + 2。返回 `{ tres = "..." }`；输入非法时抛错。 |
| `fxd.gradient_map` | `src: Image, stops: table, opts?: table` | `Image` | 亮度→色带映射（RGB Image 返回同尺寸新图）。六家竞品（Aseprite 核心/Resprite/Pro Motion/LibreSprite）均无原生 gradient map，本算子为差异化补充（见 competitor-research.md §2026H2）。stops：`{ pos = 0..1, color = 打包 RGBA 整数 }` 数组（1..1024 条，color 低字节 R 同 errdiffuse 约定，即 `app.pixelColor.rgba(r,g,b,a)`），内部按 pos 稳定排序（相等 pos = 硬边界，按声明序），空数组 = 原图恒等返回。opts: `space`（亮度来源：`'luma'` 默认 Rec.709、`'oklab'` OkLab L、`'value'` max(r,g,b)）、`interp`（段间插值：`'oklab'` 默认、`'rgb'`）、`alphaMode`（`'keep'` 默认保留源 alpha、`'opaque'` 用 ramp 的 alpha（段内线性插值）、`'multiply'` 源 alpha × ramp alpha）、`gamma`（输入曲线指数 0.01..100 默认 1，>1 变暗 <1 变亮）、`dither`（true 关闭插值，每像素按有序 Bayer 在相邻两色标间硬切——经典像素画 gradient map 抖动，输出只含色标色，默认 false）、`bayerSize`（2/4/8 默认 4，仅 dither 时生效）、`ditherMap`（可选自定义阈值矩阵：`{ w, h, values }` 或 RGB `Image`，周期平铺替代 Bayer）。低于首/高于尾 stop 钳制到端点色。确定性：同输入同输出。 |
| `fxd.height_shadow` | `src: Image, opts?: table` | `Image` | 高度图沿光源方向 ray-march 投射阴影遮罩（K5，C++）。返回同尺寸不透明灰度 `Image`（255=全亮，0=全阴影）。`opts.angle`（别名 `angleDeg`）为屏幕空间**指向光源**的方向角（默认 135°；0=右、90=下），`opts.elevation`（别名 `elevationDeg`）光源仰角 0..90 默认 35°（≥89.9° 垂直顶光无阴影），`opts.heightScale`（别名 `scale`）为高度图全白（h=1）相对全黑（h=0）的世界高度（像素单位，默认 16，范围 (0..10000]——高度采样为 Rec.709 亮度 0..1，内部统一换算到像素高度后与 `tan(elevation)*t` 比较），`opts.softness` 半影宽度（占 `heightScale` 的比例，0..2 默认 0，0=硬阴影），`opts.wrap` 默认 false。平坦高度输出恒为全 255。可与 `fxd.height_to_normal` 配对用于 Blender 法线/材质通道。 |
| `fxd.height_to_normal` | `src: Image, opts?: table` | `Image` | 高度图→切线空间法线贴图（K5，C++ 中心差分）。src 为 RGB Image（高度取 Rec.709 亮度 0..1），返回同尺寸不透明 RGBA `Image`：平坦高度严格等于 `(128,128,255,255)`。默认 OpenGL 法线约定（绿通道 +Y 向上；屏幕上方更陡时 g > 128），`opts.flipY = true` 切 DirectX 约定。opts：`strength`（梯度强度 0..256 默认 4）、`wrap`（默认 false；true 时边界跨缝采样无缝）、`flipY`。 |
| `fxd.kuwahara` | `src: Image, opts?: table` | `Image` | 保边象限预平滑 Kuwahara（G7 阶段②独立算子，C++ 积分图 SAT 加速 O(w·h) 与半径无关，RGB Image → 同尺寸新 Image，不修改输入）。在每个像素处取四个重叠的 `(r+1)×(r+1)` 象限（左上/右上/左下/右下，共享中心像素，越界坐标钳制复制边界），计算三通道 R,G,B 方差的均值作为象限方差。`opts.radius`（0..32 默认 4，0 原样恒等返回，最大钳到 32）；`opts.mode`（`'classic'` 默认：直接选方差最小的象限均值，硬边界两侧绝不互相污染、不产生高斯灰带；`'generalized'`：广义 Kuwahara 加权均值，权重 `w = 1/(1+var255^q)`，`var255` 为 0..255 平方单位的三通道平均方差）；`opts.sharpness`（0.05..4 默认 1.0，即广义公式指数 `q`，越大越接近 classic 硬切）。输出 alpha 严格等于源像素 alpha。照片转像素推荐在缩小前先跑 `fxd.kuwahara`，半径甜区 `r ≈ 原图短边/(gw×3)` 常取 3–8（r>12 会抹平五官细节）。 |
| `fxd.listNamespaces` | `` | `table` | 返回 fxd 的子命名空间名数组（当前为 `{ 'color', 'palette', 'macro', 'again' }`）。命名空间下再有函数，如 `fxd.color.deltaE`、`fxd.palette.sortPermutation`、`fxd.macro.history`、`fxd.again.last`。 |
| `fxd.listOps` | `` | `table` | 返回 fxd 已注册的全部**操作**名数组（从注册表派生，单一真源）：图像/生成类操作。不含内省函数（listOps/listNamespaces/commands/commandEnabled）与命名空间（见 listNamespaces）。 |
| `fxd.map_palette` | `src: Image, palette: table, opts?: table` | `Image` | 把 RGB Image 精确吸附到给定调色板（输出 RGB 颜色 100% 属于 palette，alpha 保持源像素），支持感知 OkLab 匹配与四种模式。palette：颜色数组（1..1024 条），每项可以是打包 RGBA 整数（`app.pixelColor.rgba(r,g,b,a)` 约定，低字节 R）、`{r,g,b,a}` 表或 `Color` userdata。opts：`mode`（`'nearest'` 默认直接最近色、`'bayer'` 有序阈值扰动后匹配最近色、`'diffuse'` 误差扩散、`'riemersma'` Hilbert 曲线遍历平衡抖动——沿最小 2ⁿ 覆盖正方形 Hilbert 曲线走，非图像区域直接跳过不进误差环，q 槽几何衰减环权重严格按总和归一化，细线保结构且无色偏）、`space`（`'oklab'` 默认、`'rgb'`、`'ciede2000'`：CIELAB CIEDE2000 色差两段式匹配，先用 OkLab 距离筛出 `ciedeShortlist` 个候选再算精确 ΔE00，平局取最小色板下标，忽略 `lweight`；256 色随机色板实测 m=16 与全量暴力一致率 >99.5%）、`ciedeShortlist`（仅 `space='ciede2000'` 用：候选数 1..1024 默认 16，≥ 有效色板大小时等价全量暴力精确匹配）、`kernel`（diffuse 用：`'fs'` 默认、`'jjn'`、`'atkinson'`、`'stucki'`、`'burkes'`、`'sierra'`）、`serpentine`（默认 true）、`bayerSize`（bayer 用 2/4/8 默认 4）、`amount`（bayer 扰动幅度 0..255 默认 64，0 时等价 nearest；配蓝噪声/自定义阈值矩阵做精确线性二值阈值抖动时建议设 `space='rgb', amount=255`）、`riemersmaQueue`（riemersma 用环槽数 1..64 默认 16）、`riemersmaDecay`（riemersma 用每增一岁权重乘子 0..1 默认 0.85）、`clampError`（diffuse 用：扩散前把每通道量化误差钳制到 ±clampError，单位 0..255 RGB，默认 0=不钳制，典型 32..64 可防暗部误差暴走与蠕虫纹）、`skipTransparent`（默认 true：alpha=0 源像素保持不变且不选 alpha=0 色板项）、`ditherMap`（bayer 用自定义阈值矩阵 `{ w, h, values }` 或 RGB Image，可直接传 `fxd.blue_noise_map()` 的返回值）、`lweight`（别名 `lightnessWeight`，OkLab 空间亮度 L² 项权重 0..8 默认 1.0；小色板推荐 0.15..0.35，防止亮饱和色因 dL 平方项压过色相而被吸到灰/白色）。 |
| `fxd.noise` | `opts: table` | `Image` | Perlin/fbm 噪声整图生成（返回新 RGB `Image`；`gen_noise` 工具再写回 `cel.image`）。opts: `width`/`height`（1..8192 默认 64，height 缺省 = width）、`periodX`/`periodY`（**横跨画布宽/高的 Perlin 晶格周期个数**，1..4096，默认 8 或取 `scale`，整数周期可无缝回绕，**不是像素波长**！）、`octaves`（1..12 默认 1）、`gain`（默认 0.5）、`blendMode`（**fbm octave 之间**的合并方式：`add` 默认归一化加权、`max`、`min`、`mul`，不是与原图层混合！）、`colorA`（低值颜色默认黑）、`colorB`（高值颜色默认白）——两者接受 `'#rgb'`/`'#rrggbb'`/`'#rrggbbaa'` 或 `{r,g,b,a}`/`{red,green,blue,alpha}` 表；`levelInMin`/`levelInMax`（默认 0/1）与 `levelOutMin`/`levelOutMax`（默认 0/1）色阶重映射；`seed`（0..4294967295）。 |
| `fxd.pixelate` | `src: Image, opts?: table` | `Image` | 空间像素化降采样（RGB Image → 新 gw×gh Image；输出尺寸就是 gw×gh，不会放大回原尺寸）。opts: `gw`/`gh`（1..8192 默认 32）、`algo`（`'box'` 默认，alpha 加权平均且透明像素不参与、`'nearest'`、`'kcentroid'`（4 象限支持度加权）、`'mode'`（块内 OkLab 2-means 投票 + 胜出簇 medoid 吸附，**输出色严格是块内真实像素色**，主导色压过混色灰泥）、`'median'`（块内非透明像素 Rec.709 亮度中位像素，**也是块内真实像素色**，抗单个极亮/极暗离群点））。 |
| `fxd.pixelize_photo` | `src: Image, opts?: table` | `table` | 照片/渲染图转像素确定性管线（G7，C++ 纯线性黄金 8 阶段算子链（另含可选 Selout 后抛光），非节点 DAG，不修改输入 RGB Image；给定固定输入与参数 100% 幂等可复现）。黄金顺序（§12.1）：① `adjust`（全局 L* 对比度 + CIELAB L* CLAHE，`clipLimit` 在链内强制钳到 0..2）→ ② `kuwahara`（保边预平滑，`kuwaharaRadius=0` 自动取 `clamp(round(minDim/(min(gw,gh)*3)),2,8)`）→ ③ `saturation`（OKLCh C 乘 `1+satBoost` 后用 `gamutMapOklch` 二分降 C 保 L,h 色域映射）→ ④ `edge_mask`（DoG 在源图分辨率算梯度轮廓强度并按 p98 归一化到 0..1，再对同一 crop 窗口做 max-pooling 到目标网格，细线不被均值稀释）→ ⑤ `pixelate`（主导色众数等模式降到 gw×gh）→ ⑥ `quantize`（色板吸附 + 抖动）→ ⑦ `despeckle`（`eraseOrphans` 在链内强制 false 不擦透明洞；默认做多趟不动点迭代 `despecklePasses`=2（1..8），未收敛前最多跑满趟数）→ ⑧ `selout`（DoG 掩码 + 暗侧规则：只压暗至少一个 4 邻域 L 高出 `seloutMinContrast` 的暗侧像素，吸附到色板内亮度低一档且 OkLab ΔE ≤ `seloutMaxDeltaE` 的同色方向色，绝不写纯黑或色板外颜色；并带防孤点守卫：凡 Selout 改动像素落在面积 ≤2 精确色连通块内的一律还原原色，保证 Selout 改动自身不制造碎点）。⑧ 之后默认追加 `despecklePolish=true` 抛光（最多 2 趟 despeckle），清除 Selout 长链「切桥」造成的未改动像素孤立岛，触发时 `stages` 追加 `'despeckle_polish'`；置 `despecklePolish=false` 恢复严格 8 项 `stages`。几何红线：`fit='crop'`（默认）在原图宽高比 ≠ gw/gh 时先中心裁剪匹配目标比例，绝不非等比拉伸像素格；`fit='stretch'` 才整图缩放。色板锁死 `palette`（可选颜色数组，打包整数/`{r,g,b,a}` 表/Color 均可，最多 1024）或省略时从像素化后网格用 `extractMethod`（`'varbox'` 默认）自动提取 `maxColors`（1..256 默认 16）色并吸附源色，**非透明输出颜色严格 ⊆ P**。扁平 `opts`（括号内为管线专用默认值，与独立算子默认值无关；独立 `map_palette` 默认 `lweight=1.0` 保持不动）：`gw`/`width`（默认 64）、`gh`/`height`（默认 64）、`fit`（`'crop'`/`'stretch'`）、`adjust`（true）、`contrast`（0.05，六类基准调优）、`clipLimit`（0，默认关闭局部 CLAHE 防肤色/高光斑驳；传 1.5–1.6 开启局部 CDF 均衡）、`adjustTiles`（8）、`kuwahara`（true）、`kuwaharaRadius`（别名 `radius`，默认 4，传 0 自动按目标网格推算）、`kuwaharaMode`（`'classic'`/`'generalized'`）、`kuwaharaSharpness`（1.0）、`saturation`（true）、`satBoost`（0.15）、`edge`（true）、`dogSigma`（1.2）、`dogRatio`（1.6）、`dogThreshold`（0.50，Selout 最小 DoG 强度，避开肤色与瞳孔内部）、`pixelMode`（`'mode'`/`'kcentroid'`/`'median'`/`'box'`/`'nearest'`，管线默认 `'kcentroid'` 保色阶过渡与瞳孔细节；独立 `pixelate` 默认 `'box'` 不动）、`palette`（省略或空表自动提取）、`maxColors`（16）、`extractMethod`（`'varbox'`）、`quantize`（别名 `map`，true）、`space`（`'oklab'`/`'rgb'`/`'ciede2000'`）、`dither`（`'nearest'`/`'bayer'`/`'diffuse'`/`'riemersma'`）、`amount`（64）、`bayerSize`（4）、`lweight`（**管线默认 1.2**（平方距离中的 L² 权重系数），防跨色阶错吸到深色块；独立 `map_palette` 默认 1.0 不动）、`despeckle`（true）、`minArea`（3，清理面积 1–2 的连通块）、`connectivity8`（false）、`keepSharpCorners`（true）、`despecklePasses`（2，1..8）、`despecklePolish`（true）、`selout`（true）、`seloutStepL`（0.06）、`seloutMinContrast`（0.08）、`seloutMaxDeltaE`（0.24）。返回 table：`image`（gw×gh 新 RGB Image，用 `cel.image = result.image` 写回）、`palette`（实际生效的不透明色板数组，每项 `{r,g,b,a}`）、`width`/`height`、`cropX`/`cropY`/`cropW`/`cropH`、`radiusUsed`（实际 Kuwahara 半径）、`stages`（实际执行的阶段名字符串数组，按序）、`speckBefore`/`speckAfter`/`finalSpeck4`/`finalSpeck8`（各为 `{ components, speckComponents, speckPixels, opaquePixels }` 碎点统计表，`speckComponents` 面积 ≤2）。导出预览时自行对 `image` 做整数倍 `putPixel` NEAREST 放大即可，零插值。 |
| `fxd.quantize` | `src: Image, opts?: table` | `Image` | 颜色量化与有序 Bayer 抖动（RGB Image 返回同尺寸新图）。opts: `space`（`'rgb'` 默认、`'hsv'`、`'yiq'`、`'oklab'`）、`levels`（每通道色阶数 2..256 默认 16）、`levelsR`/`levelsG`/`levelsB`（0 用 levels，否则 2..256）、`alphaStep`（0 保留 alpha，否则 2..256；1 非法）、`bayerSize`（2、4 或 8，默认 4）、`contrast`（0..1 默认 0=全 Bayer，1=无抖动）、`invert`（默认 false）、`ditherMap`（可选自定义阈值矩阵：`{ w, h, values = {0..1 共 w*h 个} }` 或 RGB `Image`（取亮度作阈值），按 w×h 精确周期平铺，覆盖 `bayerSize`）。不传 `ditherMap` 时与旧版 Bayer 输出逐字节一致。 |
| `fxd.ramp` | `baseColor: table\|Color, steps: integer, opts?: table` | `table` | Hue-shifting 色板色带生成（K9）：在 OkLab 空间由 baseColor 生成从暗到亮共 steps 个颜色（steps 2..256）。亮度 L 从 `minL`（默认 0.14）严格单调递增到 `maxL`（默认 0.96，要求 0 ≤ minL < maxL ≤ 1，曲线指数 `gamma` 0.05..20 默认 1）；暗部色相沿最短弧向 `shadowHue`（默认 265° 蓝紫）牵引最多 `shadowShift` 度（默认 28°），亮部向 `highlightHue`（默认 50° 暖黄橙）牵引最多 `highlightShift` 度（默认 16°），暗部按 `shadowChromaLoss`（0..1 默认 0.3）降饱和，亮部轻微降饱和防荧光过曝。返回 1-based 颜色数组（默认每项 `{r,g,b,a}`；`opts.packed = true` 时返回打包 RGBA 整数）。可直接循环 `pal:setColor(i, Color(c.r, c.g, c.b, c.a))` 写入调色板。可选 `opts.gamutMap`（默认 false）：设 true 时每个色点经 `fxd.color.gamutMapOklch` 在固定 L 和色相下二分降彩度映射进 sRGB 色域，避免高饱和端逐通道截断导致的亮度平台与色相偏移，使输出 L 在鲜艳色基底下也保持单调。 |
| `fxd.rotate_nearest` | `src: Image, angleDeg: number, opts?: table` | `Image` | 纯最近邻逆映射任意角像素旋转（G4，纯 `fx_op`）：输出像素中心逆旋转到源图后取 `floor` 源像素，**只挑选源像素不混色**，出界填 `{0,0,0,0}` 透明。无 Scale2x 平滑，锯齿感最原始锐利，适合需要严格最近邻采样的场景或对照测试。`angleDeg` 屏幕顺时针，`opts.expand` 默认 false，true 输出外接包围盒尺寸；0° 精确恒等，expand=true 下 90°/180°/270° 为精确整数置换。 |
| `fxd.rotate_shear` | `src: Image, angleDeg: number, opts?: table` | `Image` | Paeth 三剪切任意角像素旋转 `Sx(tan(θ/2)) · Sy(-sinθ) · Sx(tan(θ/2))`（G4，纯 `fx_op`）：用**整数行列位移平移**实现三趟剪切（tan 用 θ/2 弧度；90° 整数倍自动走精确整数置换避免 tan 发散）。纯整数平移保证**输出非透明颜色集合 ⊆ 输入颜色集合**，不混色。小角度（±12° 内）角色倾身、微倾道具边缘极干净；大角度精度不如 `fxd.rotsprite`。`angleDeg` 屏幕顺时针（正负 1e7 内有限数），`opts.expand` 默认 false，true 为外接包围盒尺寸（90° 整数倍精确交换宽高）。 |
| `fxd.rotsprite` | `src: Image, angleDeg: number, opts?: table` | `Image` | 任意角像素旋转 RotSprite（G4，纯 `fx_op` 自包含内核，不改 doc-lib）：3 趟 Scale2x 像素艺术放大至 8× 后按逆旋转映射做最近子像素单像素直选缩回，**全程只挑选输入像素、绝不混合颜色**（非透明输出像素 100% 是输入中完全相等的 RGBA 颜色，无抗锯齿灰边/中间色；旋转出源边界外填 `{0,0,0,0}` 透明）。`angleDeg` 为屏幕顺时针角度（与 MCP `rotate_layer` 方向约定一致，负值逆时针），有限且在 ±1e7 内。`opts.expand`（默认 false 保持 `w×h` 画布，true 输出旋转矩形外接包围盒尺寸；0°/360° 恒等逐像素等于输入，90°/180°/270° 在 expand=true 下为精确整数置换且 90° 与 `rotate_layer` 完全一致）。保留 1px 线条与像素簇远优于双线性/普通最近邻旋转。若要清理旋转后的孤立碎点可链式调用 `fxd.despeckle`。 |

## 各类型成员详表

### `App`

- 运行时元表名：`App`
- 说明：Aseprite 应用全局对象 `app`（本 fork 为 Lua table + metatable）。`app.fs`/`app.os`/`app.command`/`app.preferences`/`app.pixelColor`/`app.params` 为自有字段，其余为 getter/setter 属性。注意：没有 `app.color`！

#### 属性

| 属性 | 类型 | 读写 | 说明 |
| --- | --- | --- | --- |
| `.activeBrush` | `Brush` | R/W | — |
| `.activeCel` | `Cel` | R/W | — |
| `.activeFrame` | `Frame` | R/W | — |
| `.activeImage` | `Image` | R/W | — |
| `.activeLayer` | `Layer` | R/W | — |
| `.activeSprite` | `Sprite` | R/W | — |
| `.activeTag` | `Tag?` | R | — |
| `.activeTool` | `Tool` | R/W | setter 也接受工具 id 字符串（如 `app.activeTool = 'pencil'`） |
| `.apiVersion` | `integer` | R | 整数脚本 API 版本号 |
| `.bgColor` | `Color` | R/W | — |
| `.bgTile` | `integer` | R/W | — |
| `.brush` | `Brush` | R/W | `activeBrush` 的短别名 |
| `.cel` | `Cel` | R/W | `activeCel` 的短别名 |
| `.clipboard` | `Clipboard` | R | — |
| `.defaultPalette` | `Palette` | R/W | — |
| `.editor` | `Editor?` | R | 仅 GUI 模式非 nil，headless `-b` 下为 nil |
| `.events` | `Events` | R | 应用级事件（`sitechange`/`fgcolorchange` 等） |
| `.fgColor` | `Color` | R/W | — |
| `.fgTile` | `integer` | R/W | — |
| `.frame` | `Frame` | R/W | `activeFrame` 的短别名 |
| `.image` | `Image?` | R/W | `activeImage` 的短别名 |
| `.isUIAvailable` | `boolean` | R | — |
| `.layer` | `Layer` | R/W | `activeLayer` 的短别名 |
| `.range` | `Range` | R | — |
| `.site` | `Site` | R | — |
| `.sprite` | `Sprite` | R/W | `activeSprite` 的短别名 |
| `.sprites` | `Sprites` | R | 所有已打开精灵集合 |
| `.tag` | `Tag?` | R | — |
| `.theme` | `Theme` | R | — |
| `.tool` | `Tool` | R/W | `activeTool` 的短别名 |
| `.uiScale` | `number` | R | — |
| `.version` | `Version` | R | 返回 `Version` userdata（不是 string），`tostring(app.version)` 转字符串 |
| `.window` | `Window?` | R | 仅 GUI 模式非 nil，headless `-b` 下为 nil |

#### 方法

| 方法 | 参数（不含 self） | 返回 | 说明 |
| --- | --- | --- | --- |
| `.alert()` | `msgOrOpts: string\|{ title?: string, text?: string\|string[], buttons?: string\|string[] }` | `integer` | **点号调用** `app.alert(...)`（C++ 从栈位 1 读参，冒号 `app:alert` 会把 `app` 当表参数传错）。字符串弹出单按钮提示；表形式可设 `title`/`text`（字符串或字符串数组多行）/`buttons`，返回所点按钮的序号；无 UI（headless）返回 0 个值。 |
| `.exit()` | `—` | 无（0 个返回值） | 退出 Aseprite 应用（立即结束进程）。 |
| `.open()` | `filename: string` | `Sprite?` | 打开文件为活动 Sprite（FullAniAsSprite），返回新打开的 `Sprite`（仅传文件路径一个参数）。 |
| `.redo()` | `—` | 无（0 个返回值） | 重做当前文档上一步撤销。 |
| `.refresh()` | `—` | 无（0 个返回值） | 请求刷新 UI 视图（批量绘制循环中手动触发一次刷新）。 |
| `.reloadExtension()` | `nameOrDisplayNameOrPath: string` | `boolean?` | 本 fork 扩展热重载 API（F2）：按扩展 name/displayName/目录路径重载其 Lua 脚本与偏好（保留 token/`__pref.lua`）。 |
| `.tip()` | `text: string, duration?: number` | 无（0 个返回值） | 在状态栏显示提示（duration 单位秒，内部默认 duration）。 |
| `.transaction()` | `fnOrLabel: fun()\|string, fn?: fun()` | 无（0 个返回值） | 事务包裹：`app.transaction(function() ... end)` 或 `app.transaction('label', function() ... end)`。注意：事务会吞掉原地像素编辑的 undo 记录（见 bridge/run_lua 设计）。 |
| `.undo()` | `—` | 无（0 个返回值） | 撤销当前文档上一步操作。 |
| `.useTool()` | `opts: { tool?: string\|Tool, points: table[], button?: integer, ink?: integer, layer?: Layer, frame?: integer\|Frame, cel?: Cel, color?: Color, bgColor?: Color, opacity?: integer, tolerance?: integer, brush?: Brush, contiguous?: boolean, tilemapMode?: integer, tilesetMode?: integer, freehandAlgorithm?: integer, selection?: integer }` | 无（0 个返回值） | **必须传表且必须含非空 `points` 数组**（C++ 只读 `points` 列表，**不支持 `from`/`to`**！每个点元素可为 `Point`、`{x=,y=}` 或 `{x,y}` 表）。点号调用 `app.useTool{ ... }`。`tool` 传工具 id 字符串或 `Tool` 对象（不传则用当前活动工具）；`color`/`bgColor` 不设则用当前前景/背景色；无 UI 时默认 1px 圆刷。普通工具返回 0 值；吸管工具返回吸取的 `Color`（只取 `points[1]`）。 |

### `AppCommand`

- 运行时元表名：`AppCommand`
- 说明：`app.command` 动态命令对象：按 **命令 ID（区分大小写，如 `app.command.Outline` / `app.command.NewLayer`）** 索引返回 `Command` 对象。若命令不存在会直接**抛 Lua 错误** `command '...' not found`（不是返回 nil，所以 `app.command.X == nil` 判存无效，须用 `pcall` 包裹）。用 `cmd{...}` 调用命令返回 `boolean`（`CommandResult == kOk`）。

### `AppFS`

- 运行时元表名：`AppFS`
- 说明：`app.fs` 文件系统工具。**官方惯例用点号调用** `app.fs.joinPath('a', 'b')`。写/建/删目录等操作受脚本权限检查（security.cpp）约束。

#### 属性

| 属性 | 类型 | 读写 | 说明 |
| --- | --- | --- | --- |
| `.appPath` | `string` | R | — |
| `.currentPath` | `string` | R | — |
| `.pathSeparator` | `string` | R | — |
| `.tempPath` | `string` | R | — |
| `.userConfigPath` | `string` | R | — |
| `.userDocsPath` | `string` | R | — |

#### 方法

| 方法 | 参数（不含 self） | 返回 | 说明 |
| --- | --- | --- | --- |
| `.fileExtension()` | `path: string` | `string` | 文件扩展名（不含点，如 `'png'`）。 |
| `.fileName()` | `path: string` | `string` | 带扩展名的文件名（`'a/b/c.png'` -> `'c.png'`）。 |
| `.filePath()` | `path: string` | `string` | 目录部分（`'a/b/c.png'` -> `'a/b'`），无目录时返回 `''`。 |
| `.filePathAndTitle()` | `path: string` | `string` | 去掉扩展名后的路径（`'a/b/c.png'` -> `'a/b/c'`）。 |
| `.fileSize()` | `path: string` | `integer` | 文件字节数（受读权限检查约束）。 |
| `.fileTitle()` | `path: string` | `string` | 不含目录和扩展名的主文件名（`'a/b/c.png'` -> `'c'`）。 |
| `.isDirectory()` | `path: string` | `boolean` | 路径是否存在且为目录。 |
| `.isFile()` | `path: string` | `boolean` | 路径是否存在且为文件。 |
| `.joinPath()` | `a: string, b?: string, ...` | `string` | 拼接路径段（自动处理分隔符）。参数支持可变多个段（C++ 遍历全部参数）。 |
| `.listFiles()` | `dirPath: string` | `string[]` | 列出目录内文件/子项名称列表（受权限检查约束）。 |
| `.makeAllDirectories()` | `dirPath: string` | 无（0 个返回值） | 递归创建目录（类似 mkdir -p；受写权限约束）。 |
| `.makeDirectory()` | `dirPath: string` | 无（0 个返回值） | 创建单层目录（父目录须存在；受写权限约束）。 |
| `.normalizePath()` | `path: string` | `string` | 规范化路径（处理 `./`、`../` 等）。 |
| `.removeDirectory()` | `dirPath: string` | 无（0 个返回值） | 删除空目录（受写权限约束；非递归删除非空目录内容）。 |

### `AppOS`

- 运行时元表名：`AppOS`
- 说明：`app.os` 只读系统信息对象。**没有任何方法**（`AppOS_methods` 为空），调用 `app.os.getenv` 会报 undefined field；读取环境变量用 Lua 标准库 `os.getenv()`。

#### 属性

| 属性 | 类型 | 读写 | 说明 |
| --- | --- | --- | --- |
| `.arm64` | `boolean` | R | — |
| `.fullName` | `string` | R | — |
| `.linux` | `boolean` | R | — |
| `.macos` | `boolean` | R | — |
| `.name` | `string` | R | — |
| `.version` | `string` | R | — |
| `.windows` | `boolean` | R | — |
| `.x64` | `boolean` | R | — |
| `.x86` | `boolean` | R | — |

### `AppPreferences`

- 运行时元表名：`AppPreferences`
- 说明：`app.preferences` 动态偏好对象：`app.preferences.general.language` 按 `Section` 逐级访问/赋值。动态键不限制字段名。

### `Brush`

- 运行时元表名：`BrushObj`
- 说明：画笔对象（`app.brush` / `app.activeBrush` 或 `Brush(...)`）。**本构建没有 `brush.color`/`brush.fgColor` 属性**，改颜色必须调用 `b:setFgColor(color)` / `b:setBgColor(color)`（返回 0 值）。

#### 属性

| 属性 | 类型 | 读写 | 说明 |
| --- | --- | --- | --- |
| `.angle` | `integer` | R | — |
| `.center` | `Point` | R | — |
| `.image` | `Image` | R | — |
| `.pattern` | `integer` | R | `BrushPattern` 常量 |
| `.patternOrigin` | `Point` | R | — |
| `.size` | `integer` | R | — |
| `.type` | `integer` | R | `BrushType` 常量 |

#### 方法

| 方法 | 参数（不含 self） | 返回 | 说明 |
| --- | --- | --- | --- |
| `brush:setBgColor()` | `color: integer\|Color` | 无（0 个返回值） | 设置背景色（按 brush 图像像素格式转换）。 |
| `brush:setFgColor()` | `color: integer\|Color` | 无（0 个返回值） | 设置前景/主色（按 brush 图像像素格式转换）。 |

### `Cel`

- 运行时元表名：`Cel`
- 说明：Cel（图层在某帧的画面实例）：包含 `image`、相对画布的 `position`、不透明度等。

#### 属性

| 属性 | 类型 | 读写 | 说明 |
| --- | --- | --- | --- |
| `.bounds` | `Rectangle` | R | 在精灵画布上的绝对包围盒（含 position 偏移） |
| `.color` | `Color` | R/W | 用户数据颜色标签 |
| `.data` | `string` | R/W | 用户数据文本 |
| `.frame` | `Frame` | R/W | — |
| `.frameNumber` | `integer` | R/W | — |
| `.image` | `Image` | R/W | — |
| `.layer` | `Layer` | R | — |
| `.opacity` | `integer` | R/W | 0..255 |
| `.position` | `Point` | R/W | cel 在画布中的左上角偏移 |
| `.properties` | `Properties` | R/W | — |
| `.sprite` | `Sprite` | R | — |
| `.zIndex` | `integer` | R/W | cel 在 z 方向上的偏移索引 |

### `Cels`

- 运行时元表名：`CelsObj`
- 索引语义：1..#cels 稠密索引（不是帧号）。
- 说明：Cels 集合：`#c` 为数量，`c[i]` 按 1..#c 稠密索引（**不是帧号索引**；按帧号取 cel 请用 `layer:cel(frame)`）。

### `Clipboard`

- 运行时元表名：`Clipboard`
- 说明：`app.clipboard` 剪贴板对象。

#### 属性

| 属性 | 类型 | 读写 | 说明 |
| --- | --- | --- | --- |
| `.content` | `string` | R/W | — |
| `.hasImage` | `boolean` | R | — |
| `.hasText` | `boolean` | R | — |
| `.image` | `Image?` | R/W | — |
| `.text` | `string?` | R/W | — |

#### 方法

| 方法 | 参数（不含 self） | 返回 | 说明 |
| --- | --- | --- | --- |
| `clipboard:clear()` | `—` | 无（0 个返回值） | 清空剪贴板。 |

### `Color`

- 运行时元表名：`app::Color`
- 说明：颜色对象（类型由内部类型区分 RGB/HSL/HSV/GRAY/INDEX/TILE 等）。建议用 `Color{r=...,g=...,b=...,a=...}` 或 `Color(r,g,b,a)`；**避免单整数 `Color(n)`**（按当前像素格式解释，INDEXED 下变成色板索引）。

#### 属性

| 属性 | 类型 | 读写 | 说明 |
| --- | --- | --- | --- |
| `.alpha` | `integer` | R/W | 0..255 |
| `.blue` | `integer` | R/W | 0..255 |
| `.gray` | `number` | R/W | 灰度值 |
| `.grayPixel` | `integer` | R | GRAYA 像素编码整数 |
| `.green` | `integer` | R/W | 0..255 |
| `.hslHue` | `number` | R/W | — |
| `.hslLightness` | `number` | R/W | — |
| `.hslSaturation` | `number` | R/W | — |
| `.hsvHue` | `number` | R/W | — |
| `.hsvSaturation` | `number` | R/W | — |
| `.hsvValue` | `number` | R/W | — |
| `.hue` | `number` | R/W | — |
| `.index` | `integer` | R/W | 色板索引（index 类型颜色） |
| `.lightness` | `number` | R/W | — |
| `.red` | `integer` | R/W | 0..255 |
| `.rgbaPixel` | `integer` | R | RGBA 打包整数（同 `app.pixelColor.rgba(r,g,b,a)`） |
| `.saturation` | `number` | R/W | — |
| `.value` | `number` | R/W | — |

### `ColorSpace`

- 运行时元表名：`gfx::ColorSpace`
- 说明：色彩空间对象（`ColorSpace()` 创建 sRGB，`ColorSpace{ fromFile = path }` 从 ICC 文件加载）。`name` 可读写。

#### 属性

| 属性 | 类型 | 读写 | 说明 |
| --- | --- | --- | --- |
| `.name` | `string` | R/W | — |

### `Command`

- 运行时元表名：`Command`
- 说明：Aseprite 命令对象（由 `app.command.<Name>` 得到），可调用 `cmd{ 参数表 }` 或 `cmd()` 执行命令。

#### 属性

| 属性 | 类型 | 读写 | 说明 |
| --- | --- | --- | --- |
| `.enabled` | `boolean` | R | — |

### `Dialog`

- 运行时元表名：`Dialog`
- 说明：脚本对话框。所有控件添加方法（`button`/`entry`/...）均**返回 `self`（Dialog）可链式调用**；`show()` 返回 `self`，控件结果写入 `dlg.data`（表，按控件 `id` 读取）。无头 `-b` 模式无 GUI。

#### 属性

| 属性 | 类型 | 读写 | 说明 |
| --- | --- | --- | --- |
| `.autofit` | `boolean` | R/W | — |
| `.bounds` | `Rectangle` | R/W | — |
| `.data` | `table` | R/W | 控件值表：键为控件 `id`，值取决于控件类型（string/number/boolean/Color 等） |
| `.sizeHint` | `Size?` | R | — |

#### 方法

| 方法 | 参数（不含 self） | 返回 | 说明 |
| --- | --- | --- | --- |
| `dialog:button()` | `opts: { id?: string, text?: string, label?: string, selected?: boolean, onclick?: fun(), enabled?: boolean, focus?: boolean }` | `Dialog` | 按钮控件（text 显示文字，label 左侧标签）。返回 Dialog 以便链式添加下一个控件。 |
| `dialog:canvas()` | `opts: { id?: string, width: integer, height: integer, autoscaling?: boolean, autoScaling?: boolean, onpaint?: fun(ev: table), onkeydown?: fun(ev: table), onkeyup?: fun(ev: table), onmousemove?: fun(ev: table), onmousedown?: fun(ev: table), onmouseup?: fun(ev: table), ondblclick?: fun(ev: table), onwheel?: fun(ev: table), ontouchmagnify?: fun(ev: table) }` | `Dialog` | 自定义画布控件。`onpaint` 事件表含 `context`（GraphicsContext）。 |
| `dialog:check()` | `opts: { id?: string, text?: string, selected?: boolean, onclick?: fun(), label?: string }` | `Dialog` | 复选框。选中状态读 `dlg.data[id]`（布尔）。 |
| `dialog:close()` | `—` | `Dialog` | 关闭对话框窗口（不触发 onclose 取消语义以外的动作，返回 self）。 |
| `dialog:color()` | `opts: { id?: string, color?: Color, onchange?: fun(), label?: string }` | `Dialog` | 颜色选择控件。当前颜色读 `dlg.data[id]`（Color）。 |
| `dialog:combobox()` | `opts: { id?: string, options?: string[], option?: string, onchange?: fun(), label?: string }` | `Dialog` | 下拉框。当前选中字符串读 `dlg.data[id]`。 |
| `dialog:endtabs()` | `opts?: { selected?: string\|integer, align?: integer, onchange?: fun() }` | `Dialog` | 结束 `tab` 分页区域（`selected` 指定默认选中 tab 的 id/文字/1-based 序号，`align` 对齐方式，`onchange` 切页回调）。 |
| `dialog:entry()` | `opts: { id?: string, text?: string, onchange?: fun(), placeholder?: string, label?: string, focus?: boolean }` | `Dialog` | 单行文本输入框。文本读 `dlg.data[id]`。 |
| `dialog:file()` | `opts: { id?: string, filename?: string, save?: boolean, title?: string, entry?: boolean, filetypes?: string\|string[], basepath?: string, onchange?: fun(), label?: string }` | `Dialog` | 文件选择行（浏览按钮+可选输入框）。路径读 `dlg.data[id]`。 |
| `dialog:label()` | `opts: string\|{ id?: string, text?: string, label?: string }` | `Dialog` | 文本标签。 |
| `dialog:menuItem()` | `opts: { id?: string, text?: string, selected?: boolean, onclick?: fun(), enabled?: boolean }` | `Dialog` | 菜单项按钮（供 `showMenu` 菜单使用）。 |
| `dialog:modify()` | `opts: { id?: string, title?: string, text?: string, enabled?: boolean, selected?: boolean, visible?: boolean, label?: string, focus?: boolean, decimals?: integer, min?: number, max?: number, value?: number, options?: string[], option?: string, color?: Color, colors?: Color[], filename?: string, mouseCursor?: integer, mousecursor?: integer }` | `Dialog` | 按 `id` 修改已添加控件的属性。 |
| `dialog:newrow()` | `opts?: table` | `Dialog` | 换行布局（开始新的一行控件）。 |
| `dialog:number()` | `opts: { id?: string, text?: string\|number, decimals?: integer, onchange?: fun(), label?: string, min?: number, max?: number }` | `Dialog` | 数值输入框。值读 `dlg.data[id]`（number）。 |
| `dialog:radio()` | `opts: { id?: string, label?: string, text?: string, selected?: boolean, onclick?: fun() }` | `Dialog` | 单选按钮（同组用 radio 布局）。 |
| `dialog:repaint()` | `—` | 无（0 个返回值） | 立即重绘 dialog 内所有 canvas 控件（同步触发 `onpaint`）。 |
| `dialog:samerow()` | `opts?: table` | `Dialog` | 下一个控件与当前控件放在同一行。 |
| `dialog:separator()` | `opts?: string\|{ text?: string, id?: string }` | `Dialog` | 分隔线（可带文字）。 |
| `dialog:shades()` | `opts: { id?: string, mode?: integer, colors?: Color[], onclick?: fun() }` | `Dialog` | 色阶/色板选择控件（预设色阶条）。 |
| `dialog:show()` | `opts?: { wait?: boolean, hand?: boolean, bounds?: Rectangle, autoscrollbars?: boolean }` | `Dialog` | 显示对话框。`wait=true` 模态阻塞直到关闭；默认非模态立即返回。结果读 `dlg.data`。 |
| `dialog:showMenu()` | `opts?: { position?: Point }` | `Dialog` | 以弹出菜单方式显示 dialog 中的菜单项。 |
| `dialog:slider()` | `opts: { id?: string, min?: number, max?: number, value?: number, onchange?: fun(), onrelease?: fun(), label?: string }` | `Dialog` | 滑块控件。值读 `dlg.data[id]`（number）。 |
| `dialog:tab()` | `opts: { id?: string, text?: string, onclick?: fun() }` | `Dialog` | 开始一个 Tab 页（需配对 `endtabs`）。 |

### `Editor`

- 运行时元表名：`EditorObj`
- 说明：`app.editor`（仅 GUI 模式存在，headless `-b` 下为 `nil`）编辑器视图对象。

#### 属性

| 属性 | 类型 | 读写 | 说明 |
| --- | --- | --- | --- |
| `.mousePos` | `Point` | R | — |
| `.scroll` | `Point` | R/W | — |
| `.sprite` | `Sprite` | R | — |
| `.spritePos` | `Point` | R | — |
| `.zoom` | `number` | R/W | — |

#### 方法

| 方法 | 参数（不含 self） | 返回 | 说明 |
| --- | --- | --- | --- |
| `editor:askPoint()` | `opts: table` | 无（0 个返回值） | 在画布上交互拾取一个点（GUI 专用）。 |
| `editor:cancel()` | `—` | 无（0 个返回值） | 取消当前编辑器交互。 |

### `Events`

- 运行时元表名：`Events`
- 说明：事件订阅对象：`local ref = ev:on('change', fn)`，`ev:off(ref)` 或 `ev:off(fn)` 取消订阅。事件名拼错会抛 `invalid event name to listen`。

#### 方法

| 方法 | 参数（不含 self） | 返回 | 说明 |
| --- | --- | --- | --- |
| `events:off()` | `listenerOrFn: integer\|function` | 无（0 个返回值） | 取消订阅：传入 `on()` 返回的整数 listener ref 或原回调函数。 |
| `events:on()` | `eventName: string, callback: function` | `integer` | 订阅事件，返回整数 listener ref（用于 `off`）。事件名严格区分小写字符串（如 `change`、`sitechange`、`fgcolorchange`、`beforecommand`、`aftercommand`；SpriteEvents 另有 `resize`、`change`、`beforesave`、`save`、`filenamechange`、`afteraddtile`、`remaptileset`、`layerblendmode`、`layername`、`layeropacity`、`layervisibility` 等）。 |

### `Frame`

- 运行时元表名：`FrameObj`
- 说明：帧对象。`frame.duration` 单位为**秒**（默认 0.1）。

#### 属性

| 属性 | 类型 | 读写 | 说明 |
| --- | --- | --- | --- |
| `.duration` | `number` | R/W | 帧时长，单位**秒**（默认 0.1） |
| `.frameNumber` | `integer` | R | 1-based 帧号 |
| `.next` | `Frame?` | R | — |
| `.previous` | `Frame?` | R | — |
| `.sprite` | `Sprite` | R | — |

### `Frames`

- 运行时元表名：`FramesObj`
- 索引语义：1-based 帧索引。
- 说明：Frames 集合：`#f` 为帧数，`f[i]` 为 1-based 帧索引（当来自 tag 子集时为该子集的 1..#f）。

### `GraphicsContext`

- 运行时元表名：`GraphicsContext`
- 说明：绘图上下文（`img.context` 在 GUI 构建可用，headless 下可能为 `nil`）。修改状态后注意 `save`/`restore` 配对。

#### 属性

| 属性 | 类型 | 读写 | 说明 |
| --- | --- | --- | --- |
| `.antialias` | `boolean` | R/W | — |
| `.blendMode` | `integer` | R/W | `BlendMode` 常量 |
| `.color` | `Color` | R/W | — |
| `.height` | `integer` | R | — |
| `.opacity` | `integer` | R/W | 0..255 |
| `.palette` | `Palette?` | R/W | — |
| `.strokeWidth` | `number` | R/W | — |
| `.theme` | `Theme` | R | — |
| `.width` | `integer` | R | — |

#### 方法

| 方法 | 参数（不含 self） | 返回 | 说明 |
| --- | --- | --- | --- |
| `graphicscontext:beginPath()` | `—` | 无（0 个返回值） | 开始一条新路径。 |
| `graphicscontext:clip()` | `—` | 无（0 个返回值） | 以当前路径裁剪后续绘制。 |
| `graphicscontext:closePath()` | `—` | 无（0 个返回值） | 闭合当前路径。 |
| `graphicscontext:cubicTo()` | `x1: number, y1: number, x2: number, y2: number, x3: number, y3: number` | 无（0 个返回值） | 三次贝塞尔曲线到点。 |
| `graphicscontext:drawImage()` | `img: Image, xOrSrcRect: integer\|Rectangle, yOrDstRect?: integer\|Rectangle, w?: integer, h?: integer, dx?: integer, dy?: integer, dw?: integer, dh?: integer` | 无（0 个返回值） | 三种形式：`(img, x, y)`、`(img, srcRect, dstRect)`（源矩形→目标矩形缩放拷贝）或 `(img, x, y, w, h, dx, dy, dw, dh)`（`lua_gettop(L) >= 9` 走 8 个坐标宽高参数分支）。 |
| `graphicscontext:drawThemeImage()` | `id: string, pos: Point` | 无（0 个返回值） | 绘制主题图片。 |
| `graphicscontext:drawThemeRect()` | `id: string, rect: Rectangle` | 无（0 个返回值） | 按主题边框绘制主题矩形。 |
| `graphicscontext:fill()` | `—` | 无（0 个返回值） | 填充当前路径。 |
| `graphicscontext:fillRect()` | `rect: Rectangle` | 无（0 个返回值） | 填充矩形。 |
| `graphicscontext:fillText()` | `text: string, x: number, y: number` | 无（0 个返回值） | 绘制文本。 |
| `graphicscontext:lineTo()` | `x: number, y: number` | 无（0 个返回值） | 直线连到点。 |
| `graphicscontext:measureText()` | `text: string` | `Size?` | 测量文本渲染尺寸。 |
| `graphicscontext:moveTo()` | `x: number, y: number` | 无（0 个返回值） | 移动画笔起点到点。 |
| `graphicscontext:oval()` | `rect: Rectangle` | 无（0 个返回值） | 在矩形内添加椭圆路径。 |
| `graphicscontext:rect()` | `rect: Rectangle` | 无（0 个返回值） | 添加矩形路径。 |
| `graphicscontext:restore()` | `—` | 无（0 个返回值） | 恢复 `save()` 保存的画布状态栈。 |
| `graphicscontext:roundedRect()` | `rect: Rectangle, rx: number, ry?: number` | 无（0 个返回值） | 圆角矩形路径（ry 缺省取 rx）。 |
| `graphicscontext:save()` | `—` | 无（0 个返回值） | 保存画布状态到栈。 |
| `graphicscontext:stroke()` | `—` | 无（0 个返回值） | 描边当前路径。 |
| `graphicscontext:strokeRect()` | `rect: Rectangle` | 无（0 个返回值） | 描边矩形。 |

### `Grid`

- 运行时元表名：`Grid`
- 说明：瓦片网格：`Grid(Rectangle(0,0,tw,th))`。`origin` 与 `tileSize` 均只读。

#### 属性

| 属性 | 类型 | 读写 | 说明 |
| --- | --- | --- | --- |
| `.origin` | `Point` | R | — |
| `.tileSize` | `Size` | R | — |

### `Image`

- 运行时元表名：`ImageObj`
- 说明：像素图像对象（可变）。`putPixel`/`drawPixel`、`putImage`/`drawImage`、`putSprite`/`drawSprite` 均为同一实现（`put*` 为弃用别名），**均返回 0 个值不可链式调用**。颜色参数 `color` 接受 `Color` 或当前像素格式的整数 pixel value（推荐 `app.pixelColor.rgba(...)`）。

#### 属性

| 属性 | 类型 | 读写 | 说明 |
| --- | --- | --- | --- |
| `.bounds` | `Rectangle` | R | — |
| `.bytes` | `string` | R/W | 原始像素字节字符串（长度约 `rowStride * height`） |
| `.bytesPerPixel` | `integer` | R | — |
| `.cel` | `Cel?` | R | — |
| `.colorMode` | `integer` | R | `ColorMode` 常量 |
| `.context` | `GraphicsContext?` | R | GUI 构建可用，headless 下为 nil |
| `.height` | `integer` | R | — |
| `.id` | `integer` | R | — |
| `.rowStride` | `integer` | R | — |
| `.spec` | `ImageSpec` | R | — |
| `.version` | `integer` | R | — |
| `.width` | `integer` | R | — |

#### 方法

| 方法 | 参数（不含 self） | 返回 | 说明 |
| --- | --- | --- | --- |
| `image:clear()` | `colorOrRect?: integer\|Color\|Rectangle, rect?: Rectangle` | 无（0 个返回值） | 清空图像或指定区域。支持 `(color)` 或 `(color, rect)` 或 `(rect, color)`；无参时清空全图为透明。 |
| `image:clone()` | `—` | `Image` | 深拷贝一份独立图像（复制像素与颜色模式规格）。 |
| `image:drawImage()` | `src: Image, posOrX: Point\|table\|integer, yOrOpacity?: integer, opacityOrBlendMode?: integer, blendMode?: integer` | 无（0 个返回值） | 把 `src` 合成绘制到本图上。支持 `(src, x, y, opacity?, blendMode?)`、`(src, Point(x,y), opacity?, blendMode?)` 或 `(src, {x=,y=}, ...)`。**返回 0 个值（不可链式）**。 |
| `image:drawPixel()` | `x: integer, y: integer, color: integer\|Color` | 无（0 个返回值） | 设置单像素（图像自身坐标，0-based），越界忽略。`putPixel` 等价。返回 0 个值。 |
| `image:drawSprite()` | `spr: Sprite, frame: integer\|Frame, posOrX: Point\|table\|integer, y?: integer` | 无（0 个返回值） | 把 `spr` 指定帧的渲染结果画到本图（posOrX 为位置；支持 `(spr, frame, x, y)` 或 `(spr, frame, Point(x,y))`）。返回 0 个值。 |
| `image:flip()` | `flipType?: integer` | 无（0 个返回值） | 翻转图像（`FlipType.HORIZONTAL` 默认、`FlipType.VERTICAL`、`FlipType.DIAGONAL`）。若属于 cel 会走 undo 事务，否则直接改像素。返回 0 个值。 |
| `image:getPixel()` | `x: integer, y: integer` | `integer` | 读取像素值整数（按图像 colorMode 编码，用 `app.pixelColor.rgbaR` 等解码 RGB；越界行为取决于底层 get_pixel，调用前建议判界）。 |
| `image:isEmpty()` | `—` | `boolean` | 图像是否全透明（没有任何非透明像素）。 |
| `image:isEqual()` | `other: Image` | `boolean` | 两图像尺寸与像素内容是否完全一致。 |
| `image:isPlain()` | `color?: integer\|Color` | `boolean` | 图像是否纯色（默认全透明，传 color 检查是否全为该颜色）。 |
| `image:pixels()` | `bounds?: Rectangle` | `fun(state?: any, ctrl?: any): ImageIterator?` | 返回像素迭代步进闭包。标准用法 `for it in img:pixels() do ... end`，`it.x`/`it.y` 坐标，`it()` 读像素、`it(v)` 写像素；可选 bounds 限定遍历区域。 |
| `image:putImage()` | `src: Image, posOrX: Point\|table\|integer, yOrOpacity?: integer, opacityOrBlendMode?: integer, blendMode?: integer` | 无（0 个返回值） | `drawImage` 的弃用别名（同一 C++ 函数）。 |
| `image:putPixel()` | `x: integer, y: integer, color: integer\|Color` | 无（0 个返回值） | `drawPixel` 的别名。 |
| `image:putSprite()` | `spr: Sprite, frame: integer\|Frame, posOrX: Point\|table\|integer, y?: integer` | 无（0 个返回值） | `drawSprite` 的弃用别名。 |
| `image:resize()` | `wOrSpec: integer\|table\|ImageSpec, h?: integer, method?: string\|integer` | 无（0 个返回值） | 调整图像尺寸。支持 `resize(w, h)`、`resize{ width=, height=, method=..., pivot=... }`（method 为 ResampleMethod 参数名字符串/整数，如 `'nearest'`/`'bilinear'`/`'lanczos'`，按 param 解析）。原地修改，返回 0 个值。 |
| `image:saveAs()` | `filenameOrOpts: string\|{ filename: string, palette?: Palette }` | `boolean` | 把当前图像导出为文件（png 等；索引图可传 `palette` 指定导出调色板）。返回保存是否成功布尔值。 |
| `image:shrinkBounds()` | `refColor?: integer\|Color` | `Rectangle` | 计算裁掉边缘同色区域后的包围矩形（默认参考色透明，找不到非参考像素时返回空矩形）。 |

### `ImageIterator`

- 运行时元表名：`ImageIteratorObj<GrayscaleTraits>`、`ImageIteratorObj<IndexedTraits>`、`ImageIteratorObj<RgbTraits>`、`ImageIteratorObj<TilemapTraits>`
- 说明：`for it in img:pixels() do ... end` 的循环变量 `it`（迭代器 userdata）：`.x`、`.y` 为当前像素坐标，`it()` 读取像素整数，`it(val)` 写入像素。注意 `img:pixels()` 直接返回的是步进函数而非迭代器本身，不要把步进函数赋给 `it` 后索引 `.x`。

#### 属性

| 属性 | 类型 | 读写 | 说明 |
| --- | --- | --- | --- |
| `.x` | `integer` | R | 当前像素 X 坐标（只读，由自定义 `__index` 返回） |
| `.y` | `integer` | R | 当前像素 Y 坐标（只读） |

### `ImageSpec`

- 运行时元表名：`doc::ImageSpec`

#### 属性

| 属性 | 类型 | 读写 | 说明 |
| --- | --- | --- | --- |
| `.colorMode` | `integer` | R/W | `ColorMode` 常量 |
| `.colorSpace` | `ColorSpace` | R/W | — |
| `.height` | `integer` | R/W | — |
| `.transparentColor` | `integer` | R/W | — |
| `.width` | `integer` | R/W | — |

### `Images`

- 运行时元表名：`ImagesObj`
- 索引语义：1-based 索引。
- 说明：Images 集合：`#imgs` 数量，`imgs[i]` 返回 `Image`（1-based）。

### `JsonObject`

- 运行时元表名：`JsonObj`
- 说明：`json.decode(str)` 的返回值是 **userdata（不是 Lua table）**：对象按键 `d.key`/`d['key']` 访问，数组按 1-based `d[i]` 访问；`#d` 取长度（数字/布尔恒为 1）；`pairs(d)` 遍历对象（null 键也会以 `k, nil` 出现），`pairs(d.arr)` 遍历数组可用；`tostring(d)` 输出 JSON 文本。数字统一解码为 Lua float（如 `1.0`）。

### `Layer`

- 运行时元表名：`Layer`
- 说明：图层对象（`LayerImage`/`LayerGroup`/`LayerTilemap` 共用 `Layer` 元表，用 `isGroup`/`isImage`/`isTilemap` 区分）。

#### 属性

| 属性 | 类型 | 读写 | 说明 |
| --- | --- | --- | --- |
| `.blendMode` | `integer` | R/W | `BlendMode` 常量（NORMAL=3） |
| `.cels` | `Cels` | R | 该层所有 cel 的稠密列表，`[1..#cels]`，**不是按帧号索引** |
| `.color` | `Color` | R/W | 用户数据颜色标签 |
| `.data` | `string` | R/W | 用户数据文本 |
| `.id` | `integer` | R | — |
| `.isBackground` | `boolean` | R | — |
| `.isCollapsed` | `boolean` | R/W | — |
| `.isContinuous` | `boolean` | R/W | — |
| `.isEditable` | `boolean` | R/W | — |
| `.isExpanded` | `boolean` | R/W | — |
| `.isGroup` | `boolean` | R | — |
| `.isImage` | `boolean` | R | — |
| `.isReference` | `boolean` | R/W | — |
| `.isTilemap` | `boolean` | R | — |
| `.isTransparent` | `boolean` | R | — |
| `.isVisible` | `boolean` | R/W | — |
| `.layers` | `Layers?` | R | **仅图层组非 nil**（普通图像层/瓦片层返回 nil） |
| `.name` | `string` | R/W | — |
| `.next` | `Layer?` | R | — |
| `.opacity` | `integer` | R/W | 0..255 |
| `.parent` | `Layer|Sprite` | R/W | 父容器：顶层图层的 parent 是 `Sprite`，组内图层的 parent 是父 `Layer`（group） |
| `.previous` | `Layer?` | R | — |
| `.properties` | `Properties` | R/W | — |
| `.sprite` | `Sprite` | R | — |
| `.stackIndex` | `integer` | R/W | **视觉层叠顺序索引：1 = 最底层**，同父容器内编号；`newLayer` 默认放到表尾（最顶层） |
| `.tileset` | `Tileset?` | R/W | 仅 `isTilemap` 为 true 时非 nil，可写以切换瓦片集 |
| `.uuid` | `Uuid` | R | — |

#### 方法

| 方法 | 参数（不含 self） | 返回 | 说明 |
| --- | --- | --- | --- |
| `layer:cel()` | `frame: integer\|Frame` | `Cel?` | 取该图层在指定帧（1-based 或 Frame 对象）的 Cel；不存在返回 nil（不自动创建）。 |

### `Layers`

- 运行时元表名：`LayersObj`
- 索引语义：1-based 数字索引或大小写不敏感的名称字符串索引；`[1]` 为视觉最底层。
- 说明：图层栈集合。**顺序铁律：`layers[1]` 是视觉最底层（`stackIndex == 1`），`layers[#layers]` 是最顶层**；`newLayer`/`newGroup` 默认追加到表尾（顶部）。除 1-based 整数外还支持 `layers['名称']` 字符串索引（**大小写不敏感**，`base::utf8_icmp`）。

### `Palette`

- 运行时元表名：`PaletteObj`
- 说明：调色板。**颜色槽位是 0-based：`pal:getColor(i)` / `pal:setColor(i, c)` 的 `i` 范围 `0 .. #pal - 1`**（透明槽通常是 `spr.transparentColor`，默认 0）。`pal[i]` 不取颜色（`__index` 是通用方法查找），必须调用 `getColor`。`#pal` 返回颜色数。

#### 属性

| 属性 | 类型 | 读写 | 说明 |
| --- | --- | --- | --- |
| `.frame` | `Frame?` | R | 所属帧（独立 `Palette()` 对象为 nil） |
| `.frameNumber` | `integer` | R | 所属帧号（独立对象为 0） |

#### 方法

| 方法 | 参数（不含 self） | 返回 | 说明 |
| --- | --- | --- | --- |
| `palette:getColor()` | `index: integer` | `Color` | 读取色板槽颜色。**index 为 0-based：`0 .. #pal - 1`**，越界抛错（`palette_class.cpp` `luaL_error`）。 |
| `palette:resize()` | `numColors: integer` | 无（0 个返回值） | 调整色板颜色数（同步写回精灵对应帧的色板）。 |
| `palette:saveAs()` | `filename: string` | 无（0 个返回值） | 把色板保存为 .gpl/.pal 等调色板文件（受写权限约束）。 |
| `palette:setColor()` | `index: integer, color: integer\|Color` | 无（0 个返回值） | 设置色板槽颜色（**0-based**）。传 Color 自动按色板类型转换。 |

### `Palettes`

- 运行时元表名：`PalettesObj`
- 索引语义：1-based 索引，越界抛错。
- 说明：Palettes 集合：`#p` 为色板数，`p[i]` 按 1-based 索引；**越界会抛 `index out of bounds` 错误而非返回 nil**。

### `Plugin`

- 运行时元表名：`Plugin`
- 说明：扩展插件对象：仅在扩展 `init(plugin)` 回调参数中获得，不在普通脚本全局 `_G.plugin` 中出现。

#### 属性

| 属性 | 类型 | 读写 | 说明 |
| --- | --- | --- | --- |
| `.displayName` | `string` | R | — |
| `.name` | `string` | R | — |
| `.path` | `string` | R | — |
| `.preferences` | `PreferencesSection` | R/W | — |
| `.version` | `string` | R | — |

#### 方法

| 方法 | 参数（不含 self） | 返回 | 说明 |
| --- | --- | --- | --- |
| `plugin:deleteCommand()` | `id: string\|{ id: string }` | 无（0 个返回值） | 注销扩展自定义命令。 |
| `plugin:deleteMenuGroup()` | `id: string\|{ id: string }` | 无（0 个返回值） | 注销菜单组。 |
| `plugin:newCommand()` | `opts: { id: string, title?: string, group?: string, onenabled?: fun(), onchecked?: fun(), onclick?: fun() }` | 无（0 个返回值） | 注册扩展命令。`id` 必填，可通过 `app.command[id]` 或 `app.command` 按 ID 调用（`onenabled`/`onchecked` 回调返回 boolean，`onclick` 执行命令体）。 |
| `plugin:newFileFormat()` | `opts: { name: string, extensions?: string\|string[], extension?: string\|string[], binary?: boolean, supports?: integer, onload?: function, onsave?: function }` | 无（0 个返回值） | 注册自定义文件格式：`name` 显示名，`extensions`/`extension` 扩展名列表或单个字符串（源码遍历 format 键），`supports` 取 `FormatSupport` 位标志，`onload`/`onsave` 回调。 |
| `plugin:newMenuGroup()` | `opts: { id: string, title?: string, group?: string }` | 无（0 个返回值） | 新建菜单组（group 指定父组 ID）。 |
| `plugin:newMenuSeparator()` | `opts: { group: string }` | 无（0 个返回值） | 在指定菜单组插入分隔线。 |

### `Point`

- 运行时元表名：`gfx::Point`
- 说明：二维点/坐标：`Point(x, y)`、`Point{ x=, y= }`、`Point{ x, y }` 或拷贝 `Point(other)`。支持 `+ - * / // % ^ -` 算术运算、`==` 与 `tostring`。

#### 属性

| 属性 | 类型 | 读写 | 说明 |
| --- | --- | --- | --- |
| `.x` | `integer` | R/W | — |
| `.y` | `integer` | R/W | — |

### `PreferencesSection`

- 运行时元表名：`Section`
- 说明：偏好节对象：支持任意键读写（`other_fields` 动态字段）与嵌套子节访问。

### `Properties`

- 运行时元表名：`Properties`
- 说明：用户数据扩展属性集合（`layer.properties` 等）。支持 `p.field`/`p.field = v`（或命名空间形式 `p["my.ext"]`），以及 `p("ext.id")` 获取/整体替换某扩展名下的属性子表（返回 scoped `Properties`）。`#p` 为键数，`pairs(p)` 可遍历。

### `Range`

- 运行时元表名：`RangeObj`
- 说明：`app.range` 当前范围选择对象（帧/层/cel 范围或颜色/瓦片选择）。

#### 属性

| 属性 | 类型 | 读写 | 说明 |
| --- | --- | --- | --- |
| `.cels` | `Cels` | R | — |
| `.colors` | `integer[]` | R/W | 颜色索引数组（0-based 色板槽）；setter 传 `integer[]` |
| `.editableImages` | `Images` | R | — |
| `.frames` | `Frames` | R/W | getter 返回 `Frames`；setter 接受帧/数字表 |
| `.images` | `Images` | R | — |
| `.isEmpty` | `boolean` | R | — |
| `.layers` | `Layers` | R/W | getter 返回 `Layers`；**setter 传 `Layer[]` 普通表** |
| `.slices` | `Slices` | R/W | getter 返回 `Slices`；setter 传 `Slice[]` 表 |
| `.sprite` | `Sprite` | R | — |
| `.tiles` | `integer[]` | R/W | 瓦片索引数组；setter 传 `integer[]` |
| `.type` | `integer` | R | `RangeType` 常量（EMPTY=0/CELS=1/FRAMES=2/LAYERS=4） |

#### 方法

| 方法 | 参数（不含 self） | 返回 | 说明 |
| --- | --- | --- | --- |
| `range:clear()` | `—` | 无（0 个返回值） | 清空当前范围选择（变为 RangeType.EMPTY）。 |
| `range:contains()` | `obj: Layer\|Cel\|Slice` | `boolean` | 检查对象是否包含在当前范围选择内。 |
| `range:containsColor()` | `index: integer` | `boolean` | 检查色板索引是否在选择的颜色范围内。 |
| `range:containsTile()` | `index: integer` | `boolean` | 检查瓦片索引是否在选择范围内。 |

### `Rectangle`

- 运行时元表名：`gfx::Rect`
- 说明：矩形区域：`Rectangle(x, y, w, h)`、`Rectangle(x, y, width, height)`、`Rectangle{ x=, y=, width=, height= }`（或 `w`/`h`）、`Rectangle{ x, y, w, h }`、`Rectangle(posPoint, sizeSize)`。`w`/`h` 与 `width`/`height` 等价，`origin` 为左上 `Point`，`size` 为 `Size`。位运算 `&`（`|`）交并集。

#### 属性

| 属性 | 类型 | 读写 | 说明 |
| --- | --- | --- | --- |
| `.h` | `integer` | R/W | — |
| `.height` | `integer` | R/W | — |
| `.isEmpty` | `boolean` | R | — |
| `.origin` | `Point` | R/W | — |
| `.size` | `Size` | R/W | — |
| `.w` | `integer` | R/W | — |
| `.width` | `integer` | R/W | — |
| `.x` | `integer` | R/W | — |
| `.y` | `integer` | R/W | — |

#### 方法

| 方法 | 参数（不含 self） | 返回 | 说明 |
| --- | --- | --- | --- |
| `rectangle:contains()` | `other: Rectangle\|Point` | `boolean` | 矩形或点是否完全包含在矩形内（仅接受 `Rectangle` 或 `Point` 对象，传 `(x,y)` 整数不匹配）。 |
| `rectangle:intersect()` | `other: Rectangle` | `Rectangle` | 计算两矩形交集（新矩形，不修改自身）。 |
| `rectangle:intersects()` | `other: Rectangle` | `boolean` | 两矩形是否相交。 |
| `rectangle:union()` | `other: Rectangle` | `Rectangle` | 计算包含两矩形的最小外接矩形（新矩形）。 |

### `Selection`

- 运行时元表名：`SelectionObj`
- 说明：选区对象（精灵蒙版），既可 `Selection(Rectangle(...))` 构造独立选区，也可通过 `spr.selection` 读写精灵选区。

#### 属性

| 属性 | 类型 | 读写 | 说明 |
| --- | --- | --- | --- |
| `.bounds` | `Rectangle` | R | — |
| `.isEmpty` | `boolean` | R | — |
| `.origin` | `Point` | R/W | — |

#### 方法

| 方法 | 参数（不含 self） | 返回 | 说明 |
| --- | --- | --- | --- |
| `selection:add()` | `shape: Selection\|Rectangle\|table` | 无（0 个返回值） | 把另一个选区（`Selection`）或矩形区域（`Rectangle` 或 `{x,y,w,h}` 表）并入选区。 |
| `selection:contains()` | `pointOrX: Point\|table\|integer, y?: integer` | `boolean` | 点是否在选区内（`convert_args_into_point`：支持 `(Point)`、`(x, y)` 或 `{x,y}` 表）。 |
| `selection:deselect()` | `—` | 无（0 个返回值） | 取消选区（清空蒙版）。 |
| `selection:intersect()` | `shape: Selection\|Rectangle\|table` | 无（0 个返回值） | 与给定 `Selection` 或矩形区域求交。 |
| `selection:select()` | `shape: Selection\|Rectangle\|table` | 无（0 个返回值） | 用给定 `Selection` 或矩形区域替换当前选区。 |
| `selection:selectAll()` | `—` | 无（0 个返回值） | 全选整张精灵画布。 |
| `selection:subtract()` | `shape: Selection\|Rectangle\|table` | 无（0 个返回值） | 从选区减去给定 `Selection` 或矩形区域。 |

### `Site`

- 运行时元表名：`app::Site`
- 说明：`app.site` 当前上下文位置对象（只读）：活动 sprite/layer/cel/frame/image 等。

#### 属性

| 属性 | 类型 | 读写 | 说明 |
| --- | --- | --- | --- |
| `.cel` | `Cel?` | R | — |
| `.frame` | `Frame?` | R | — |
| `.frameNumber` | `integer` | R | — |
| `.image` | `Image?` | R | — |
| `.layer` | `Layer?` | R | — |
| `.sprite` | `Sprite` | R | — |
| `.tilemapMode` | `integer` | R | — |
| `.tilesetMode` | `integer` | R | — |

### `Size`

- 运行时元表名：`gfx::Size`
- 说明：尺寸：`Size(w, h)`、`Size{ width=, height= }`（或 `w`/`h`）、`Size{ w, h }`、`Size{ width=, height= }`。支持算术运算符与 `size:union(other)`。

#### 属性

| 属性 | 类型 | 读写 | 说明 |
| --- | --- | --- | --- |
| `.h` | `integer` | R/W | — |
| `.height` | `integer` | R/W | — |
| `.w` | `integer` | R/W | — |
| `.width` | `integer` | R/W | — |

#### 方法

| 方法 | 参数（不含 self） | 返回 | 说明 |
| --- | --- | --- | --- |
| `size:union()` | `other: Size` | `Size` | 两尺寸取逐分量最大值的新 Size。 |

### `Slice`

- 运行时元表名：`Slice`
- 说明：切片。**`center` 与 `pivot` 均相对于 `bounds` 左上角，不是精灵绝对坐标**；未设置 9-patch 中心或 pivot 时读取返回 `nil`。

#### 属性

| 属性 | 类型 | 读写 | 说明 |
| --- | --- | --- | --- |
| `.bounds` | `Rectangle` | R/W | — |
| `.center` | `Rectangle?` | R/W | 9-patch 可拉伸内部区域，**相对 `bounds` 左上角坐标**，未设置时为 nil；外部边框不拉伸 |
| `.color` | `Color` | R/W | — |
| `.data` | `string` | R/W | — |
| `.name` | `string` | R/W | — |
| `.pivot` | `Point?` | R/W | 切片锚点，**相对 `bounds` 左上角坐标**，未设置时为 nil |
| `.properties` | `Properties` | R/W | — |
| `.sprite` | `Sprite` | R | — |

### `Slices`

- 运行时元表名：`SlicesObj`
- 索引语义：1-based 索引（仅数字）。
- 说明：Slices 集合：`#s` 数量，`s[i]` 按 1-based 索引（仅支持数字索引，不支持按名字字符串索引）。

### `Sprite`

- 运行时元表名：`doc::Sprite`
- 说明：精灵文档对象（运行时元表 `doc::Sprite`）。帧号 1-based；色板索引 0-based；层栈 1 为底层。保存注意 `saveAs` 会改绑文件名，`saveCopyAs` 不改绑。

#### 属性

| 属性 | 类型 | 读写 | 说明 |
| --- | --- | --- | --- |
| `.backgroundLayer` | `Layer?` | R | — |
| `.bounds` | `Rectangle` | R | — |
| `.cels` | `Cels` | R | — |
| `.color` | `Color` | R/W | 用户数据颜色标签 |
| `.colorMode` | `integer` | R | `ColorMode` 常量 |
| `.colorSpace` | `ColorSpace` | R/W | — |
| `.data` | `string` | R/W | 用户数据文本 |
| `.events` | `Events` | R | 精灵级事件 |
| `.filename` | `string` | R/W | 关联文件路径（未保存新文档可能为空串） |
| `.frames` | `Frames` | R | — |
| `.gridBounds` | `Rectangle` | R/W | 网格范围（原点 + 瓦片尺寸网格矩形） |
| `.hasAssociatedFile` | `boolean` | R | — |
| `.height` | `integer` | R/W | — |
| `.id` | `integer` | R | — |
| `.isModified` | `boolean` | R | — |
| `.isValid` | `boolean` | R | — |
| `.layers` | `Layers` | R | **`layers[1]` 是最底层** |
| `.palettes` | `Palettes` | R | — |
| `.pixelRatio` | `Size` | R/W | — |
| `.properties` | `Properties` | R/W | — |
| `.selection` | `Selection` | R/W | — |
| `.slices` | `Slices` | R | — |
| `.spec` | `ImageSpec` | R | — |
| `.tags` | `Tags` | R | — |
| `.tileManagementPlugin` | `any` | R/W | — |
| `.tilesets` | `Tilesets` | R | — |
| `.transparentColor` | `integer` | R/W | INDEXED 模式下的透明色板槽位（0-based，通常 0）；`transparentColor` 像素在绘制/导出时视为全透明 |
| `.undoHistory` | `table` | R | 撤销栈信息表 |
| `.useLayerUuids` | `boolean` | R/W | — |
| `.width` | `integer` | R/W | — |

#### 方法

| 方法 | 参数（不含 self） | 返回 | 说明 |
| --- | --- | --- | --- |
| `sprite:assignColorSpace()` | `cs: ColorSpace` | 无（0 个返回值） | 重新指定精灵色彩空间（仅改元数据标记，不重算像素值；重算像素用 `convertColorSpace`）。 |
| `sprite:close()` | `—` | 无（0 个返回值） | 关闭精灵文档（若已修改且未保存可能触发 GUI 确认弹窗，脚本内建议先保存或在事务中关闭；批量关闭需小心 `LockedDocException`）。 |
| `sprite:convertColorSpace()` | `cs: ColorSpace` | 无（0 个返回值） | 转换像素色彩空间到目标空间并更新 `colorSpace`。 |
| `sprite:crop()` | `rect: Rectangle` | 无（0 个返回值） | 裁剪精灵画布到指定矩形（`Rectangle(x, y, w, h)`）。 |
| `sprite:deleteCel()` | `layerOrCel: Layer\|Cel, frame?: integer\|Frame` | 无（0 个返回值） | 删除 cel：传 `(cel)` 或 `(layer, frame)`。注意 background 层实现里用 ClearCel 清空（见源码注释）。 |
| `sprite:deleteFrame()` | `frame: integer\|Frame` | 无（0 个返回值） | 删除指定帧（1-based 或 Frame）。 |
| `sprite:deleteLayer()` | `layerOrName: Layer\|string` | 无（0 个返回值） | 按 Layer 对象或精确名称删除图层（不支持组内重名歧义时取首个匹配）。 |
| `sprite:deleteSlice()` | `sliceOrName: Slice\|string` | 无（0 个返回值） | 按 Slice 对象或名称删除切片。 |
| `sprite:deleteTag()` | `tagOrName: Tag\|string` | 无（0 个返回值） | 按 Tag 对象或名称删除标签。 |
| `sprite:deleteTile()` | `tileset: Tileset, index: integer` | 无（0 个返回值） | 从瓦片集删除指定瓦片。 |
| `sprite:deleteTileset()` | `tilesetOrIndex: Tileset\|integer` | 无（0 个返回值） | 删除瓦片集；会把引用它的 tilemap 层 `tileset` 重置为 0 再移除。 |
| `sprite:flatten()` | `—` | `Layer` | 合并所有可见图层为一个图层并返回该图层（破坏性操作，建议包事务以便撤销）。 |
| `sprite:loadPalette()` | `filename: string` | 无（0 个返回值） | 从调色板文件（.gpl 等）加载并应用到精灵。 |
| `sprite:newCel()` | `layer: Layer, frame: integer\|Frame, image?: Image, posOrX?: Point\|table\|integer, y?: integer` | `Cel` | 在指定层和帧（1-based）创建 cel。`layer` 必须是能容纳 cel 的层（非 group 本身），帧必须已存在（`frame <= lastFrame`），否则抛错。未传 image 时创建空白图。 |
| `sprite:newEmptyFrame()` | `frame?: integer\|Frame` | `Frame` | 追加（或插入到指定 1-based 位置）一个空白帧（不复制前一帧像素），返回新 Frame。 |
| `sprite:newFrame()` | `frame?: integer\|Frame` | `Frame` | 追加（默认）或在指定 1-based 位置插入新帧并**复制前一帧内容**，返回新 Frame。 |
| `sprite:newGroup()` | `—` | `Layer` | 新建图层组并追加到当前容器**表尾（视觉最顶部）**，返回该 Layer（`isGroup == true`）。 |
| `sprite:newLayer()` | `—` | `Layer` | 新建普通像素图层（`LayerImage`）并追加到容器**表尾（视觉最顶部）**，返回该 Layer。**Lua API 无法直接 newTilemapLayer**，建 tilemap 层需 `app.command.NewLayer{ tilemap = true }`。 |
| `sprite:newSlice()` | `rect: Rectangle` | `Slice` | 新建切片（bounds 非空时写入第 0 帧 key），返回 `Slice`（可用 `sl.name = '...'`、`sl.center = ...` 设置属性）。 |
| `sprite:newTag()` | `from: integer\|Frame, to: integer\|Frame` | `Tag` | 新建标签。注意 **Lua 方法只收 `(from, to)` 两个帧参数，名字默认是 `'Tag'`**（第三参数表/字符串被忽略），创建后自行 `tag.name = '...'`、`tag.aniDir = AniDir.FORWARD`。 |
| `sprite:newTile()` | `tileset: Tileset, index?: integer` | `Tile` | 在 tileset 中插入新瓦片（默认追加末尾；指定 `index` 插入位置须 >=1），返回新 `Tile`。 |
| `sprite:newTileset()` | `gridOrRectOrTilesetOrSpec?: Grid\|Rectangle\|table\|Tileset, ntiles?: integer` | `Tileset` | 新建瓦片集（默认用精灵 `gridBounds().size()`、1 个瓦片；可传 `Grid` 或 `Rectangle` 指定瓦片尺寸、`ntiles` 指定初始瓦片数；也可传已有 `Tileset` 克隆）。**瓦片集 origin 必须为 (0,0)，否则抛错**。若要建同名瓦片集不存在的 tilemap 层需先用命令。 |
| `sprite:resize()` | `sizeOrW: Size\|table\|integer, h?: integer` | 无（0 个返回值） | 调整精灵画布尺寸（调用 SpriteSize 命令）。 |
| `sprite:saveAs()` | `filename: string` | 无（0 个返回值） | 另存并**改绑精灵 `filename`**（若曾打开同名文件可能触发标签页切换），写盘后清除 modified 标记。需写权限。 |
| `sprite:saveCopyAs()` | `filename: string` | 无（0 个返回值） | 导出副本到指定文件（支持 `.aseprite`、`.png`、`.gif` 等按扩展名），**不修改 `spr.filename` 绑定，也不改变 saved/modified 状态**（导出首选）。 |
| `sprite:setPalette()` | `palette: Palette` | 无（0 个返回值） | 设置精灵当前帧调色板。 |

### `Sprites`

- 运行时元表名：`SpritesObj`
- 索引语义：1-based 索引。
- 说明：`app.sprites` 打开的精灵列表：`#s` 数量，`s[i]` 为 1-based `Sprite`（仅支持整数索引）。

### `Tag`

- 运行时元表名：`Tag`
- 说明：动画标签。`tag.frames` 是**帧数整数**（不是帧集合！）；`fromFrame`/`toFrame` getter 返回 `Frame` 对象，setter 接受 `Frame` 或 1-based 整数；`repeats` 中 `0` 表示无限循环（UI 显示 `∞`）。名字属性叫 `repeats` 因为 `repeat` 是 Lua 关键字。

#### 属性

| 属性 | 类型 | 读写 | 说明 |
| --- | --- | --- | --- |
| `.aniDir` | `integer` | R/W | `AniDir` 常量（FORWARD=0, REVERSE=1, PING_PONG=2, PING_PONG_REVERSE=3） |
| `.color` | `Color` | R/W | — |
| `.data` | `string` | R/W | — |
| `.frames` | `integer` | R | **帧数（整数）**，不是 Frame 集合 |
| `.fromFrame` | `Frame` | R/W | getter 返回 `Frame`；**赋值 setter 接受 `Frame` 或 1-based 整数** |
| `.name` | `string` | R/W | — |
| `.properties` | `Properties` | R/W | — |
| `.repeats` | `integer` | R/W | 循环重复次数，**0 = 无限循环**（UI 显示 ∞） |
| `.sprite` | `Sprite` | R | — |
| `.toFrame` | `Frame` | R/W | getter 返回 `Frame`；**赋值 setter 接受 `Frame` 或 1-based 整数** |

### `Tags`

- 运行时元表名：`TagsObj`
- 索引语义：1-based 索引（仅数字）。
- 说明：Tags 集合：`#t` 数量，`t[i]` 按 1-based 索引（仅支持数字索引，按名字查找需自行遍历比较 `t.name`）。

### `Theme`

- 运行时元表名：`Theme`
- 说明：`app.theme` 皮肤主题对象。

#### 属性

| 属性 | 类型 | 读写 | 说明 |
| --- | --- | --- | --- |
| `.color` | `ThemeColor` | R | — |
| `.dimension` | `ThemeDimension` | R | — |

#### 方法

| 方法 | 参数（不含 self） | 返回 | 说明 |
| --- | --- | --- | --- |
| `theme:styleMetrics()` | `id: string` | `table` | 按样式指标 id 查询，返回 `{ left=, top=, right=, bottom= }` 边框宽度表（Border table）。 |

### `ThemeColor`

- 运行时元表名：`ThemeColor`
- 说明：主题颜色查询表：按颜色 ID 字符串索引返回 `Color`（如 `app.theme.color.bg`）。动态字段名。

### `ThemeDimension`

- 运行时元表名：`ThemeDimension`
- 说明：主题尺寸查询表：按尺寸 ID 字符串索引返回像素 `integer`（如 `app.theme.dimension.font_size`）。动态字段名。

### `Tile`

- 运行时元表名：`Tile`
- 说明：瓦片对象：`index` 瓦片索引，`image` 读写瓦片图像（赋值会写回 tileset），`color`/`data`/`properties` 用户数据。

#### 属性

| 属性 | 类型 | 读写 | 说明 |
| --- | --- | --- | --- |
| `.color` | `Color` | R/W | — |
| `.data` | `string` | R/W | — |
| `.image` | `Image` | R/W | 读取瓦片图像或写入图像更新瓦片内容 |
| `.index` | `integer` | R | — |
| `.properties` | `Properties` | R/W | — |

### `Tileset`

- 运行时元表名：`Tileset`
- 说明：瓦片集（`#ts` 返回瓦片数，含保留空瓦片 0）。`ts:tile(i)` 返回 `Tile?`（`Tile` 对象带 `.image`），`ts:getTile(i)` 直接返回瓦片的 `Image`。瓦片索引 `0` 是保留的空瓦片，真实瓦片从 `baseIndex`（默认 1）开始。

#### 属性

| 属性 | 类型 | 读写 | 说明 |
| --- | --- | --- | --- |
| `.baseIndex` | `integer` | R/W | 首个真实瓦片索引（默认 1，0 为保留透明瓦片） |
| `.color` | `Color` | R/W | — |
| `.data` | `string` | R/W | — |
| `.grid` | `Grid` | R | — |
| `.name` | `string` | R/W | — |
| `.properties` | `Properties` | R/W | — |

#### 方法

| 方法 | 参数（不含 self） | 返回 | 说明 |
| --- | --- | --- | --- |
| `tileset:getTile()` | `index: integer` | `Image` | 直接返回指定瓦片图像 `Image`（注意与 `tile()` 返回 `Tile` 包装对象不同）。 |
| `tileset:tile()` | `index: integer` | `Tile?` | 返回瓦片对象 `Tile`（含 `.index`/`.image` 可写回），越界返回 `nil`。 |

### `Tilesets`

- 运行时元表名：`Tilesets`
- 索引语义：1-based 整数索引（仅数字）。
- 说明：Tilesets 集合：`#ts` 数量，`ts[i]` 按 1-based 整数索引（不支持按名字字符串索引）。

### `Timer`

- 运行时元表名：`Timer`
- 说明：定时器：`Timer{ interval = 0.1, ontick = function() ... end }`。**回调键名必须是小写 `ontick`**（写 `onTick` 不会触发）；`interval` 单位为**秒**（内部乘 1000 转毫秒，最小 1ms）。C++ 用 `lua_pcall(L, 0, 0, 0)` 零参数调用回调，回调形参（如 `function(t)` 的 `t`）恒为 `nil`——自停定时器必须闭包捕获局部变量 `local t; t = Timer{...}; t:start()` 后 `t:stop()`。

#### 属性

| 属性 | 类型 | 读写 | 说明 |
| --- | --- | --- | --- |
| `.interval` | `number` | R/W | 触发间隔，单位**秒**（float，内部乘 1000 转 ms） |
| `.isRunning` | `boolean` | R | — |

#### 方法

| 方法 | 参数（不含 self） | 返回 | 说明 |
| --- | --- | --- | --- |
| `timer:start()` | `—` | 无（0 个返回值） | 启动定时器（按 `interval` 秒周期触发 `ontick`）。 |
| `timer:stop()` | `—` | 无（0 个返回值） | 停止定时器。 |

### `Tool`

- 运行时元表名：`Tool`
- 说明：工具对象（`app.tool` / `app.activeTool`），含 `id` 字符串属性（如 `"pencil"`）。

#### 属性

| 属性 | 类型 | 读写 | 说明 |
| --- | --- | --- | --- |
| `.id` | `string` | R | — |

### `Uuid`

- 运行时元表名：`Uuid`
- 说明：UUID 对象：构造函数全局名是 `Uuid`（**不是 `UUID`**），支持 `Uuid()`、`Uuid(str)`；`tostring(u)` 得到字符串，`==` 比较值。

### `Version`

- 运行时元表名：`base::Version`
- 说明：版本对象（`app.version` 返回 `Version` userdata 而非字符串）：`tostring(v)` 转字符串，`v.major/v.minor/v.patch` 取数字，支持 `<`、`<=`、`==` 比较。`app.apiVersion` 是整数。

#### 属性

| 属性 | 类型 | 读写 | 说明 |
| --- | --- | --- | --- |
| `.major` | `integer` | R | — |
| `.minor` | `integer` | R | — |
| `.patch` | `integer` | R | — |
| `.prereleaseLabel` | `string` | R | — |
| `.prereleaseNumber` | `integer` | R | — |

### `WebSocket`

- 运行时元表名：`WebSocket`
- 说明：WebSocket 客户端：`WebSocket{ url=..., onreceive=fn, deflate=false, ... }`；创建 URL 需 WebSocket 访问权限（`ask_access`）。

#### 属性

| 属性 | 类型 | 读写 | 说明 |
| --- | --- | --- | --- |
| `.url` | `string` | R | — |

#### 方法

| 方法 | 参数（不含 self） | 返回 | 说明 |
| --- | --- | --- | --- |
| `websocket:close()` | `—` | 无（0 个返回值） | 关闭 WebSocket 连接。 |
| `websocket:connect()` | `—` | 无（0 个返回值） | 发起异步连接（开始 IO 循环收发）。 |
| `websocket:sendBinary()` | `data: string` | 无（0 个返回值） | 发送二进制帧（Lua 字符串承载原始字节）。 |
| `websocket:sendPing()` | `—` | 无（0 个返回值） | 发送 Ping 帧。 |
| `websocket:sendText()` | `text: string` | 无（0 个返回值） | 发送文本帧（UTF-8 JSON 字符串等）。 |

### `Window`

- 运行时元表名：`ui::Window`
- 说明：`app.window`（仅 GUI 模式非 nil）主窗口对象：`width`、`height`、`events`。

#### 属性

| 属性 | 类型 | 读写 | 说明 |
| --- | --- | --- | --- |
| `.events` | `Events` | R | — |
| `.height` | `integer` | R | — |
| `.width` | `integer` | R | — |

## 标准库安全改写与 MCP 脚本辅助全局

### 标准库差异（`src/app/script/security.cpp`、`engine.cpp`）

- 嵌入版本：**Lua 5.4.6**（`third_party/lua/lua.h`），支持 `<close>`、整数除法 `//`、位运算、`utf8` 等 Lua 5.4 特性。
- 禁用函数：`os.exit`（直接禁用）与 `os.tmpname`（禁用）。
- 需文件/权限访问检查的包装函数（沙箱审批 `ask_access`）：`io.open`、`io.popen`、`io.lines`、`io.input`、`io.output`、`os.execute`、`os.remove`、`os.rename`、`package.loadlib`。
- 自定义实现：`os.clock`（高精度计时覆盖）、`print`（Aseprite 控制台/stdout 重定向，worker 模式下无缓冲立即输出）、`dofile`/`loadfile`/`require`（插件包路径 `_PACKAGE_PATH_STACK` 支持）。
- **权限检查与 `pcall` 的大坑**：`security.cpp` 的 `ask_access` 通过 `debug.getinfo` 获取调用者源文件路径来匹配脚本权限 SHA1；如果写 `pcall(io.open, path, 'w')`，`io.open` 的直接调用者 C 栈帧 `source` 变成 `'=[C]'`，导致权限哈希失配并触发权限弹窗或拒绝。**必须写成闭包**：`pcall(function() return io.open(path, 'w') end)`。
- 扩展免弹窗白名单（本 fork F1）：`aseprite-mcp-unified-bridge`、`gamefx-mcp-bridge` 扩展目录内脚本已获文件 IO 权限。

### MCP（`aseprite-mcp-unified`）脚本上下文注入的全局

以下全局**仅**在通过本 MCP 工具执行脚本（batch worker / process wrapper / live 桥）时由 `PRELUDE` 注入 `_G`，原生 Aseprite 或 Luacheck 通用配置里**不应当作原生宿主全局**（写纯原生脚本时不依赖它们，或自行 `dofile` 库）：

`find_layer`、`normalize_cel`、`cel_img`、`pset`、`resolve_layer`、`target_cel`、`ok_result`、`save`、`get_palette`、`new_tag`、`path_key`、`file_fingerprint`、`mark_sprite_synced`、`color_mode_name`、`blend_mode_name`、`ani_dir_name`、`parse_color`、`palette_index`、`pixel_value`、`pixel_rgba`、`hex_rows`、`render_layers`、`ease`、`fxd_gen_filter`、`fxd_gen_bake_cable`。
