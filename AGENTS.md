MCP 绘画项目全部收纳进try文件夹中.

产品定位: 主产品 = 本仓库的 game-fx(Aseprite 定制 fork, 软件 UI/渲染/绘画/动画/地图/瓦片全系统打磨自研, 同时持续吸收官方上游, 分层 L1-L4+季度 merge). 配套产品线 = 自研扩展插件体系(不止一个扩展, 覆盖皮肤/主题/工具/参考图工作流等一切可扩展面, 独立分发, 兼容官方版). 其中 gamefx-mcp(MCP 服务器+桥扩展)专司 AI 接入, 只是扩展体系中的一员, 不代表扩展体系全貌.

项目基调与总路线图见 aseprite-docs/fork-roadmap.md: 深化像素绘画/动画/地图设计/瓦片四域(借鉴 LDTK/Pixel Composer/Pixel Studio), 停靠面板/深度预览渲染器等自研演进.

高性能功能(旋转/像素化/量化/缩放/色彩分析等)验证通过后, 必须在程序源码里做原生 C++ 实现, 不得停留在 Lua/脚本层损耗性能; 迁移路径与清单见 aseprite-docs/build-pipeline.md §4 与 reference-window.md §6.

使用 MCP 过程中发现的缺陷或 bug, 及时记录到 aseprite-docs/bugs.md(含复现步骤/根因/修复状态), 不许只留在对话里.
