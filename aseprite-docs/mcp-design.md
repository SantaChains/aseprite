gamefx-mcp 设计文档(结合四家所长的 Aseprite MCP)
成文: 2026-12-20
前置: design-roadmap-v1.md 的 P3 章节; billybasso-aseprite-analysis.txt
仓库定位: 与 game-fx fork 配套的 MCP 服务器, 也是独立可用的通用 Aseprite MCP
名字暂定 gamefx-mcp, 仓位置 D:\LocalSend\Files\pro\gamefx-mcp(fork 外独立仓库,
便于给原版 Aseprite 1.3 用户使用 —— 依赖仅 Lua 扩展时不触碰 EULA 红线)

========================================================================
0 一句话定位
========================================================================

让 AI 客户端(Claude Code/Cursor 等)既能"陪着美术在开着的 Aseprite 里
 live 作画"(WS 桥模式), 也能"批量加工文件管线"(无头模式), 工具面取
四家之长但按 action 分组控制上下文开销, 走 Bun 1.5 AOT 编译单文件分发。

========================================================================
1 四个现有 MCP 的对比结论(2026-12-20 逐仓深析)
========================================================================

                   aseprite-mcp   mcp(Py)    js-mcp     ts-mcp
传输               stdio+WS桥     stdio      stdio      stdio/HTTP
驱动方式           live 桥        CLI每调用  CLI每调用  CLI每调用(阻塞)
工具数             22(+1门控)     123        43         18
模型能看图         是(自带PNG)    是(PIL)    否         否
撤销/会话守卫      有             无         无         无
测试               真插件真WS e2e 175真集成  仅单测     仅单测
License            MIT            MIT        MIT        MIT

赢家与可取:
- aseprite-mcp(sloplink)是架构最优解, 整体采纳为基座:
  * WS 桥 + HMAC-SHA256 双向 nonce 挑战(令牌不过线), 协议版本门控,
    5s 认证超时, 断连重连(1-5s 退避), 新连接替换旧连接
  * 会话模型: 精灵会话 id(s1..)+ expect 守卫(防画错标签页),
    sprites 列表/选择, changes 独家"美术手动改动监视"(Lua 侧扁平化
    diff), selection 非矩形掩码, 服务器侧去抖自动备份(SaveFileCopyAs,
    保留 5/14 天/200MB)
  * 性能形状: 每命令一次 WS 往返(本地亚毫秒), batch 一次 MCP 调用
    (帧钉住, 部分失败报告到操作级), 永不逐像素往返
  * 自研零依赖 PNG 编码器(server.mjs:781, CRC32+deflateSync)——
    Bun 可直接复用
  * run_lua 双重门控(env + 桥对话框勾选)是正确的危险能力暴露方式
- mcp(Python)是工具深度之王, 选择性移植后按 action 分组:
  tilemap(建层/tileset/draw_on_tile 自动追加/set_tiles/get_tile_at),
  slices+九宫格中心/pivot, 文字栈(字体发现/测量/锚点/描边/阴影,
  位图字体经 font.json+TTF 转像素 run——Aseprite Lua 无文字 API),
  动画深度(tags/cel 生命周期/tween 缓动/振荡/传播), 分析套件
  (compare_frames 带边界框 diff/get_bounds/lint_sprite 杂点检测/
  get_color_stats/洋葱皮渲染), validate_scene/audit_animation 质检,
  copy_layers_between_sprites 跨文件装配, 19 混合模式, 复古调色板
  预设+原生量化封装; 它的 RLE 像素 run {y,x0,x1,colorIdx} 是最好的
  线格式紧凑化; CLI 导出+PIL 合成标注图(棋盘格/网格/标尺)的呈现
  思路值得吸收(但我们要自绘, 不引 PIL)
- js-mcp 的错误 UX 采纳: isError 结果附"Possible solutions:"清单
- ts-mcp 证明 streamable HTTP 模式有需求, 但其单 transport 多会话
  共享是 bug; 我们 HTTP 模式必须每会话一个 transport

四家共同的/各自的反面教材(新 MCP 的红线):
- CLI 进程每调用数百 ms 起步, 无撤销无活状态——只配做批量导出模式,
  不配做交互主力(四家之三的通病)
- execSync 阻塞事件循环(ts-mcp)
- 数字参数未验证直插 Lua 字符串 = 注入向量(js-mcp luaColor, ts-mcp
  坐标); 所有生成 Lua 必须 pcall 包裹+数值边界校验
