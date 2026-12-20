# aseprite-mcp-unified

让 AI 助手通过 [MCP](https://modelcontextprotocol.io/) 驱动 [Aseprite](https://www.aseprite.org/) 绘制像素画、动画与精灵表。

统一 facade + 双执行后端：**live 桥接**（操作运行中的编辑器，带 undo/协作）优先，**batch 无头**（持久 worker，可 CI/Docker）兜底。工具 schema、像素文本协议、OKLCH 颜色引擎、安全策略全部共享。

> 设计依据见同级 `../ref/MCP-DESIGN.md`（四参考实现审计与取舍矩阵）。

## 状态

M1（batch 后端 + 核心工具）已落地，对真实 Aseprite 1.3.18 通过 e2e。live 后端、Godot/LDtk 导出等见路线图。

## 快速开始

```bash
npm install
npm run build
# 指定 Aseprite 可执行文件（自建 CLI 或官方安装）
$env:ASEPRITE_PATH = "D:\path\to\aseprite.exe"   # PowerShell
npm start                                         # stdio MCP 服务器
```

MCP 客户端配置（Claude Desktop / Cursor / VS Code 等）：

```json
{
  "mcpServers": {
    "aseprite": {
      "command": "node",
      "args": ["D:/path/to/aseprite-mcp-unified/dist/index.js"],
      "env": { "ASEPRITE_PATH": "D:/path/to/aseprite.exe" }
    }
  }
}
```

### 环境变量

| 变量 | 默认 | 含义 |
|---|---|---|
| `ASEPRITE_PATH` | 自动探测 | Aseprite 可执行文件路径 |
| `ASEPRITE_MCP_BACKEND` | `batch` | `batch`（M1）；`live`（M2） |
| `ASEPRITE_MCP_WORKER` | `1` | batch 下用持久 worker（`0` 回退每调用子进程） |
| `ASEPRITE_MCP_TIMEOUT` | `60000` | 单次操作超时（ms） |
| `ASEPRITE_MCP_ALLOW_LUA` | unset | `1` 才注册 `run_lua`（另需客户端确认，双重 opt-in） |
| `DEBUG` | unset | `true` 输出 stderr 调试日志 |

## 架构

```
MCP client ⇄ stdio ⇄ unified server
                       ├─ tools/      统一 schema + capability 标注
                       ├─ core/       pixelmap / color(OKLCH) / raster(PNG) / security
                       └─ backend/
                           ├─ batch   持久 worker（io.read 循环）/ 每调用子进程
                           └─ live    WS ⇄ Aseprite 扩展（M2）
```

batch 持久 worker 已验证：单 Aseprite 进程经 stdin 逐行接收 JSON 命令、stdout 回 `__MCP_RESULT__` 结果，消除每调用 300–800ms 冷启动。

### 兼容性要点（对照 Aseprite 本体源码核实）

- **调色板 API 跨版本**：1.3.18+ 暴露 `spr.palettes`（按帧列表，1-based），旧版为 `spr.palette` 单数。`get_palette(spr)` helper 先 `pcall` 试单数、失败回退 `palettes[1]`，两版皆可。
- **`json.decode` 返回 userdata**：Aseprite 的 JSON 解码结果是 userdata 而非 table，worker 命令校验须同时接受 `table`/`userdata`（与 sloplink `plugin.lua` 一致），否则误判 "bad command"。
- **静态导出单文件**：多帧 sprite `--save-as out.png` 会写 `out1.png/out2.png`。`export_image` 对 png/jpg/bmp 前置 `--frame-range 1,1`（必须在 `--save-as` 之前）取首帧单图；GIF 保留全帧动画。
- **`Image(w,h,mode)` 参数序**、`Sprite(w,h,mode)` 自动建默认层+cel、`tostring(blendMode)` 返回数字串——均按本体 `src/app/script/*_class.cpp` 核实，规避了 ts-mcp 的参数序颠倒缺陷。

## 测试

```bash
npm test              # 单元测试（pixelmap/color/security/raster）
npm run test:e2e      # 对真实 Aseprite 的集成测试（需 ASEPRITE_PATH）
```

## 路线图

- M1 batch 后端 + 核心工具 + 三层测试脚手架 ← 当前
- M2 live 后端（协议/扩展移植 + guard/autosave/watch/undo + 能力协商）
- M3 算法移植（fx/anim/tilemap/slices/text/quality）
- M4 Godot/LDtk 导出、Lospec、MCP resources/prompts、HTTP 多会话、对称绘画
- M5 打包（npm + .aseprite-extension + Docker）

---

## 致谢 / Acknowledgements

本项目站在四个开源参考实现的肩膀上，审计与取舍详见 `../ref/MCP-DESIGN.md`。衷心感谢以下作者与社区（均为 MIT 许可）：

- **[diivi/aseprite-mcp](https://github.com/diivi/aseprite-mcp)**（Python，包名 `aseprite_mcp`，本地 `../ref/mcp`）
  借鉴：共享 Lua 片段库（`FIND_LAYER` 组路径回溯解析、`NORMALIZE_CEL` 全局坐标重锚定、`ISOLATE_LAYER` 单层隔离）、`draw_rows/read_rows` 像素文本往返、色阶/抖动/补间/lint/tilemap/slices/文本渲染的算法思路、`view_sprite` 多帧标尺网格与 1568px 客户端适配常量、内嵌像素画规则的 instructions、对真实 Aseprite 跑集成测试的方法。

- **[sloplink/aseprite-mcp](https://github.com/sloplink/aseprite-mcp)**（Node + Lua 扩展，本地 `../ref/aseprite-mcp`）
  借鉴：live WebSocket 桥接协议与双向 HMAC-SHA256 认证、sprite guard、自动备份、watch 协作、selection 集成；`pixel_map`（palette + rows + stamps + place + file 侧信道）token 高效协议；OKLCH 感知均匀色阶与光源方向感知的选择性描边；零依赖 PNG 编码器与 critique 五联评审图；server/extension/protocol 版本握手；三层测试体系。本项目的颜色引擎与 PNG 光栅化直接移植自此。

- **[ayigityol/aseprite-mcp](https://github.com/ayigityol/aseprite-mcp)**（TypeScript，本地 `../ref/js-mcp`）
  借鉴：细线像素算法（Bresenham/中点圆）与粗线 `app.useTool` 原生笔刷的双路径取舍、`execFile` 参数数组无 shell 执行、pcall 包裹与结构化结果协议、snake/camel 参数兼容、附 "Possible solutions" 的错误响应。

- **[ilhamdoanggg/aseprite-mcp](https://github.com/ilhamdoanggg/aseprite-mcp)**（TypeScript，本地 `../ref/ts-mcp`）
  借鉴：stdio + StreamableHTTP 双传输思路、`inspect_sprite` 全量状态 dump。其执行层缺陷（Image 参数序、shell 注入等）已在设计文档中记录并规避。

同时感谢：

- **[Igara Studio](https://www.aseprite.org/)** 的 Aseprite 及其 Lua Scripting API——所有能力的根基。
- **Lj Miranda** 的 [Draw Me a Swordsman](https://ljvmiranda921.github.io/notebook/2025/07/20/draw-me-a-swordsman/) 基准，启发了面向 LLM 的像素画工具面设计。
- **[Lospec](https://lospec.com/palette-list)** 社区调色板生态。
- 付费 [aseprite-mcp-pro](https://y1uda.itch.io/aseprite-mcp-pro) 展示了 Godot 同步等特性方向（本项目独立实现，未使用其代码）。

若本项目复用了上述仓库的代码片段，均遵循其 MIT 许可并在此署名。如有遗漏或署名不当，欢迎提 issue 修正。

## License

MIT