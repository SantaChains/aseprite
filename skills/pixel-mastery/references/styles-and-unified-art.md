# 统一风格、子风格契约与独特风格创造（styles-and-unified-art）

适用：多资产风格不统一、选风格、跨风格混合、把参考作品逆向成风格契约时阅读。

## 1. 四大风格漂移（为什么看起来像四个没说过话的画家拼的）

1. **描边漂移**：角色全黑边、道具无描边、UI 彩边。→ 锁 `outlinePolicy`（`full-dark`/`selout`/`none`）与描边色 hex。
2. **色带端点漂移**：每张图各配一套黑和一套白、色温各异。→ 全局共享 `.hex` 主色板与材质 ramp 端点。
3. **像素密度漂移**：角色 32px 用 1px 颗粒，背景用 2×2 或 128px 画布硬缩的像素（mixels）。→ 锁 `logicalResolution`、PPU 与 tile/角色像素尺寸。
4. **细节预算倒挂**：背景树叶画满噪点，主角武器却大平涂。→ 焦点处簇密、非焦点处平涂（背景细节频率低于前景）。

附加漂移：**显示缩放策略漂移**（屏幕非整数缩放把像素方块拉成宽窄不一）——引擎必须 Nearest 过滤 + 整数 viewport 缩放。

## 2. 双层风格机制：Art Bible（项目级）+ PixelSpec（资产级）

### A. 项目级 Art Bible（锁定全局，永不随单张漂移）

**三条艺术指导支柱（Art Pillars）**（Dead Cells 范式）：
1. 明度/色彩铁律（例：“亮度是稀缺资源，全片 Low-key，只允许炉火与红围巾高饱和”）。
2. 文化/材质母题（例：“湿黑玄武岩、锈蚀铁钉、圆拱石龛与炼金圆环”）。
3. 玩法—视觉联动（例：“室内互补对比、室外类似色；可交互物一律最锐 1px 边 + 唯一强调色”）。

**七大技术锁（缺一不可）**：
- `logicalResolution` 与 PPU：逻辑分辨率（320×180 = ×6 到 1080p）与像素/米。
- `palette` + 语义角色：全局 `.hex` 文件；指定 `outlineHex`、`hazardHex`、`pickupHex`、`uiAccentHex` 与各材质 ramp。
- `gridAndScale`：tile 尺寸（16/32）、标准角色身高 px、允许整数倍率、引擎 Nearest。
- `outlinePolicy`：`full-dark` / `selout` / `none` + 内部结构线色规则（内部用本地暗色 ramp 第 0 阶，不用纯黑）。
- `lightAndShadow`：唯一主光方向（默认左上）、ramp 阶数、terminator 软硬、反光强度、投影长度上限。
- `ditherAndAAPolicy`：允许抖动的区域与图案（例：“仅天空与 >32px 石面过渡，禁误差扩散”）；AA 规则（“仅 ≥3px 内部台阶、禁 45°、禁外轮廓贴透明 AA”）。
- `animationPolicy`：基础 tick（83ms 或 100ms）、各动作帧数/时长预算表、禁均匀帧时规则。

另配：**参考图板 + 反例板**（5–15 张参考，每张标“学什么/不学什么”；3–5 张明确反例）、**Forbidden/Must-not 清单**（禁 JPG、禁 1.5× 缩放、禁纯黑内描边、禁超色数、禁平滑系统字体）、**量产可行性检验**（每条规则问“画 100 张资产要多久？”）。

### B. 资产级 PixelSpec（每个资产开工前必填的 12 行契约）

```json
{
  "name": "knight_idle",
  "styleRef": "project-art-bible.json",
  "substyle": "snes-16bit",
  "canvas": [32, 32],
  "subjectHeightPx": 26,
  "view": "side-left",
  "proportionsHeads": 3,
  "light": { "direction": "top-left", "ratio": "hard", "rampSteps": 4 },
  "paletteLock": true,
  "paletteHexFile": "palette.hex",
  "maxColors": 14,
  "outline": "selout",
  "outlineHex": "#231b2e",
  "dither": "none",
  "aa": "internal-selective",
  "minClusterSize": 2,
  "silhouetteShapes": ["尖顶头盔", "宽肩披风", "向前斜指长剑"],
  "animation": { "tags": { "idle": { "frames": 4, "durationsMs": [300, 100, 100, 100], "loop": true } }, "groundLineY": 29 },
  "mustNot": ["background", "text", "soft alpha", "neon pink", "pure black outline inside"]
}
```

字段兼容说明（`pixel_common.build_effective_spec`）：
- 若 `palette` 为空，脚本会自动读 `paletteFile` 或 `paletteHexFile`，且**相对路径相对该 spec 文件所在目录解析**。
- `pixel_audit.py --spec file.json` 会把 spec 覆盖到默认阈值上；`light` 字段若在 spec 里写成对象 `{direction: ...}` 不会被审计器识别——**给审计器的 spec 顶层 `light` 必须是字符串**（如 `"top-left"`），上面的 `light` 对象仅作人类 Brief 存档，喂审计前拍平成 `"light": "top-left"`。
- `paletteLock: true` + 色板加载成功时：任何离板像素（OKLab 最近色距离 > 0.004）→ `palette` 检查 **FAIL** 并给出坐标。超 `maxColors` 只有在 `hardColorBudget: true` 时才会在 paletteLock 下 FAIL，否则只 WARN。