- 打印了却没人检查的 [ [OK]] 标记(ts-mcp); 按索引寻址图层(ts-mcp)
- 默认覆盖保存无备份(js/ts); 字符串约定当错误通道不设 isError(Py)
- 123 个扁平工具烧穿每个客户端会话的上下文(Py)
- run_script 默认开启(js-mcp); express 放 devDependencies 运行时炸
  (ts-mcp); 单 transport 伺候多会话(ts-mcp)

========================================================================
2 架构: 双模式 + 一个内核
========================================================================

模式 A: live 桥(主力)
  MCP client <-> stdio <-> gamefx-mcp <-> WS 127.0.0.1:<port> <-> Aseprite
  服务器做监听方, 编辑器主动连出(免二进制发现, 重启自动重连)。
  与其他三家不同, 我们有两层处理器:
  - 原生层(仅 game-fx fork): C++ 侧直接挂命令处理器(IXWebSocket
    上游已捆绑, third_party/IXWebSocket), 像素读写走内存, 无 Lua 开销
  - Lua 层(兼容原版 Aseprite 1.3): 移植 aseprite-mcp 的 handlers 模式,
    用官方 WebSocket{} Lua 类(websocket_class.cpp, 也是 IXWebSocket 底)
  同一协议两个后端, 能力协商(握手时后端上报能力集), 工具面按能力裁剪。

模式 B: 无头(批量/CI)
  aseprite -b --script 批处理, 仅用于导出流水线/CI 冒烟, 不做交互工具。
  采纳 Py 版的 ERROR: stdout 协议(batch 模式 exit code 不可靠)与
  RLE 像素 run; 拒绝它作为交互路径的一切设计。

