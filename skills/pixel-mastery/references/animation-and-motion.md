# 像素动画科学与时序（animation-and-motion）

适用：idle/walk/run/attack/jump/hurt/death 动画设计、动作僵硬或飘、像素沸腾、节拍器感、跨帧色板闪烁时阅读。

## 1. 时间基准与最小可读帧长

- **电影拍数（tick ladder）**：ones 42ms / twos 83ms / threes 125ms / fours 167ms。
- **60Hz 游戏整数帧倍数**：16.7ms 的倍数（33 / 50 / 67 / 83 / 100 / 117 / 133 / 167 ms）。
- **默认精灵基础帧长 100ms**（10fps）；42–50ms 只用于 smear、冲击 snap、瞬发特效帧。
- **最小可读帧长**：
  - 需要玩家看清的姿势：**≥83ms**（2 个电影帧）。
  - 敌人/Boss 可读的蓄力 telegraph：**150–400ms**（Boss 可至 500ms）。
  - 42–50ms 单帧只是潜意识速度感，**绝不能放需要看清的信息**。
- **禁止全动作均匀帧时（节拍器感）**：idle 用静姿长停 + 快呼吸（如 `[300, 100, 100, 100]` ms）；攻击用长短交替（如重型挥砍 `[150, 40, 40, 170, 75]` ms）。风格契约 `forbidUniformDurations: true` 时，`pixel_audit` 的 `animation` 检查会对均匀 durations 报 WARN。

## 2. Spacing（间距）而非堆帧数

- **缓动用位移序列控制**：6 帧移动 12px 用 `1, 2, 3, 3, 2, 1`（ease-in-out），位移之和必须精确等于总位移（`sum == 12`）。ease-out（快出发慢落地）位移占比参考 `33/25/17/12/8/4%`。
- **小于 1px 的位移间隔 = hold（保持原帧）或亚像素渲染**，不要插值出模糊像素。
- **亚像素（Sub-pixeling，源自《合金弹头》Kazuhiro Tanaka）**：慢速/柔性移动不足 1 整像素时，在移动像素**身后一格补相邻明度色阶的浅色**（深红后跟粉红、亮黄后跟淡金），人眼读出半像素移动。仅用于慢速小物体或柔性末端（头发、布边），不可滥用。

## 3. 重量、关键姿势与打击感

- **重量公式**：长蓄力 → 极短爆发 → 中等/较长收招。
- **玩家操控 vs 敌人公平性**（红线区分）：
  - **玩家普攻蓄力 = 0 或仅 1 帧 ≤50ms**（长蓄力会让玩家觉得输入延迟、手感发肉）。
  - **敌人/Boss 攻击必须 telegraph 150–400ms 的清晰剪影变化**（抬手、刀光反色、身体后仰），这是玩法公平信号，不是美术装饰。
- **关键姿势 > 补间数量**：4 帧好关键姿势 > 12 帧平庸补间（Paul Robertson：旧街机 1–2 帧也有力）。先画 3–4 个剪影差异巨大的关键姿势，确认力量感后再补过渡。
- **Smear 禁忌**：只画在向前挥击的 1–3 帧；蓄力帧与收招帧绝不画 smear。
- **挤压拉伸（Squash & Stretch）质量守恒**：压扁 N 像素高度就拉宽 ~N 像素宽度（体积近似不变）。触地 squash 画 **1 张就够**（画 2 张像青蛙跳）。
  - **刚性物绝不 squash**：金属硬币、石头、剑身靠间距表现速度，靠高光反射带角度移动表现转动。
- **弧线运动**：头、手、武器尖端轨迹画辅助层圆点，每帧枢轴点落在弧线上；3 点共线只允许在短促直刺中短暂出现。
- **跟随与次级动作（follow-through）**：头发、披风、尾巴、武器尖端落后主动作 **1–2 帧**，振幅按 `3 → 2 → 1 → 0 px` 衰减，自由末端晚一拍停稳。
  - **静止时也“活着”**：idle 里角色整体微呼吸（躯干 1px 起伏）+ 局部眨眼，不要只有一根孤立手指在动，也不要全身均匀上下浮像水中浮尸（漂浮幽灵/史莱姆除外）。

## 4. 标准动作配方与帧数预算

