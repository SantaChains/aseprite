// Human-verified LuaCATS types, signatures, and API notes for Aseprite's Lua API.
// Cross-checked against:
//   1. C++ sources in src/app/script/*.cpp (luaL_Reg / Property / luaL_check* / lua_getfield)
//   2. Live runtime metatable dump (api-runtime.json, 63 metatables via debug.getregistry)
//   3. Targeted headless probes (json decode/encode colon-call trap, Image:pixels iterator,
//      Brush setFgColor/setBgColor without .color property, Tag.frames = frame count, etc.)

// Runtime metatable name -> public LuaCATS class name.
// Classes not listed here are handled explicitly by the generator (ImageIterator variants,
// JsonObj, or internal-only iterators / Lua stdlib file handles).
export const MT_TO_CLASS = {
  App: "App",
  AppCommand: "AppCommand",
  AppFS: "AppFS",
  AppOS: "AppOS",
  AppPreferences: "AppPreferences",
  BrushObj: "Brush",
  Cel: "Cel",
  CelsObj: "Cels",
  Clipboard: "Clipboard",
  Command: "Command",
  Dialog: "Dialog",
  EditorObj: "Editor",
  Events: "Events",
  FrameObj: "Frame",
  FramesObj: "Frames",
  GraphicsContext: "GraphicsContext",
  Grid: "Grid",
  ImageObj: "Image",
  ImagesObj: "Images",
  JsonObj: "JsonObject",
  Layer: "Layer",
  LayersObj: "Layers",
  PaletteObj: "Palette",
  PalettesObj: "Palettes",
  Plugin: "Plugin",
  Properties: "Properties",
  RangeObj: "Range",
  Section: "PreferencesSection",
  SelectionObj: "Selection",
  Slice: "Slice",
  SlicesObj: "Slices",
  SpritesObj: "Sprites",
  Tag: "Tag",
  TagsObj: "Tags",
  Theme: "Theme",
  ThemeColor: "ThemeColor",
  ThemeDimension: "ThemeDimension",
  Tile: "Tile",
  Tileset: "Tileset",
  Tilesets: "Tilesets",
  Timer: "Timer",
  Tool: "Tool",
  Uuid: "Uuid",
  WebSocket: "WebSocket",
  "app::Color": "Color",
  "app::Site": "Site",
  "base::Version": "Version",
  "doc::ImageSpec": "ImageSpec",
  "doc::Sprite": "Sprite",
  "gfx::ColorSpace": "ColorSpace",
  "gfx::Point": "Point",
  "gfx::Rect": "Rectangle",
  "gfx::Size": "Size",
  "ui::Window": "Window",
};

// Metatables that are intentionally not emitted as standalone public classes:
// - FILE*: standard Lua io file handle (covered by Luacheck std=lua54)
// - Json: metatable of the `json` global table (emitted as global `json` fields instead)
// - iterator helper metatables used internally by json.properties / JsonObj
export const IGNORED_METATABLES = new Set([
  "FILE*", "Json", "JsonObjectIterator", "JsonArrayIterator", "PropertiesIterator",
]);

export const CLASS_DESC = {
  App: "Aseprite 应用全局对象 `app`（本 fork 为 Lua table + metatable）。`app.fs`/`app.os`/`app.command`/`app.preferences`/`app.pixelColor`/`app.params` 为自有字段，其余为 getter/setter 属性。注意：没有 `app.color`！",
  AppCommand: "`app.command` 动态命令对象：按 **命令 ID（区分大小写，如 `app.command.Outline` / `app.command.NewLayer`）** 索引返回 `Command` 对象。若命令不存在会直接**抛 Lua 错误** `command '...' not found`（不是返回 nil，所以 `app.command.X == nil` 判存无效，须用 `pcall` 包裹）。用 `cmd{...}` 调用命令返回 `boolean`（`CommandResult == kOk`）。",
  AppFS: "`app.fs` 文件系统工具。**官方惯例用点号调用** `app.fs.joinPath('a', 'b')`。写/建/删目录等操作受脚本权限检查（security.cpp）约束。",
  AppOS: "`app.os` 只读系统信息对象。**没有任何方法**（`AppOS_methods` 为空），调用 `app.os.getenv` 会报 undefined field；读取环境变量用 Lua 标准库 `os.getenv()`。",
  AppPreferences: "`app.preferences` 动态偏好对象：`app.preferences.general.language` 按 `Section` 逐级访问/赋值。动态键不限制字段名。",
  PreferencesSection: "偏好节对象：支持任意键读写（`other_fields` 动态字段）与嵌套子节访问。",
  Properties: "用户数据扩展属性集合（`layer.properties` 等）。支持 `p.field`/`p.field = v`（或命名空间形式 `p[\"my.ext\"]`），以及 `p(\"ext.id\")` 获取/整体替换某扩展名下的属性子表（返回 scoped `Properties`）。`#p` 为键数，`pairs(p)` 可遍历。",
  Brush: "画笔对象（`app.brush` / `app.activeBrush` 或 `Brush(...)`）。**本构建没有 `brush.color`/`brush.fgColor` 属性**，改颜色必须调用 `b:setFgColor(color)` / `b:setBgColor(color)`（返回 0 值）。",
  Cel: "Cel（图层在某帧的画面实例）：包含 `image`、相对画布的 `position`、不透明度等。",
  Cels: "Cels 集合：`#c` 为数量，`c[i]` 按 1..#c 稠密索引（**不是帧号索引**；按帧号取 cel 请用 `layer:cel(frame)`）。",
  Clipboard: "`app.clipboard` 剪贴板对象。",
  Command: "Aseprite 命令对象（由 `app.command.<Name>` 得到），可调用 `cmd{ 参数表 }` 或 `cmd()` 执行命令。",
  Dialog: "脚本对话框。所有控件添加方法（`button`/`entry`/...）均**返回 `self`（Dialog）可链式调用**；`show()` 返回 `self`，控件结果写入 `dlg.data`（表，按控件 `id` 读取）。无头 `-b` 模式无 GUI。",
  Editor: "`app.editor`（仅 GUI 模式存在，headless `-b` 下为 `nil`）编辑器视图对象。",
  Events: "事件订阅对象：`local ref = ev:on('change', fn)`，`ev:off(ref)` 或 `ev:off(fn)` 取消订阅。事件名拼错会抛 `invalid event name to listen`。",
  Frame: "帧对象。`frame.duration` 单位为**秒**（默认 0.1）。",
  Frames: "Frames 集合：`#f` 为帧数，`f[i]` 为 1-based 帧索引（当来自 tag 子集时为该子集的 1..#f）。",
  GraphicsContext: "绘图上下文（`img.context` 在 GUI 构建可用，headless 下可能为 `nil`）。修改状态后注意 `save`/`restore` 配对。",
  Grid: "瓦片网格：`Grid(Rectangle(0,0,tw,th))`。`origin` 与 `tileSize` 均只读。",
  Image: "像素图像对象（可变）。`putPixel`/`drawPixel`、`putImage`/`drawImage`、`putSprite`/`drawSprite` 均为同一实现（`put*` 为弃用别名），**均返回 0 个值不可链式调用**。颜色参数 `color` 接受 `Color` 或当前像素格式的整数 pixel value（推荐 `app.pixelColor.rgba(...)`）。",
  Images: "Images 集合：`#imgs` 数量，`imgs[i]` 返回 `Image`（1-based）。",
  ImageIterator: "`for it in img:pixels() do ... end` 的循环变量 `it`（迭代器 userdata）：`.x`、`.y` 为当前像素坐标，`it()` 读取像素整数，`it(val)` 写入像素。注意 `img:pixels()` 直接返回的是步进函数而非迭代器本身，不要把步进函数赋给 `it` 后索引 `.x`。",
  JsonObject: "`json.decode(str)` 的返回值是 **userdata（不是 Lua table）**：对象按键 `d.key`/`d['key']` 访问，数组按 1-based `d[i]` 访问；`#d` 取长度（数字/布尔恒为 1）；`pairs(d)` 遍历对象（null 键也会以 `k, nil` 出现），`pairs(d.arr)` 遍历数组可用；`tostring(d)` 输出 JSON 文本。数字统一解码为 Lua float（如 `1.0`）。",
  Layer: "图层对象（`LayerImage`/`LayerGroup`/`LayerTilemap` 共用 `Layer` 元表，用 `isGroup`/`isImage`/`isTilemap` 区分）。",
  Layers: "图层栈集合。**顺序铁律：`layers[1]` 是视觉最底层（`stackIndex == 1`），`layers[#layers]` 是最顶层**；`newLayer`/`newGroup` 默认追加到表尾（顶部）。除 1-based 整数外还支持 `layers['名称']` 字符串索引（**大小写不敏感**，`base::utf8_icmp`）。",
  Palette: "调色板。**颜色槽位是 0-based：`pal:getColor(i)` / `pal:setColor(i, c)` 的 `i` 范围 `0 .. #pal - 1`**（透明槽通常是 `spr.transparentColor`，默认 0）。`pal[i]` 不取颜色（`__index` 是通用方法查找），必须调用 `getColor`。`#pal` 返回颜色数。",
  Palettes: "Palettes 集合：`#p` 为色板数，`p[i]` 按 1-based 索引；**越界会抛 `index out of bounds` 错误而非返回 nil**。",
  Plugin: "扩展插件对象：仅在扩展 `init(plugin)` 回调参数中获得，不在普通脚本全局 `_G.plugin` 中出现。",
  Range: "`app.range` 当前范围选择对象（帧/层/cel 范围或颜色/瓦片选择）。",
  Selection: "选区对象（精灵蒙版），既可 `Selection(Rectangle(...))` 构造独立选区，也可通过 `spr.selection` 读写精灵选区。",
  Slice: "切片。**`center` 与 `pivot` 均相对于 `bounds` 左上角，不是精灵绝对坐标**；未设置 9-patch 中心或 pivot 时读取返回 `nil`。",
  Slices: "Slices 集合：`#s` 数量，`s[i]` 按 1-based 索引（仅支持数字索引，不支持按名字字符串索引）。",
  Sprites: "`app.sprites` 打开的精灵列表：`#s` 数量，`s[i]` 为 1-based `Sprite`（仅支持整数索引）。",
  Sprite: "精灵文档对象（运行时元表 `doc::Sprite`）。帧号 1-based；色板索引 0-based；层栈 1 为底层。保存注意 `saveAs` 会改绑文件名，`saveCopyAs` 不改绑。",
  Tag: "动画标签。`tag.frames` 是**帧数整数**（不是帧集合！）；`fromFrame`/`toFrame` getter 返回 `Frame` 对象，setter 接受 `Frame` 或 1-based 整数；`repeats` 中 `0` 表示无限循环（UI 显示 `∞`）。名字属性叫 `repeats` 因为 `repeat` 是 Lua 关键字。",
  Tags: "Tags 集合：`#t` 数量，`t[i]` 按 1-based 索引（仅支持数字索引，按名字查找需自行遍历比较 `t.name`）。",
  Theme: "`app.theme` 皮肤主题对象。",
  ThemeColor: "主题颜色查询表：按颜色 ID 字符串索引返回 `Color`（如 `app.theme.color.bg`）。动态字段名。",
  ThemeDimension: "主题尺寸查询表：按尺寸 ID 字符串索引返回像素 `integer`（如 `app.theme.dimension.font_size`）。动态字段名。",
  Tile: "瓦片对象：`index` 瓦片索引，`image` 读写瓦片图像（赋值会写回 tileset），`color`/`data`/`properties` 用户数据。",
  Tileset: "瓦片集（`#ts` 返回瓦片数，含保留空瓦片 0）。`ts:tile(i)` 返回 `Tile?`（`Tile` 对象带 `.image`），`ts:getTile(i)` 直接返回瓦片的 `Image`。瓦片索引 `0` 是保留的空瓦片，真实瓦片从 `baseIndex`（默认 1）开始。",
  Tilesets: "Tilesets 集合：`#ts` 数量，`ts[i]` 按 1-based 整数索引（不支持按名字字符串索引）。",
  Timer: "定时器：`Timer{ interval = 0.1, ontick = function() ... end }`。**回调键名必须是小写 `ontick`**（写 `onTick` 不会触发）；`interval` 单位为**秒**（内部乘 1000 转毫秒，最小 1ms）。C++ 用 `lua_pcall(L, 0, 0, 0)` 零参数调用回调，回调形参（如 `function(t)` 的 `t`）恒为 `nil`——自停定时器必须闭包捕获局部变量 `local t; t = Timer{...}; t:start()` 后 `t:stop()`。",
  Tool: "工具对象（`app.tool` / `app.activeTool`），含 `id` 字符串属性（如 `\"pencil\"`）。",
  Uuid: "UUID 对象：构造函数全局名是 `Uuid`（**不是 `UUID`**），支持 `Uuid()`、`Uuid(str)`；`tostring(u)` 得到字符串，`==` 比较值。",
  Version: "版本对象（`app.version` 返回 `Version` userdata 而非字符串）：`tostring(v)` 转字符串，`v.major/v.minor/v.patch` 取数字，支持 `<`、`<=`、`==` 比较。`app.apiVersion` 是整数。",
  WebSocket: "WebSocket 客户端：`WebSocket{ url=..., onreceive=fn, deflate=false, ... }`；创建 URL 需 WebSocket 访问权限（`ask_access`）。",
  Color: "颜色对象（类型由内部类型区分 RGB/HSL/HSV/GRAY/INDEX/TILE 等）。建议用 `Color{r=...,g=...,b=...,a=...}` 或 `Color(r,g,b,a)`；**避免单整数 `Color(n)`**（按当前像素格式解释，INDEXED 下变成色板索引）。",
  ColorSpace: "色彩空间对象（`ColorSpace()` 创建 sRGB，`ColorSpace{ fromFile = path }` 从 ICC 文件加载）。`name` 可读写。",
  Point: "二维点/坐标：`Point(x, y)`、`Point{ x=, y= }`、`Point{ x, y }` 或拷贝 `Point(other)`。支持 `+ - * / // % ^ -` 算术运算、`==` 与 `tostring`。",
  Rectangle: "矩形区域：`Rectangle(x, y, w, h)`、`Rectangle(x, y, width, height)`、`Rectangle{ x=, y=, width=, height= }`（或 `w`/`h`）、`Rectangle{ x, y, w, h }`、`Rectangle(posPoint, sizeSize)`。`w`/`h` 与 `width`/`height` 等价，`origin` 为左上 `Point`，`size` 为 `Size`。位运算 `&`（`|`）交并集。",
  Size: "尺寸：`Size(w, h)`、`Size{ width=, height= }`（或 `w`/`h`）、`Size{ w, h }`、`Size{ width=, height= }`。支持算术运算符与 `size:union(other)`。",
  Window: "`app.window`（仅 GUI 模式非 nil）主窗口对象：`width`、`height`、`events`。",
  Site: "`app.site` 当前上下文位置对象（只读）：活动 sprite/layer/cel/frame/image 等。",
  AppSubNote: "",
};

