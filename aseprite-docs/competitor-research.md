# 绘图与像素软件谱系、竞品能力与本项目可加功能
整理时间 2026-10。数据来源：Aseprite GitHub 议题反应数、Aseprite 官方发行说明、Resprite 与 Pixelorama 更新日志、各产品官网。

## 一、通用绘图软件（为什么不能替代像素工具）
- GIMP：自由软件，图层/通道/Script-Fu/Python 脚本齐全，性能与界面陈旧，无索引色像素工作流。
- Photoshop：位图标准，选区、智能对象、调整图层、插件生态最强，订阅制，像素级工具要手动配。
- Affinity Photo：买断制，实时滤镜与图层效果接近 PS，缺插件生态与动画。
- SAI：日系描线上色，压感手感好，功能极窄，无调整图层与动画。
- Krita：开源，笔刷引擎强，wrap-around 无缝模式、动画时间轴、滤镜蒙版，适合概念图与小尺寸像素。
- 悟空图像（photosir）：国产 PS 替代，兼容 PSD、超大图、AI 闪绘，闭源商业。
- CSP：漫画生产线，矢量笔、网点纸、集中线、3D 人偶与透视尺，动画时间轴不是强项。
- 天生会画（华为）：平板免费绘画，笔刷针对华为笔调校，锁在鸿蒙生态。
- Procreate：iPad 独占，动画辅助、QuickShape、StreamLine、透视辅助，无桌面版、无脚本。
- 画世界 Pro：移动端绘画＋社区，逐帧动画与图层，免费加会员。
结论：这些工具解决的是“画得好不好看”，本项目的场景是“画完能否被引擎正确消费”，差距在导出与数据，不在笔刷。

## 二、像素与精灵领域的直接竞品
- Aseprite：事实标准。索引色、瓦片图层、tag、slice、Lua 扩展、命令行导出，社区与文档最厚。
- Resprite：商业新秀，DA 1.32 / iOS R59 起提供矩形、等距菱形、六边形瓦片图层，Tiled 的 tmx 导入导出，地形规则自动接边（角/边/混合），多平台。
- Pixelorama：开源，瓦片图层的 autotiling，可导出 Godot TileSet，有裁剪蒙版与非破坏效果（描边、渐变映射、投影），有 Web 版。
- LibreSprite：Aseprite 旧 GPL 分支，维护弱。
- PixiEditor：.NET 开源，动画与节点式处理，生态小。
- Pyxel Edit：瓦片＋动画，多年停更。
- Pro Motion NG：老牌 Windows 工具，索引色与大图性能强。
- GraphicsGale：免费老工具，动画强于绘图。
可对照的差距：Aseprite 有瓦片图层但无 autotiling 与 Tiled 互通；其余工具没有 Aseprite 的脚本与命令行导出深度。

## 三、社区最想要什么（2026-10 实测）
GitHub 开放议题按反应数排序：
- 瓦片地图编辑 192（已有基础瓦片图层，缺编辑体验与互通）
- 蒙版图层＋透明像素锁 64
- 等距对象创建工具 45
- 音频支持/唇形同步 28
- Wayland 26
- 自由变形 24
- 切片工具 22、APNG 22、播放时绘制 21、OkLCH 取色 21
- 参考层改进、网格间距、笔刷形状各 18
- 多图标 ico 17、JPEG XL 17、扩展系统 17、调色板精简工具 17
- 像素宽高比 11、视口翻转 11、补间 11、锁帧 11、会话自动恢复 11
论坛高热：游戏内 pivot 与循环元数据（7600+ 阅读）、linked cel 独立偏移、自动描边、slice 按帧排除、低色深模式、工具栏撤销按钮。
判断：社区要的前十项里，一半以上是“给游戏用”的数据能力，正好落在本项目不碰核心、只改导出层的路线上。

## 四、本项目可加功能（结合 gab1 与导出层约束）
现状：tools/gab1 已把 Aseprite 的 json-array 转成自有二进制，覆盖图层拆分、tag、slice、trimmed/sourceSize、原子写入与 CRC，热重载只差监听。

P0 纯导出层，增量实现，不碰绘图核心
1. 多文件图集打包：gab1 增加 pack 子命令，输入多个 .aseprite 导出的 json，合并为单张图集；trim 后留 2px 外扩防采样渗色；排序稳定；输出 atlas.png＋atlas.json＋每帧 UV。收益：引擎一张纹理一次绑定。
2. pivot 与九宫格导出：把 slice 的 pivot/center 写进 GAB1，把九宫格边界尺寸一起导出。收益：UI 与角色锚点不再在引擎里手写常量。
3. 动画事件：用 tag 或帧用户数据导出事件表（帧号、名称、参数），供音效、脚步、受击判定取用。这是社区 #70 音频需求的轻量替代，成本极低。
4. 确定性构建：输入内容哈希→输出清单哈希，未变则跳过写盘；输出内所有列表排序固定。收益：CI 可 diff、可复现。
5. 增量 watch：--watch 监听 .aseprite，变更后重导出并原子替换，引擎热重载闭环（即 BTA 指南 P2）。

