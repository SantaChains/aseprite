gamefx-mcp 缺陷与 Bug 日志(常设文档)
规则: 使用 MCP 过程中发现的任何缺陷/bug, 当场记入本文档(复现步骤/
根因/修复状态), 不许只留在对话里。修复后在条目标 [已修] 并注明方式。

========================================================================
2026-12-22 首轮实弹(漫画 UI 绘制任务)
========================================================================

B1 [严重][已修] bucket 工具名未翻译
    复现: gamefx_draw tool="bucket" => "invalid tool specified in
          app.useTool()"
    根因: handlers.lua H.draw 把公开名直接透传 useTool; Aseprite 合法名
          为 paint_bucket (airbrush 同理)
    修复: H.draw 加 toolNames 翻译表(GAMEFX MOD, handlers.lua)

B2 [严重][已修] export file 调用不存在的 API
    复现: gamefx_export action=file => "Field saveFileAs does not exist"
    根因: Sprite userdata 无 saveFileAs 方法; 正解为
          app.command.SaveFileAs{ filename=..., ui=false }
    修复: H.export 改用 SaveFileAs 命令; 实测导出成功
    教训: 该分支此前从未被真实测试——每个工具分支至少跑一次真任务

B3 [严重][已修] GAB1 导出对单帧精灵必炸
    复现: 任意单帧精灵 action=gab1 => "Cannot parse split-layer sample
          name: xxx (Layer 1).aseprite"
    根因: src/gab1.ts SPLIT_RE 强制要求 " <帧号>" 段; ExportSpriteSheet
          在 frameCount==1 时省略帧号 => 正则永不匹配(作者只用多帧测过)
    修复: 帧号改可选, 缺省 0; 两种文件名案例验证通过;
          dist/gamefx-mcp-v051.exe 已含修复

B4 [轻微][开放] new_sprite colorMode 参数被静默忽略
    复现: colorMode="rgba" 返回 colorMode="rgb"
    状态: 未修; 要么实现要么 schema 收紧

B5 [严重][已修] 扩展缺 categories/contributes 声明 => plugin.lua 不执行
    复现: 扩展安装后 MCP Bridge/参考图命令全部不出现, prefs 不持久化
    根因: package.json 缺 "categories":["Scripts"] 与
          "contributes":{"scripts":[{"path":"./plugin.lua"}]} =>
          aseprite 加载了扩展元数据但没有任何可执行入口
    修复: 补全声明(对齐 sloplink 原版)

B6 [严重][已修][复发两次] 追加 Lua 代码落在 return H 之后
    复现: handlers.lua 语法错 "<eof> expected near 'local'" =>
          require 失败 => 扩展脚本完全不执行且无显眼提示
    根因: 用 cat >> / sed 行号手术追加代码, 视野只有尾部
    修复: 追加前先删旧 return H, 追加后再补回
    教训: 编辑扩展 Lua 一律 Read+Edit 工具, 禁止盲删行号/管道追加

========================================================================
2026-12-23 参考图工作台(refwindow M1)
========================================================================

B7 [中][开放] new_sprite colorMode 之外的静默归一
    (同 B4 类: 参数与返回不一致, 建议统一处理)

A1 [别扭][开放] view/critique 16384px 上限不自动分块
A2 [别扭][开放] bucket 无填充量反馈/上限(曾致全画布洪水, 修复耗 20 次
    clear; autosave 备份救场)
A3 [别扭][开放] text 溢出容器无提示(COMBO x64 66px > 气泡 62px)
A4 [别扭][开放] batch draw op 参数嵌套易写错(args.args 双层)
A5 [别扭][开放] 会话恢复不重开上次文件(sprites=[] 需手动 open)

========================================================================
记录格式: 编号 | 严重度 | 状态 | 一句话标题
          复现 / 根因 / 修复(或建议)
严重度: 严重(功能不可用/丢数据) > 中(功能受限) > 轻微(体验)