// Constructor overloads for global constructor functions.
// Each overload string is a LuaCATS `fun(...): ReturnType`.
export const CONSTRUCTORS = {
  Color: {
    overloads: [
      "fun(r: integer, g: integer, b: integer, a?: integer): Color",
      "fun(pixelOrIndex: integer): Color",
      "fun(spec: ColorSpec): Color",
      "fun(c: Color): Color",
    ],
    mainSig: { params: "specOrR?: ColorSpec|integer, g?: integer, b?: integer, a?: integer", ret: "Color" },
    doc: "table 支持 `{r,g,b,a}` / `{red,green,blue,alpha}` / `{h,s,v,a}` / `{hue,saturation,value,alpha}`（HSV）/ `{h,s,l,a}` / `{hue,saturation,lightness,alpha}`（HSL）/ `{gray,alpha}` / `{index}`（色板索引色）/ `{tile}`。",
  },
  Point: {
    overloads: ["fun(x: integer, y: integer): Point", "fun(t: Point): Point", "fun(t: { [1]: integer, [2]: integer }|{ x: integer, y: integer }): Point"],
    mainSig: { params: "xOrPointOrTable?: integer|table, y?: integer", ret: "Point" },
    doc: "支持 `{x,y}`、`{x=,y=}` 与两个连续参数。作为其它方法的位置参数时，多数方法同时接受两个整数 `(x, y)`、`Point` 或表。",
  },
  Size: {
    overloads: ["fun(w: integer, h: integer): Size", "fun(t: Size): Size", "fun(t: { width: integer, height: integer }): Size"],
    mainSig: { params: "wOrTableOrSize?: integer|table, h?: integer", ret: "Size" },
    doc: "表键支持 `{width, height}` 或 `{w, h}` 或 `{w0, h0}` 位置索引 `{1, 2}`。",
  },
  Rectangle: {
    overloads: [
      "fun(x: integer, y: integer, width: integer, height: integer): Rectangle",
      "fun(pos: Point, size: Size): Rectangle",
      "fun(r: Rectangle): Rectangle",
      "fun(t: table): Rectangle",
    ],
    mainSig: { params: "xOrTable?: integer|table, y?: integer, width?: integer, height?: integer", ret: "Rectangle" },
    doc: "表键支持 `{x,y,width,height}` 或 `{x,y,w,h}` 或 `{x,y,w0,h0}` 或 `{1,2,3,4}`。",
  },
  Image: {
    overloads: [
      "fun(width: integer, height: integer, colorMode?: integer): Image",
      "fun(spec: ImageSpec): Image",
      "fun(t: { width: integer, height: integer, colorMode?: integer, fromFile?: string }): Image",
      "fun(filename: string): Image",
      "fun(other: Image): Image",
    ],
    mainSig: { params: "wOrTableOrFile?: integer|string|table, height?: integer, colorMode?: integer", ret: "Image" },
    doc: "`colorMode` 取 `ColorMode.RGB`(0)/`GRAY`(1)/`INDEXED`(2)（默认跟随当前上下文，建议显式传）。`{ fromFile = '...' }` 或字符串路径从文件加载单帧图像。",
  },
  ImageSpec: {
    overloads: ["fun(colorMode: integer, width: integer, height: integer): ImageSpec", "fun(t: { colorMode?: integer, width: integer, height: integer, transparentColor?: integer }): ImageSpec", "fun(s: ImageSpec): ImageSpec"],
    mainSig: { params: "colorModeOrTable?: integer|table, width?: integer, height?: integer", ret: "ImageSpec" },
    doc: "",
  },
  Sprite: {
    overloads: [
      "fun(width: integer, height: integer, colorMode?: integer): Sprite",
      "fun(t: { width: integer, height: integer, colorMode?: integer, fromFile?: string }): Sprite",
      "fun(filename: string): Sprite",
    ],
    mainSig: { params: "widthOrSpecOrFile?: integer|string|table, height?: integer, colorMode?: integer", ret: "Sprite" },
    doc: "新建精灵初始含 1 个图层（透明层，非背景层）和 1 帧；`fromFile` 打开已存文件。",
  },
  Palette: {
    overloads: ["fun(numColors?: integer): Palette", "fun(t: { fromFile?: string, fromResource?: string }): Palette", "fun(p: Palette): Palette"],
    mainSig: { params: "numColorsOrTable?: integer|table", ret: "Palette" },
    doc: "`Palette()` 默认 256 色；`Palette(32)` 创建 32 色；`fromResource` 可传内建预设名（如 `\"default\"`）。",
  },
  Brush: {
    overloads: ["fun(size?: integer): Brush", "fun(img: Image): Brush", "fun(t: { image?: Image, type?: integer, size?: integer, angle?: integer, center?: Point, pattern?: integer, patternOrigin?: Point }): Brush", "fun(b: Brush): Brush"],
    mainSig: { params: "sizeOrTable?: integer|table", ret: "Brush" },
    doc: "颜色不在构造器里设置；之后用 `b:setFgColor(...)` 设置主色（仅影响带 color 的笔刷图像如 `BrushType.IMAGE`）。",
  },
  Grid: {
    overloads: ["fun(rect: Rectangle): Grid", "fun(originOrX: Point|integer, tileSizeOrY?: Size|integer): Grid"],
    mainSig: { params: "rectTable?: table, tileSizeOrY?: integer", ret: "Grid" },
    doc: "常用 `Grid(Rectangle(0, 0, tileW, tileH))`。",
  },
  Selection: {
    overloads: ["fun(): Selection", "fun(rect: Rectangle): Selection", "fun(t: { x: integer, y: integer, width?: integer, height?: integer, w?: integer, h?: integer }): Selection", "fun(s: Selection): Selection"],
    mainSig: { params: "rectOrTable?: table", ret: "Selection" },
    doc: "",
  },
  Timer: {
    overloads: ["fun(t: { interval: number, ontick: fun() }): Timer"],
    mainSig: { params: "opts: { interval: number, ontick: fun() }", ret: "Timer" },
    doc: "`interval` 秒，`ontick` 小写键。",
  },
  Dialog: {
    overloads: ["fun(opts?: { title?: string, notitlebar?: boolean, resizeable?: boolean, autofit?: boolean, parent?: Window, onclose?: fun(), onresize?: fun() }): Dialog"],
    mainSig: { params: "opts?: { title?: string, notitlebar?: boolean, resizeable?: boolean, autofit?: boolean, onclose?: fun(), onresize?: fun() }", ret: "Dialog" },
    doc: "",
  },
  ColorSpace: {
    overloads: ["fun(): ColorSpace", "fun(t: { fromFile?: string }): ColorSpace"],
    mainSig: { params: "opts?: { fromFile?: string }", ret: "ColorSpace" },
    doc: "`fromFile` 为 ICC 文件路径。",
  },
  Version: {
    overloads: ["fun(): Version", "fun(major: integer, minor: integer, patch?: integer, prereleaseLabel?: string, prereleaseNumber?: integer): Version", "fun(v: string): Version"],
    mainSig: { params: "majorOrStr?: integer|string, minor?: integer, patch?: integer", ret: "Version" },
    doc: "",
  },
  Uuid: {
    overloads: ["fun(): Uuid", "fun(str: string): Uuid"],
    mainSig: { params: "str?: string", ret: "Uuid" },
    doc: "构造名是 `Uuid`（非全大写）。",
  },
  WebSocket: {
    overloads: ["fun(opts: { url: string, deflate?: boolean, minreconnectwait?: integer, maxreconnectwait?: integer, onreceive?: fun(ev: table) }): WebSocket"],
    mainSig: { params: "opts: { url: string, deflate?: boolean, minreconnectwait?: integer, maxreconnectwait?: integer, onreceive?: fun(ev: table) }", ret: "WebSocket" },
    doc: "`onreceive` 回调收到含 `type`（`WebSocketMessageType`）与数据字段的表；沙箱要求 WebSocket 权限。",
  },
};