P1 需要少量编辑器侧代码或独立工具
6. 调色板导出：.gpl/.hex/自定义二进制，配合索引用色项目的 shader 调色。
7. 瓦片地图互通：Aseprite 瓦片层导出为 tmx 或自有 tile 层，含 autotiling 位。Resprite 与 Pixelorama 都已证明这是刚需。
8. 图集去重：相同像素块与翻转变体合并，Animal Well 类体量的项目可省三成显存。
9. 导出清单：一个 JSON 描述多目标（多分辨率、多色板、多平台），一条命令出全部资源，替代手工点菜单。

P2 体验层，属上游能力，等主线合并更稳
10. 蒙版图层、自由变形、锁帧、播放时绘制、会话恢复：社区呼声最高的编辑体验项，但都要改文档模型与渲染核心，与本项目“不深改核心”的约束冲突。
11. Lua 扩展 API 补齐（事务后台化、Dialog 组件）：把自研工具尽量做成扩展，减少与上游的合并成本。

建议不做
- 音频时间轴：牵动文档模型与导出格式，收益低。
- PSD/KRA 完整互操作：工程量大，已有第三方工具可替代。
- 矢量笔与 3D 参考：与像素管线无关。

## 五、建议落地顺序
先 1、2、4、5（图集合包、锚点、确定性、热重载），它们构成完整可用的资产管线；再做 3、6、8（事件、调色板、去重）提升表现力与体积；瓦片互通视引擎是否已有 tile 渲染决定；编辑体验项跟随上游版本走，不自行分叉。

## 参考
- Aseprite 议题按反应排序 https://github.com/aseprite/aseprite/issues?q=is%3Aissue+is%3Aopen+sort%3Areactions-%2B1-desc
- Aseprite 发行说明 https://www.aseprite.org/release-notes/
- Resprite 路线图与 DA 1.32 更新 https://resprite.fengeon.com/zh/docs/updates/roadmap
- Pixelorama 1.2 autotiling https://pixelorama.org/blog/pixelorama-1.1.10-is-out/
- Aseprite 社区功能版块 https://community.aseprite.org/c/features/7

## 六、2026H2-2027 增量研究（2027-01-02 更新）

数据来源：Pixelorama 官方博客（v1.2/1.2.2/1.2.4/1.2.5）、PixiEditor 官博/Steam（2.1/2.1.2.1/2.2-dev）、Resprite 更新日志（DA 1.32-1.33、iOS R57-R64）、LibreSprite v1.3 发布说明、Aseprite release notes（1.3.18-1.3.18.7）。

### 各家动向
- **Pixelorama v1.2（2026-07）**：关键帧时间轴动画化非破坏性图层效果；tilemap 图层 autotiling（Tiles Property Tool，单地形，terrain bits 随 Godot TileSet 导出）；3D 图层重写；Flat to Isometric 效果。v1.2.2 加独立 Gradient 工具并**可导出 .aseprite**；v1.2.4 cel 画布外内容保留 + Layer FX 独立面板；v1.2.5 alpha 阈值效果 + CLI 按 tag/layer 导出；1.2.6-dev 已提交"每 tag 独立精灵表"（未发版）。
- **Resprite DA 1.32-1.33（2026-09~12）**：矩形/等距/六边形瓦片图层 + 地形规则自动接边（autotiling）+ Tiled tmx/tsx 互通；**Godot 场景导出（含 tileset 与 terrain rules，Godot 4.5+）**；非破坏性 Layer Styles 描边+硬边投影（v1.31.1 起）；Curves/Levels（iOS R63）；CLI `resprite-cli export image/frames/sheet` 带 manifest.json。
- **LibreSprite v1.3（2026-10）**：仍停在 GPL 追平 2016 基线，五维能力全缺（第三方对照表明示无 outline/tilemap/gradient map）；动向在工程化：移除 V8/Duktape、UCRT64、机器翻译 UI、笔压全平台。威胁仅在"免费 GPL 替代"。
- **PixiEditor 2.1（2026-04）**：节点化笔刷引擎（13 内置笔刷、SKSL shader、亚像素精度、时间/距离稳定器）；Color Ramp / Color Mapping / Palette / Decompose Palette 节点；Advanced Pixel Art 扩展（抖动渐变、Bayer 抖动工具、Jaggies Remover 去锯齿）；2.2-dev 文本编辑重构。
- **Pro Motion NG 8.0.x**：维护线；8.0.11 起存工程自动写 tileset、lospec 在线色板、Replace/Swap colors。官方页仍标 8.0.11.1 为最新，8.0.12 changelog 未见官方原文。
- **Aseprite 上游 1.3.18.x（2026-07~12）**：时间轴标签分组；2 的幂精灵表 UI+CLI（`-power-of-two-size`）；偏好设置可搜索；Lua API v41（`samerow{}`、save/beforesave 事件）；灰度 PNG 以灰度色板起始；tilemap 复制粘贴与 tileset 解码修复。**核心仍无 autotiling 与 gradient map**（后者靠社区扩展 GradientSprite，含直方图/插值曲线/预设导出为色板）。

