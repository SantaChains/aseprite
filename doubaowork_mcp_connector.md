# 豆包工作 · Aseprite 自定义连接器登记值

豆包工作 → 左侧「插件·技能·伙伴」→ 插件页右上角「+ 新建」→「新建自定义连接器」

| 字段 | 值 |
|---|---|
| 连接器名称 | `aseprite` |
| 传输类型 | `STDIO` |
| 命令 | `D:\LocalSend\Files\pro\aseprite\aseprite-mcp-unified\aseprite-mcp.exe` |
| 参数 | 留空 |
| 环境变量 | `ASEPRITE_PATH` = `D:\LocalSend\Files\pro\aseprite\build-ui\bin\aseprite.exe`（可选再加 `ASEPRITE_MCP_TOOLS` = `core`） |

保存后若提示「连接器运行失败」，到「管理 → 连接器」点「重新启动」。

可选环境变量：`ASEPRITE_MCP_TOOLS`（默认 `core`，batch 下实测 **26** 个工具、live 连接时 **27** 个；填 `all` 暴露 **82** 个。注意 `tools/list` 只列 26 个，但其余隐藏域工具如 `tilemap_*`、`draw_text` 首次按名调用也会自动启用并执行）。`run_lua` 默认不暴露（服务端需 `ASEPRITE_MCP_ALLOW_LUA=1`，桥端也需勾选 Allow arbitrary Lua code）。

等价 JSON（其他客户端用）：

```json
{
  "mcpServers": {
    "aseprite": {
      "type": "stdio",
      "command": "D:/LocalSend/Files/pro/aseprite/aseprite-mcp-unified/aseprite-mcp.exe",
      "args": [],
      "env": {
        "ASEPRITE_PATH": "D:/LocalSend/Files/pro/aseprite/build-ui/bin/aseprite.exe",
        "ASEPRITE_MCP_TOOLS": "core"
      }
    }
  }
}
```

## 2026-12-28 最新构建与桥状态（已替代旧 U12 警告）

- 上述命令与 `ASEPRITE_PATH` 指向的二进制均已在 2026-12-28 原地重编为最新源码：
  - `aseprite-mcp.exe`：`aseprite-mcp-unified 0.3.0`（含 U9 `luaPathEquals` 语法修复、U11 stdin EOF 自动退出、B12–B16 等全部修复），全量 204/204 测试通过。豆包工作原有的个人连接器（id `542074394626`）指向的就是这条路径，**无需改云端配置即可直接运行最新二进制**。
  - `build-ui/bin/aseprite.exe`：`Aseprite 1.3.18.7-60-g0d9664429`（含 `fxd.autotile` 等最新提交）；`build-cli/bin/aseprite.exe` 同步重编到同版本。
- **GUI 扩展端口已分离，两桥不再互顶（B19 已按官方建议方案 (1) 处理）**：
  - `unified` 桥装在 `build-ui/bin/extensions/aseprite-mcp-unified-bridge/`，`__pref.lua` 固定 **`port = 9123`**（已纠正此前误写 9124 的问题），token 读 `~/.aseprite-mcp-unified/token`，启动自动连接。
  - `gamefx` 桥保留在 `build-ui/bin/data/extensions/gamefx-mcp-bridge/`，端口 **`9124`** 不变。
- **多客户端同时运行（2026-12-28 C1/C2 已升级）**：第一个 server 绑 9123，后续 server 遇到 `EADDRINUSE` **自动回退临时端口并写入端点注册表**（不再直接失联）；桥每 ~4s 扫描存活端点，掉线自动故障转移。默认不抢占其他客户端已连好的健康桥；**需要把 GUI 桥切到当前客户端时，调用工具 `live_status` 并传 `{ claim: true }`**（约 3 秒内桥自动切过来）。
- **自助安装/排障 CLI**（无需 AI 也可直接在终端跑）：
  - 同步桥 + 预写权限 + 写客户端配置：`aseprite-mcp.exe setup --aseprite "D:\LocalSend\Files\pro\aseprite\build-ui\bin\aseprite.exe" --client workbuddy,zcode,minimax`（加 `--print` 只打印配置 JSON，不改文件）。
  - 自检：`aseprite-mcp.exe doctor --json`（本次实测 `ok: true`、`bridgeFilesInSync: true`）。
- **热重载桥代码（无需重启 Aseprite）**：C++ 新增 `app.reloadExtension(name)`，MCP 侧可调用 `reload_bridge` 工具（属 `live_ext` 域，不在默认 26 个列表里但可直接按名调用）。
- 原生免弹窗：game-fx C++ 已对白名单桥目录内脚本直接放行文件/WebSocket 权限（`security.cpp`），全新 profile 也无需手点权限框。