// Method signatures: [paramsString (colon method receiver self is implicit), returnType, optionalDocNote]
export const METHOD_SIGS = {
  App: {
    alert: ["msgOrOpts: string|{ title?: string, text?: string|string[], buttons?: string|string[] }", "integer", "**点号调用** `app.alert(...)`（C++ 从栈位 1 读参，冒号 `app:alert` 会把 `app` 当表参数传错）。字符串弹出单按钮提示；表形式可设 `title`/`text`（字符串或字符串数组多行）/`buttons`，返回所点按钮的序号；无 UI（headless）返回 0 个值。"],
    exit: ["", "", "退出 Aseprite 应用（立即结束进程）。"],
    open: ["filename: string", "Sprite?", "打开文件为活动 Sprite（FullAniAsSprite），返回新打开的 `Sprite`（仅传文件路径一个参数）。"],
    redo: ["", "", "重做当前文档上一步撤销。"],
    refresh: ["", "", "请求刷新 UI 视图（批量绘制循环中手动触发一次刷新）。"],
    reloadExtension: ["nameOrDisplayNameOrPath: string", "boolean?", "本 fork 扩展热重载 API（F2）：按扩展 name/displayName/目录路径重载其 Lua 脚本与偏好（保留 token/`__pref.lua`）。"],
    tip: ["text: string, duration?: number", "", "在状态栏显示提示（duration 单位秒，内部默认 duration）。"],
    transaction: ["fnOrLabel: fun()|string, fn?: fun()", "", "事务包裹：`app.transaction(function() ... end)` 或 `app.transaction('label', function() ... end)`。注意：事务会吞掉原地像素编辑的 undo 记录（见 bridge/run_lua 设计）。"],
    undo: ["", "", "撤销当前文档上一步操作。"],
    useTool: ["opts: { tool?: string|Tool, points: table[], button?: integer, ink?: integer, layer?: Layer, frame?: integer|Frame, cel?: Cel, color?: Color, bgColor?: Color, opacity?: integer, tolerance?: integer, brush?: Brush, contiguous?: boolean, tilemapMode?: integer, tilesetMode?: integer, freehandAlgorithm?: integer, selection?: integer }", "", "**必须传表且必须含非空 `points` 数组**（C++ 只读 `points` 列表，**不支持 `from`/`to`**！每个点元素可为 `Point`、`{x=,y=}` 或 `{x,y}` 表）。点号调用 `app.useTool{ ... }`。`tool` 传工具 id 字符串或 `Tool` 对象（不传则用当前活动工具）；`color`/`bgColor` 不设则用当前前景/背景色；无 UI 时默认 1px 圆刷。普通工具返回 0 值；吸管工具返回吸取的 `Color`（只取 `points[1]`）。"],
  },
  AppFS: {
    fileExtension: ["path: string", "string", "文件扩展名（不含点，如 `'png'`）。"],
    fileName: ["path: string", "string", "带扩展名的文件名（`'a/b/c.png'` -> `'c.png'`）。"],
    filePath: ["path: string", "string", "目录部分（`'a/b/c.png'` -> `'a/b'`），无目录时返回 `''`。"],
    filePathAndTitle: ["path: string", "string", "去掉扩展名后的路径（`'a/b/c.png'` -> `'a/b/c'`）。"],
    fileSize: ["path: string", "integer", "文件字节数（受读权限检查约束）。"],
    fileTitle: ["path: string", "string", "不含目录和扩展名的主文件名（`'a/b/c.png'` -> `'c'`）。"],
    isDirectory: ["path: string", "boolean", "路径是否存在且为目录。"],
    isFile: ["path: string", "boolean", "路径是否存在且为文件。"],
    joinPath: ["a: string, b?: string, ...", "string", "拼接路径段（自动处理分隔符）。参数支持可变多个段（C++ 遍历全部参数）。"],
    listFiles: ["dirPath: string", "string[]", "列出目录内文件/子项名称列表（受权限检查约束）。"],
    makeAllDirectories: ["dirPath: string", "", "递归创建目录（类似 mkdir -p；受写权限约束）。"],
    makeDirectory: ["dirPath: string", "", "创建单层目录（父目录须存在；受写权限约束）。"],
    normalizePath: ["path: string", "string", "规范化路径（处理 `./`、`../` 等）。"],
    removeDirectory: ["dirPath: string", "", "删除空目录（受写权限约束；非递归删除非空目录内容）。"],
  },
  Brush: {
    setBgColor: ["color: integer|Color", "", "设置背景色（按 brush 图像像素格式转换）。"],
    setFgColor: ["color: integer|Color", "", "设置前景/主色（按 brush 图像像素格式转换）。"],
  },
  Clipboard: {
    clear: ["", "", "清空剪贴板。"],
  },
  Dialog: {
    button: ["opts: { id?: string, text?: string, label?: string, selected?: boolean, onclick?: fun(), enabled?: boolean, focus?: boolean }", "Dialog", "按钮控件（text 显示文字，label 左侧标签）。返回 Dialog 以便链式添加下一个控件。"],
    canvas: ["opts: { id?: string, width: integer, height: integer, autoscaling?: boolean, autoScaling?: boolean, onpaint?: fun(ev: table), onkeydown?: fun(ev: table), onkeyup?: fun(ev: table), onmousemove?: fun(ev: table), onmousedown?: fun(ev: table), onmouseup?: fun(ev: table), ondblclick?: fun(ev: table), onwheel?: fun(ev: table), ontouchmagnify?: fun(ev: table) }", "Dialog", "自定义画布控件。`onpaint` 事件表含 `context`（GraphicsContext）。"],
    check: ["opts: { id?: string, text?: string, selected?: boolean, onclick?: fun(), label?: string }", "Dialog", "复选框。选中状态读 `dlg.data[id]`（布尔）。"],
    close: ["", "Dialog", "关闭对话框窗口（不触发 onclose 取消语义以外的动作，返回 self）。"],
    color: ["opts: { id?: string, color?: Color, onchange?: fun(), label?: string }", "Dialog", "颜色选择控件。当前颜色读 `dlg.data[id]`（Color）。"],
    combobox: ["opts: { id?: string, options?: string[], option?: string, onchange?: fun(), label?: string }", "Dialog", "下拉框。当前选中字符串读 `dlg.data[id]`。"],
    endtabs: ["opts?: { selected?: string|integer, align?: integer, onchange?: fun() }", "Dialog", "结束 `tab` 分页区域（`selected` 指定默认选中 tab 的 id/文字/1-based 序号，`align` 对齐方式，`onchange` 切页回调）。"],
    entry: ["opts: { id?: string, text?: string, onchange?: fun(), placeholder?: string, label?: string, focus?: boolean }", "Dialog", "单行文本输入框。文本读 `dlg.data[id]`。"],
    file: ["opts: { id?: string, filename?: string, save?: boolean, title?: string, entry?: boolean, filetypes?: string|string[], basepath?: string, onchange?: fun(), label?: string }", "Dialog", "文件选择行（浏览按钮+可选输入框）。路径读 `dlg.data[id]`。"],
    label: ["opts: string|{ id?: string, text?: string, label?: string }", "Dialog", "文本标签。"],
    menuItem: ["opts: { id?: string, text?: string, selected?: boolean, onclick?: fun(), enabled?: boolean }", "Dialog", "菜单项按钮（供 `showMenu` 菜单使用）。"],
    modify: ["opts: { id?: string, title?: string, text?: string, enabled?: boolean, selected?: boolean, visible?: boolean, label?: string, focus?: boolean, decimals?: integer, min?: number, max?: number, value?: number, options?: string[], option?: string, color?: Color, colors?: Color[], filename?: string, mouseCursor?: integer, mousecursor?: integer }", "Dialog", "按 `id` 修改已添加控件的属性。"],
    newrow: ["opts?: table", "Dialog", "换行布局（开始新的一行控件）。"],
    number: ["opts: { id?: string, text?: string|number, decimals?: integer, onchange?: fun(), label?: string, min?: number, max?: number }", "Dialog", "数值输入框。值读 `dlg.data[id]`（number）。"],
    radio: ["opts: { id?: string, label?: string, text?: string, selected?: boolean, onclick?: fun() }", "Dialog", "单选按钮（同组用 radio 布局）。"],
    repaint: ["", "", "立即重绘 dialog 内所有 canvas 控件（同步触发 `onpaint`）。"],
    samerow: ["opts?: table", "Dialog", "下一个控件与当前控件放在同一行。"],
    separator: ["opts?: string|{ text?: string, id?: string }", "Dialog", "分隔线（可带文字）。"],
    shades: ["opts: { id?: string, mode?: integer, colors?: Color[], onclick?: fun() }", "Dialog", "色阶/色板选择控件（预设色阶条）。"],
    show: ["opts?: { wait?: boolean, hand?: boolean, bounds?: Rectangle, autoscrollbars?: boolean }", "Dialog", "显示对话框。`wait=true` 模态阻塞直到关闭；默认非模态立即返回。结果读 `dlg.data`。"],
    showMenu: ["opts?: { position?: Point }", "Dialog", "以弹出菜单方式显示 dialog 中的菜单项。"],
    slider: ["opts: { id?: string, min?: number, max?: number, value?: number, onchange?: fun(), onrelease?: fun(), label?: string }", "Dialog", "滑块控件。值读 `dlg.data[id]`（number）。"],
    tab: ["opts: { id?: string, text?: string, onclick?: fun() }", "Dialog", "开始一个 Tab 页（需配对 `endtabs`）。"],
  },
  Editor: {
    askPoint: ["opts: table", "", "在画布上交互拾取一个点（GUI 专用）。"],
    cancel: ["", "", "取消当前编辑器交互。"],
  },
  Events: {
    off: ["listenerOrFn: integer|function", "", "取消订阅：传入 `on()` 返回的整数 listener ref 或原回调函数。"],
    on: ["eventName: string, callback: function", "integer", "订阅事件，返回整数 listener ref（用于 `off`）。事件名严格区分小写字符串（如 `change`、`sitechange`、`fgcolorchange`、`beforecommand`、`aftercommand`；SpriteEvents 另有 `resize`、`change`、`beforesave`、`save`、`filenamechange`、`afteraddtile`、`remaptileset`、`layerblendmode`、`layername`、`layeropacity`、`layervisibility` 等）。"],
  },
  GraphicsContext: {
    beginPath: ["", "", "开始一条新路径。"],
    clip: ["", "", "以当前路径裁剪后续绘制。"],
    closePath: ["", "", "闭合当前路径。"],
    cubicTo: ["x1: number, y1: number, x2: number, y2: number, x3: number, y3: number", "", "三次贝塞尔曲线到点。"],
    drawImage: ["img: Image, xOrSrcRect: integer|Rectangle, yOrDstRect?: integer|Rectangle, w?: integer, h?: integer, dx?: integer, dy?: integer, dw?: integer, dh?: integer", "", "三种形式：`(img, x, y)`、`(img, srcRect, dstRect)`（源矩形→目标矩形缩放拷贝）或 `(img, x, y, w, h, dx, dy, dw, dh)`（`lua_gettop(L) >= 9` 走 8 个坐标宽高参数分支）。"],
    drawThemeImage: ["id: string, pos: Point", "", "绘制主题图片。"],
    drawThemeRect: ["id: string, rect: Rectangle", "", "按主题边框绘制主题矩形。"],
    fill: ["", "", "填充当前路径。"],
    fillRect: ["rect: Rectangle", "", "填充矩形。"],
    fillText: ["text: string, x: number, y: number", "", "绘制文本。"],
    lineTo: ["x: number, y: number", "", "直线连到点。"],
    measureText: ["text: string", "Size?", "测量文本渲染尺寸。"],
    moveTo: ["x: number, y: number", "", "移动画笔起点到点。"],
    oval: ["rect: Rectangle", "", "在矩形内添加椭圆路径。"],
    rect: ["rect: Rectangle", "", "添加矩形路径。"],
    restore: ["", "", "恢复 `save()` 保存的画布状态栈。"],
    roundedRect: ["rect: Rectangle, rx: number, ry?: number", "", "圆角矩形路径（ry 缺省取 rx）。"],
    save: ["", "", "保存画布状态到栈。"],
    stroke: ["", "", "描边当前路径。"],
    strokeRect: ["rect: Rectangle", "", "描边矩形。"],
  },
  Image: {
    clear: ["colorOrRect?: integer|Color|Rectangle, rect?: Rectangle", "", "清空图像或指定区域。支持 `(color)` 或 `(color, rect)` 或 `(rect, color)`；无参时清空全图为透明。"],
    clone: ["", "Image", "深拷贝一份独立图像（复制像素与颜色模式规格）。"],
    drawImage: ["src: Image, posOrX: Point|table|integer, yOrOpacity?: integer, opacityOrBlendMode?: integer, blendMode?: integer", "", "把 `src` 合成绘制到本图上。支持 `(src, x, y, opacity?, blendMode?)`、`(src, Point(x,y), opacity?, blendMode?)` 或 `(src, {x=,y=}, ...)`。**返回 0 个值（不可链式）**。"],
    drawPixel: ["x: integer, y: integer, color: integer|Color", "", "设置单像素（图像自身坐标，0-based），越界忽略。`putPixel` 等价。返回 0 个值。"],
    drawSprite: ["spr: Sprite, frame: integer|Frame, posOrX: Point|table|integer, y?: integer", "", "把 `spr` 指定帧的渲染结果画到本图（posOrX 为位置；支持 `(spr, frame, x, y)` 或 `(spr, frame, Point(x,y))`）。返回 0 个值。"],
    flip: ["flipType?: integer", "", "翻转图像（`FlipType.HORIZONTAL` 默认、`FlipType.VERTICAL`、`FlipType.DIAGONAL`）。若属于 cel 会走 undo 事务，否则直接改像素。返回 0 个值。"],
    getPixel: ["x: integer, y: integer", "integer", "读取像素值整数（按图像 colorMode 编码，用 `app.pixelColor.rgbaR` 等解码 RGB；越界行为取决于底层 get_pixel，调用前建议判界）。"],
    isEmpty: ["", "boolean", "图像是否全透明（没有任何非透明像素）。"],
    isEqual: ["other: Image", "boolean", "两图像尺寸与像素内容是否完全一致。"],
    isPlain: ["color?: integer|Color", "boolean", "图像是否纯色（默认全透明，传 color 检查是否全为该颜色）。"],
    pixels: ["bounds?: Rectangle", "fun(state?: any, ctrl?: any): ImageIterator?", "返回像素迭代步进闭包。标准用法 `for it in img:pixels() do ... end`，`it.x`/`it.y` 坐标，`it()` 读像素、`it(v)` 写像素；可选 bounds 限定遍历区域。"],
    putImage: ["src: Image, posOrX: Point|table|integer, yOrOpacity?: integer, opacityOrBlendMode?: integer, blendMode?: integer", "", "`drawImage` 的弃用别名（同一 C++ 函数）。"],
    putPixel: ["x: integer, y: integer, color: integer|Color", "", "`drawPixel` 的别名。"],
    putSprite: ["spr: Sprite, frame: integer|Frame, posOrX: Point|table|integer, y?: integer", "", "`drawSprite` 的弃用别名。"],
    resize: ["wOrSpec: integer|table|ImageSpec, h?: integer, method?: string|integer", "", "调整图像尺寸。支持 `resize(w, h)`、`resize{ width=, height=, method=..., pivot=... }`（method 为 ResampleMethod 参数名字符串/整数，如 `'nearest'`/`'bilinear'`/`'lanczos'`，按 param 解析）。原地修改，返回 0 个值。"],
    saveAs: ["filenameOrOpts: string|{ filename: string, palette?: Palette }", "boolean", "把当前图像导出为文件（png 等；索引图可传 `palette` 指定导出调色板）。返回保存是否成功布尔值。"],
    shrinkBounds: ["refColor?: integer|Color", "Rectangle", "计算裁掉边缘同色区域后的包围矩形（默认参考色透明，找不到非参考像素时返回空矩形）。"],
  },
  Layer: {
    cel: ["frame: integer|Frame", "Cel?", "取该图层在指定帧（1-based 或 Frame 对象）的 Cel；不存在返回 nil（不自动创建）。"],
  },
  Palette: {
    getColor: ["index: integer", "Color", "读取色板槽颜色。**index 为 0-based：`0 .. #pal - 1`**，越界抛错（`palette_class.cpp` `luaL_error`）。"],
    resize: ["numColors: integer", "", "调整色板颜色数（同步写回精灵对应帧的色板）。"],
    saveAs: ["filename: string", "", "把色板保存为 .gpl/.pal 等调色板文件（受写权限约束）。"],
    setColor: ["index: integer, color: integer|Color", "", "设置色板槽颜色（**0-based**）。传 Color 自动按色板类型转换。"],
  },
  Plugin: {
    deleteCommand: ["id: string|{ id: string }", "", "注销扩展自定义命令。"],
    deleteMenuGroup: ["id: string|{ id: string }", "", "注销菜单组。"],
    newCommand: ["opts: { id: string, title?: string, group?: string, onenabled?: fun(), onchecked?: fun(), onclick?: fun() }", "", "注册扩展命令。`id` 必填，可通过 `app.command[id]` 或 `app.command` 按 ID 调用（`onenabled`/`onchecked` 回调返回 boolean，`onclick` 执行命令体）。"],
    newFileFormat: ["opts: { name: string, extensions?: string|string[], extension?: string|string[], binary?: boolean, supports?: integer, onload?: function, onsave?: function }", "", "注册自定义文件格式：`name` 显示名，`extensions`/`extension` 扩展名列表或单个字符串（源码遍历 format 键），`supports` 取 `FormatSupport` 位标志，`onload`/`onsave` 回调。"],
    newMenuGroup: ["opts: { id: string, title?: string, group?: string }", "", "新建菜单组（group 指定父组 ID）。"],
    newMenuSeparator: ["opts: { group: string }", "", "在指定菜单组插入分隔线。"],
  },
  Properties: {}, // metamethod-based, handled specially
  Range: {
    clear: ["", "", "清空当前范围选择（变为 RangeType.EMPTY）。"],
    contains: ["obj: Layer|Cel|Slice", "boolean", "检查对象是否包含在当前范围选择内。"],
    containsColor: ["index: integer", "boolean", "检查色板索引是否在选择的颜色范围内。"],
    containsTile: ["index: integer", "boolean", "检查瓦片索引是否在选择范围内。"],
  },
  Rectangle: {
    contains: ["other: Rectangle|Point", "boolean", "矩形或点是否完全包含在矩形内（仅接受 `Rectangle` 或 `Point` 对象，传 `(x,y)` 整数不匹配）。"],
    intersect: ["other: Rectangle", "Rectangle", "计算两矩形交集（新矩形，不修改自身）。"],
    intersects: ["other: Rectangle", "boolean", "两矩形是否相交。"],
    union: ["other: Rectangle", "Rectangle", "计算包含两矩形的最小外接矩形（新矩形）。"],
  },
  Selection: {
    add: ["shape: Selection|Rectangle|table", "", "把另一个选区（`Selection`）或矩形区域（`Rectangle` 或 `{x,y,w,h}` 表）并入选区。"],
    contains: ["pointOrX: Point|table|integer, y?: integer", "boolean", "点是否在选区内（`convert_args_into_point`：支持 `(Point)`、`(x, y)` 或 `{x,y}` 表）。"],
    deselect: ["", "", "取消选区（清空蒙版）。"],
    intersect: ["shape: Selection|Rectangle|table", "", "与给定 `Selection` 或矩形区域求交。"],
    select: ["shape: Selection|Rectangle|table", "", "用给定 `Selection` 或矩形区域替换当前选区。"],
    selectAll: ["", "", "全选整张精灵画布。"],
    subtract: ["shape: Selection|Rectangle|table", "", "从选区减去给定 `Selection` 或矩形区域。"],
  },
  Size: {
    union: ["other: Size", "Size", "两尺寸取逐分量最大值的新 Size。"],
  },
  Sprite: {
    assignColorSpace: ["cs: ColorSpace", "", "重新指定精灵色彩空间（仅改元数据标记，不重算像素值；重算像素用 `convertColorSpace`）。"],
    close: ["", "", "关闭精灵文档（若已修改且未保存可能触发 GUI 确认弹窗，脚本内建议先保存或在事务中关闭；批量关闭需小心 `LockedDocException`）。"],
    convertColorSpace: ["cs: ColorSpace", "", "转换像素色彩空间到目标空间并更新 `colorSpace`。"],
    crop: ["rect: Rectangle", "", "裁剪精灵画布到指定矩形（`Rectangle(x, y, w, h)`）。"],
    deleteCel: ["layerOrCel: Layer|Cel, frame?: integer|Frame", "", "删除 cel：传 `(cel)` 或 `(layer, frame)`。注意 background 层实现里用 ClearCel 清空（见源码注释）。"],
    deleteFrame: ["frame: integer|Frame", "", "删除指定帧（1-based 或 Frame）。"],
    deleteLayer: ["layerOrName: Layer|string", "", "按 Layer 对象或精确名称删除图层（不支持组内重名歧义时取首个匹配）。"],
    deleteSlice: ["sliceOrName: Slice|string", "", "按 Slice 对象或名称删除切片。"],
    deleteTag: ["tagOrName: Tag|string", "", "按 Tag 对象或名称删除标签。"],
    deleteTile: ["tileset: Tileset, index: integer", "", "从瓦片集删除指定瓦片。"],
    deleteTileset: ["tilesetOrIndex: Tileset|integer", "", "删除瓦片集；会把引用它的 tilemap 层 `tileset` 重置为 0 再移除。"],
    flatten: ["", "Layer", "合并所有可见图层为一个图层并返回该图层（破坏性操作，建议包事务以便撤销）。"],
    loadPalette: ["filename: string", "", "从调色板文件（.gpl 等）加载并应用到精灵。"],
    newCel: ["layer: Layer, frame: integer|Frame, image?: Image, posOrX?: Point|table|integer, y?: integer", "Cel", "在指定层和帧（1-based）创建 cel。`layer` 必须是能容纳 cel 的层（非 group 本身），帧必须已存在（`frame <= lastFrame`），否则抛错。未传 image 时创建空白图。"],
    newEmptyFrame: ["frame?: integer|Frame", "Frame", "追加（或插入到指定 1-based 位置）一个空白帧（不复制前一帧像素），返回新 Frame。"],
    newFrame: ["frame?: integer|Frame", "Frame", "追加（默认）或在指定 1-based 位置插入新帧并**复制前一帧内容**，返回新 Frame。"],
    newGroup: ["", "Layer", "新建图层组并追加到当前容器**表尾（视觉最顶部）**，返回该 Layer（`isGroup == true`）。"],
    newLayer: ["", "Layer", "新建普通像素图层（`LayerImage`）并追加到容器**表尾（视觉最顶部）**，返回该 Layer。**Lua API 无法直接 newTilemapLayer**，建 tilemap 层需 `app.command.NewLayer{ tilemap = true }`。"],
    newSlice: ["rect: Rectangle", "Slice", "新建切片（bounds 非空时写入第 0 帧 key），返回 `Slice`（可用 `sl.name = '...'`、`sl.center = ...` 设置属性）。"],
    newTag: ["from: integer|Frame, to: integer|Frame", "Tag", "新建标签。注意 **Lua 方法只收 `(from, to)` 两个帧参数，名字默认是 `'Tag'`**（第三参数表/字符串被忽略），创建后自行 `tag.name = '...'`、`tag.aniDir = AniDir.FORWARD`。"],
    newTile: ["tileset: Tileset, index?: integer", "Tile", "在 tileset 中插入新瓦片（默认追加末尾；指定 `index` 插入位置须 >=1），返回新 `Tile`。"],
    newTileset: ["gridOrRectOrTilesetOrSpec?: Grid|Rectangle|table|Tileset, ntiles?: integer", "Tileset", "新建瓦片集（默认用精灵 `gridBounds().size()`、1 个瓦片；可传 `Grid` 或 `Rectangle` 指定瓦片尺寸、`ntiles` 指定初始瓦片数；也可传已有 `Tileset` 克隆）。**瓦片集 origin 必须为 (0,0)，否则抛错**。若要建同名瓦片集不存在的 tilemap 层需先用命令。"],
    resize: ["sizeOrW: Size|table|integer, h?: integer", "", "调整精灵画布尺寸（调用 SpriteSize 命令）。"],
    saveAs: ["filename: string", "", "另存并**改绑精灵 `filename`**（若曾打开同名文件可能触发标签页切换），写盘后清除 modified 标记。需写权限。"],
    saveCopyAs: ["filename: string", "", "导出副本到指定文件（支持 `.aseprite`、`.png`、`.gif` 等按扩展名），**不修改 `spr.filename` 绑定，也不改变 saved/modified 状态**（导出首选）。"],
    setPalette: ["palette: Palette", "", "设置精灵当前帧调色板。"],
  },
  Theme: {
    styleMetrics: ["id: string", "table", "按样式指标 id 查询，返回 `{ left=, top=, right=, bottom= }` 边框宽度表（Border table）。"],
  },
  Tileset: {
    getTile: ["index: integer", "Image", "直接返回指定瓦片图像 `Image`（注意与 `tile()` 返回 `Tile` 包装对象不同）。"],
    tile: ["index: integer", "Tile?", "返回瓦片对象 `Tile`（含 `.index`/`.image` 可写回），越界返回 `nil`。"],
  },
  Timer: {
    start: ["", "", "启动定时器（按 `interval` 秒周期触发 `ontick`）。"],
    stop: ["", "", "停止定时器。"],
  },
  WebSocket: {
    close: ["", "", "关闭 WebSocket 连接。"],
    connect: ["", "", "发起异步连接（开始 IO 循环收发）。"],
    sendBinary: ["data: string", "", "发送二进制帧（Lua 字符串承载原始字节）。"],
    sendPing: ["", "", "发送 Ping 帧。"],
    sendText: ["text: string", "", "发送文本帧（UTF-8 JSON 字符串等）。"],
  },
};

