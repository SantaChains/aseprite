> 存档说明: 阶段章节已由 fork-roadmap.md 取代; 本文 L1-L4 分层细则与 P3/P4 设计细节仍有效。

aseprite 特化定制设计路线
成文: 2026-12-20
基底: 官方 aseprite v1.3.18.7 (2026-12-15), 工作分支 game-fx
工作区: D:\LocalSend\Files\pro\aseprite (根=官方仓库)
文档夹: D:\LocalSend\Files\pro\aseprite-docs (本文件所在, 所有设计文档的规范存放地)
参考资料: D:\LocalSend\Files\pro\aseprite\ref (各工具完整克隆, 已被 git exclude)

========================================================================
0 一句话定位
========================================================================

做一个"给自研引擎供资产、接受 AI 协作、能程序生成"的像素 art 工作台,
同时保持可以低成本吸收官方上游的每次更新。

核心矛盾: 深度定制与跟随上游天然冲突。Billy 的 fork 五年不跟上游
(见 billybasso-analysis.md 第 5 节), 因为他的改法是"散弹式
修改+标记", 迁移成本随时间滚雪球。我们的解法是分层隔离(第 2 节),
让每一类改动有明确的归宿和同步成本预算。

========================================================================
1 现状盘点(2026-12-20)
========================================================================

