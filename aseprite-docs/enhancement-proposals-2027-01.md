# game-fx 能力增强方案：API / 引擎 / UI

日期：2027-01-01。基于对 fork 当前代码的**实测**(非推测)给出,每项标注证据、落点(`src/fork/` 优先)、规模与依赖。本文是方案池,不是承诺;排期以 fork-roadmap.md 阶段为准。

## 零、实测现状(方法:真机 Lua 探针 + 源码核对)

| 维度 | 现状 | 证据 |
|---|---|---|
| fork 自有引擎代码 | 2143 行,集中在 `src/fork/`(fx_op 纯内核 + fx_lua 绑定 + fxd 工具) | `wc -l src/fork/*` |
| 上游侵入面 | 19 个文件,均带 `// game-fx:` 标记 | `grep -rl "game-fx:" src/` |
| `app.command.*` 可达 | 探测 112 个 id:**64 可达 / 48 不可达**;`__index` 是函数,**不可枚举**——脚本无法得知有哪些命令 | 真机 `api-surface.lua` |
| 不可达的高价值命令 | `SelectAll`(以 selection API 替代)、`ToggleOnionSkin`、`SortPalette`、`FlattenLayersVisible`、`AutocropSelectedFrames`、工具切换(Pencil/Eraser/…) | 同上 |
| 笔刷引擎 | 五段流水线 Controller / PointShape / Intertwiner / Ink / TracePolicy,`src/app/tools/` 38 文件,**Lua 只能设置 type/size/angle/color/image 等属性,不能扩展任一段** | 源码目录 |
| 滤镜 | `src/filters/` 12 个 C++ 滤镜,全部**只能经 `app.command.X{params}` 调用,无返回值、无预览、不能组合** | 源码 + 真机 |
| 色彩 | fork 内核有 OKLab/HSV/YIQ 量化(`fx_op.cpp`),**未暴露为颜色工具 API**;调色板操作只有 setColor/resize | 源码 |
| 瓦片 | `tilesets/tiles` Lua API 存在(上游 v1.3+);autotile 仅经 `fxd.autotile` | 真机 |
| 对话框 | `Dialog` 62 个方法,可做面板但无 dock、无自定义绘制画布 | `dialog_class.cpp` |

**结论**:编辑器的 C++ 能力远大于脚本可达面。最大的杠杆不是再写新算法,而是**把已有能力以高质量 API 暴露出来**,并把 MCP 侧已验证的算法**下沉为原生**。

## 一、API 增强(最高杠杆,冲突面最小)

原则(roadmap §六.1):新能力以 Lua API 暴露,进 `src/fork/`,上游升级零冲突。

### A1 `fxd.commands()` — 可枚举的命令目录【小,1–2 天】

- 问题:`app.command` 的 `__index` 是函数,脚本/AI 无法枚举、无法知道参数名。MCP 目前靠硬编码白名单(`CONVOLUTION_MATRICES` 等)。
- 方案:`fxd.commands()` 返回 `{ {id="ConvolutionMatrix", params={"fromResource","multiplicative"...}}, ... }`。参数表来自 `gen::` 生成的 `command_ids.h` + 各 `params.h`——C++ 侧静态表,Lua 只读。
- 价值:MCP 可动态校验参数而非硬编码;`list_convolution_matrices` 类工具泛化。
- 风险:低。纯只读表。

### A2 `fxd.filter()` — 带返回值的同步滤镜【中,3–5 天】

- 问题:`app.command.X{}` 无返回值,无法得知作用范围、改了多少像素;滤镜不能在 Image 上离线跑。
- 方案:`fxd.filter(img, "convolution", {matrix=..., cx=..., cy=...}) -> newImage`。复用 `src/filters/` 已有滤镜的 `applyToImage` 路径,作用于**脱离文档的 Image**,不进 undo 栈(调用者自己 `cel.image = result` 得到单步撤销)。
- 价值:批处理/管线/MCP 的 `fx_*` 工具不再需要 `app.useTool` 绕路;与 BTA/图集导出天然组合。
- 依赖:A1 不必需但建议先做。