// Property types: [luaType, docNote?] keyed by Lua class name.
export const PROP_TYPES = {
  App: {
    activeBrush: ["Brush"], activeCel: ["Cel"], activeFrame: ["Frame"], activeImage: ["Image"],
    activeLayer: ["Layer"], activeSprite: ["Sprite"], activeTag: ["Tag?"], activeTool: ["Tool", "setter 也接受工具 id 字符串（如 `app.activeTool = 'pencil'`）"],
    apiVersion: ["integer", "整数脚本 API 版本号"], bgColor: ["Color"], bgTile: ["integer"], brush: ["Brush", "`activeBrush` 的短别名"],
    cel: ["Cel", "`activeCel` 的短别名"], clipboard: ["Clipboard"], defaultPalette: ["Palette"], editor: ["Editor?", "仅 GUI 模式非 nil，headless `-b` 下为 nil"],
    events: ["Events", "应用级事件（`sitechange`/`fgcolorchange` 等）"], fgColor: ["Color"], fgTile: ["integer"],
    frame: ["Frame", "`activeFrame` 的短别名"], image: ["Image?", "`activeImage` 的短别名"], isUIAvailable: ["boolean"],
    layer: ["Layer", "`activeLayer` 的短别名"], range: ["Range"], site: ["Site"], sprite: ["Sprite", "`activeSprite` 的短别名"],
    sprites: ["Sprites", "所有已打开精灵集合"], tag: ["Tag?"], theme: ["Theme"], tool: ["Tool", "`activeTool` 的短别名"],
    uiScale: ["number"], version: ["Version", "返回 `Version` userdata（不是 string），`tostring(app.version)` 转字符串"], window: ["Window?", "仅 GUI 模式非 nil，headless `-b` 下为 nil"],
  },
  AppFS: {
    appPath: ["string"], currentPath: ["string"], pathSeparator: ["string"], tempPath: ["string"], userConfigPath: ["string"], userDocsPath: ["string"],
  },
  AppOS: {
    arm64: ["boolean"], fullName: ["string"], linux: ["boolean"], macos: ["boolean"], name: ["string"], version: ["string"], windows: ["boolean"], x64: ["boolean"], x86: ["boolean"],
  },
  Brush: {
    angle: ["integer"], center: ["Point"], image: ["Image"], pattern: ["integer", "`BrushPattern` 常量"], patternOrigin: ["Point"], size: ["integer"], type: ["integer", "`BrushType` 常量"],
  },
  Cel: {
    bounds: ["Rectangle", "在精灵画布上的绝对包围盒（含 position 偏移）"], color: ["Color", "用户数据颜色标签"], data: ["string", "用户数据文本"],
    frame: ["Frame"], frameNumber: ["integer"], image: ["Image"], layer: ["Layer"], opacity: ["integer", "0..255"],
    position: ["Point", "cel 在画布中的左上角偏移"], properties: ["Properties"], sprite: ["Sprite"], zIndex: ["integer", "cel 在 z 方向上的偏移索引"],
  },
  Clipboard: {
    content: ["string"], hasImage: ["boolean"], hasText: ["boolean"], image: ["Image?"], text: ["string?"],
  },
  Command: {
    enabled: ["boolean"],
  },
  Dialog: {
    autofit: ["boolean"], bounds: ["Rectangle"], data: ["table", "控件值表：键为控件 `id`，值取决于控件类型（string/number/boolean/Color 等）"], sizeHint: ["Size?"],
  },
  Editor: {
    mousePos: ["Point"], scroll: ["Point"], sprite: ["Sprite"], spritePos: ["Point"], zoom: ["number"],
  },
  Frame: {
    duration: ["number", "帧时长，单位**秒**（默认 0.1）"], frameNumber: ["integer", "1-based 帧号"], next: ["Frame?"], previous: ["Frame?"], sprite: ["Sprite"],
  },
  GraphicsContext: {
    antialias: ["boolean"], blendMode: ["integer", "`BlendMode` 常量"], color: ["Color"], height: ["integer"], opacity: ["integer", "0..255"],
    palette: ["Palette?"], strokeWidth: ["number"], theme: ["Theme"], width: ["integer"],
  },
  Grid: { origin: ["Point"], tileSize: ["Size"] },
  Image: {
    bounds: ["Rectangle"], bytes: ["string", "原始像素字节字符串（长度约 `rowStride * height`）"], bytesPerPixel: ["integer"],
    cel: ["Cel?"], colorMode: ["integer", "`ColorMode` 常量"], context: ["GraphicsContext?", "GUI 构建可用，headless 下为 nil"],
    height: ["integer"], id: ["integer"], rowStride: ["integer"], spec: ["ImageSpec"], version: ["integer"], width: ["integer"],
  },
  Layer: {
    blendMode: ["integer", "`BlendMode` 常量（NORMAL=3）"], cels: ["Cels", "该层所有 cel 的稠密列表，`[1..#cels]`，**不是按帧号索引**"],
    color: ["Color", "用户数据颜色标签"], data: ["string", "用户数据文本"], id: ["integer"],
    isBackground: ["boolean"], isCollapsed: ["boolean"], isContinuous: ["boolean"], isEditable: ["boolean"], isExpanded: ["boolean"],
    isGroup: ["boolean"], isImage: ["boolean"], isReference: ["boolean"], isTilemap: ["boolean"], isTransparent: ["boolean"], isVisible: ["boolean"],
    layers: ["Layers?", "**仅图层组非 nil**（普通图像层/瓦片层返回 nil）"], name: ["string"], next: ["Layer?"], opacity: ["integer", "0..255"],
    parent: ["Layer|Sprite", "父容器：顶层图层的 parent 是 `Sprite`，组内图层的 parent 是父 `Layer`（group）"],
    previous: ["Layer?"], properties: ["Properties"], sprite: ["Sprite"],
    stackIndex: ["integer", "**视觉层叠顺序索引：1 = 最底层**，同父容器内编号；`newLayer` 默认放到表尾（最顶层）"],
    tileset: ["Tileset?", "仅 `isTilemap` 为 true 时非 nil，可写以切换瓦片集"], uuid: ["Uuid"],
  },
  Palette: {
    frame: ["Frame?", "所属帧（独立 `Palette()` 对象为 nil）"], frameNumber: ["integer", "所属帧号（独立对象为 0）"],
  },
  Plugin: {
    displayName: ["string"], name: ["string"], path: ["string"], preferences: ["PreferencesSection"], version: ["string"],
  },
  Range: {
    cels: ["Cels"], colors: ["integer[]", "颜色索引数组（0-based 色板槽）；setter 传 `integer[]`"], editableImages: ["Images"], frames: ["Frames", "getter 返回 `Frames`；setter 接受帧/数字表"],
    images: ["Images"], isEmpty: ["boolean"], layers: ["Layers", "getter 返回 `Layers`；**setter 传 `Layer[]` 普通表**"], slices: ["Slices", "getter 返回 `Slices`；setter 传 `Slice[]` 表"], sprite: ["Sprite"], tiles: ["integer[]", "瓦片索引数组；setter 传 `integer[]`"], type: ["integer", "`RangeType` 常量（EMPTY=0/CELS=1/FRAMES=2/LAYERS=4）"],
  },
  Selection: {
    bounds: ["Rectangle"], isEmpty: ["boolean"], origin: ["Point"],
  },
  Slice: {
    bounds: ["Rectangle"], center: ["Rectangle?", "9-patch 可拉伸内部区域，**相对 `bounds` 左上角坐标**，未设置时为 nil；外部边框不拉伸"],
    color: ["Color"], data: ["string"], name: ["string"],
    pivot: ["Point?", "切片锚点，**相对 `bounds` 左上角坐标**，未设置时为 nil"], properties: ["Properties"], sprite: ["Sprite"],
  },
  Sprite: {
    backgroundLayer: ["Layer?"], bounds: ["Rectangle"], cels: ["Cels"], color: ["Color", "用户数据颜色标签"], colorMode: ["integer", "`ColorMode` 常量"],
    colorSpace: ["ColorSpace"], data: ["string", "用户数据文本"], events: ["Events", "精灵级事件"], filename: ["string", "关联文件路径（未保存新文档可能为空串）"],
    frames: ["Frames"], gridBounds: ["Rectangle", "网格范围（原点 + 瓦片尺寸网格矩形）"], hasAssociatedFile: ["boolean"],
    height: ["integer"], id: ["integer"], isModified: ["boolean"], isValid: ["boolean"], layers: ["Layers", "**`layers[1]` 是最底层**"], palettes: ["Palettes"],
    pixelRatio: ["Size"], properties: ["Properties"], selection: ["Selection"], slices: ["Slices"], spec: ["ImageSpec"], tags: ["Tags"],
    tileManagementPlugin: ["any"], tilesets: ["Tilesets"], transparentColor: ["integer", "INDEXED 模式下的透明色板槽位（0-based，通常 0）；`transparentColor` 像素在绘制/导出时视为全透明"],
    undoHistory: ["table", "撤销栈信息表"], useLayerUuids: ["boolean"], width: ["integer"],
  },
  Tag: {
    aniDir: ["integer", "`AniDir` 常量（FORWARD=0, REVERSE=1, PING_PONG=2, PING_PONG_REVERSE=3）"], color: ["Color"], data: ["string"],
    frames: ["integer", "**帧数（整数）**，不是 Frame 集合"], fromFrame: ["Frame", "getter 返回 `Frame`；**赋值 setter 接受 `Frame` 或 1-based 整数**"],
    name: ["string"], properties: ["Properties"], repeats: ["integer", "循环重复次数，**0 = 无限循环**（UI 显示 ∞）"],
    sprite: ["Sprite"], toFrame: ["Frame", "getter 返回 `Frame`；**赋值 setter 接受 `Frame` 或 1-based 整数**"],
  },
  Theme: { color: ["ThemeColor"], dimension: ["ThemeDimension"] },
  ThemeColor: {}, // dynamic string keys -> Color
  ThemeDimension: {}, // dynamic string keys -> integer
  Tile: { color: ["Color"], data: ["string"], image: ["Image", "读取瓦片图像或写入图像更新瓦片内容"], index: ["integer"], properties: ["Properties"] },
  Tileset: {
    baseIndex: ["integer", "首个真实瓦片索引（默认 1，0 为保留透明瓦片）"], color: ["Color"], data: ["string"],
    grid: ["Grid"], name: ["string"], properties: ["Properties"],
  },
  Timer: { interval: ["number", "触发间隔，单位**秒**（float，内部乘 1000 转 ms）"], isRunning: ["boolean"] },
  Tool: { id: ["string"] },
  Uuid: {}, // tostring + eq only
  Version: { major: ["integer"], minor: ["integer"], patch: ["integer"], prereleaseLabel: ["string"], prereleaseNumber: ["integer"] },
  WebSocket: { url: ["string"] },
  Window: { events: ["Events"], height: ["integer"], width: ["integer"] },
  Site: {
    cel: ["Cel?"], frame: ["Frame?"], frameNumber: ["integer"], image: ["Image?"], layer: ["Layer?"], sprite: ["Sprite"], tilemapMode: ["integer"], tilesetMode: ["integer"],
  },
  Color: {
    alpha: ["integer", "0..255"], blue: ["integer", "0..255"], gray: ["number", "灰度值"], grayPixel: ["integer", "GRAYA 像素编码整数"],
    green: ["integer", "0..255"], hslHue: ["number"], hslLightness: ["number"], hslSaturation: ["number"], hsvHue: ["number"], hsvSaturation: ["number"], hsvValue: ["number"],
    hue: ["number"], index: ["integer", "色板索引（index 类型颜色）"], lightness: ["number"], red: ["integer", "0..255"],
    rgbaPixel: ["integer", "RGBA 打包整数（同 `app.pixelColor.rgba(r,g,b,a)`）"], saturation: ["number"], value: ["number"],
  },
  ColorSpace: { name: ["string"] },
  Point: { x: ["integer"], y: ["integer"] },
  Rectangle: {
    h: ["integer"], height: ["integer"], isEmpty: ["boolean"], origin: ["Point"], size: ["Size"],
    w: ["integer"], width: ["integer"], x: ["integer"], y: ["integer"],
  },
  Size: { h: ["integer"], height: ["integer"], w: ["integer"], width: ["integer"] },
  ImageSpec: {
    colorMode: ["integer", "`ColorMode` 常量"], colorSpace: ["ColorSpace"], height: ["integer"], transparentColor: ["integer"], width: ["integer"],
  },
};