## 3. 风格探索与“独特风格配方”

- **Style Tile 先行，不直接量产**：做一张包含 ①主角中性立姿 ②一块环境局部 ③一个 UI 元素（按钮/血条）④可见色板色条的同图小样，出 **3 个方向截然不同**的方案（例：A GB 4 色硬簇 / B 暮色 Low-key hi-bit / C 暖铜版纸 1-bit 排线），同尺寸同审计对比可读性后锁为项目 `@style` 锚点图。
- **独特性公式**：
  `独特性 = 非默认色板/明度策略（如无纸白暮色、C64 怪诞 16 色） × 具体文化/材质/职业母题（如拜占庭圣像金底 × 东欧木刻黑线） × 一项反常规形式规则（如全作品零外描边只靠色温分界） + 贯穿全局的视觉锤（2–3 个形状母题）`。
  - 3 个约束必须互不冲突：若“暖色怀旧色板”与“冷青赛博霓虹”硬凑，画面只会撕裂。
- **跨风格混搭的安全边界**：可以“**借 A 的笔触语法 + 用 B 的硬件色板**”（例：用 `snes-16bit` 的 selout 与色带雕塑感 + `pico-8` 16 色板 → 新建自定义 spec，`palette` 设为 `pico-8`、`outline` 设为 `selout`）。**不要借硬件数量约束却不守它的色板**（NES 风格却用 32 色板）。

## 4. 20 套内置风格契约（`references/styles/presets/<id>.json`）

直接用于：
```bash
uv run scripts/pixel_audit.py asset.png --substyle <id> --strict
# 或作为基准再叠加自定义色板：
uv run scripts/pixel_audit.py asset.png --substyle <id> --palette path/to/custom.hex --palette-lock
```
注意：`--palette` 覆盖色板时，`paletteLock` 默认取该风格卡的值（本包 20 张卡全部为 `paletteLock: true`）；只想警告不 FAIL 时加 `--no-palette-lock`。

