billybasso/aseprite 调研笔记
调研日期: 2026-12-20
调研方式: 完整克隆 + 逐提交 diff 分析 + 社区逆向资料交叉验证
关联文档: research/bta-export-guide.md(偏重引擎侧改造指南,本文偏重 Billy 本人设计还原)

========================================================================
1 身份与血缘
========================================================================

仓库: https://github.com/billybasso/aseprite
作者: Billy Basso, Animal Well 作者, 个人页 github.com/billybasso
本质: aseprite/aseprite 的个人 fork, 用作 Animal Well 的专属资产管线工具
上游基线: f44aad06db9, 官方 aseprite 2021-01-15 提交(v1.2.27-dev 时代)
本地已知克隆位置:
  ref/billybasso-aseprite        完整克隆(全部分支)
  ref/billybasso-bta-export      bta-export 分支浅克隆(depth 40)
  原 SantaChains/aseprite 镜像现改为 game-fx 仓库; 其原 master
                              归档于 SantaChains/aseprite-billybasso-mirror

重要事实: master 分支自 2021-02-07 后再未前进, 但 bta-export 分支持续演进,
最近一次推送 2026-01-16。Billy 的真实工作线是 bta-export, 不是 master。
任何声称"基于 Billy fork"的二次开发都应取 bta-export 分支, 取 master 会
丢掉 2022 格式更新与 2026 材质导出。

========================================================================
2 分支清单(9 个, 均含全部上游历史)
========================================================================

master                    停在 2021-02-07, 3 个 BTA 提交, 即 SantaChains 镜像内容
bta-export                活跃工作线, 领先 master 11 个提交(见第 3 节)
其余 7 个(8-connected / octree / color-fixes / new-export-sprite-sheet /
debug / fix-2622 / fix-custom-brush / fix-gif)
    2026-12-20 用浅端点核实: 全部是上游 aseprite 的陈旧分支
    (rscotchmer 2019 的 4/8 连通填充、David/Gaspar Capello 的 octree 量化
    与导出对话框改进等), Billy 整仓克隆 aseprite 时原样带过来的引用,
    与他本人的工作无关。修正早先"个人实验分支"的猜测。

结论: Billy 本人的工作只有一条线 bta-export(11 提交)。
他的 fork 是私有个人工作台(0 issue 0 PR 0 release), 单工作线演进。

========================================================================
3 bta-export 分支逐提交解析(全部 11 个)
========================================================================

时间线(按提交日期):

2ffc7c7  2021-02-07  adding bta support
                    master 上 BTA 三提交的分支源头, 内容同 master
75bac27  2021-02-07  updating gitignore
                    出现 C:\aseprite\asepriteSource\.vs 等路径 => 他的工作
                    目录是 C:\aseprite, 用根目录内嵌 VS 工程(asepriteSource/)
                    而不是 CMake 构建树开发
a1a647f  2021-02-07  fixed bug where the frame positions were sometimes zero
851ee90  2021-02-07  settings animation pointers to null
                    写文件前把四个指针字段置空; 早期版本把进程内指针原样
                    落盘, 文件里是野指针值
2ffc7c7..851ee90 一天内连发, 是"游戏要发货, 导出器边用边修"的节奏
93b81b7  2021-02-08  added layer properties to bta files
                    BTA 增加图层表: visible / blendMode / opacity
24bc726  2021-04-18  Fixed some exporter issues
77546a3  2022-10-11  updating animation format
                    头部增加 width / height(引擎按整图尺寸分配, 不再依赖图集)
                    -- 距上次提交 17 个月, 对应游戏仍在开发期
3b7eb6f  2026-01-12  Adding new blend layer types Depth and Smoothness
                    新增两个核心级混合模式 DEPTH=19 ROUGHNESS=20(初名 Smoothness)
                    默认导出目录硬编码为 ../../Sprites/ 与 ../../Assets/
51e8573  2026-01-15  Added the ability to export depth and smoothness map as separate texture
                    renderMaterialSample + captureAndAlignMaterialSamples,
                    材质图与颜色图共用同一图集布局, 双 PNG 输出