// Collection index element types (for Luacheck/LuaLS docs; numeric access is 1-based unless noted).
export const COLLECTIONS = {
  Layers: { elem: "Layer", stringIndex: true, note: "1-based 数字索引或大小写不敏感的名称字符串索引；`[1]` 为视觉最底层。" },
  Frames: { elem: "Frame", stringIndex: false, note: "1-based 帧索引。" },
  Cels: { elem: "Cel", stringIndex: false, note: "1..#cels 稠密索引（不是帧号）。" },
  Sprites: { elem: "Sprite", stringIndex: false, note: "1-based 索引。" },
  Tags: { elem: "Tag", stringIndex: false, note: "1-based 索引（仅数字）。" },
  Slices: { elem: "Slice", stringIndex: false, note: "1-based 索引（仅数字）。" },
  Images: { elem: "Image", stringIndex: false, note: "1-based 索引。" },
  Palettes: { elem: "Palette", stringIndex: false, note: "1-based 索引，越界抛错。" },
  Tilesets: { elem: "Tileset", stringIndex: false, note: "1-based 整数索引（仅数字）。" },
};

// app.pixelColor: plain Lua table with C functions attached via luaL_setfuncs -> DOT calls only.
export const PIXEL_COLOR = {
  constants: { TILE_XFLIP: "integer", TILE_YFLIP: "integer", TILE_DFLIP: "integer" },
  funcs: {
    rgba: ["r: integer, g: integer, b: integer, a?: integer", "integer", "打包为 RGBA 32-bit pixel 值（a 默认 255）。"],
    rgbaR: ["v: integer", "integer", "取 RGBA 值的 R 分量（0..255）。"],
    rgbaG: ["v: integer", "integer", "取 RGBA 值的 G 分量（0..255）。"],
    rgbaB: ["v: integer", "integer", "取 RGBA 值的 B 分量（0..255）。"],
    rgbaA: ["v: integer", "integer", "取 RGBA 值的 A 分量（0..255）。"],
    graya: ["v: integer, a?: integer", "integer", "打包灰度+alpha 为 GRAYA pixel 值（a 默认 255）。"],
    grayaV: ["pv: integer", "integer", "取 GRAYA 灰度分量。"],
    grayaA: ["pv: integer", "integer", "取 GRAYA alpha 分量。"],
    tile: ["i: integer, flags?: integer", "integer", "打包瓦片索引与翻转标志（`TILE_XFLIP`/`TILE_YFLIP`/`TILE_DFLIP`）。"],
    tileI: ["t: integer", "integer", "取瓦片值的索引部分。"],
    tileF: ["t: integer", "integer", "取瓦片值的翻转标志位。"],
  },
};