| # | id | 别名示例 | 模式 | 色板来源 | maxColors / hardBudget | 描边 / AA | 抖动 (ditherPatchMax) | 特征与适用 |
|---|---|---|---|---|---|---|---|---|
| 1 | `bit-1` | `1bit`, `monochrome` | STRICT | `bit-1`（2 色） | 2 / 是 | `none` / `none`(0.015) | `selective` (0.35) | 黑白 Notan、负空间、簇纹理；Minit 类 |
| 2 | `gameboy-dmg` | `gb`, `dmg`, `gbm-4color` | STRICT | `game-boy-dmg`（4 色橄榄绿） | 4 / 是（单精灵建议 3 可见色） | `full-dark` / `none` | `selective` (0.30) | 手摆棋盘纹理、深绿实边、背景让位 |
| 3 | `nes-8bit` | `nes`, `8bit`, `famicom` | STRICT | NES 2C02 母板 53 色内联 | 4 / 是（单精灵预算；整屏另设） | `full-dark` / `none` | `selective` (0.20) | 平涂大色块、零 AA；另记 8×8 属性表 ≤3 可见色限制 |
| 4 | `snes-16bit` | `snes`, `16bit` | STRICT（色板借 R64） | `resurrect-64` | 16 / 是 | `selout` / `internal-selective` (0.12) | `none` (0.12) | 冷紫暗暖黄亮、短色带雕塑；建议量产时换提取自游戏的 15 色板 |
| 5 | `genesis-md` | `genesis`, `megadrive`, `md` | STRICT | 16 色 MD 风子集内联 | 16 / 是 | `full-dark` / `none` (0.02) | `ordered` (0.35) | 硬黑轮廓、可见 2×2 棋盘、金属冷反光 |
| 6 | `pc98-dos` | `pc-98`, `dos`, `vga` | STRICT | PC-98/VGA 16 色内联 | 16 / 是 | `full-dark` / `internal-selective` (0.12) | `heavy` (0.60) | 高纯 16 色、棋盘造色、旧作东方/CG 感 |
| 7 | `cga-retro` | `cga` | STRICT | `cga-mode-4-palette-1` | 4 / 是 | `none` / `none` | `heavy` (0.70) | 青品红白或绿红黄硬撞，禁混两套 4 色板 |
| 8 | `pico8` | `pico-8`, `lexaloffle` | STRICT | `pico-8`（16 色） | 16 / 是 | `any` / `none` | `selective` (0.35) | **全屏 16 色**、128×128、跨色系跳色与 4×4 填充图案 |
| 9 | `dither-heavy` | `dither` | INSPIRED | `dawnbringer-32` | 32 / 是 | `selout` / `internal-selective` (0.18) | `heavy` (1.0) | 大画布受控有序抖动塑造大气与材质（≥64×64） |
| 10 | `isometric-eboy` | `isometric`, `iso`, `eboy` | INSPIRED | 32 色城市色板内联 | 32 / 是 | `none` / `none` (0.02) | `none` (0.08) | 严格 2:1 台阶（Type 2），三面明度分明，模块化城市 |
| 11 | `pixel-noir` | `noir`, `high-contrast` | INSPIRED | 6 灰 + 4 猩红强调 10 色 | 10 / 是 | `full-dark` / `none` (0.02) | `selective` (0.25) | 极黑墨块与留白，强调色 <5–8% |
| 12 | `luminous-hd` | `luminous` | INSPIRED | `aap-64` | 40 / 否（色板仍锁） | `selout` / `internal-selective` (0.22) | `selective` (0.20) | 深暗底衬离散色环辉光（禁半透明光晕） |
| 13 | `hi-bit-modern` | `hi-bit`, `dead-cells` | INSPIRED | 32 色高对比色板内联 | 32 / 否（色板仍锁） | `selout` / `internal-selective` (0.25) | `none` (0.12) | Dead Cells/Eastward 现代动作，强关键帧非均匀帧时 |
| 14 | `clean-flat` | `flat`, `clean` | INSPIRED | 16 色干净暖色板内联 | 16 / 是 | `selout` / `internal-selective` (0.12) | `none` (0.10) | 大色块干净闭合簇、商业休闲与图标 |
| 15 | `roguelike-tiles` | `roguelike`, `dungeon` | INSPIRED | 16 色大地色板内联 | 16 / 是（16×16 瓦片可传 `--max-colors 8`） | `selout` / `none` (0.02) | `none` (0.10) | 小格瓦片与图标，可读性第一，须过 seam-check |
| 16 | `handheld-dither-noir` | `mono-noir`, `downwell-like` | INSPIRED | `grayscale-4` | 4 / 是 | `none` / `none` | `heavy` (1.0) | 4 灰网点铜版/剪纸叙事（换纯黑白传 `--palette bit-1 --max-colors 2`） |
| 17 | `pastel-dream` | `pastel`, `cozy` | INSPIRED | 20 色粉彩奶油色板内联 | 20 / 是 | `selout` / `internal-selective` (0.15) | `none` (0.12) | 低刺激粉紫/薄荷色域（`minDynamicRange` 0.22），深紫褐代黑边 |
| 18 | `arcade-90s` | `arcade`, `cps2`, `neogeo` | INSPIRED | 32 色街机色板内联 | 32 / 是 | `full-dark` / `internal-selective` (0.25) | `selective` (0.28) | CPS-2/街霸肉感硬切高光 + 排线过渡；非均匀时长 |
| 19 | `monochrome-ramp` | `mono-ramp` | INSPIRED | 暗紫 6 阶 ramp 内联（可换任意单色 ramp） | 6 / 是 | `any` / `none` (0.02) | `selective` (0.30) | 单色相明度极限练习；换色调用 `ramp` 重新生成 |
| 20 | `hd2d-sprite` | `hd2d`, `octopath` | INSPIRED | 32 色立体奇幻色板内联 | 32 / 否（色板仍锁） | `none` / `none` (0.03) | `none` (0.08) | 像素精灵本体干净硬边，bloom/景深交引擎后处理 |

## 5. 参考作品逆向：把任意风格变成可复用契约

不知道参考图属于哪一类、或用户给了“照这个风格画”的参考图时，**先逆向再画**，不要凭形容词猜：

```bash
# 1. 逆向出风格档案（放在临时目录先看报告）
uv run scripts/pixel_study.py ref.png --name my-ref-style --palette-size 16 --scale auto --out out_style

# 2. 确认色板与视觉指纹后保存到技能库 learned（后续可直接用名字引用）
uv run scripts/pixel_study.py ref.png --name my-ref-style --palette-size 16 --save

# 3. 用逆向出的契约审计新资产（1× 逻辑尺寸）
uv run scripts/pixel_audit.py new_asset.png --substyle my-ref-style --strict
# 或直接指定 profile 文件路径（paletteFile 相对 profile 目录解析）：
uv run scripts/pixel_audit.py new_asset.png --spec out_style/style-profile.json
```

`style-profile.json` 内容：原生像素倍率 `scale` 与置信度（`exact`/`estimated`/`native-1x`）、`palette: "palette.hex"`、建议 `maxColors`、`outline` 策略、`aa`/`aaRatioMax`、`dither`/`ditherPatchMax`、`light` 方向、`minDynamicRange`、实测簇/对称/色带数据 `measured` 与 `rampAnalysis`。同目录还输出 `palette.hex/.gpl`、`study_sheet.png` 与 **`logical_1x.png`（众数块降采样还原出的 1× 逻辑图）**。
- **重要**：审计器在传入图像的**原生像素网格**上测量，不会自动按 `spec.scale` 降采样。若参考图是 3× 放大图，用输出的 `logical_1x.png` 或按逻辑 1× 画的新资产配合 profile 审计。
- 逆向阈值默认是**参考图实测值附近放宽**（`paletteLock: false`），避免误杀原作者的个人习惯；若要把色板变成硬约束，把 profile 的 `paletteLock` 改为 `true`。