0e24fc9  2026-01-16  changed smoothness to roughness; roughness blend mode now premultiplies alpha
93d23fe  2026-01-16  Fixed null dereference when split layers is not selected
-- 游戏已发售(2025-05)后仍在迭代管线, 材质功能是给下一代项目/续作准备的

改动总footprint(exclude asepriteSource VS 工程噪音): 662 行新增, 12 行删除,
涉及 17 个文件。有效逻辑分布:
  src/app/doc_exporter.cpp            +425  导出器主体(BTA 写出+材质采样)
  src/app/doc_exporter.h              +23   接口
  src/app/commands/cmd_export_sprite_sheet.cpp +104  UI/参数/文件对话框
  src/doc/blend_funcs.cpp             +29   两个新混合模式的像素混合函数
  src/doc/blend_mode.h/.cpp           +10   枚举与字符串化
  src/render/render.cpp/.h            +32   renderMaterialSprite 材质渲染入口
  src/app/commands/cmd_layer_properties.cpp +6  混合模式下拉框加两项
  data/pref.xml / export_sprite_sheet.xml / en.ini / about.xml  UI 接线
  CMakeLists.txt / src/CMakeLists.txt MSVC 迭代器调试级别 + 头文件搜索路径

========================================================================
4 设计还原: 四个子系统
========================================================================

4.1 BTA 二进制动画格式

写出实现: doc_exporter.cpp createBTAFile()(bta-export 版 1509-1647 行)
布局定义在外部头 BeanTechAnimationFormat.h, 属于他的 BeanTech 私有引擎仓库
(vcxproj 引用 C:\Users\bigdo\source\repos\BeanTech\BeanTech\Source),
从不在 aseprite 仓库中提交, 任何分支都找不到该文件。

从序列化代码可精确还原逻辑结构:
  BT::Animation {                    // sizeof(BTA) 字节头部
    version          (CURRENT_VERSION, 游戏内逆向确认为 3)
    magicNumber      0xAC1D
    numTags, numImages, numLayers, numFrames
    width, height    (2022 增)
    *images *tags *cels *layers  指针成员, 落盘前置 null(851ee90)
  }
  Tag[numTags]      { direction(u16: 0正 1倒 2乒乓), from, to }
                    2021 版曾有 name[MAX_TAG_NAME_LENGTH], 最终版已删 --
                    引擎动画状态由 tag 序号索引, 不需要字符串
  cels[numFrames * numLayers]  u8 图像索引, 0xFF = 空格, 排布 frame*layers+layer
  Image[numImages]  { u, v(图集坐标), x, y(裁剪偏移), w, h }  全 u16
  Layer[numLayers]  { visible(u8), blendMode(枚举, 含 19/20), opacity(u8) }

与游戏内格式(社区逆向, Redcrafter/Animal-Well-editor sprite.hpp)对照:
  u32 magic 0x0003AC1D = 0xAC1D | 版本3 左移16
  u16 size.x, u16 size.y, u16 layer_count, u16 frame_count,
  u8 subsprite_count, u8 animation_count, 头部补齐固定 0x30 字节
  SpriteAnimation[anim]  6B: start u16, end u16, type u16
  compositions[layer*frame] u8
  SubSprite[n] 12B: atlas_pos u16x2 + composite_pos u16x2 + size u16x2
  SpriteLayer[n] 3B: flags u8(bit1 normals1 bit2 normals2 bit3 uv_light
                     bit4 conditional), alpha u8, visible u8
两边互为印证: fork 的写出口就是游戏内的读入口, flags 是 blendMode 的位压缩
再编码(DEPTH/ROUGHNESS 在游戏内表现为法线/粗糙度材质标志)。
资产内嵌于游戏 EXE(asset_entry 0x30B: type u8, ptr u64 PE虚址, length u32,
部分 AES 加密), 磁盘上不散落 .bta, 这是防盗与加载速度的双重设计。

