# aseprite-docs 索引

game-fx 项目文档全集。命名统一 kebab-case `.md`; 治理与路线以 fork-roadmap.md 为唯一权威。

## 路线与治理
- fork-roadmap.md — 总路线图(定位/基调/纪律/阶段/拒绝清单), 唯一权威
- upgrade.md — 上游升级手册(rebase 演练验证)
- AGENTS.md — 在仓库根, 工作区 AI 规则(产品定位/基调指针/C++ 原生化规/缺陷记录规)
- ai-handover.md — 给后续 AI 的项目实感、环境快照、MCP 接入 Runbook 与踩坑提醒(2026-12-28)

## 设计
- mcp-design.md — gamefx-mcp 架构/协议/工具面/红线(历史设计, 部分已被 unified 实现吸收)
- reference-window.md — 参考图工作台设计(以人为主, 三模式状态机)
- gab1-format.md — GAB1 容器格式与实现附录
- design-roadmap-v1.md — 存档: 阶段章节已被 fork-roadmap 取代, L1-L4 分层与 P3/P4 细节仍有效

## 分析与调研
- billybasso-analysis.md — billybasso fork 解析/BTA v3 规格/工作流推断
- competitor-research.md — 像素工具谱系与竞品能力
- branch-and-competitor-features-2027.md — Aseprite 各分支/上游 beta 未打 tag 提交/开放 PR/dacap 实验分支、LDtk 与 Pixel Composer 源码级机制、Pro Motion/GrafX2/Resprite 细节与新付费扩展托管层机制普查及可添加清单（2027-01-02）
- plugins.md — Aseprite 插件与脚本生态取舍指南(注: 文中引用的 PIXEL-ART-TOOLBOX.md 尚未编写)
- mcp-connection-automation-audit.md — MCP 连接自动化/旧缓存清理/默认工具精简/外部 MCP 调研与 C++ 免弹窗+热重载逐条分析(含 §8 落地与 13/13 真机验证记录, 2026-12-28)
- mcp-unified-code-quality-audit.md — 主力 unified MCP 代码质量/逻辑/数学/交互/AI 错码与冗余防御审计(B34–B49, 含 C++ 交叉核验与排除误报清单, 2026-12-28; B49 中 2026-07-28 规范误判已勘误)
- mcp-dynamic-to-static-and-fuzz-research.md — Bun 编译/AOT 真相、V8 动态优化能否转静态源码/二进制、PGO 正反实测、Jazzer/fast-check fuzz 闭环与 9 个外部 MCP/Code Mode 源码启示(B50–B53 与可复用 fuzz 设施, 2026-12-28)

## 构建与运维
- build-pipeline.md — 编译管线/已知坑/优化清单
- bugs.md — MCP 使用缺陷台账(当场记录, 含复现/根因/修复状态)
- aseprite2-ui-mods.patch — UI 打磨补丁(已应用入库)
- aseprite-modern-theme/ — Modern Dark 主题扩展源
- scripts/ — build-headless.bat / build-ui.bat

## 缺失待写
- PIXEL-ART-TOOLBOX.md — 通用像素工具链调研(plugins.md 引用, 待写)