工作区根: 官方 v1.3.18.7 浅克隆, game-fx 分支, ref/ 已 git-exclude
工具链: cmake 4.4.2 + ninja + VS2019 (D: 盘), 编译 v1.3.18 无障碍
已有资产:
  aseprite-docs/billybasso-analysis.md   Billy fork 完整解析
  aseprite-docs/bta-export-guide.md                用户先前的引擎侧改造指南
  aseprite-docs/aseprite2-ui-mods.patch            7 文件 UI 打磨补丁(98 行)
  aseprite-docs/aseprite-modern-theme/             现代主题扩展(@2x 皮肤表)
  aseprite-docs/competitor-research.md                            竞品谱系研究(2026-10)
  ref/billybasso-bta-export                        Billy 活跃分支(bb/* 8 个
                                                   上游陈旧分支已核实非其工作)
  ref/animal-well-editor                           BTA v3 游戏内格式逆向
  ref/ldtk / ref/pixel-composer / ref/pixelorama   对标工具源码
  ref/godot / ref/spine-runtimes / ref/blender     引擎与 3D 工具(克隆中)
  ref/aseprite-mcp ×4                              AI 桥参考实现
已知移植件: BTA 导出(Billy 版 662 行, 上游 Sample API 兼容已验证,
  BlendMode 枚举 19/20 与上游无冲突), UI 打磨补丁(基于 1.3.18.6-dev,
  需对 1.3.18.7 微调), BeanTechAnimationFormat.h 不可得需按逆向规格重建。

========================================================================
2 分层隔离架构(上游可同步的关键)
========================================================================

L0  上游原样       不碰。任何文件修改前先问: 能不能不放这一层?
L1  声明式改动     data/*.xml 默认值/控件/字符串, 不动逻辑, merge 冲突
                   最低, 放心改。
L2  独立模块       新目录 + 新文件(如 src/app/export/bta/), 只 include
                   上游公开头, 不改上游文件。上游同步 = 零冲突。
L3  核心侵入       必须改上游文件时(如 blend_mode.h 加枚举, doc_exporter
                   加钩子), 用 //BEGIN GAMEFX MOD 标记包裹, 每处侵入
                   记录到 MODS.md(文件/函数/目的/上游漂移风险)。
                   上游 merge 时按标记快速解决冲突。
L4  Lua 扩展       不进 C++ 的一切: 生成器脚本、AI 桥、导出器插件、
                   主题。上游同步 = 零成本。优先级最高, 除非性能或
                   API 能力不足才降级到 L2/L3。

同步流程(每季度或每个上游 release):
  git fetch upstream && git merge upstream/vX.Y.Z
  冲突只可能出现在 L3; 按 MODS.md 逐处复核。L2 理论零冲突。
  合并后跑冒烟清单: 打开样例文档/导出 BTA/导出 Godot/跑一个生成器。

每个功能一个 commit 序列, commit message 前缀 [bta] [autotile] [ai]
[ui] [export], revert 和 review 都容易。

C++ vs Lua 决策表:
  二进制格式写出/新混合模式/规则引擎热路径        => C++ (L2/L3)
  新导出目标(纯字符串拼装 JSON/TXT)              => 优先 Lua, 慢了再 C++
  生成器(噪声/元胞/铺贴)                          => 先 Lua 原型, 热路径
                                                   下沉 C++
  AI 桥/外部通信                                  => Lua + 内置桥(L3 一次)
  主题/图标/默认值                                => L1/L4

========================================================================
3 功能路线图
========================================================================

P0 工程基础(0.5 周)
  - [ ] 子模块初始化, CMake 配置, VS2019 编译通过, 启动验证
  - [ ] aseprite2-ui-mods.patch 对 1.3.18.7 重放(7 文件, 微调冲突)
  - [ ] aseprite-modern-theme 装入 data/extensions/
  - [ ] 建立 MODS.md 与 commit 前缀纪律

P1 资产管线(1-2 周)
  - [ ] 重建 BeanTechAnimationFormat.h(规格见 analysis 第 4.1 节,
        与游戏内 v3 对齐: 0x30 定长头, 0x0003AC1D magic)
  - [ ] BTA 导出器落位 src/app/export/bta/, 修 Billy 版三缺陷:
        可见层索引错位(他 2022 已修, 照搬)、指针落盘(改显式小端逐字段)、
        空格哨兵 0xFF 语义保留; 补失败时显式报错(他原版静默吞 IO 错误)
  - [ ] 材质双图集: Depth/Roughness 混合模式(枚举 19/20 无冲突)+
        renderMaterialSprite + 采样对齐逻辑(照搬思想, 修内存泄漏)
  - [ ] Export Sprite Sheet 对话框: BTA + 材质图开关, 默认导出目录
        可配置(学他的 ../../Sprites/ + ../../Assets/ 约定但做成设置项)
  - [ ] 通用引擎 JSON 导出: tag=动画(含方向/时长), slice=区域,
        图层属性+用户数据=自定义字段 —— 为 Godot/自研引擎供数据
  - [ ] Godot 原生导出(2026-12-20 研究定稿, 价值最高):
        SpriteFrames .tres(tags->动画, loop 标志, ms 时长->fps/相对时长,
        帧=AtlasTexture 子资源 region+margin) + TileSet .tres(TileSetAtlasSource
        margins/separation/grid, 每瓦片碰撞多边形/自定义数据层/terrain set
        peering bits)。现有一切 Aseprite 导入插件(viniciusgerevini/godot-
        aseprite-wizard 1.4k star 等)都靠 CLI 回环拿不到 terrain peering bits
        与每瓦片自定义数据 —— 这正是我们 P2 规则引擎可以直接生成的元数据,
        两模块合成闭环: 规则引擎铺贴 -> 一键产出带 terrain/碰撞/数据的
        TileSet .tres, 全市场无人能做。

P2 程序生成(2-3 周, 与 P1 并行可)
  - [ ] IntGrid 逻辑层: tilemap 层的姊妹类型, 画整数语义, 存 CSV,
        可见性可选(参照 LDTK intGridCsv, 见 ref/ldtk/docs/JSON_SCHEMA)
  - [ ] 自动铺贴规则引擎(C++, 热路径): 规则 = pattern(3/5 奇数方格,
        值编码) + checker + chance + x/yModulo + 随机变体池 + 规则组
        开关; 输出 tile 携带 ruleId 出处(LDTK 的 d[ruleId,coordId] 设计)
  - [ ] 生成器 Lua 框架: 统一"参数+种子"面板, 结果写回普通层,
        种子存文档(重开可复现); 内置: 噪声填充/元胞洞穴/调色板渐变/
        dither/Bayer/描边
  - [ ] 与上游 tilemap 层(Manual/Auto/Stack)协同, 不替代

P3 AI 管线(2 周 + 持续; MCP 独立设计见 mcp-design.md)
  - [ ] 内置 WebSocket 桥(L3, 一次): 已验证上游自带 WebSocket{} Lua
        类(websocket_class.cpp, 底层 IXWebSocket 同为我们捆绑库)——
        编辑器侧开箱即有 WS 能力; 协议/HMAC 握手/工具面按 mcp-design
        第 2/3/5 节, Lua 层兼容原版 1.3, C++ 原生层仅 fork 可用
  - [ ] 编辑器侧确定性质量层(C++/Lua, 模型无关):
        K-Centroid 降采样(Astropulse 纯 Lua 先证)/PixelOE 对比度感知
        降采样(MIT 可移植)/锁调色板量化(上游索引色现成)/网格检测
        修复(pixeldetector 算法)/对角线与描边归一化
  - [ ] 生成->精修流水线定稿(2026-12-20 研究):
        provider 抽象(RD 本地 Studio v2/云 API $0.05 起真网格模型,
        PixelLab $0.005-0.03 骨骼动画+8向+中间帧, ComfyUI+pixel-art-xl
        免费档)-> 生成 -> K-Centroid/PixelOE 降采样 -> 锁调色板 ->
        网格修复 -> 经桥写入新图层 -> 人工精修
        研究: SD-πXL(SA2024, arXiv 2410.06236)证明原生低分辨率量化
        生成是正道; 通用 SD 后处理只能补救, 是质量地板不是天花板
  - [ ] 动画辅助: tag 驱动逐帧(共享 init 图+锁调色板保持帧间一致,
        RD/PixelLab 的实践共识), PixelLab 中间帧 API 做插值建议
  - [ ] MCP: 独立仓库 gamefx-mcp(Bun 1.5 AOT, 双模式桥/无头,
        ~30 分组工具, 三家之长+四家反面教材规避)

P4 算法增强(2026-12-20 研究定稿, 优先级排序)
  - 缩放算法家族(上游只有最近邻/双线性; Scale2x 已内嵌但未暴露):
    * xBRZ(BSD, 单文件 xbrz.cpp/h, 官方 sourceforge/projects/xbrz)——
      2x-6x 精灵放大最佳, 中等难度嵌入 resize 对话框
    * MMPX(MIT, 单文件 C99, ITotalJustice/mmpx, JCGT 论文)——O(1)/像素
      保风格 2x/4x, 保护 1px 特征, trivial-中等
    * 顺带暴露已内嵌的 Scale2x = trivial
  - 像素旋转(上游 RotSprite 已核实为简化版: Scale2x x3 上采样+最近邻
    旋转+最近邻降采样, 缺 Xenowhirl 原版"closest pixel"校正步):
    * 补校正步(旋转像素与原图 3x3 邻域比对吸附最近色) = 修正版
      RotSprite, 中等难度, 独立文件 src/doc/algorithm/rotsprite.cpp
    * "生成 N 帧离散角度旋转" 批量命令: 在现有 rotsprite 之上 trivial
  - 抖动(上游已有 Bayer+误差扩散+自定义矩阵可从 .ase 载入):
    * 捆绑蓝噪声阈值纹理为自定义矩阵 = trivial(Christoph Peters CC0,
      momentsingraphics.de), 立刻提升索引渐变质感
    * Yliluoma 任意调色板有序抖动(bisqwit.iki.fi/story/howto/dither/)
      适配 render::DitheringAlgorithm, 中等
  - 调色板:
    * median_cut.h 之上加 k-means 精修 = trivial-中等, 直接改善 3D->2D 量化
    * 色相偏移色阶生成器(saint11 风格 ramp, HSL 聚类分 ramp)上游没有, 中等
  - 像素光影 Pixel Lighting 滤镜/墨水(旗舰差异化, 与 P1 材质图天然衔接):
    光方向 + 高度启发式(边缘距离或手绘 bump 蒙版)-> Shade ramp 映射
    -> 蓝噪声/Bayer 抖动过渡; 基础设施(Shade ramp/抖动矩阵/墨水框架)
    全部现成, 中等难度。先例: Sprite Lamp(商业), Pixelorama 抖动着色
  - 精灵一致性检查器(Lua 先行): 逐帧调色板用量 diff/描边厚度/杂点/
    帧间直方图漂移(抓 3D 渲染的调色板漂移)——trivial 脚本
  - 3D->2D 批处理管线: aseprite -b --script: 导入渲染帧->锁调色板量化
    ->自动描边->调色板漂移报告; 关卡块用 Sprytile(活分支 ReSprytile)/
    Pixelorama 3D 层为先例; 应用内原生 3D = hard, 不做
  - 3D 转 2D(2026-12-20 Blender 研究定稿):
    管线 = blender -b scene.blend -P export.py 无头渲染(EEVEE 低分辨率
    128-320px, Freestyle 描线) -> 合成器 Pixelate 节点 + nearest 放大
    -> Python 侧调色板量化(PIL/.gpl) -> 经 CLI/Lua 导入为参考层或
    带标签帧序列。协议先例: yuchenyang1994/blendlorama(MIT, WebSocket
    同步 Blender<->Pixelorama, layers.json 清单: 名称/角色/透明度/混合)。
    注意: Sprytile 已停维护, 4.x 分支用 ionthedev/ReSprytile;
    EEVEE 无头渲染 Windows/mac 无碍, Linux 服务器需 EGL。
  - Spine 结论: 不做骨骼动画导出。$449 闭源编辑器 + Runtimes License
    按最终用户收费 + 反替代条款禁止"替代 Spine 编辑器"的工具, 从像素
    编辑器导出装配动画是法务雷区且数据空洞(无骨骼/权重, 只是换皮
    帧动画, 劣于 Godot SpriteFrames)。上限 = 导出打包图集 + Spine .atlas
    文本文件供美术在 Spine 里手工装配(图集打包器都能做, 不设为功能点)。
    自研引擎骨骼需求走 Godot Skeleton2D 路线或引擎自研。

P5 UI 定制(贯穿)
  - 已有: HiDPI 皮肤表直载/自适应标签宽/时间轴行高适配(补丁)
  - 待研究代理结论后补充: 预览窗口增强(动画+引擎模拟)、
    规则编辑器 UI(P2 配套)、AI 面板(P3 配套)

========================================================================
4 风险与边界
========================================================================

- Aseprite EULA: 自编译自改自用可以, 禁分发二进制/再发布 => game-fx
  保持私有仓库; 想开源的只有 L4 Lua 扩展(我们的原创代码, EULA 管不到)
- 上游大重构风险: doc_exporter 在 1.3 系内相对稳定(已验证), 若未来
  大改, L2 独立模块策略保证 BTA 导出器迁移面最小
- 网络环境: 大仓库克隆易断(已遇 3 次), 全部用 --depth 1 + 单分支,
  需要历史时逐分支浅拉
- 别做: 节点图引擎(PixelComposer 护城河, 投入产出差)、3D 层、
  模拟类生成器 —— 见先前方案第"取舍清单"

========================================================================
5 里程碑验收
========================================================================

M0(本周): 编译通过 + UI 补丁生效 + MODS.md 建立
M1: Animal Well 样例工程(社区有 .aseprite 逆向参考)一键导出
    .bta + 图集 + 材质图, 与 ref/animal-well-editor 的解析器互验
M2: 一张 IntGrid 草图 -> 规则引擎铺满 -> 导出 Godot TileSet 全流程
M3: 自然语言 -> AI 桥 -> 编辑器内成稿 -> 一键导出引擎资产, 全链路