### A3 `fxd.color` — 颜色空间工具【小,2 天,算法已有】

- 现状:`fx_op.cpp` 内已有 sRGB↔OKLab、HSV、YIQ 的精确实现(上轮数值验证:白点 L=1.000000、往返误差 1.7e-6)。但只服务 `fxd.quantize`,脚本拿不到。
- 方案:`fxd.color.oklch{r,g,b}` / `.fromOklch{L,C,h}` / `.hsv{}` / `.yiq{}` / `.deltaE(c1,c2)` / `.nearest(palette, c, space)`。
- 价值:roadmap P1.1 "OKLCH 调色板工具下沉" 的地基;MCP `core/color.ts` 的 OKLCH 可退役为薄封装(消除双实现,roadmap §六.2)。

### A4 `fxd.brush` — 笔刷流水线扩展点【中–大,1–2 周;价值最高也最重】

- 现状:五段流水线 Controller/PointShape/Intertwiner/Ink/TracePolicy 全 C++,脚本不可扩展。
- 方案(分两步):
  1. **先暴露参数**:`fxd.brush.set{ dither = "bayer4"|"bayer8"|matrix, ditherThresholds = {...}, symmetry = {x=true, n=4, radial=false}, pixelPerfect = true }`。dither 已有 `render::DitheringMatrix`,对称已有 `symmetry.cpp`——只缺 Lua 门。
  2. **再开放 Ink 扩展**:`fxd.brush.ink("myInk", function(px, py, color, img) ... end)`——Lua 回调做逐像素墨迹。性能受限(每像素跨 Lua 边界),只面向低频自定义墨迹;高频路径仍走 C++。
- 价值:roadmap P1.2 "dither 工具下沉 / 笔刷级 dither 模式" 与 P1.3 "对称与重复绘制"。
- 风险:第 2 步的 Lua 回调在 ToolLoop 内执行,**必须**做时间预算与 pcall 包裹,否则一次脚本错误可卡住工具循环。

### A5 `Palette` 补齐:`sort` / `remap` / `dedupe`【小,2 天】

- 现状:`SortPalette` 命令对 Lua 不可达;MCP 的 `sort_palette`/`remap_colors` 是 Lua 循环实现(慢,且是上游已有功能的重复)。
- 方案:`pal:sort{by="hue"|"luma"|"oklchL", ascending=true, range={from,to}}`、`spr:remapPalette{[oldIdx]=newIdx}`(同时重映射所有 cel 像素,C++ 一趟完成)。
- 价值:MCP 两个工具性能提升一个量级;消除 TS/Lua 双实现。

## 二、引擎/性能优化

### E1 ~~readRgbImage / pushRgbaImage 零拷贝~~ — **实测否决,已回滚**

- 原假设:`getPixel`/`put_pixel` 逐像素拷贝是 fxd 工具的主成本,改行 memcpy 可 22 ms → <2 ms。
- **实测(同一张 1024² 渐变图,旧/新二进制背靠背 A/B,build-cli 真机)**:

  | 探针 | 旧(逐像素) | 新(行 memcpy) |
  |---|---|---|
  | 纯拷贝(pixelate 1:1 nearest) | 8.92 ms | 9.29 ms |
  | quantize levels 256(内核近零) | 61.84 ms | 59.93 ms |
  | errdiffuse 256 色(内核重) | 818.80 ms | 820.41 ms |

  **全部持平**。零拷贝实现本身正确(identity 往返 0 错配、256 个半透明像素 RGBA 字节序 0 错),但没有可测收益,已回滚(`fx_lua.cpp` 回到 HEAD)。