4.2 Depth / Roughness 混合模式(2026, 精华所在)

做法: 在 doc 核心加两个混合模式, 复用 blend-mode 基础设施做"通道路由":
  DEPTH:     dst.r = src.r * src.a / 255, dst.g/b/a 全保留 backdrop
            => 把深度值画进红色通道, alpha 越大写入越强
  ROUGHNESS: dst.g = src.g, 其余保留 => 粗糙度画进绿色通道
  (0e24fc9 之后 roughness 侧对 alpha 做预乘修正)
渲染侧加 renderMaterialSprite(): 与 renderSprite 相同流程, 但供导出器
第二遍调用 => 同一 sprite 渲出两张图: 颜色图集 + 材质图集(同布局同尺寸)。
游戏运行时: 材质图 R 通道 = 深度(遮挡/景深/2.5D 光照), G 通道 = 粗糙度。
这正是 Animal Well 视觉签名(场景纵深遮挡, 隔墙光照衰减)的资产源头。
评价: 极聪明的最小 hack, 不建新层类型不建新面板, 一切复用现有混合模式
UI 与文档模型; 代价是语义藏在混合模式名里, 不直观, 但对单人项目够用。

4.3 材质采样与图集对齐

captureAndAlignMaterialSamples: 遍历每个普通(NORMAL)层的导出样本,
向下(图层顺序)扫描直到遇到下一个 NORMAL 层为界:
  - 界内若见 DEPTH 层 => 捕获为深度样本; 见 ROUGHNESS 层 => 粗糙度样本
  - 关键: 材质样本直接复制对应 albedo 样本的 trimmedBounds / inTextureBounds
    => 双图集逐像素对齐, 引擎同一坐标查两张图, 零查表成本
  - 层栈约定即分组机制: Depth/Roughness 层"属于"上方最近的普通层
captureDepthSampleForAdditive: 加色(ADDITION)层(光晕/辉光)向上回溯找
DEPTH 层 => 自发光也参与深度写入, 光斑会遮挡后面的东西(游戏内可信细节)
代码质量注记: Sample 构造处有他手写的 //MEMORY LEAK!!! 长注释(知情取舍),
volatile 局部变量是防优化调试残留, "trying to fix broken export" 式提交
信息 => 交付压力下的工程, 快而不洁, 但架构判断全部正确。

4.4 导出器接线(与 master 版差异)

  numLayers 从 allVisibleLayers() 改为 allLayersCount() => 修掉 master 版
  "可见层索引错位" bug(即 broken export 的根因之一)
  cels 网格补 null 检查与 0xFF 哨兵; memset 整块 0; 写盘前指针置 null
  tag 去掉名字; pref.xml 默认值: sheet type=Packed, trim=true,
  split_layers=true(他的文档全是多图层, 导出默认整包)
  默认导出路径: 图集 -> 源文件 ../../Sprites/, .bta -> ../../Assets/
  => 他的项目布局固定为 Art/(源) Sprites/(图) Assets/(数据), 每次导出
  零配置, File > Export Sprite Sheet 一键直达

========================================================================
5 工作方式与想法推测(证据 => 推断)
========================================================================

- VS 工程(asepriteSource/)放仓库根, 用 MSVC 直接构建, CMake 仅作摆设
  => Windows 单人开发, IDE 优先, 不在乎构建系统纯净性
- BeanTechAnimationFormat.h 放引擎仓库, aseprite 侧 include 跨仓库目录
  => 工具与引擎在同一磁盘超级项目里, 各自独立 git 仓库; 引擎格式头是
  契约文件, 刻意不拷贝进工具仓库, 保证单点定义
- 全部改动 //BEGIN BBASSO MOD / //END BBASSO MOD 包裹
  => 计划长期跟上游 rebase/merge; 但实际 5 年没跟(master 停在 2021),
     标记的真实作用变成"给自己看的改动地图"