// game-fx fork procedural generators on global table `fxd` (pure Lua functions / native-backed).
// Exact option fields documented from src/fork/fx_lua.cpp & fx_op.cpp (verified 2026-12-28).
// Namespace keys inside FXD_TABLE (color/palette) hold sub-tables; their function
// lists live here so luacheck std gets proper nested tables (other_fields=false).
export const FXD_NAMESPACES = {
  color: ["toOklab", "fromOklab", "toHsv", "fromHsv", "deltaE", "deltaE2000", "gamutMapOklch", "luminance", "nearest"],
  palette: ["sortPermutation", "mergePalettes", "remapIndexed", "remapRgb"],
  macro: ["start", "stop", "isRecording", "stepCount", "history", "fromHistory", "generateLua", "save", "saveToScripts", "clear", "recordManual"],
  again: ["last", "lastN", "info", "clear"],
};
export const FXD_TABLE = {
  autotile: ["grid: table, rules: table, seed?: integer, opts?: table", "table", "IntGrid 自动瓦片规则引擎（LDtk 式；返回输出后的 cells 数组）。grid = `{ w, h, cells = {...}, outsideValue? }`：w/h 1..8192 且 w·h ≤ 2^22，cells 长度必须等于 w·h（0=空）；`outsideValue`（整数默认 0，也可写在第 4 个参数 opts.outsideValue）指定越界格读取到的值，用于「地图外视为实心/泥土」自动包边。rules 数组每项 `{ matchValue, outValue, pattern, pw, ph, chance, checker, modX, modY, modOffsetX, modOffsetY, groupId }`：pattern 长度必须等于 pw·ph（pw/ph 1..31，乘积 ≤ 961；0=通配、-1=必须为空、n>0=必须等于 n，且中心格必须等于 matchValue；无 pattern 时默认 3×3 通配），chance 0..1。seed 0..4294967295 默认 1。规则按顺序逐格判定，首个匹配生效并写入 outValue。"],
  cable: ["opts: table, frame: integer, totalFrames: integer", "Image", "解析式缆绳/摆动条带单帧生成（周期 totalFrames 无缝；frame 0-based，totalFrames ≥ 1）。opts: `width`/`height`（1..8192 默认 64）、`x0`/`y0`/`x1`/`y1`（默认 0.15·w、0.25·h、0.85·w、y0）、`cables`（1..64 默认 1）、`seed`、`spread`（端点垂直散布像素默认 0）、`sag`（沿重力方向垂度像素默认 0.2·w）、`gravityAngle`（重力方向角度，**度**，默认 90 = 向下）、`anchorMode`（`'both'` 默认或 `'start'`）、`swing`（**像素位移幅度**默认 4，不是角度！）、`cycles`（默认 1）、`phase`（**圈数 turns**，默认 0，0.25 = 1/4 周期）、`segments`（2..1024 默认 32）、`thickness`（0.25..256 默认 2）、`thicknessEnd`（<0 用 thickness）、`color`/`outlineColor`（`'#rgb'`/`'#rrggbb'`/`'#rrggbbaa'` 或 `{r,g,b,a}` 表）、`outline`（默认 false）。"],
  displace: ["src: Image, map: Image, opts?: table", "Image", "置换扭曲：用 map 驱动 src 采样，返回 src 同尺寸新图（两张图都必须是 RGB 模式）。opts: `mode`（`'linear'` 默认、`'vector'`、`'angle'`、`'gradient'`、`'radial'`、`'zoom'`，或 `'0'`..`'5'`）、`strength`（像素默认 16，作为 strengthX/strengthY 缺省）、`strengthX`/`strengthY`（绝对值 ≤ 1e6；angle/radial/zoom 只用 strengthX；Linear/Vector/Gradient 用 strengthY）、`mid`（默认 0.5）、`angleOffset`（单位**度**，默认 0）、`centerX`/`centerY`（默认 0.5）、`wrap`（默认 true）、`nearest`（默认 true；false 为双线性采样）。"],
  driver: ["type: string, opts?: table, frame: integer, totalFrames: integer", "number", "参数驱动曲线（严格以 totalFrames 为周期）。type = `'sine'` 或 `'wiggle'`；opts 可省略/表：`base`（默认 0）、`amplitude`（默认 1）、`cycles`（默认 1）、`phase`（默认 0）、`seed`（wiggle 用，默认 1）；frame 0-based，totalFrames ≥ 1。"],
  errdiffuse: ["src: Image, palette: table, opts?: table", "Image", "误差扩散抖动到精确调色板（RGB Image 返回同尺寸新图）。palette：整数数组（1..1024 条），每项是 Aseprite 打包 RGBA 像素值，低字节为 R（即 `app.pixelColor.rgba(r,g,b,a)` / `palette:getColor(i)`，十六进制写作 `0xAABBGGRR`），范围 0..4294967295。opts: `kernel`（`'fs'` 默认 Floyd–Steinberg、`'jjn'`、`'atkinson'`、`'stucki'`（/42 保真误差、比 JJN 更锐）、`'burkes'`（/32 两行核）、`'sierra'`（/32 三行核））、`serpentine`（默认 true）、`noserpentine`（旧参数，true 关闭蛇形扫描，与 serpentine 取 AND）。Alpha 通道也参与扩散并与调色板 alpha 匹配。若需要 OkLab 感知最近色或 Bayer 调色板抖动，改用 `fxd.map_palette`。"],
  listOps: ["", "table", "返回 fxd 已注册的全部**操作**名数组（从注册表派生，单一真源）：图像/生成类操作。不含内省函数（listOps/listNamespaces/commands/commandEnabled）与命名空间（见 listNamespaces）。"],
  noise: ["opts: table", "Image", "Perlin/fbm 噪声整图生成（返回新 RGB `Image`；`gen_noise` 工具再写回 `cel.image`）。opts: `width`/`height`（1..8192 默认 64，height 缺省 = width）、`periodX`/`periodY`（**横跨画布宽/高的 Perlin 晶格周期个数**，1..4096，默认 8 或取 `scale`，整数周期可无缝回绕，**不是像素波长**！）、`octaves`（1..12 默认 1）、`gain`（默认 0.5）、`blendMode`（**fbm octave 之间**的合并方式：`add` 默认归一化加权、`max`、`min`、`mul`，不是与原图层混合！）、`colorA`（低值颜色默认黑）、`colorB`（高值颜色默认白）——两者接受 `'#rgb'`/`'#rrggbb'`/`'#rrggbbaa'` 或 `{r,g,b,a}`/`{red,green,blue,alpha}` 表；`levelInMin`/`levelInMax`（默认 0/1）与 `levelOutMin`/`levelOutMax`（默认 0/1）色阶重映射；`seed`（0..4294967295）。"],
  pixelate: ["src: Image, opts?: table", "Image", "空间像素化降采样（RGB Image → 新 gw×gh Image；输出尺寸就是 gw×gh，不会放大回原尺寸）。opts: `gw`/`gh`（1..8192 默认 32）、`algo`（`'box'` 默认，alpha 加权平均且透明像素不参与、`'nearest'`、`'kcentroid'`（4 象限支持度加权）、`'mode'`（块内 OkLab 2-means 投票 + 胜出簇 medoid 吸附，**输出色严格是块内真实像素色**，主导色压过混色灰泥）、`'median'`（块内非透明像素 Rec.709 亮度中位像素，**也是块内真实像素色**，抗单个极亮/极暗离群点））。"],
  despeckle: ["src: Image, opts?: table", "Image", "连通域去孤岛/碎点清理（K11 / G1，RGB Image → 同尺寸新 RGBA Image，不修改输入图）。把**完全相同 RGBA** 的非透明像素聚成连通分量（`connectivity` = `4` 默认或 `8`，亦可用 `connectivity8` 布尔），面积严格 `< minArea`（1..4096 默认 2；`minArea=1` 原样返回）的分量作为候选：① 开启 `keepSharpCorners`（默认 true）时，45° 细斜线（含端点）与尖角凸点会被保护不被削平；② 其余候选替换为**周围 8 邻域外圈出现次数最多的已有颜色**（平票按与自身 OkLab 距离更近者取胜，仍平则按 RGBA 字典序），**所有替换统一基于原始快照计算，无顺序级联**；③ 完全被透明包围的孤立点（外圈无任何不透明邻居）在 `eraseOrphans=true`（默认）下擦为全透明，传 false 则保留。严格保证：**输出颜色集合 ⊆ 输入颜色集合**，且不透明输入永远不会产生透明像素，输入中的透明像素位置永不改动。常用于 `quantize`/`map_palette` 之后清理抖动碎点、照片转像素清理毛边、拼豆图纸去杂豆。"],
  rotsprite: ["src: Image, angleDeg: number, opts?: table", "Image", "任意角像素旋转 RotSprite（G4，纯 `fx_op` 自包含内核，不改 doc-lib）：3 趟 Scale2x 像素艺术放大至 8× 后按逆旋转映射做最近子像素单像素直选缩回，**全程只挑选输入像素、绝不混合颜色**（非透明输出像素 100% 是输入中完全相等的 RGBA 颜色，无抗锯齿灰边/中间色；旋转出源边界外填 `{0,0,0,0}` 透明）。`angleDeg` 为屏幕顺时针角度（与 MCP `rotate_layer` 方向约定一致，负值逆时针），有限且在 ±1e7 内。`opts.expand`（默认 false 保持 `w×h` 画布，true 输出旋转矩形外接包围盒尺寸；0°/360° 恒等逐像素等于输入，90°/180°/270° 在 expand=true 下为精确整数置换且 90° 与 `rotate_layer` 完全一致）。保留 1px 线条与像素簇远优于双线性/普通最近邻旋转。若要清理旋转后的孤立碎点可链式调用 `fxd.despeckle`。"],
  rotate_shear: ["src: Image, angleDeg: number, opts?: table", "Image", "Paeth 三剪切任意角像素旋转 `Sx(tan(θ/2)) · Sy(-sinθ) · Sx(tan(θ/2))`（G4，纯 `fx_op`）：用**整数行列位移平移**实现三趟剪切（tan 用 θ/2 弧度；90° 整数倍自动走精确整数置换避免 tan 发散）。纯整数平移保证**输出非透明颜色集合 ⊆ 输入颜色集合**，不混色。小角度（±12° 内）角色倾身、微倾道具边缘极干净；大角度精度不如 `fxd.rotsprite`。`angleDeg` 屏幕顺时针（正负 1e7 内有限数），`opts.expand` 默认 false，true 为外接包围盒尺寸（90° 整数倍精确交换宽高）。"],
  rotate_nearest: ["src: Image, angleDeg: number, opts?: table", "Image", "纯最近邻逆映射任意角像素旋转（G4，纯 `fx_op`）：输出像素中心逆旋转到源图后取 `floor` 源像素，**只挑选源像素不混色**，出界填 `{0,0,0,0}` 透明。无 Scale2x 平滑，锯齿感最原始锐利，适合需要严格最近邻采样的场景或对照测试。`angleDeg` 屏幕顺时针，`opts.expand` 默认 false，true 输出外接包围盒尺寸；0° 精确恒等，expand=true 下 90°/180°/270° 为精确整数置换。"],
  quantize: ["src: Image, opts?: table", "Image", "颜色量化与有序 Bayer 抖动（RGB Image 返回同尺寸新图）。opts: `space`（`'rgb'` 默认、`'hsv'`、`'yiq'`、`'oklab'`）、`levels`（每通道色阶数 2..256 默认 16）、`levelsR`/`levelsG`/`levelsB`（0 用 levels，否则 2..256）、`alphaStep`（0 保留 alpha，否则 2..256；1 非法）、`bayerSize`（2、4 或 8，默认 4）、`contrast`（0..1 默认 0=全 Bayer，1=无抖动）、`invert`（默认 false）、`ditherMap`（可选自定义阈值矩阵：`{ w, h, values = {0..1 共 w*h 个} }` 或 RGB `Image`（取亮度作阈值），按 w×h 精确周期平铺，覆盖 `bayerSize`）。不传 `ditherMap` 时与旧版 Bayer 输出逐字节一致。"],
  autotile_godot: ["rules: table, opts?: table", "table", "把 autotile 规则导出为 **Godot 4 TileSet `.tres` 文本 + terrain peering bits**（2027-01-01）。3×3 规则 pattern 直接映射 peering bit：0 通配=不写（无约束）、-1=空白空格、n>0=地形 n-1（terrain set 0；中心地形 = matchValue-1；outValue n → 图集索引 n-1，按 `columns` 排）。opts：`texture`（默认 `\"res://tiles.png\"`；**原样写入 `.tres` 的 ExtResource path，必须自带完整 `res://` 前缀**如 `\"res://art/tiles.png\"`——传 `\"art/tiles.png\"` 会被 Godot 按相对 `.tres` 所在目录解析成 `res://art/art/tiles.png` 导致 Parse Error）、`tileW`/`tileH`（16）、`columns`（8，≥1）、`margin`/`separation`（0，≥0）、`terrainNames`（数组，索引 0=值 1）；物理与自定义数据：`collision`（默认 false，每个瓦片写满格四边形碰撞多边形到 `physics_layer_0`）、`oneWay`（默认 false）、`oneWayMargin`（默认 1）、`collisionLayer`/`collisionMask`（默认 1）、`customData`（`{ name, type, values = { [outValue] = 字面量 }, default }` 数组，type 为 `int`/`bool`/`float`/`string`/`color`/`vector2i`）。返回 `{ tres = 完整 .tres 文本, warnings = {字符串...}, tiles = { { outValue, x, y, terrain, bits = { top_side/top_right_corner/right_side/bottom_right_corner/bottom_side/bottom_left_corner/left_side/top_left_corner } } } }`（bits 只含写入位，通配为 nil）。规则限制：非 3×3 跳过并警告；chance<1、checker、modX/modY 无法用 Godot 静态地形位表达，仍导出静态位并各出一条警告；同一 outValue 两条规则位型不同时首条生效并警告，完全相同的重复静默去重；输出按 outValue 升序。"],
  autotile_ldtk: ["rules: table, opts?: table", "table", "把 autotile 规则导出为 **LDtk 1.5.3 `AutoRuleDef` JSON 数组**（以及可选的完整 `.ldtk` 工程骨架，已通过官方 JSON_SCHEMA 校验，2027-01-01）。pattern 映射：0 通配/忽略 → LDtk `0`、-1 要求空 → `-1000001`（`-AUTO_LAYER_ANYTHING`，常量值 1000001）、n>0 → `n`；`outValue` → `tileRectsIds`（行主序图集索引 `outValue-1`，按 columns 排）；`project=true` 时预计算 `autoLayerTiles[].d = [ruleUid, coordId]`（LDtk 1.5.3 据此建 `autoTilesCache`，缺失会在 Ctrl+S 时清空自动瓦片）；`chance`/`checker`/`modX`/`modY`/`modOffsetX`/`modOffsetY` 一一对应 `chance`/`checker`/`xModulo`/`yModulo`/`xOffset`/`yOffset`。opts：`groupName`(\"Rules\")、`groupUid`/`firstRuleUid`(1)、`project`(false，true 时返回 `project` 字段)、`identifier`/`levelIdentifier`/`layerIdentifier`/`tilesetIdentifier`/`tilesetRelPath`、`gridSize`(16)、`tilesetUid`/`layerUid`/`levelUid`、`columns`/`rows`(8)、`levelW`/`levelH`(16)、`intGrid`(行主序数组)、`intGridNames`。返回 `{ rules = JSON 数组字符串, count = 规则数, warnings = {...}, project = 完整 .ldtk JSON（仅 project=true） }`。同一规则组按 uid 升序输出；冲突首条生效并警告；非 3×3/chance<1/checker/mod 警告但仍静态导出。"],
  godot_sprites: ["opts: table", "table", "Godot 4 `SpriteFrames` `.tres` 文本生成（C++ kernel 版，与 TS `buildGodotTres` 输出字节一致；2027-01-01）。opts：`sheet`（默认 `\"sheet.png\"`；**传不含 `res://` 前缀、相对项目根的路径**如 `\"art/slime_sheet.png\"`，C++ 会自动拼 `\"res://\" + sheet`——传 `\"res://art/...\"` 会生成 `res://res://...` 双前缀，与 `autotile_godot.texture` 约定相反，真机已踩坑确认）、`rects = { { x=, y=, w=, h= }, ... }`、`anims = { { name=, frames={1-based 索引...}, durations={毫秒...}, loop=true }, ... }`（durations 省略时每帧 100ms，loop 默认 true；`frames` 为 1-based rect 序号，Lua 绑定层自动 -1 转 0-based）。每个被引用到的不同 rect 生成一个 `AtlasTexture_<rectIndex>` 子资源（按 rect 索引升序）；动画 fps = 1000 / min(durationMs)，每帧 duration 倍率 = durationMs / min(durationMs)；`load_steps` = 不同 rect 数 + 2。返回 `{ tres = \"...\" }`；输入非法时抛错。"],
  gradient_map: ["src: Image, stops: table, opts?: table", "Image", "亮度→色带映射（RGB Image 返回同尺寸新图）。六家竞品（Aseprite 核心/Resprite/Pro Motion/LibreSprite）均无原生 gradient map，本算子为差异化补充（见 competitor-research.md §2026H2）。stops：`{ pos = 0..1, color = 打包 RGBA 整数 }` 数组（1..1024 条，color 低字节 R 同 errdiffuse 约定，即 `app.pixelColor.rgba(r,g,b,a)`），内部按 pos 稳定排序（相等 pos = 硬边界，按声明序），空数组 = 原图恒等返回。opts: `space`（亮度来源：`'luma'` 默认 Rec.709、`'oklab'` OkLab L、`'value'` max(r,g,b)）、`interp`（段间插值：`'oklab'` 默认、`'rgb'`）、`alphaMode`（`'keep'` 默认保留源 alpha、`'opaque'` 用 ramp 的 alpha（段内线性插值）、`'multiply'` 源 alpha × ramp alpha）、`gamma`（输入曲线指数 0.01..100 默认 1，>1 变暗 <1 变亮）、`dither`（true 关闭插值，每像素按有序 Bayer 在相邻两色标间硬切——经典像素画 gradient map 抖动，输出只含色标色，默认 false）、`bayerSize`（2/4/8 默认 4，仅 dither 时生效）、`ditherMap`（可选自定义阈值矩阵：`{ w, h, values }` 或 RGB `Image`，周期平铺替代 Bayer）。低于首/高于尾 stop 钳制到端点色。确定性：同输入同输出。"],
  map_palette: ["src: Image, palette: table, opts?: table", "Image", "把 RGB Image 精确吸附到给定调色板（输出 RGB 颜色 100% 属于 palette，alpha 保持源像素），支持感知 OkLab 匹配与四种模式。palette：颜色数组（1..1024 条），每项可以是打包 RGBA 整数（`app.pixelColor.rgba(r,g,b,a)` 约定，低字节 R）、`{r,g,b,a}` 表或 `Color` userdata。opts：`mode`（`'nearest'` 默认直接最近色、`'bayer'` 有序阈值扰动后匹配最近色、`'diffuse'` 误差扩散、`'riemersma'` Hilbert 曲线遍历平衡抖动——沿最小 2ⁿ 覆盖正方形 Hilbert 曲线走，非图像区域直接跳过不进误差环，q 槽几何衰减环权重严格按总和归一化，细线保结构且无色偏）、`space`（`'oklab'` 默认、`'rgb'`、`'ciede2000'`：CIELAB CIEDE2000 色差两段式匹配，先用 OkLab 距离筛出 `ciedeShortlist` 个候选再算精确 ΔE00，平局取最小色板下标，忽略 `lweight`；256 色随机色板实测 m=16 与全量暴力一致率 >99.5%）、`ciedeShortlist`（仅 `space='ciede2000'` 用：候选数 1..1024 默认 16，≥ 有效色板大小时等价全量暴力精确匹配）、`kernel`（diffuse 用：`'fs'` 默认、`'jjn'`、`'atkinson'`、`'stucki'`、`'burkes'`、`'sierra'`）、`serpentine`（默认 true）、`bayerSize`（bayer 用 2/4/8 默认 4）、`amount`（bayer 扰动幅度 0..255 默认 64，0 时等价 nearest；配蓝噪声/自定义阈值矩阵做精确线性二值阈值抖动时建议设 `space='rgb', amount=255`）、`riemersmaQueue`（riemersma 用环槽数 1..64 默认 16）、`riemersmaDecay`（riemersma 用每增一岁权重乘子 0..1 默认 0.85）、`clampError`（diffuse 用：扩散前把每通道量化误差钳制到 ±clampError，单位 0..255 RGB，默认 0=不钳制，典型 32..64 可防暗部误差暴走与蠕虫纹）、`skipTransparent`（默认 true：alpha=0 源像素保持不变且不选 alpha=0 色板项）、`ditherMap`（bayer 用自定义阈值矩阵 `{ w, h, values }` 或 RGB Image，可直接传 `fxd.blue_noise_map()` 的返回值）、`lweight`（别名 `lightnessWeight`，OkLab 空间亮度 L² 项权重 0..8 默认 1.0；小色板推荐 0.15..0.35，防止亮饱和色因 dL 平方项压过色相而被吸到灰/白色）。"],
  blue_noise_map: ["opts?: table", "table", "Ulichney void-and-cluster 蓝噪声阈值矩阵生成器（C++ 纯内核，周期 toroidal 能量场，σ=1.5 高斯核 ±4σ 截断，固定 seed 完全确定）。opts：`w`（别名 `width`，1..256 默认 64）、`h`（别名 `height`，1..256 默认 = w）、`seed`（整数默认 12345）。返回 `{ w, h, values, ranks }`：`ranks` 是 1-based 整数数组，严格构成 `0..w*h-1` 的排列；`values` 是对应阈值 `(rank+0.5)/(w*h)`（∈(0,1)，1-based 行主序），整个返回表可直接作为 `fxd.map_palette(img, pal, { mode='bayer', ditherMap = bn, amount = 255, space = 'rgb' })` 或 `quantize`/`gradient_map` 的 `ditherMap` 使用（也可喂给溶解遮罩等程序化阈值场）。注意单位与均值契约：`map_palette` 的 bayer 模式是在 RGB 上加 `(thr-0.5)*amount` 线性偏移再最近色匹配，要复现精确的线性亮度阈值面积占比（如黑白 50% 灰全图均值 ≈ 128）须配 `space='rgb', amount=255`；若用默认 `space='oklab'`，阈值以调色板 OkLab L 中点为界（黑白 L=0.5 对应线性灰约 103），是感知亮度阈值效果而非线性 50% 面积。"],
  extract_palette: ["src: Image, maxColors: integer, opts?: table", "table", "确定性调色板提取（G5b，C++ 纯内核，不修改输入 RGB Image）。先把源像素聚合为按 packed RGBA 规范排序的带权重唯一色集合，再做初切与可选 K-means 精修。opts：`method`（`'varbox'` 默认：贪心选择精确三维簇心 SSD 减量（方差缩减收益）最大的盒子与最佳切点，只在真实坐标边界下刀——深暗纹理背景中 1% 面积的亮红强调色在 `maxColors=4` 下可被单独分出，即使 `kmeans=0` 不精修也不丢，而朴素像素频次中位切分 `'median'` 基线在同一用例会丢失该强调色；`'median'` 也是标准对照基线）、`space`（`'oklab'` 默认或 `'rgb'` 聚类距离空间）、`snapToSource`（默认 true：代表色取最接近簇重心的真实源像素色（centroid-nearest medoid），若撞车则顺延该簇次近未占用源色，保证每色都是源图真实像素；false 用簇重心四舍五入色）、`skipTransparent`（默认 true：忽略 alpha=0 像素）、`kmeans`（精修迭代数 0..32 默认 6，0 为纯初切）、`packed`（默认 false；true 时 `colors` 元素为打包 RGBA 整数）。返回 `{ colors = {...}, counts = {...} }`：`colors` 两两不重复、按覆盖像素频次降序排列，数量为 1..`maxColors`（若无有效像素则两个数组皆空）；`counts` 是把全部参与统计的像素重分配给最近返回色后的覆盖数，总和恒等于参与统计的像素总数。注意：K-means 迭代（默认 6 次）有时也能从 `'median'` 初切结果里救回小簇，做算法对比演示时设 `kmeans = 0` 可对比纯初切能力。"],
  kuwahara: ["src: Image, opts?: table", "Image", "保边象限预平滑 Kuwahara（G7 阶段②独立算子，C++ 积分图 SAT 加速 O(w·h) 与半径无关，RGB Image → 同尺寸新 Image，不修改输入）。在每个像素处取四个重叠的 `(r+1)×(r+1)` 象限（左上/右上/左下/右下，共享中心像素，越界坐标钳制复制边界），计算三通道 R,G,B 方差的均值作为象限方差。`opts.radius`（0..32 默认 4，0 原样恒等返回，最大钳到 32）；`opts.mode`（`'classic'` 默认：直接选方差最小的象限均值，硬边界两侧绝不互相污染、不产生高斯灰带；`'generalized'`：广义 Kuwahara 加权均值，权重 `w = 1/(1+var255^q)`，`var255` 为 0..255 平方单位的三通道平均方差）；`opts.sharpness`（0.05..4 默认 1.0，即广义公式指数 `q`，越大越接近 classic 硬切）。输出 alpha 严格等于源像素 alpha。照片转像素推荐在缩小前先跑 `fxd.kuwahara`，半径甜区 `r ≈ 原图短边/(gw×3)` 常取 3–8（r>12 会抹平五官细节）。"],
  clahe: ["src: Image, opts?: table", "Image", "CIELAB L* 通道对比度受限自适应直方图均衡 CLAHE（G7 阶段①独立算子，RGB Image → 同尺寸新 Image，不修改输入）。先把像素转 CIELAB（D65），只对 L*（0..100）做处理并保留 a*、b*，因此不会改变色相 hue 与色度方向（色域外经 sRGB gamut 截断到最近字节色）。先施加全局对比度增益 `L_g = clamp01(((L-meanL)*(1+contrast)+meanL)/100)*100`；`clipLimit > 0` 时再按 `tiles` 网格计算各 tile 256-bin L* 直方图，超过 `max(1, clipLimit*N/256)` 的柱削峰均摊后求累积分布 CDF（扣除首非空 bin 前的质量 cdfMin 做端点归一化），最后按像素位置对相邻 4 个 tile 中心的双线性插值映射值（消除 tile 网格接缝块效应）。**窄色域/平坦保护**：非空 bin 跨度 `bMax-bMin <= 1` 的平坦 tile 用恒等映射（返回实际 `L_g`），防止纯色块被直方图均衡拉到中间灰。`opts.clipLimit`（0..10 默认 1.8，0 = 关闭局部均衡只做全局对比度，甜区 1.5–2.0）；`opts.tiles`（1..64 默认 8，每轴 tile 数，内部钳到不超过宽高像素数）；`opts.contrast`（-0.9..2 默认 0.10，全局 L* 对比度增益偏移）。"],
  pixelize_photo: ["src: Image, opts?: table", "table", "照片/渲染图转像素确定性管线（G7，C++ 纯线性黄金 8 阶段算子链（另含可选 Selout 后抛光），非节点 DAG，不修改输入 RGB Image；给定固定输入与参数 100% 幂等可复现）。黄金顺序（§12.1）：① `adjust`（全局 L* 对比度 + CIELAB L* CLAHE，`clipLimit` 在链内强制钳到 0..2）→ ② `kuwahara`（保边预平滑，`kuwaharaRadius=0` 自动取 `clamp(round(minDim/(min(gw,gh)*3)),2,8)`）→ ③ `saturation`（OKLCh C 乘 `1+satBoost` 后用 `gamutMapOklch` 二分降 C 保 L,h 色域映射）→ ④ `edge_mask`（DoG 在源图分辨率算梯度轮廓强度并按 p98 归一化到 0..1，再对同一 crop 窗口做 max-pooling 到目标网格，细线不被均值稀释）→ ⑤ `pixelate`（主导色众数等模式降到 gw×gh）→ ⑥ `quantize`（色板吸附 + 抖动）→ ⑦ `despeckle`（`eraseOrphans` 在链内强制 false 不擦透明洞；默认做多趟不动点迭代 `despecklePasses`=2（1..8），未收敛前最多跑满趟数）→ ⑧ `selout`（DoG 掩码 + 暗侧规则：只压暗至少一个 4 邻域 L 高出 `seloutMinContrast` 的暗侧像素，吸附到色板内亮度低一档且 OkLab ΔE ≤ `seloutMaxDeltaE` 的同色方向色，绝不写纯黑或色板外颜色；并带防孤点守卫：凡 Selout 改动像素落在面积 ≤2 精确色连通块内的一律还原原色，保证 Selout 改动自身不制造碎点）。⑧ 之后默认追加 `despecklePolish=true` 抛光（最多 2 趟 despeckle），清除 Selout 长链「切桥」造成的未改动像素孤立岛，触发时 `stages` 追加 `'despeckle_polish'`；置 `despecklePolish=false` 恢复严格 8 项 `stages`。几何红线：`fit='crop'`（默认）在原图宽高比 ≠ gw/gh 时先中心裁剪匹配目标比例，绝不非等比拉伸像素格；`fit='stretch'` 才整图缩放。色板锁死 `palette`（可选颜色数组，打包整数/`{r,g,b,a}` 表/Color 均可，最多 1024）或省略时从像素化后网格用 `extractMethod`（`'varbox'` 默认）自动提取 `maxColors`（1..256 默认 16）色并吸附源色，**非透明输出颜色严格 ⊆ P**。扁平 `opts`（括号内为管线专用默认值，与独立算子默认值无关；独立 `map_palette` 默认 `lweight=1.0` 保持不动）：`gw`/`width`（默认 64）、`gh`/`height`（默认 64）、`fit`（`'crop'`/`'stretch'`）、`adjust`（true）、`contrast`（0.05，六类基准调优）、`clipLimit`（0，默认关闭局部 CLAHE 防肤色/高光斑驳；传 1.5–1.6 开启局部 CDF 均衡）、`adjustTiles`（8）、`kuwahara`（true）、`kuwaharaRadius`（别名 `radius`，默认 4，传 0 自动按目标网格推算）、`kuwaharaMode`（`'classic'`/`'generalized'`）、`kuwaharaSharpness`（1.0）、`saturation`（true）、`satBoost`（0.15）、`edge`（true）、`dogSigma`（1.2）、`dogRatio`（1.6）、`dogThreshold`（0.50，Selout 最小 DoG 强度，避开肤色与瞳孔内部）、`pixelMode`（`'mode'`/`'kcentroid'`/`'median'`/`'box'`/`'nearest'`，管线默认 `'kcentroid'` 保色阶过渡与瞳孔细节；独立 `pixelate` 默认 `'box'` 不动）、`palette`（省略或空表自动提取）、`maxColors`（16）、`extractMethod`（`'varbox'`）、`quantize`（别名 `map`，true）、`space`（`'oklab'`/`'rgb'`/`'ciede2000'`）、`dither`（`'nearest'`/`'bayer'`/`'diffuse'`/`'riemersma'`）、`amount`（64）、`bayerSize`（4）、`lweight`（**管线默认 1.2**（平方距离中的 L² 权重系数），防跨色阶错吸到深色块；独立 `map_palette` 默认 1.0 不动）、`despeckle`（true）、`minArea`（3，清理面积 1–2 的连通块）、`connectivity8`（false）、`keepSharpCorners`（true）、`despecklePasses`（2，1..8）、`despecklePolish`（true）、`selout`（true）、`seloutStepL`（0.06）、`seloutMinContrast`（0.08）、`seloutMaxDeltaE`（0.24）。返回 table：`image`（gw×gh 新 RGB Image，用 `cel.image = result.image` 写回）、`palette`（实际生效的不透明色板数组，每项 `{r,g,b,a}`）、`width`/`height`、`cropX`/`cropY`/`cropW`/`cropH`、`radiusUsed`（实际 Kuwahara 半径）、`stages`（实际执行的阶段名字符串数组，按序）、`speckBefore`/`speckAfter`/`finalSpeck4`/`finalSpeck8`（各为 `{ components, speckComponents, speckPixels, opaquePixels }` 碎点统计表，`speckComponents` 面积 ≤2）。导出预览时自行对 `image` 做整数倍 `putPixel` NEAREST 放大即可，零插值。"],
  ramp: ["baseColor: table|Color, steps: integer, opts?: table", "table", "Hue-shifting 色板色带生成（K9）：在 OkLab 空间由 baseColor 生成从暗到亮共 steps 个颜色（steps 2..256）。亮度 L 从 `minL`（默认 0.14）严格单调递增到 `maxL`（默认 0.96，要求 0 ≤ minL < maxL ≤ 1，曲线指数 `gamma` 0.05..20 默认 1）；暗部色相沿最短弧向 `shadowHue`（默认 265° 蓝紫）牵引最多 `shadowShift` 度（默认 28°），亮部向 `highlightHue`（默认 50° 暖黄橙）牵引最多 `highlightShift` 度（默认 16°），暗部按 `shadowChromaLoss`（0..1 默认 0.3）降饱和，亮部轻微降饱和防荧光过曝。返回 1-based 颜色数组（默认每项 `{r,g,b,a}`；`opts.packed = true` 时返回打包 RGBA 整数）。可直接循环 `pal:setColor(i, Color(c.r, c.g, c.b, c.a))` 写入调色板。可选 `opts.gamutMap`（默认 false）：设 true 时每个色点经 `fxd.color.gamutMapOklch` 在固定 L 和色相下二分降彩度映射进 sRGB 色域，避免高饱和端逐通道截断导致的亮度平台与色相偏移，使输出 L 在鲜艳色基底下也保持单调。"],
  height_to_normal: ["src: Image, opts?: table", "Image", "高度图→切线空间法线贴图（K5，C++ 中心差分）。src 为 RGB Image（高度取 Rec.709 亮度 0..1），返回同尺寸不透明 RGBA `Image`：平坦高度严格等于 `(128,128,255,255)`。默认 OpenGL 法线约定（绿通道 +Y 向上；屏幕上方更陡时 g > 128），`opts.flipY = true` 切 DirectX 约定。opts：`strength`（梯度强度 0..256 默认 4）、`wrap`（默认 false；true 时边界跨缝采样无缝）、`flipY`。"],
  height_shadow: ["src: Image, opts?: table", "Image", "高度图沿光源方向 ray-march 投射阴影遮罩（K5，C++）。返回同尺寸不透明灰度 `Image`（255=全亮，0=全阴影）。`opts.angle`（别名 `angleDeg`）为屏幕空间**指向光源**的方向角（默认 135°；0=右、90=下），`opts.elevation`（别名 `elevationDeg`）光源仰角 0..90 默认 35°（≥89.9° 垂直顶光无阴影），`opts.heightScale`（别名 `scale`）为高度图全白（h=1）相对全黑（h=0）的世界高度（像素单位，默认 16，范围 (0..10000]——高度采样为 Rec.709 亮度 0..1，内部统一换算到像素高度后与 `tan(elevation)*t` 比较），`opts.softness` 半影宽度（占 `heightScale` 的比例，0..2 默认 0，0=硬阴影），`opts.wrap` 默认 false。平坦高度输出恒为全 255。可与 `fxd.height_to_normal` 配对用于 Blender 法线/材质通道。"],
  listNamespaces: ["", "table", "返回 fxd 的子命名空间名数组（当前为 `{ 'color', 'palette', 'macro', 'again' }`）。命名空间下再有函数，如 `fxd.color.deltaE`、`fxd.palette.sortPermutation`、`fxd.macro.history`、`fxd.again.last`。"],
  commands: ["", "table", "返回**全部已注册命令 id** 的字节数序数组（2027-01-02 实测 188 个，含滤镜/导出/变换/CommandPalette 等 `app.command` 可调用的一切）。`app.command` 的 `__index` 是函数，脚本无法枚举——本函数是唯一的发现途径。全部 id 均可经 `app.command[id]{params}` 调用。"],
  commandEnabled: ["id: string", "boolean|nil", "查询命令当前是否可用（菜单灰置等价物）：返回 `boolean`；id 不存在或无 GUI 上下文返回 `nil`（区别于 false：`nil`=不存在，`false`=存在但禁用）。id 为数字时按 `luaL_checkstring` 语义转字符串（'5' 不存在 → nil）。"],
  palette: ["", "table", "**命名空间**（不是可调用函数）：调色板排序与像素重映射内核，供 sort_palette / remap_colors 类编排使用。\n" +
    "- `sortPermutation(colors, by[, reverse]) -> perm`：colors 为 Color/`{r,g,b,a}` 数组；by = `'lightness'`（HSL (max+min)/2）、`'hue'`（HSV 圈数）、`'saturation'`（HSL (mx-mn)/(2-|2L-1|)）、`'luminance'`（Rec.709）、`'rgb'`（r·65536+g·256+b）。返回 `perm[new(1-based)] = old(1-based)`；平局保持原调色板顺序（reverse 只翻转键序，不翻转平局）。\n" +
    "- `remapIndexed(img, perm) -> changed`：img 必须是 INDEXED `Image`；按 perm 建字节 LUT 逐行重映射（像素值 = 调色板索引），返回发生变化的像素数。perm 长度 1..256。\n" +
    "- `remapRgb(img, fromColors, toColors) -> changed`：img 必须是 RGB `Image`；逐像素精确 RGBA 匹配（含 alpha），首条命中的映射生效，未命中不动；from/to 长度必须相等。\n" +
    "- `mergePalettes(palettes, opts?) -> merged, remaps`（K3）：多色板合并去重。`palettes` 是色板数组（1..256 张，每张为 Color/`{r,g,b,a}`/打包整数数组）；`opts = { maxColors = 32 (1..256), space = 'oklab'|'rgb' (默认 oklab), packed = false }`。唯一色数 ≤ maxColors 时精确去重保留首见序；超出时按加权中位切分（权重=出现频次）合并，代表色取盒内 medoid（保证 merged 中每个颜色都是输入中真实存在的颜色，不发明浑浊新色）。返回 `merged`（1-based 颜色数组，默认 `{r,g,b,a}`，`packed=true` 时整数）和 `remaps`（`remaps[p][oldIdx] = newIdx`，**全部 1-based**：oldIdx 对应 `palettes[p]`、newIdx 对应 `merged`；要用于 `remapIndexed` 需自行转 0-based 逆映射）。"],
  color: ["", "table", "**命名空间**（不是可调用函数）：`fxd.color.*` 暴露内核色彩空间数学，与 `fxd.quantize` 内部使用的实现同源（OkLab 白点 L=1.000000、往返误差 ≤ 2/255；HSV 往返 ≤ 1/255）。颜色参数接受 Aseprite `Color` userdata **或** `{r,g,b,a}` 表（0..255；a 缺省 255）。子函数：`toOklab(c) -> {L,a,b}`；`fromOklab(L,a,b[,alpha]) -> {r,g,b,a}`；`toHsv(c) -> {h,s,v}`（h 为圈数 [0,1)）；`fromHsv(h,s,v[,alpha])`；`deltaE(c1,c2) -> number`（CIE76 over OkLab，红-绿 ≈ 0.520、红-暗红 ≈ 0.273）；`deltaE2000(c1,c2) -> number`（CIELAB CIEDE2000 色差，kL=kC=kH=1，通过 Sharma 34 对标准数据验证误差 <1e-4）；`gamutMapOklch(L, C, hDeg[, alpha]) -> {r,g,b,a}`（L 钳到 0..1、C 取 0..2、色相角单位为度，固定 L 与色相二分最大合法彩度以落入 sRGB 色域，不产生色偏）；`luminance(c) -> 0..1`（Rec.709）；`nearest(palette, c[,space[,skip]]) -> 1-based index|nil`（space `'oklab'` 默认/`'rgb'`/`'yiq'`/`'ciede2000'`，skip 为 1-based 排除索引，平局取最小索引）。"],
  macro: ["", "table", "**命名空间**（不是可调用函数）：命令级宏录制器（Adobe Actions 等价物，2027-01-01；见 `aseprite-docs/ecosystem-integration.md` §五）。录制的是成功执行的 `app.command.*` 命令及**生效参数**，序列化的目标语言就是 Lua，可直接进 Scripts 菜单 / `-b --script` 批处理 / MCP `run_lua`。子函数：\n" +
    "- `start()`：清空上次步骤并开始录制（同时在脚本头记录当前精灵尺寸/颜色模式/图层/帧/选区的上下文注释）；`stop()`：停止录制（保留步骤）；`clear()`：清空步骤（**不动 history 日志**）；\n" +
    "- `isRecording() -> boolean`；`stepCount() -> integer`；\n" +
    "- `history([n]) -> {\"app.command.X{...}\", ...}`：**常驻命令日志**（Blender Info 等价物），不按录制键也在记录最近 64 条成功命令，oldest→newest；可选 n 只取最后 n 条。复制其中一行即可当宏用；\n" +
    "- `fromHistory(n) -> integer`：把 history 的最后 n 条复制进步骤表——没按录制键做的工作事后也能存成宏，返回追加数；\n" +
    "- `generateLua([opts]) -> string`：生成带时间戳/上下文注释、`-- step N: id` 编号的可运行 Lua 脚本；`opts = { transaction = true }` 时整体包进 `app.transaction(function() ... end)`（整个回放=一个 undo 步，仅限单文档步骤序列）；GUI 对话框命令未捕获到参数时降级为带显式注释的 `ui = true` 交互步骤，回放时重开原对话框；\n" +
    "- **回放状态归一化**（默认开启，`opts.restore = false` 关闭）：`start()` 抓取前景色/活动图层/活动帧/选区快照，`generateLua` 在步骤前发出可执行恢复代码（`app.fgColor = Color{...}`、按索引恢复图层帧、`Selection(Rectangle{...})` 或 `Selection()` 清除杂散选区），全部包在 `if app.activeSprite then` 守卫里，回放从录制时的状态起步；\n" +
    "- **参数化**（`opts.parameterize = true`）：标量参数（bool/int/double，`ui` 除外）提到脚本顶部共享表 `local P = { ... }`（默认值 = 录制值），步骤里以 `P.<id>` 引用——改一个值重跑，所有引用该参数的步骤一起变；同 id 跨步骤共享一个条目；无标量参数时静默退化为普通脚本；legacy 命令（值是带引号字符串）与手工步骤不参与参数化；\n" +
    "- **对话框回写**：SpriteSize / CanvasSize / ColorQuantization / Paste Text / New Layer / Change Pixel Format 的 GUI 对话框确认后把实际值写回参数，录制得到精确步骤（自动补 `ui = false`）而非 `ui = true` 交互步骤；\n" +
    "- `save(filename[, opts]) -> boolean`：停止录制并写文件，I/O 失败返回 false；opts 同 generateLua；\n" +
    "- `saveToScripts(name[, opts]) -> string|nil`：停止录制并把宏写入**用户 Scripts 目录**（File > Scripts 菜单，命令 `SaveMacroAsScript` 同款路径），同名自动加 `-2`/`-3` 后缀不覆盖，返回写入路径或 nil；GUI 另有 File > Scripts > Save Recording as Script... 对话框，保存后自动刷新 Scripts 菜单；\n" +
    "- `recordManual(commandId[, paramsLua])`：手工追加一步（`paramsLua` 是不带花括号的表体，如 `'ui = false, place = \"inside\"'`）。\n" +
    "**范围边界**：只记录命令，不记录像素/笔刷轨迹、选区拖拽或直接 Lua `Image` 编辑；也不录制失败或被禁用的命令；`RepeatLastCommand`、`CommandPalette`、`Cancel`（Esc 瞬态手势）不进步骤也不进 history（避免污染重复目标）。事务回放仅对单文档步骤序列有效（含 `NewFile` 的宏不要包 transaction）。"],
  again: ["", "table", "**命名空间**（不是可调用函数）：T1「重复上一个命令 / 微调重跑」，复用 `fxd.macro` 的常驻结构化历史环（Word 重复上一个操作 + 可选覆盖参数）。因为 `repeat` 是 Lua 保留字，命名空间名为 `again`。原生命令对应 `Edit > Repeat Last Command`（`app.command.RepeatLastCommand{[overrides]}`，可绑 `Ctrl+Shift+Y`）。\n" +
    "- `last([overrides]) -> true | false, error`：以**当前**前景色/选区/图层/帧原地重放最后一条历史命令（**不做状态归一化**，这是微调用的意图）；覆盖表按参数 id 合并进原参数（如 `fxd.again.last{ width = 48 }`），其余参数保持录制值；新技术命令强制 `ui = false` 避免弹窗；\n" +
    "- `lastN(n[, overrides]) -> true | false, error`：依次重放最后 n 条；\n" +
    "- `info() -> commandId|nil`：最近一条历史命令 id，便于核对将重复什么；\n" +
    "- `clear()`：清空历史环；\n" +
    "**行为约定**：`ui = true` 的交互步骤显式返回 `false, \"... requires interactive dialog input\"`，不盲重放；每次重放产生独立 undo 步；重复动作本身不入历史环（避免连按自指递归）。"],
};

