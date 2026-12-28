# 用户逆向学习风格库（learned）

这里存放用 `pixel_study.py --save` 从参考图逆向出的自定义风格契约，供跨项目复用。
初始状态：`index.json` 为 `{"styles": []}`，不含测试产物。

## 生成一个学习风格（以下命令均在技能根目录 `SKILL.md` 所在目录执行）

```bash
# 方式 A：先输出到临时目录审查，不写入本库
uv run scripts/pixel_study.py ref.png --name my-style --palette-size 16 --out ./style_out

# 方式 B：写入本目录 learned/<slug>/ 并自动更新 index.json
uv run scripts/pixel_study.py ref.png --name my-style --palette-size 16 --save
```

## 目录结构（每个学习风格）
```
learned/<slug>/
├── style-profile.json   # 可直接喂 pixel_audit.py --spec 的风格契约（含 paletteFile 相对路径）
├── palette.hex          # OKLab medoid 提取的 1× 逻辑色板
├── palette.gpl          # GIMP/Aseprite 可导入色板
├── logical_1x.png       # 还原后的 1× 逻辑像素图（众数块降采样，非均值模糊）
└── study_sheet.png      # 逆向诊断图
```
同时 `learned/index.json` 会追加 `{ "id", "name", "source", "profile", "paletteSize" }` 条目。

## 使用方式
```bash
# 按名字作为 substyle 引用（resolve_substyle 支持）
uv run scripts/pixel_audit.py new_asset.png --substyle my-style

# 或直接按 profile 文件路径（paletteFile 相对 style-profile.json 解析）
uv run scripts/pixel_audit.py new_asset.png --spec references/styles/learned/my-style/style-profile.json
```

## 使用纪律
1. 逆向得到的是**参考图自己的实测阈值**（默认 `paletteLock: false`、容差放宽），先画 1–2 个资产测试贴合度，再手动收紧 `paletteLock: true`、`maxColors`。
2. 参考图若是放大图（如 3× 放大到 192×192），审计器不会自动降采样——请在 **1× 逻辑尺寸**上审计新资产。
3. 删除学习风格时，同时删除 `learned/<slug>/` 目录与 `index.json` 中对应条目。
4. 本目录**禁止存放测试临时风格**（测试产物放项目 `try/` 目录，不入库）。