传输: stdio 默认; --port N 开 streamable HTTP(每会话独立 transport,
/health 健康端点), 服务 RD MCP 同款场景(http://127.0.0.1:<port>/mcp)。

并发模型: 单编辑器单会话顺序执行(与 aseprite-mcp 一致, 这是特性不是
缺陷——撤销历史必须线性); HTTP 模式多客户端排队, 拒绝并行写。

========================================================================
3 协议细节
========================================================================

信封: {id, cmd, args} -> {id, ok, result|error}; 15s 超时, 挂起请求
断连即拒绝(rejectAll)。
握手: 保留 HMAC-SHA256 nonce 双向挑战(sha256.lua 就是算法说明书,
C++ 移植照抄); 令牌文件 0600 可轮换; 协议版本+扩展版本+能力集交换,
MIN_* 门控。
像素线格式升级(相对 aseprite-mcp 的唯一传输层大改):
  - 控制消息保持 JSON
  - 批量像素改用二进制帧: 头(width,height,fmt)+RGBA raw+zlib,
    base64 内嵌 JSON 信封(65536 px 上限提升到 1M px/帧)
  - LLM 面向的文本编码保留并统一两家方言: pixel_map(调色板+文本行+
    stamp/place)与 draw_rows(legend+RLE run)合并为一套, 保留
    file: 逃逸口
图像回传: 服务器自绘(不引 PIL): RGBA->自带 PNG 编码器; 呈现学两家:
  自动放大到 ~384px/网格线/标尺/多帧网格(1568px 客户端适配上限),
  critique 审阅表(彩色/灰度/剪影/绿色盲/1x)保留。

========================================================================
4 运行时与构建: Bun 1.5(2026-12-18 发布)评估结论 = 采用
========================================================================

- bun compile 把 TS AOT 编译为机器码单文件: 官方基准 Express 启动
  快 3.5x, 省 39% 内存; --bytecode 进一步免解析(1.4.3 起)。
  MCP 服务器恰是"客户端每次拉起、冷启动敏感"的形状, 对口。
- Bun 内置 WebSocket 客户端+服务端、node:zlib、bun:sqlite => 我们
  的依赖收敛到 @modelcontextprotocol/sdk + zod(可选), 连 ws 都省;
  零依赖 PNG 编码器移植无碍。
- 内置 typechecker/linter/formatter + Vitest 支持 => dev 工具链一并解决。
- 风险与后备: AOT 是两天前的新特性; TS 源码为规范, `bun run src`
  开发热路径 + `bun build --compile [--bytecode]` 发布产物 + 纯 Node
  兼容入口兜底(不用 Bun 专属 API, node: 前缀导入)。
- Windows: Bun 1.5 Windows 事件循环已换 Rust 实现, 首选平台无虞。

========================================================================
5 工具面: ~30 个分组工具(上下文友好)
========================================================================

基座(来自 aseprite-mcp, 全保留):
  status/help/sprites/open/new_sprite/pixel_map/set_pixels/draw/clear/
  layer/frame/copy/animation/outline/history/save/batch/read_pixels/
  palette/sprites_changes/selection/backups/view/run_lua(双门控)
action 分组(把 Py 的 123 个塌缩):
  tile(action: create/set/draw_on/get/info)  ~5 合 1
  slice(action: add/remove/list/nine_patch/pivot)
  text(action: render/measure/fonts)         位图字体引擎移植
  anim(action: tag_add/tag_set/cel_tween/ease/oscillate/propagate)
  analyze(action: compare_frames/bounds/lint/color_stats/onion)
  quality(action: validate_scene/audit_animation/sanitize)
  palette(action: load/save/presets/quantize/ramp/shift)  OKLCH ramp 保留
  fx(action: <上游原生滤镜封装>, 作用于层/帧/选区)  fork 里换 C++ 直调
  export(action: sheet/png/gif/bta/godot/bta_material)  复用 fork 导出器!
    —— bta/godot/bta_material 只有 game-fx fork 有(能力协商裁剪),
    普通 1.3 用户得到 png/sheet/gif
  gen(action: generate/inpaint/animate)      生成 provider 抽象(见 §6)
每个工具: zod schema 边界校验全部数值; isError+结构化 error+
"Possible solutions" 提示; batch 部分失败报告到操作级。

========================================================================
6 生成 provider 抽象(与 P3 生成管线合流)
========================================================================

gen 工具不内置模型, 做 provider 插件:
  - retro-diffusion: 本地 Studio v2 或云 API($0.05/张 起, 原生真网格
    模型, 质量天花板), 其 MCP 在 127.0.0.1:19580 可直连
  - pixellab: 骨骼动画/8 向旋转/中间帧 API($0.005-0.03/次, 角色一致性
    最强), 适合 tag 驱动逐帧
  - comfyui/sd-webui: pixel-art-xl LoRA 本地免费档(输出走我们编辑器侧
    质量层善后)
  - none: 纯程序生成(P2 生成器框架)
质量层是编辑器侧确定性 FX(不依赖模型, 放 fork 的 C++/Lua):
  K-Centroid 降采样(Astropulse 有纯 Lua 先证) / PixelOE 对比度感知
  降采样(MIT, KohakuBlueleaf/PixelOE, 移植) / 锁调色板量化(上游索引色
  +median_cut 现成) / 网格检测修复(Astropulse/pixeldetector 算法) /
  对角线与描边归一化
红线: 不经 Lua 扩展捆 ONNX(Aseprite 扩展只支持 Lua+资源), 不用
os.execute 拉起辅助进程(权限弹窗+脆弱, 仅留非 WS 服务器后备),
不把通用 SD 输出不做降采样就当像素画(质量地板)。
参考实现(仅借鉴, 不引入依赖): with-pebbly/aseprite-ai-artist 的
"inspect+undoable 每步" 模式, RD MCP 的 46 工具面与事务/保护层锁定,
Astropulse/retro-diffusion-director 的画师-评审循环。

========================================================================
7 测试与验收
========================================================================

照抄 aseprite-mcp 的测试哲学(四家中唯一做真 e2e 的):
  - 真插件.lua 过真 WebSocket(纯 Lua 中继测试装置)
  - 真 aseprite -b 处理器测试
  - 版本一致性测试; 三 OS CI
  - 我们追加: Bun 与 Node 双运行时 CI; 编译产物冒烟(启动<100ms 门限)
里程碑:
  MGM0: 桥跑通(握手/重连/守卫), 22 基座工具过真 e2e
  MGM1: 分组工具面完成 + HTTP 模式 + Bun 编译产物
  MGM2: gen provider(RD 云)打通 tag 驱动逐帧生成 -> 质量层 -> 入层
  MGM3: fork 原生 C++ 处理器替换 Lua 热路径, 像素吞吐基准(目标:
        256x256 全帧写 <50ms, 读+PNG <100ms)
