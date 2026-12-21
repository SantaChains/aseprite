# Aseprite 二改版 BTA 导出机制分析与自研引擎改造指南

范围：本仓库内嵌的 billybasso/aseprite（基线 v1.2.25，2021-02-07 最后提交），以及外层官方 aseprite/aseprite 主线（1.3.18.6-dev，2026-10-14）。

用途：把二改版中可借鉴的导出思路，落到自研 C++ 引擎与类动物井项目的资产管线上。

## 1 结论

二改版没有改绘画、渲染、文档模型与 .aseprite 文件格式，只在截图式导出流程上加了一路旁路输出，约两百多行有效逻辑。它的价值在方法，不在格式本身。

可借鉴的有四点：复用图集打包与裁剪结果；用图层乘帧的网格表达合成关系；用 tag 直接映射动画状态；导出无界面依赖，引擎可即时重载。

不可直接复用的是实现质量：裸结构体落盘、指针字段入文件、外部头文件耦合、若干空指针与越界缺陷、I/O 失败静默。格式表达能力也停留在 2021 年，没有帧时长、切片、调色板、瓦片与用户数据。

建议路线：编辑器采用 game-fx fork（自用定制版，见 FORK-ROADMAP.md），新增一个显式的、带版本与校验的运行时二进制导出；转换器先以独立 CLI 跑通，能力成熟后下沉为编辑器内直出，两种形态用 golden file 锁定产物字节一致。

## 2 代码基座事实

内层 fork：

    remote: https://github.com/billybasso/aseprite
    HEAD:   93d23fe Fixed null dereference when split layers is not selected（2026-12-21 复核）
    base:   v1.2.25
    BTA 提交：e663fc399 之后另有 11 个（见 §10 增量分析；本指南 §3-§5 原基于 e663fc399 快照）

Billy 早期提交（2021-02-07）：

    50d192785 Added the ability to export Bean Tech animation files
    731d91c2b Merge branch 'bta-support' into master
    e663fc399 trying to fix broken export

外层主线：

    remote: https://github.com/aseprite/aseprite
    HEAD:   1.3.18.6-6-gb3e34acba
    构建产物: build/bin/aseprite.exe

两者相隔四年多，期间新增了瓦片地图、切片、图层层级、扩展系统、WebSocket 脚本等能力。把 fork 的补丁直接合并到主线不可行，只能借思路重写。

## 3 二改版改动拆解

