GAB1 v1 实现细则（gamefx-mcp 0.5.0 / 扩展 0.9.1，2026-12-20）
规格母本：research/bta-export-guide.md §6.3。本文件记录落地时确定的细节，读写两侧以此为准。

== 来源分工 ==
图集矩形/裁剪偏移：官方 ExportSpriteSheet（ui=false, type=packed, trim=true,
splitLayers=true, dataFormat=json-array, borderPadding=1, shapePadding=1）。
结构权威源：扩展 H.export_gab1 的 Lua dump（layers 含组树/visible/blend/opacity、
tags 含 aniDir/repeats/fps、slices 含 bounds/center/pivot、durations ms、palette RGBA）。
不依赖 JSON 的 meta.layers/frameTags/slices 是否被 Lua 命令映射（listLayers 等参数
已传但仅作冗余校验思路，转换器以 Lua dump 为准）。
隐藏图层：导出事务内强制 isVisible=true，命令执行后同事务内还原；pcall 失败靠事务回滚。
导出期间活动帧钉到 1（slice bounds 读当前帧 key），结束还原原活动帧。

== 文件布局（全小端）==
header 16B: char[4]="GAB1", u16 version=1, u16 flags=0, u32 crc32, u32 sectionCount
段表 12B×n: { u32 id(fourcc LE), u32 offset(自文件起), u32 size }
段顺序固定: META LAYR "IMG " "CEL " "TAG " SLIC "PAL "（fourcc 含空格补齐）
string 编码: u32 字节长(不含 NUL) + UTF-8 字节 + 1 字节 NUL
crc32: IEEE 表驱动，计算时 crc 字段置 0，算完回填 offset 8

META: u16 canvasW, u16 canvasH, i16 originX=0, i16 originY=0, u16 frameCount, u16 defaultDurationMs(帧1)
LAYR: u32 count; 每项 u32 id, u32 parentId(无父=0xFFFFFFFF), u8 visible, u8 blend, u8 opacity, string name, string role(v1 恒 "")
IMG : u32 count; 每项 u32 id(=json frames 下标), u16 x,y,w,h(图集矩形), i16 trimX,trimY(spriteSourceSize), u16 logicalW,logicalH(sourceSize)
CEL : u16 frameCount, u16 layerCount, u16[frameCount×layerCount] 行主序(帧优先), 0xFFFF=空
TAG : u32 count; 每项 string name, u16 from, u16 to(0-based 闭区间), u8 direction(aniDir 原值), u8 loop(repeats=0→255 无限, 否则 min(repeats,254)), u16 fps
SLIC: u32 count; 每项 string name, i16 x,y, u16 w,h, i16 pivotX,pivotY, u8 nine[4]=左/上/右/下边距(由 center 矩形换算, 无 center 全 0)
PAL : u16 count; count×u8[4] RGBA（帧 1 调色板）

== 样张名解析 ==
json-array frames[].filename 形如 "Sprite (Layer 1) 0."（单图集 packed 时扩展名为空）
或 "base (layer) N.png"。正则 /^(.*) \((.*)\) (\d+)(?:\.[^.]*)?$/。
layer 名不在 Lua dump 中 → 报错（计数不一致宁可失败不产错资产，guide P0 约束）。
rotated=true → 报错（v1 不支持旋转）。

== 确定性与原子性 ==
遍历顺序固定：layers 走树序、frames 按 json 数组序、tags/slices 按 sprite 序、palette 按索引序。
不写时间戳、不写绝对路径。实测同工程两次导出（含隐藏层）逐字节一致。
写出：同目录 <path>.tmp-<pid> → rename。伴随图集 PNG 同法原子写 <base>.png。

== 验收记录（e2e phase8）==
452B 样本：7 段全在、crcOk=true、CEL 2帧×2层、TAG idle、SLIC hitbox、隐藏层行保留。
dump 回读与写侧字段一一对应（src/gab1.ts parseGab1）。

== 未做（P3）==
TILES/UDAT/EVT 段、role 路由、调色板逐帧序列、旋转样张、extrude。
段表允许旧读取器跳过未知段，追加不破坏兼容。