export const ENUM_NOTES = {
  Align: "对齐常量（位掩码：LEFT/CENTER/RIGHT/TOP/BOTTOM）。",
  AniDir: "动画方向常量：FORWARD=0, REVERSE=1, PING_PONG=2, PING_PONG_REVERSE=3。",
  BlendMode: "图层/画布混合模式（NORMAL=3 为普通 Alpha 合成，PLUS=12、SRC_OVER=3、DST_OVER=4 等）。",
  BrushPattern: "笔刷图案对齐方式（ORIGIN=0, TARGET=1, NONE=2）。",
  BrushType: "笔刷类型（CIRCLE=0, SQUARE=1, LINE=2, IMAGE=3）。",
  ColorMode: "色彩模式（RGB=0, GRAY=1, GRAYSCALE=1（GRAY 的别名）, INDEXED=2, TILEMAP=4）。**没有 `ColorMode.RGBA`**！",
  FilterChannels: "卷积/通道滤波掩码（RED=1, GREEN=2, BLUE=4, ALPHA=8, RGB=7, RGBA=15 等位组合）。",
  FlipType: "翻转类型（HORIZONTAL=0, VERTICAL=1, DIAGONAL=2）。",
  FormatSupport: "文件格式支持特性位标志（RGB/RGBA/LAYER/FRAME 等位组合，PALETTE=8704 等预组合值）。",
  Ink: "墨迹混合类型（SIMPLE=0, ALPHA_COMPOSITING=1, COPY_COLOR=2, LOCK_ALPHA=3, SHADING=4）。",
  MouseButton: "鼠标按键（NONE=0, LEFT=1, RIGHT=2, MIDDLE=3, X1=4, X2=5）。",
  MouseCursor: "鼠标光标样式常量。",
  RangeType: "范围类型（EMPTY=0, CELS=1, FRAMES=2, LAYERS=4）。",
  SelectionMode: "选区模式（REPLACE=0, ADD=1, SUBTRACT=2, INTERSECT=3）。",
  SpriteSheetDataFormat: "精灵表数据格式（JSON_HASH=0, JSON_ARRAY=1）。",
  SpriteSheetType: "精灵表排布类型（ROWS=3, COLUMNS=4, HORIZONTAL=1, VERTICAL=2, PACKED=5）。",
  TilemapMode: "瓦片地图绘制模式（PIXELS=0, TILES=1）。",
  TilesetMode: "瓦片集管理模式（MANUAL=0, AUTO=1, STACK=2）。",
  WebSocketMessageType: "WebSocket 消息类型（TEXT=0, OPEN=1, CLOSE=2, ERROR=3, PING=4, PONG=5, FRAGMENT=6, BINARY=16）。",
};