- 为什么假设错了:① `getPixel` 是 inline 非虚函数,编译器早已把它优化到 memcpy 级;② 最初的"22 ms 全是拷贝"来自一张**全透明空图**——`errdiffuse` 对 `alpha<=0` 像素直接 `continue`(fx_op.cpp:691),内核几乎不跑,22 ms 其实是 PixelBuf 分配 + Image 对象创建,与拷贝方式无关。两次基准输入不同,不可比。
- 真正的瓶颈是**内核本身**(errdiffuse 256 色 820 ms:每像素 256 次欧氏距离)。见 E2'。
- 保留的价值:`static_assert(sizeof(fxd::Color)==sizeof(doc::color_t))` 这条布局不变量可以单独加(零成本、防未来漂移),但 memcpy 路径不值得。

### E2 ~~errdiffuse 最近色 LUT~~ — **实测否决,不做**

- 原假设:调色板 >16 色时建 32³ 查找表可加速 10–50×。
- **实测(空图)**:2 色 22.1 ms,256 色 22.1 ms——但这是空图(内核被跳过),**结论无效**。见 E2'。

### E2' errdiffuse 内核:实测与结论【全部否决,记录防重做】

- **实测(512² 随机图 / 随机调色板,build-cli 真机)**:4 色 15.6 ms、16 色 28.4 ms、64 色 66.5 ms、256 色 205.9 ms。每像素 P 次欧氏距离,与调色板规模线性相关——**内核是真瓶颈**。
- **尝试 1:逐分量提前终止(accumulate-and-bail)** — **实测倒退 1.8×,已回滚**。256 色 206 → 368 ms。输出哈希与原实现逐位相同(等价性成立),但性能更差:原循环是 4 乘加 + 1 比较的紧凑 SIMD 友好体,加入 4 个数据依赖分支后破坏自动向量化并引入分支预测失败。教科书式优化输给编译器的典型案例。
- **尝试 2:32³ RGB 查找表** — **成本模型成立但正确性不成立,否决**。模型(见 `try/lut-probe` 算法,已删)显示 1024²/256 色可 28×、4096² 可 171×,小图反而亏(64² 仅 0.1×),需自适应阈值。但 `acc` 中的像素值是**带扩散误差的浮点**(可越界、可为负),按 5 位量化建索引**不再精确等于最近邻**——会改变调色板选择,进而改变整片扩散模式。这是有损近似,属设计决策而非优化,**不在"优化"名义下做**。若未来要做,须作为独立选项(`fxd.errdiffuse(..., { fast = true })`)并在描述中声明输出可能不同。
- **多线程**:errdiffuse 的误差沿扫描序传播(FS 向右下、JJN 两行),像素间存在真依赖,**不可**简单并行。否决。
- **最终结论**:当前 `errorDiffuseRgba` 已是该算法在单线程标量下的合理实现;256 色 1024² 约 820 ms 对交互式使用可接受(一次操作一次点击),不值得为它引入复杂度。真正的提速路径只有 SIMD 化距离循环(`-O2` 下编译器已部分做)或 GPU,均超出收益。

### E1 / E2 的教训(写下来防止再犯)

1. **基准输入必须是"内核真正干活"的输入**。最初的 22 ms 来自全透明空图,`alpha<=0` 直接 `continue`,量的是分配开销不是内核。两次基准输入不同就不可比。
2. **A/B 必须同一输入、背靠背、两套二进制**。用"修前数字 vs 修后数字"跨时间比较会被系统噪声和输入差异欺骗。
3. **等价优化的验收标准是输出哈希逐位相同 + 时间可测改善**。E1 哈希相同但时间持平 → 否决;E2'-1 哈希相同但时间倒退 → 否决。
4. **不是瓶颈的东西不要优化**。E1 优化的拷贝只占 9 ms/1024²;真正的 820 ms 在内核里,而内核的"优化"要么倒退要么有损。

### E3 tilemap 大地图预算(P2.3)【中】

- 现状:未验证 512×512 预算。建议先做基准:`fxd.autotile` 对 512² IntGrid 的耗时(规则引擎 O(cells·rules·pattern)),再决定是否需 SIMD/多线程。
- 不先做基准就优化是猜。