- fork 点选在 2021-01 上游 master 而非 release => 当时在追上游新功能
  (组层/切片), 之后自足; 仓库里 7 个上游陈旧分支引用是整仓克隆的残留,
  不清理不整理 => 他只在乎自己的工作线, 元数据洁癖为零, 纯实用主义
- BTA 用 tag 直接映射动画状态, 图层=渲染通道, 空格=0xFF 哨兵, 全 u16/u8
  => 引擎加载零解析(加载即映射内存), 为 60fps 大量小动画服务;
     拒绝 JSON/中间层, 他明确知道自己的引擎要什么, 管线没有抽象税
- Depth/roughness 走混合模式而非新层类型 => 修改面最小化是第一原则;
  双图集同布局 => 运行时零对齐成本; 这些决定都体现"数据结构优先于 UI"的
  引擎工程师思维: 先定义内存里的最终形态, 再反推编辑器怎么生成它
- 2026 年还在 fork 上迭代而不是迁回上游 => 迁移成本 > 新增功能的收益;
  对我们的启示相反: 我们尚未投入, 应在最新上游上重建, 而不是继承他的 2021 基线

========================================================================
6 对重建工程的指导(取舍结论)
========================================================================

照抄(思想层):
  - 双图集同布局对齐策略, 引擎零查表
  - 图层栈约定即分组(材质层归属最近普通层), 不建新 UI 概念
  - 加色层也参与深度, 光斑遮挡效果
  - tag=动画状态索引, 二进制直载, 哨兵值表达空
  - 一键默认导出目录(项目布局约定)

修复/重写(实现层):
  - 序列化: 裸结构体落盘 => 显式小端逐字段写, 版本+magic 校验, 文件内
    绝不出现指针
  - 头文件: BeanTechAnimationFormat.h 不可得 => 按第 4.1 节规格重建,
    建议落位 src/app/export/bta/, 与游戏内 v3 布局对齐(0x30 固定头)
  - 命名: Smoothness 已更名 Roughness, 沿用 Roughness
  - blend 枚举 19/20 属于核心文档模型改动, 移植 1.3.18 时需对齐上游
    blend_mode.h 现行枚举与 .ase 序列化(上游 enum 之后可能已加新值,
    必须查冲突并选不碰撞的值, 且写升级逻辑)
  - 内存泄漏与 volatile 残留不继承
  - 材质样本边界直接复制 albedo 边界 => 保留, 但补"无对应材质层时清零"
    的明确行为(他靠 memset 隐式实现)
  - 上游 1.3.18 的 Sample API(isLinked/isDuplicated/isEmpty/trimmedBounds/
    inTextureBounds)全部健在, 钩子点不变, 重放成本低(总迁移面 ~700 行)

风险与许可:
  Aseprite EULA 允许自编译自改自用, 禁止分发二进制与再发布 => 定制 fork
  保持私有。BTA 是 Animal Well 私有格式, 社区逆向资料仅用于互操作参考。

========================================================================
7 参考链接
========================================================================

fork 与分支
  https://github.com/billybasso/aseprite
  https://github.com/billybasso/aseprite/tree/bta-export
  关键提交: 50d1927 731d91c e663fc3 93b81b7 77546a3 3b7eb6f 51e8573 0e24fc9
原 SantaChains 镜像归档(与 billybasso/master 0 差异)
  https://github.com/SantaChains/aseprite-billybasso-mirror
  game-fx 仓库: https://github.com/SantaChains/aseprite
游戏内格式逆向(最权威公开规格)
  https://github.com/Redcrafter/Animal-Well-editor/blob/main/src/structures/sprite.hpp
  https://github.com/Redcrafter/Animal-Well-editor/blob/main/src/structures/asset.hpp
RE 框架与社区
  https://github.com/yuriks/hackwell
  https://github.com/topics/animal-well
访谈(Basso 谈自用导出+引擎热重载管线)
  https://gamegoliard.substack.com/p/game-developer-stories-billy-basso
官方上游最新(重建基线)
  https://github.com/aseprite/aseprite  tag v1.3.18.7 (2026-12-15)