### 3.1 触及文件

    CMakeLists.txt                                MSVC 增加 /D_ITERATOR_DEBUG_LEVEL=0
    src/CMakeLists.txt                            增加 BEANTECH_SOURCE_DIR 头文件目录
    data/pref.xml                                 新增 bta_filename；改动两项默认值
    data/strings/en.ini                           新增 bta_data 字符串
    data/widgets/export_sprite_sheet.xml          新增 bta_enabled、bta_filename 控件
    src/app/commands/cmd_export_sprite_sheet.cpp  新增参数、界面读写、文件选择
    src/app/doc_exporter.h                        新增 setBtaFilename 与成员
    src/app/doc_exporter.cpp                      新增 createBTAFile 与写出逻辑
    data/widgets/about.xml                        增加一句修改说明与作者署名
    asepriteSource/*                              加入 Visual Studio 工程文件

默认值改动有两处：sprite_sheet 的 type 从 None 改为 Packed，trim 从 false 改为 true。这是作者为自身工作流定制的默认值，不属于导出机制本身。

### 3.2 二进制结构

格式定义不在本仓库中，来自外部头文件 BeanTechAnimationFormat.h，通过 BEANTECH_SOURCE_DIR 引入。从序列化代码可还原字段：

    BTAnimation {
        u32 magic = 0xAC1D
        u32 version
        u32 numTags
        u32 numImages
        u32 numLayers
        u32 numFrames
        Tag*        tags
        Image*      images
        ImageIndex* cels
    }

    Tag {
        char name[MAX_TAG_NAME_LENGTH]
        u16  from
        u16  to
        u8   direction
    }

    ImageIndex = u16  // 索引：frame * numLayers + layer

    Image {
        u16 u, v        // 图集内左上角
        u16 w, h        // 图集内尺寸
        i16 x, y        // 裁剪偏移，还原原始画布位置
    }

像素不走这个文件，仍然由同一次导出产生的 PNG 图集承载。二进制只描述结构：哪些帧、哪些图层、用图集里的哪一块、以及 tag 的帧区间。

### 3.3 挂接点

导出主流程位于 doc_exporter.cpp 的 exportSheet。原有顺序是采集样例、计算布局、渲染图集、裁剪、写元数据、保存图片。二改版在写元数据之后、保存图片之前插入一段：若 btaFilename 非空，则建目录、调用 createBTAFile、fwrite 落盘。

对界面不可用的判断，在第一版中被写成 ctx->isUIAvailable() 条件，导致命令行批量导出时静默跳过，第二次提交把它删掉。这说明作者的实际使用场景就是命令行与批量。

### 3.4 界面与参数

导出对话框新增一个勾选框与一个路径按钮，参数进入 ExportSpriteSheetParams，命名 btaFilename。Aseprite 的命令参数会自动映射为命令行开关，因此编辑器内直出与命令行批处理共用一条路径，这是该设计最值得继承的部分。

## 4 可借鉴的设计

复用打包结果。图集 UV 与裁剪偏移由现有导出器算好，旁路格式只做映射，不重复实现打包算法。这保证了三种输出永远一致。

保留图层维度。网格按帧乘图层组织，运行时可以把图层当作部件合成，适合身体、眼睛、光源、场景道具分层的制作方式。

tag 即状态。动画状态机的名字、帧区间、播放方向直接来自 tag，不需要额外的映射表。

小端二进制。解析成本接近 memcpy，适合每帧都可能重载的编辑器驱动流程。

无界面依赖。导出逻辑不依赖 UI，才能被命令行、脚本、CI 调用，也才能支撑热重载。

## 5 已证实的缺陷

以下问题均可在 fork 源码中定位，按严重程度排列。

图层计数与索引不一致。aseprite/src/app/doc_exporter.cpp:1295 用 allVisibleLayers().size() 作为 numLayers，但 :1341 取的是 allLayers()，:1363 的循环边界又是可见层数量。存在隐藏图层时，网格长度与实际写入下标不匹配，cels 数组会越界或错位。

空 cel 与组图层未判空。:1352 与 :1369 直接对 layer->cel(frame) 的返回值取 image()。组图层与空 cel 返回空指针，必然崩溃。

linked 与 duplicated 图像未初始化。:1344 跳过这三类样例，但图像数组来自 malloc，被跳过的条目保留垃圾值，引擎侧读到的 UV 不确定。

写出断言语义错误。:741 用 fwrite(data, size, 1, file)，返回值为元素个数 1，随后断言 bytesWritten == size。调试版必然触发断言，发布版断言被编译掉，短写与磁盘错误被静默忽略。

裸结构体入文件。结构体含指针字段，字段顺序、对齐、位宽依赖编译器与架构，32 位与 64 位产物不兼容，端序固定为宿主端序。

外部头文件耦合。格式定义由引擎仓库提供并加入编辑器 include 路径，编辑器无法独立构建，格式变更会反向破坏已发布的编辑器。

表达能力不足。无帧时长，动画速度只能写死在引擎；无 slice，碰撞盒与触发区无法随资产走；无调色板，索引色与调色板动画无从表达；无用户数据，逐 tile 语义与事件无处存放；2021 年的 Aseprite 也尚无瓦片地图，这一点属时代局限。

错误处理缺位。fopen 失败仅有断言，目录创建失败只打印一条控制台信息后继续写文件，没有原子写，进程中断会留下半截文件。

## 6 面向自研引擎的架构

### 6.1 三层分离

    作者层   game-fx fork（自用定制版，内容唯一来源）
    转换层   fork 内直出（Lua/C++）与独立 CLI（Rust）双形态，golden file 锁一致
    运行层   引擎资产加载与热重载

转换层是关键。它把 Aseprite 的通用输出加工成引擎专用二进制。编辑器层是 fork，升级依赖 FORK-ROADMAP 第三节的冲突面纪律；许可证层面定制版仅限自用（EULA 2(b)），对外只允许上游贡献形态。

### 6.2 数据模型映射

    Sprite      → 资产画布尺寸、原点、默认帧率
    Layer       → 部件或通道，含分组路径、可见性、角色标记
    Cel/Frame   → 帧表与时长，以及 帧×图层→图像 的网格
    Tag         → 动画状态：名字、区间、方向、循环、速度
    Slice       → 碰撞盒、触发区、枢轴、九宫格边距
    Tileset     → 瓦片集与逐 tile 属性（碰撞、可穿越、液体标记）
    User Data   → 键值元数据挂载在 sprite、layer、cel、tag、slice 上
    调色板      → 索引色资产与调色板动画帧

### 6.3 二进制格式草案

暂名 GAB1，v1。所有整数小端，偏移以文件起点计，字符串为 UTF-8 加 NUL。

    头部
        char[4] magic = "GAB1"
        u16 version
        u16 flags
        u32 crc32        // 除本字段外全文件
        u32 sectionCount
        段表：{ u32 id; u32 offset; u32 size; } × sectionCount

    段 META
        u16 canvasW, canvasH
        i16 originX, originY
        u16 frameCount
        u16 defaultDurationMs

    段 LAYER
        每项：{ u32 id; u32 parentId; u8 visible, blend, opacity; string name; string role; }
        role 取值约定：body、eye、light、mask、shadow、fx，用于引擎按通道合成

    段 IMG
        每项：{ u32 id; u16 x, y, w, h; i16 trimX, trimY; u16 logicalW, logicalH; }

    段 CEL
        u16[frameCount × layerCount]，0xFFFF 表示空

    段 TAG
        每项：{ string name; u16 from, to; u8 direction; u8 loop; u16 fps; }

    段 SLICE
        每项：{ string name; i16 x, y; u16 w, h; i16 pivotX, pivotY; u8 ninePatch[4]; }

    段 TILES
        u16 tileW, tileH
        u16 gridW, gridH
        u16[gridW × gridH] tileId，高位保留翻转标志
        逐 tile：{ u8 collision, water, hazard, reserved; }

    段 PAL
        u16 count
        u8[count][4] RGBA
        可选：逐帧调色板序列，用于循环动画

    段 UDAT
        { u32 ownerKind; u32 ownerId; string key; string value; } × n

    段 EVT
        { u16 frame; string type; string payload; } × n

段表设计允许旧版本读取器跳过未知段，新版本追加段不破坏兼容。不要向文件写指针或宿主填充，读写两侧各自定义结构体。

### 6.4 确定性要求

同一份 .aseprite 与同一份参数必须产出逐字节相同的文件。转换器需要固定遍历顺序，禁止哈希表迭代顺序入盘，禁止写入时间戳与绝对路径。CRC 放头部，便于引擎判断是否需要重载，也便于 CI 校验回归。

### 6.5 热重载

转换器写临时文件，fsync 后原子改名；引擎侧监听目录，读到新文件后先校验 magic、version、CRC，再在新旧资产间双缓冲切换，失败则保留旧资产并记录日志。图集纹理与二进制分开校验，只有图集变化时才重建纹理。

### 6.6 类动物井的美术对应

多层合成：把身体、眼睛、发光体拆成独立图层，导出时按 role 归入通道，运行时按顺序合成，发光通道单独进入泛光或调色板着色器。

调色板与光照：资产用索引色导出调色板段，运行时用调色板纹理做颜色查找与循环动画，光照只对调色板与亮度通道做运算，保持像素风一致的色域。

水体与地形：编辑器只标注，tile 段记录液体、碰撞、可破坏属性，流体模拟与传播在引擎侧运行，不进入美术资产。

事件：以帧事件段表达音效、镜头、生成物，避免把逻辑写进动画数据本身。

### 6.7 性能约束

导出走无界面批量，避免逐像素 Lua 循环。转换器读取官方 JSON 时用流式解析，避免整树驻留。大图集优先减少纹理切换，打包留出 padding 与 extrude，防止采样渗色。资产加载在独立线程完成，主线程只做指针交换。

## 7 实施路线

### P0 跑通闭环

用 game-fx fork 命令行导出，加独立转换器生成 GAB1。

    build/bin/aseprite.exe -b \
        --split-layers --all-layers \
        --list-layers --list-tags --list-slices \
        --sheet build/hero.png \
        --data build/hero.json \
        --format json-array \
        --sheet-type packed \
        assets/hero.aseprite

转换器：

    tools/gab1/target/release/gab1.exe convert build/hero.json -o build/hero.gab1
    tools/gab1/target/release/gab1.exe dump build/hero.gab1

三条实测约束，写在前面以免踩坑。

选项顺序有意义。命令行按出现顺序处理，输入文件一旦打开就立即采集样例。--split-layers、--list-layers、--list-tags、--list-slices 必须写在输入文件之前，写在之后只对下一个文件生效，本次导出会退化为合成图，表现为帧数与图层数对不上。

元数据必须显式打开。默认导出的 JSON 只有 frames 与 meta.size，没有 layers、frameTags、slices。必须同时给 --list-layers、--list-tags、--list-slices，否则图层网格与动画状态、碰撞区全部丢失。

隐藏图层会导致图层数与帧数不匹配。--split-layers 只导出可见图层，而 meta.layers 列出全部图层。工程里存在隐藏图层时加 --all-layers，或先用 --ignore-layer 排除，转换器在两者不一致时会直接报错而不是产出错误资产。

验收：同一输入两次导出哈希一致；引擎能按 tag 播放动画，能按 slice 生成碰撞盒；空图层、隐藏图层工程可正确导出或给出明确错误。

### P1 编辑器内直出

仅在确认 P0 的 JSON 信息不足时才做。移植目标是官方主线的导出器，不是旧 fork。

落点：

    src/app/doc_exporter.h/.cpp        在 createDataFile 同层新增导出函数
    src/app/commands/cmd_export_sprite_sheet.cpp/.h   增加参数与命令行开关
    data/pref.xml                      增加输出路径选项
    data/widgets/export_sprite_sheet.xml  增加勾选框与路径按钮
    data/strings/en.ini 与 zh_Hans.ini   增加字符串

主线导出器已重构为 Samples 与 RenderSample 抽象，旧补丁的采集循环需按新结构重写。移植时必须同时修正第 5 节列出的全部缺陷，并把 I/O 错误改为返回码加日志，动画数据与图集都写临时文件后改名。

### P2 热重载与增量

编辑器保存后触发导出，可用 Lua 扩展监听 aftercommand 中的保存命令作为过渡；主线 Lua 已开放标准库，io 可写二进制。转换器与引擎之间用 CRC 与文件大小做增量判断，目录监听加防抖。

### P3 能力扩展

按需要依次补：帧时长与 tag 速度、slice 与九宫格、瓦片数据与逐 tile 属性、调色板序列、用户数据与事件、多通道按 role 路由。

## 8 验收清单

- 同一输入重复导出逐字节一致
- 引擎加载失败时保留旧资产且不崩溃
- 含组图层、隐藏图层、空 cel、linked cel 的工程可正确导出
- 命令行与编辑器内导出产物一致
- 图集变化才重建纹理，二进制变化只替换动画数据
- 索引色工程导出后调色板与像素索引可还原
- slice 与 tile 数据在引擎侧可直接用于碰撞与流体标注
- 导出失败有明确错误码与日志，磁盘错误不会产生半截文件

## 9 风险与合规

不要以 2021 年的 fork 作为开发基座。它落后主线四年，缺乏瓦片地图、切片、图层层级、扩展系统等能力，合并上游几乎等于重写。

不要深改绘画与渲染核心。多通道、发光、水体都属于导出语义与运行时效果，编辑器只做标注与分层，改核心会让升级变成负债。

修改版 Aseprite 的分发受其 EULA 约束。本项目基调为自用不分发（FORK-ROADMAP.md 第一节）；对外只允许以贡献上游的形式输出通用增强，定制与管线实现留在 fork 内。

格式一旦对外使用，必须有版本号、段表与校验，且读写两侧独立定义结构，避免把编译器 ABI 带进资产。

## 附 复现分析所用的命令

    git -C aseprite remote -v
    git -C aseprite log --author="Billy Basso" --format="%h %ad %s" --date=short
    git -C aseprite show --stat 50d192785
    git -C aseprite show e663fc399 -- src/app/doc_exporter.cpp
    rg -n "createBTAFile|btaFilename" aseprite/src/app/doc_exporter.cpp

## 10 增量分析：e663fc399 之后的 11 个提交（2026-12-21 补）

原分析基于 2021-02-07 快照。复核发现 fork 此后继续演进到 `93d23fe`，共 11 个提交，核心是**两件事：BTA 格式补全层元数据，以及新增 Depth/Roughness 材质通道导出**。逐个拆解：

### 10.1 提交时间线（旧 → 新）

| 提交 | 内容 | 实质 |
|---|---|---|
| 2ffc7c7 adding bta support | BTA 旁路重新接入（pref.xml/导出对话框/strings），CMake 注册 | 重建 2021 那三笔的能力，与 e663fc399 前身并行 |
| 75bac27 updating gitignore | 忽略导出目录 | 无 |
| a1a647f frame positions sometimes zero | `doc_exporter.cpp` 两行 | 修帧坐标为零的取样 bug |
| 851ee90 animation pointers to null | `anim->layers = nullptr` | 序列化后把残留指针字段清掉（防悬垂指针入文件） |
| 93b81b7 **layer properties to bta** | +39/-7 | **格式实质增强**：层表加入 visible/name/blendMode/opacity |
| 24bc726 exporter issues | +18/-11 | 导出器稳健性修补 |
| 77546a3 animation format | 主要是误提交的 VS 工程文件（4286 行 asepriteSource/*） | 无实质（见 §10.4 缺陷） |
| 3b7eb6f **Depth/Smoothness blend** | 新枚举 `DEPTH=19`、`SMOOTHNESS=20`；层属性对话框加项；默认导出目录 | **新能力第一笔** |
| 51e8573 **depth/smoothness 贴图导出** | +328/-33：`renderMaterialSprite` 渲染旁路、材质贴图文档拼装、层配对 | **核心增量** |
| 0e24fc9 **smoothness → roughness** | 改名 + roughness 预乘 alpha（`MUL_UN8(src_r, src_a)`） | 语义修正 |
| 93d23fe split layers null deref | 两行空指针守卫 | 修复 |

### 10.2 BTA 格式增量（93b81b7 + 851ee90）

层表从"仅索引"补全为完整元数据：

```
anim->layers[i].visible   = layer->isVisible();
anim->layers[i].name      = layer->name()            // strcpy，长度靠 BTA::Layer 固定缓冲
anim->layers[i].blendMode = (ELayerBlendMode)static_cast<LayerImage*>(layer)->blendMode()
anim->layers[i].opacity   = 透明层取自身；背景层强制 normal/255
```

要点：枚举直接复用 Aseprite 的 `BlendMode` 数值——**引擎侧必须按同一枚举表解释**，叉版本会错位；新增的 DEPTH/ROUGHNESS 也进了这张表。另外 BTA 是裸结构体 + memset 清零 + 手工偏移布局，层表排在 images 段之后（`layersOffset = imagesOffset + sizeof(Image)*numImages`）——仍是指针/ABI 入文件的形态，自研版本必须换成显式段表。

### 10.3 材质通道：Depth / Roughness（3b7eb6f + 51e8573 + 0e24fc9）

**"混合模式"其实是通道改写**，不是 alpha 合成。混合函数数学（`blend_funcs.cpp`）：

```
depth:      输出 = (src.R, backdrop.G, backdrop.B, backdrop.A)   // 深度写进红通道
roughness:  输出 = (backdrop.R, src.G, backdrop.B, backdrop.A)   // 粗糙度写进绿通道
roughness 预乘: src_r 先乘 src_a（MUL_UN8），透明像素不污染通道
```

即：把一张 depth 图设为 depth 混合模式叠在底图上，只有红通道被替换——一次 blend 拼出多通道材质图，不新增图像文档结构。**注意 depth 分支没有预乘 alpha**（只有 roughness 做了），半透明 depth 层会溢出，自研实现应统一预乘。

导出链路（51e8573）：

1. `renderMaterialSprite`（`render.cpp`）：照抄 `renderSample` 的取样路径，把整个图层组按 blend 规则渲进一张材质纹理；
2. **层配对规则**：遍历图层，albedo/normal 层之后遇到同名 depth 层即 `captureDepthSampleForAdditive`——材质取样**复用 albedo sample 的 `inTextureBounds`**（同图集布局，引擎里两张贴图 UV 天然对齐）；
3. 材质贴图拼装成独立 Doc，**底色清成绿色 `(0,255,0,255)` 作"无深度"标记色**，输出到 `../MaterialSprites/` 目录旁路保存。

### 10.4 增量暴露的缺陷（接 §5）

- `volatile int index = layerIndexMap[layer]`——volatile 当同步用，纯噪声；
- `static_cast<LayerImage*>` 无 isTilemap/isGroup 检查，瓦片图层进导出会读越界；
- depth 混合未预乘 alpha（见上）；
- 77546a3 把 4286 行 IDE 工程文件误提交进仓库——fork 的提交卫生差，**按提交分析时要以 diff 内容为准，别信提交信息**；
- `anim->layers = nullptr` 只清了导出后的运行时指针，文件里 Layer 段的指针字段形态未变。

### 10.5 对自研管线的借鉴更新（接 §4/§6）

1. **材质通道不要用混合模式实现**。这是把图集打包器当画布用的取巧：配对规则（同名约定）、标记色、通道语义全部隐式。自研版本在打包器里显式建模——每个 sample 声明 `channels: [albedo, depth, roughness]`，按通道分别渲进目标贴图的对应通道，零约定、零标记色。
2. **材质贴图与 albedo 共用图集布局**（inTextureBounds 复用）这一点是对的，直接采纳：两张贴图一张 UV。
3. "无深度"标记色改为引擎侧的 clear-value 约定或通道默认值，不要占用内容色。
4. 层元数据（visible/name/blendMode/opacity）进运行时格式是正确方向，接 §6 的段表设计。

（本节吸收完成，源克隆 `ref/billybasso-bta-export` 已删除；如需重审可从 https://github.com/billybasso/aseprite 重新拉取，提交列表见 §10.1。）