| 动作 | 推荐帧数与时长 | 关键姿势与位移细节 | 审计参数建议 |
|---|---|---|---|
| 待机 idle | 2–4 帧（大角色 8 帧），静姿停 300–400ms + 快呼吸 100ms（如 `[300,100,100,100]`） | 胸腔 1px 起伏 + 眨眼 1 帧；脚底 y 保持不变（`footDriftPx == 0`） | `churnMax: 0.15`，`footDriftMax: 0`，`paletteLock: true` |
| 走路 walk（侧面 8 帧完整循环） | 8 帧 @ 83–100ms（近腿 4 姿 + 远腿 4 姿） | 四姿 **contact**（跨步最大，前脚跟着地后腿尖蹬地，双臂反相最大摆，跨距约身高 1/3）→ **down**（前膝弯曲承重，臀最低，比 contact 再低 1px）→ **pass**（支撑腿垂直，摆动腿抬至支撑膝旁，**身体最高，最常漏画导致滑步**）→ **up**（蹬地上升）。髋部行程：16px 角色 1px、24–32px 2px、64px 3px（三角形曲线，非正弦） | 检查 pass 帧是否比 contact 高 1–2px；接地点贴合 `groundLineY` |
| 跑步 run | 6–8 帧 @ 80ms 或 4 帧 @ 160ms；接触关键帧可 +25ms | 加入腾空帧（双脚离地）与前倾躯干，跨距大于 walk；手臂大幅弯曲摆动 | `churnMax: 0.45` |
| 跳跃 jump | 4–6 帧（起跳收腿 → 上升 → 滞空展开 → 下落伸展 → 触地 squash → 恢复 2–4 帧） | 参考 Celeste Madeline 碰撞箱 8×11px（角色实际像素可略超出碰撞箱）；落地 squash 1 帧后恢复，落地接触可停 200ms | 跳跃期间脚底 y 故意大幅变化，**关闭 footDrift 报警**（传 `--spec` 把 `footDriftMax` 调大或忽略该项） |
| 攻击 attack | 4–8 帧；玩家例 `[0~50, 40, 40, 120, 80]`，重型 `[150, 40, 40, 170, 75]` | 蓄力剪影清晰 → 挥击帧带 smear → **命中停顿（hitstop）**靠游戏引擎冻结 50–90ms 或重复 1 帧命中帧 → 随挥 → 收招 | 剑尖 Slice pivot 跟随武器移动；smear 色不透明 |
| 受击 hurt | 2–3 帧 @ 50–83ms | 1 帧亮闪/反色 + 后仰剪影 + 击退位移 | 反色用 `pixel_palette.py swap` 或全色阶映射，不用半透明闪 |
| 死亡 death | 4–8 帧非均匀 | 失衡 → 倒地 → 静止 →（可选消散成小簇粒子） | 消散用色阶/簇消散不用 alpha |
| 特效环境（火/水/灯/叶） | 4–8 帧 @ 100ms | **Toyoi 多周期法则**：不同物件用不同循环周期（3 帧与 4 帧、5 帧与 7 帧交错），观众抓不到重合点，画面永远新鲜 | 同场景火把错开起始帧 |

## 5. 防像素沸腾（Boiling）与帧间闪烁纪律

AI 或多轮独立绘制最常见的崩坏：每一帧单独生成/单独量化 → 相邻帧像素颜色狂闪、轮廓游动、体积忽胖忽瘦。

**必须遵守的 5 条：**
1. **锁死跨帧色板**：动画所有帧共用同一色板（`paletteLock` + `lockAnimationPalette: true`）。`pixel_audit` 检查每帧色集合相对第 1 帧的 Jaccard 相似度，锁色板契约下 `<1.0` 直接 FAIL（默认非锁契约 `<0.85` WARN）。
2. **先画 1 张完美关键帧，复制后只改差分**：在 Aseprite 里用 linked cel 或复制 cel 后只移动/重画变化的局部，不要每帧从零重画整个角色（`pixel_map` 的 `frames` 参数只提交变化行）。
3. **禁止对每帧独立跑 k-means 提取色板**：若对参考序列帧清洗，先汇总所有帧像素做一次全局色板提取，再统一 `snap` 到同一 `.hex`。
4. **churn（相邻帧变化率）预算**：idle 应 < 8–15%（审计默认上限 `churnMax=0.45`，idle 场景在 spec 里收紧到 0.12–0.20）；普通动作非必要不换整片明暗色块。
5. **动作分层解耦**：角色身体、武器、披风、表情拆在不同图层，分别 Tag/切片，避免改披风时手抖碰歪角色身体。

## 6. 在 Aseprite / MCP / Lua 中落地帧时长与 Tag

- **Aseprite Lua `frame.duration` 单位是秒**（底层 `duration*1000` 存毫秒）：传 `100` 是 100 秒！必须 `ms / 1000.0`。本技能 `build_scaffold.lua` 参数统一收 `defaultDurationMs` / `durMs`（毫秒），内部自动除 1000，已真机验证。
- **Tag 方向 `aniDir`**：整数 `0=forward, 1=reverse, 2=pingpong, 3=pingpong_reverse`。JSON `meta.frameTags[].direction` 是对应字符串，`from/to` 是 **0-based** 闭区间。
- **`tag.fromFrame` 返回 Frame 对象**：在 Lua 里用 `tag.fromFrame.frameNumber` 拿 1-based 帧号（`pixel_lib.frameNumber` 已封装兼容数字与 userdata）。
- **MCP 工具**：
  - `add_frames` / `copy_frame` / `set_frame_duration`（毫秒参数，B21/U21 已修）
  - `set_tag` 设置动作区间与方向
  - `pixel_map` 传 `frames: [{frame, rows, palette?}]` 一次事务画多帧（U23 已修，单事务单保存）
  - `compare_frames` / `lint_sprite` 做单帧快速检查，跨帧美术审计用本技能脚本。

## 7. 验收命令

```bash
# 1. 直接对 Aseprite 导出的 GIF 或多帧序列帧 PNG（--sheet 网格图）做全量跨帧审计
uv run scripts/pixel_audit.py anim.gif --substyle arcade-90s --strict --json-out anim_audit.json --report-dir audit_out

# 2. 对横向/网格 PNG 图集按 cell 切帧并检查非均匀帧时
uv run scripts/pixel_audit.py sheet.png --sheet --cols 4 --cell-w 32 --cell-h 32 \
  --durations 300,100,100,100 --spec my-spec.json --json-out report.json

# 3. 生成相邻帧 diff 红标图和胶片条，专门查局部漂移与循环闭合
uv run scripts/pixel_pipeline.py anim-check sheet.png --cols 4 --cell-w 32 --cell-h 32 --durations 300,100,100,100 --out-dir anim_out
```
读 `report.json` 时看 `checks.animation` 的 `details`：`minPaletteJaccardVsFrame0`、`maxChurn`、`footDriftPx`、`durationsMs`、`uniformDurations`；`sampleCoords` 指向问题帧中的坐标，`worstFrameIndex` 给出最差帧序号。
