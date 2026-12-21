# FIELD-TEST ISSUES

真实负载实测中发现的缺陷台账。来源：2026-12-21 经 MCP HTTP 协议驱动一次完整海报创作（initialize、create_sprite、pixel_map 32000 像素、export_image、多轮读回与导出）。每条附根因与修复提交。

## I1 frame-range 索引基准错位，静态导出全黑 — 已修复 1b97de4

现象：export_image 返回 success 但产物是 216 字节的纯黑 PNG；直接命令行同文件导出正常。

根因：本构建的 `--frame-range` 是 0-based，`1,1` 指向不存在的第二帧；Aseprite CLI 对空区间 exit 0 且不写任何像素，工具层未校验产物，静默失败。export_tag 用 Lua 1-based frameNumber 直接拼 CLI 参数，同样错位。

修复：export_image 用 `0,0`；export_tag 做 `from-1,to-1` 换算并注明两侧索引语义。教训：EULA 之外的 dev 构建行为差异必须实测，不能沿用官方 build 的经验值。

## I2 HTTP 跨机测试不可达且无鉴权 — 已修复本轮

现象：跨机测试 MCP 与软件连接时，HTTP 服务绑死 127.0.0.1 无法从另一台机器访问；且 HTTP 通道无任何鉴权，一旦改为监听 LAN 即裸奔。

根因：设计时只考虑本机 stdio 场景，listen 地址硬编码，无鉴权层。

修复：startHttpServer 增加host 与 authToken 选项；index.ts 新增 ASEPRITE_MCP_HTTP_HOST，非回环绑定时强制要求 token（token --new 生成），请求经 Authorization: Bearer 或 x-mcp-token 校验，401 拒绝。跨机测试标准流程：本机跑 `--http` 加 `ASEPRITE_MCP_HTTP_HOST=0.0.0.0`，客户端带 token。

## I3 Aseprite 路径缺失无启动期检查 — 已修复本轮

现象：服务启动横幅显示 aseprite=aseprite，直到第一次 tools/call 才报 spawn aseprite ENOENT，定位成本高。

根因：detectAsepritePath 的候选分支返回未验证的裸名，启动期不校验存在性。

修复：main() 启动即 existsSync 校验，缺失时打印 ASEPRITE_PATH 设置方法与典型构建路径后退出。

## I4 CLI 导出零字节产物静默成功 — 已修复本轮

现象：与 I1 同源。Aseprite CLI 对某些失败场景 exit 0 且不落盘，工具层无从感知。

根因：export_image 只透传 exit code。

修复：导出后 existsSync 校验产物，缺失即 fail 并给排查建议。

## 非缺陷观察

1. pixel_map 一次 32000 像素 32KB payload 往返顺畅，协议容量满足 128-512px 工作负载，无需分块。
2. batch worker 模式下多工具串行稳定，海报四轮重绘无竞态。
3. draw_pixels 与 pixel_map 双入口分工合理，大图一律走 pixel_map。