## 三、UI 增强(laF/lui 层,不动 Skia)

### U1 脚本可用的 Dock 面板【中,1 周】

- 现状:`Dialog` 可建窗但**不能 dock**,无自定义绘制画布。MCP 桥窗口就是普通 Dialog。
- 方案:`Dialog{ dock = "left"|"right"|"bottom", title = "..." }` + `dialog:canvas{ onPaint = function(ctx, w, h) ... end }`(ctx 暴露有限原语:rect/line/text/blit Image)。参照上游 `Timeline`/`Preview` 面板的 `Dock` 接入方式。
- 价值:程序化生成器面板(roadmap P3.1 "节点式生成器面板")、调色板 ramp 工具、MCP 桥状态面板——全部能常驻而非弹窗。
- 风险:中。`onPaint` 在 UI 线程执行,需限制频率(只脏时重绘)。

### U2 洋葱皮参数化(P1 动画.2)【小–中,3 天】

- 现状:`ToggleOnionSkin` 命令对 Lua 不可达;参数只有上游 Preferences 里的固定项(帧数、不透明度前后各自一个、颜色模式)。
- 方案:`fxd.onion{ pastFrames, futureFrames, opacityCurve = "linear"|"easeOut"|fn, hueShift = degrees, frameTagOnly = true }`。透明度曲线在 `render/` 的 onion 合成处改一处。
- 价值:动画工作流直接可感。

### U3 HiDPI 文字后续(P1 UI.3)【评估项】

- fork 已有 `scaledSheetFilename`/`fontHinting`。建议:**先量化**——用 Skia 的 `measureText` 对 1x/1.5x/2x 三档截图做基线对比,建立"文字清晰度"回归测试(截图 diff),再决定是否继续打磨。没有度量的打磨是无底洞。

### U4 主题令牌化(P1 UI.1)【小,2 天】

- 现状:Modern Dark 主题颜色散在 `theme.xml` 各 widget 节点。
- 方案:`<tokens><color name="bg.0" value="..."/> ...</tokens>`,widget 引用 `@bg.0`。`skin_theme.cpp` 已是 fork 触点(有 `game-fx:` 标记),改动集中。
- 价值:一键派生主题(如高对比版)、与 U1 面板共享配色。

## 四、建议优先级(按 杠杆 ÷ 成本)

| 序 | 项 | 理由 |
|---|---|---|
| 1 | **A1 commands 目录** + **A3 color API** | 1–2 天/项,算法与数据全已存在,纯暴露;立即让 MCP 硬编码表退役 |
| 2 | **A5 palette 补齐** | 2 天,消除 MCP 两个慢工具的双实现(`sort_palette`/`remap_colors` 是 Lua 循环) |
| 3 | **A2 filter API** | 3–5 天,管线能力从"命令绕路"变"可组合函数" |
| 4 | **U2 洋葱皮参数化** | 用户直接可感,改动面小 |
| 5 | **A4 笔刷扩展(先参数,后 Ink)** | 价值最高但最重;参数步可先做 |
| 6 | **U1 Dock 面板** | 程序化面板的地基;依赖对上游 Dock 接入的评审 |
| — | ~~E1/E2/E2' 性能优化~~ | **实测全部否决**(见 §二)。fxd 内核已是合理实现;性能投入应转向 A5 的 Lua→C++ 下沉 |

## 五、纪律提醒

- 全部新能力进 `src/fork/`(`fxd::`),上游文件改动带 `// game-fx:`;冲突面预算 5%。
- 高频功能(滤镜、抖动、调色板重映射、笔刷墨迹)**必须**原生 C++ 实现,不得停留在 Lua(AGENTS.md 规定)。
- 每项 API 落地配套:① `fx_op_test.cpp` 契约用例;② `lua-api/` 真源重生成(`build-lua-api.mjs`);③ MCP 侧对应工具改为薄封装并保留 golden file 一致性测试。
- 任何"优化"先有基准数字再动手(E3/U3 是反面教材式提醒)。