### 五维对照（2027-01）
| 维度 | Pixelorama 1.2.x | Resprite 1.33 | LibreSprite 1.3 | PixiEditor 2.1 | Pro Motion 8.0 | Aseprite 1.3.18.7 | game-fx fork |
|---|---|---|---|---|---|---|---|
| autotiling | ✅ 单地形 | ✅ 三形状+Godot 导出 | ❌ | ❌ | ⚠️ 非 terrain 规则 | ⚠️ 手动瓦片 | ✅ fxd.autotile 规则引擎（LDtk 式） |
| 描边 | ✅ 非破坏+可动画 | ✅ Layer Styles | ❌ | ✅ 节点 | ✅ Outline/Border 双模式 | ✅ 1.3 已有 | ⚠️ 跟随上游 Outline 工具 |
| gradient map | ✅ 效果+工具 | ❌ | ❌ | ✅ Color Ramp 节点 | ⚠️ 渐变引擎 | ❌（社区扩展） | ✅ fxd.gradient_map（2027-01-02，OkLab 插值+Bayer 抖动） |
| 调色板精简 | ✅ Palettize | ✅ 采样限色 | ⚠️ | ✅ 节点 | ✅ 色彩约束引擎 | ✅ ColorQuantization | ✅ quantize/errdiffuse/palette.sortPermutation |
| 图集导出 | ✅ CLI 按 tag/layer | ✅ CLI+manifest | ⚠️ | ⚠️ | ✅ | ✅ 2 的幂 | ⚠️ MCP 侧（gab1/BTA），编辑器侧待做 |

### 结论与行动（落到 fork）
1. **autotiling 已成 2026 下半年竞品标配**：Pixelorama 与 Resprite 两个月内先后落地且都以"terrain 规则导出 Godot"为卖点。fork 的 fxd.autotile 是规则引擎超集，下一步是把规则→Godot terrain bits / LDtk 的导出闭环接到编辑器侧（MCP 侧已验证）。**2027-01-01 已落地第一步**：`fxd.autotile_godot`（C++ kernel：`autotileToGodotTerrain` + `renderGodotTres`，src/fork/fx_op.{h,cpp}）把 3×3 规则 pattern 直接映射成 Godot 4 TileSet `.tres` 的 terrain peering bits（0 通配=省略、-1=空白、n>0=地形 n-1），含冲突/动态字段诊断警告；契约测试 + 真机冒烟通过，产物样例 `try/autotile-godot-sample.tres`。剩余：编辑器/MCP 侧调用入口与 (可选) IntGrid 草图→铺贴→导出的一键命令。
2. **gradient map 是六家中最大的功能空白**，且实现成本低（纯函数 kernel）。→ 已落地 `fxd.gradient_map`（2027-01-02）：亮度来源三选（Rec.709 / OkLab L / Value）、OkLab 段间插值、有序 Bayer 硬切抖动（输出只含色标色的像素画语义）、gamma 曲线、三种 alpha 模式。竞品无任何一家有"OkLab 插值 + 硬切抖动"组合。
3. 描边已全行业转向**非破坏性实时跟随**（Pixelorama 可关键帧动画、Resprite Layer Styles、PixiEditor 节点）。fork 短期不做非破坏层效果系统（动文档模型，违反冲突面纪律），保持跟随上游 1.3 的破坏性 Outline。
4. 调色板方向竞品收敛于"量化+限色采样+约束引擎"；fork 已有等价内核，缺 UX 层（精简预览/合并相似色 UI）。
5. 导出层差距在"CLI 按 tag/layer 过滤"（Pixelorama 1.2.5、Resprite 均有）；fork 的 MCP/gab1 侧已覆盖，编辑器导出对话框可后补。
