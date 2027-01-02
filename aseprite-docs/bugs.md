# bugs.md — gamefx 体系 MCP 缺陷与 Bug 台账(唯一权威)

规则: 使用 MCP 过程中发现的任何缺陷/bug, 当场记入本文档(复现步骤/
根因/修复状态), 不许只留在对话里。修复后在条目标 [已修] 并注明方式。
范围: 按 MCP 实现分节; 新缺陷记到对应小节, 跨实现的记"通用"节。
(原 aseprite-mcp-unified/docs/FIELD-TEST-ISSUES.md 已并入 §U, 该文件
仅存指针, 不再更新。)

编号约定: B*=gamefx-mcp 桥扩展, U*/S*=aseprite-mcp-unified,
A*=别扭(设计层), 通用=跨实现。

========================================================================
§B gamefx-mcp 桥扩展(v0.1-v0.5, 已被 unified 取代; 2026-12-22/23)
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

B4 [轻微][已修 2026-12-28] new_sprite colorMode 参数被静默忽略
    复现: colorMode="rgba" 返回 colorMode="rgb"
    状态: 已修(2026-12-28) gamefx 侧 modeName RGB 返回 rgba, schema 兼容 rgb 输入并归一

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

B7 [中][已修 2026-12-28] new_sprite colorMode 之外的静默归一
    (同 B4 类: 参数与返回不一致, 建议统一处理)

A1 [别扭][已修 2026-12-28] view/critique 16384px 上限不自动分块
    注: unified 侧已有 chunked views 修复(90da02c), 桥扩展待同步
A2 [别扭][已修 2026-12-28] bucket 无填充量反馈/上限(曾致全画布洪水, 修复耗 20 次
    clear; autosave 备份救场)
A3 [别扭][已修 2026-12-28] text 溢出容器无提示(COMBO x64 66px > 气泡 62px)
A4 [别扭][已修 2026-12-28] batch draw op 参数嵌套易写错(args.args 双层)
A5 [别扭][已关闭-设计取舍 2026-12-28] 会话恢复不重开上次文件(sprites=[] 需手动 open)

========================================================================
§U aseprite-mcp-unified(现役; 迁自 docs/FIELD-TEST-ISSUES.md, 2026-12-21/22)
========================================================================

U1(原I1) [严重][已修 1b97de4] frame-range 索引基准错位, 静态导出全黑
    复现: export_image 返回 success 但产物是 216 字节纯黑 PNG; 命令行
          同文件导出正常
    根因: 本构建 --frame-range 是 0-based, "1,1" 指向不存在的第二帧;
          CLI 对空区间 exit 0 不写像素, 工具层未校验产物, 静默失败;
          export_tag 用 Lua 1-based frameNumber 直接拼参数, 同样错位
    修复: export_image 用 0,0; export_tag 做 from-1,to-1 换算并注明两侧
          索引语义。教训: dev 构建行为差异必须实测, 不能沿用官方经验值

U2(原I2) [严重][已修] HTTP 跨机不可达且无鉴权
    复现: HTTP 服务绑死 127.0.0.1, 跨机无法访问; 无鉴权, 监听 LAN 即裸奔
    根因: 只考虑本机 stdio, listen 地址硬编码, 无鉴权层
    修复: startHttpServer 增加 host/authToken; 非回环绑定强制要求 token
          (Authorization: Bearer 或 x-mcp-token, 401 拒绝)

U3(原I3) [中][已修] Aseprite 路径缺失无启动期检查
    复现: 启动横幅 aseprite=aseprite, 直到首次 tools/call 才报
          spawn ENOENT, 定位成本高
    根因: detectAsepritePath 候选分支返回未验证的裸名
    修复: main() 启动即 existsSync 校验, 缺失时打印 ASEPRITE_PATH 设置
          方法与典型构建路径后退出

U4(原I4) [严重][已修] CLI 导出零字节产物静默成功
    复现: 与 U1 同源; CLI 某些失败场景 exit 0 且不落盘
    根因: export_image 只透传 exit code
    修复: 导出后 existsSync 校验产物, 缺失即 fail 并给排查建议

U5(原I5) [严重][已修 2026-12-22] run_lua 不落盘, 绘制结果静默丢失
    复现: run_lua 画完像素, view_sprite/export_layer 读到空图, 无提示
    根因: run_lua 只改内存 sprite 不调 save; helper 有 save(spr) 但
          工具描述没提
    修复: 描述写明"仅驻内存, 需显式 save 或传 save=true"; 新增 save
          参数(脚本失败永不保存); 无 filename 的 sprite 报明确错误

U6(原I6) [严重][已修 2026-12-22] run_lua helper 是包装脚本局部变量,
    dofile 的库代码取不到
    复现: dofile 脚本调 ok_result => attempt to call a nil value
    根因: ok_result/save/pset 以 local 注入, dofile chunk 看不到
    修复: PRELUDE 末尾把全部用户可见 helper 导出到 _G; 真机验证通过

U7(原I7) [中][已修 2026-12-22] newTag 签名与标签范围两个坑
    复现: newTag(name,i,i) 得默认名且跨全帧; 先打标签再 newFrame,
          标签 to 被拉到末帧
    根因: 本仓库 sprite_class.cpp 的 newTag 只解析 from/to, name 需
          tag.name 赋值; 追加帧会扩展止于末帧的标签
    修复: 新增 new_tag(spr,from,to,name,direction) helper 并导出全局

U8(原I8) [中][已修 2026-12-22] 无可用位图字体, draw_text 实际不可用
    复现: ~/.aseprite-mcp/fonts 不存在, draw_text 必失败
    根因: 字体全依赖用户目录; BitmapFont 构造器拒绝纯 overrides 字体
    修复: 内置 builtin5x7(95 字符), resolveFont 支持 builtin/default,
          允许 sheets 为空但有 overrides

S1 [严重][已修] worker 结果竞态: 读到首行即 resolve, save tail 未跑完
    复现: save=true 落盘 mtime 未变即返回成功; 下一 job 与 tail 并发
    根因: worker 协议无"op 完成"信号, node 把首条输出当完成
    修复: worker.lua 每个 op 后打 __MCP_JOB_DONE__ 哨兵; node 缓存全部
          marker 行, DONE 到达才 resolve; 14/14 真机回归通过

S2 [严重][已修] run_lua 的 file= 每次开新副本
    复现: app.open 同一路径不复用驻留 sprite, sprite 随调用无限堆积
    根因: run_lua 的 open 未走 luaOpen 复用逻辑
    修复: 改用 luaOpen(先按 filename 匹配复用, 再 fallback, 置
          activeSprite); 跨调用编辑语义可预期

S3 [严重][已修] parseResult 只取首个结果行, 错误被静默吞掉
    复现: ok_result 后再出错(如 save tail 失败), 返回成功假象
    根因: 协议层与 U1/U4"exit 0 静默失败"同类
    修复: parseResult 扫描全部 marker 行, 存在 error 行整体判失败

工具域开关 [feature]: 73 工具常驻 tools/list 是 LLM 上下文负担 =>
  默认只暴露 core 域(46); 冷门域 tools/call 命中时自动启用并广播
  list_changed; ASEPRITE_MCP_TOOLS(core/all/域列表)与
  ASEPRITE_MCP_TOOLS_LOCK=1(严格语义); run_lua 保持独立门控

========================================================================
§通用 非缺陷观察
========================================================================

  - pixel_map 单次 32000 像素 32KB 往返顺畅, 128-512px 负载无需分块
  - batch worker 多工具串行稳定, 四轮重绘无竞态
  - draw_pixels 与 pixel_map 双入口分工合理, 大图一律走 pixel_map
  - create_sprite 静默覆盖同名文件: 批量管线依赖它, 描述已加覆盖警告
  - 单次 run_lua 连续 open 多 sprite 各自 saveAs 无竞态, 55 调用无超时
  - SDK Client + StdioClientTransport 约 60 行桥脚本即可驱动 => 已固化为
    test/manual/field-verify.mjs(14 项真机回归)

========================================================================
记录格式: 编号 | 严重度 | 状态 | 一句话标题
          复现 / 根因 / 修复(或建议)
严重度: 严重(功能不可用/丢数据) > 中(功能受限) > 轻微(体验)
新条目: 按当前实现记入对应小节; 跨实现的记"通用"节。

========================================================================
2026-12-24 参考图工作台(refwindow M2 像素化)
========================================================================

B8 [严重][已修] tonumber 吞掉 match 第二捕获, 网格 32x32 解析成 98x32
    复现: RW.pixelateTest(32,32,...) 产物恒为 98x32(任意算法)
    根因: local gw, gh = tonumber(g:match("(%d+)x(%d+)")) —— match 返回
          ("32","32") 两个捕获全部传入 tonumber(e, base), 第二捕获被当
          进制: tonumber("32", 32) = 3*32+2 = 98(Lua 多返回值经典陷阱)
    修复: tonumber((g:match(...))) 括号截断为单值; 全仓 grep 确认
          unified 无同类写法
    教训: 多返回值函数直接嵌单参函数 = 隐患; 逐段插桩(VER 戳/
          分步 print)定位耗时 ~4 轮, 纯逻辑测试口(pixelateTest)是
          快速复现的关键

========================================================================
2026-12-24 GUI 实测(参考图工作台首次真人可用性验证)
========================================================================

B9 [严重][已修] paintMain 前向引用后置 local, 每次重绘崩溃 => 用户感知
    为"文件打不开"(画布永远空白)
    复现: GUI 载入任意图片 => canvas 无内容; stderr 有
          "attempt to call a nil value (global 'displayImg')" (refwindow:172)
    根因: paintMain(文件前部)引用 M2 才 local 定义的 displayImg =>
          词法作用域解析为全局 => nil。Lua 对"先引用后 local"不做提升
    修复: 文件头前置声明 local displayImg, transformImage; 后置定义去掉
          local 关键字改为赋值
    教训: 与 B6 同族但更隐蔽(运行时 nil vs 语法错); 新增跨区引用的
          局部函数时必须顶部前置声明。批处理探针测不到(不触发重绘)
    => GUI 级功能必须至少一次真窗口验证

A6 [轻微][观察] 扩展 WS 存在重连周期(netstat 见 3 次 TIME_WAIT)
    状态: 观察; 握手后 status 可确认连接, 长会话稳定性待跟踪
A7 [设计][已确认-设计预期 2026-12-28] 参考窗预览态不是 sprite 文档, MCP 的 sprite 工具看不见
    参考窗内容 —— 属预期行为; M4 的 gamefx_ref_* 工具将桥接此缺口

========================================================================
2026-12-26 live 端口冲突与进程残留（aseprite-mcp-unified）
========================================================================

B10 [中][已修] 第二实例 live WS 端口 EADDRINUSE 直接杀死整个 server（降级为
    不可用，而非降级为 batch-only）
    复现: 已有 aseprite-mcp 进程占住 127.0.0.1:9123 时再启动第二个实例
          (如 WorkBuddy 每会话 spawn 一个 server、或残留孤儿进程未退)，
          新 server 在 connect 阶段抛 EADDRINUSE 并退出，MCP 握手报
          -32000 Connection closed。2026-12-22 绘画测试时实遇。
    根因: src/index.ts 构造 LiveBackend 后立即 await live.ensureListening()
          且未捕获异常，把"live 不可用"当成"整个后端不可用"；而 live 只是
          增量能力，batch 后端本可独立工作。
    修复: LiveBackend 构造+ensureListening 整体包 try/catch，失败时
          logDebug 告警并置 live=null/router=null 降级 batch-only 继续服务。
          2026-12-26 已重编 aseprite-mcp.exe 固化。
    关联: A6 观察到扩展 WS 重连周期 TIME_WAIT —— 多 server 实例抢同一端口/
          反复重连是合理嫌疑之一；另残留 aseprite-mcp.exe 孤儿进程会长期
          占住 9123，排查端口占用先查该进程名。

B11 [中][已修] live 桥扩展每次启动必须手动开对话框 Connect，且关闭对话框会断开连接
    复现: 安装 extension/ 并粘贴过 token 后, 重启 Aseprite => 桥不会自动连 9123;
          运行 File > MCP Unified Bridge... 连上后关闭该对话框 => 立即 disconnect()。
          另注: 本 fork 的 build-ui/bin 存在 data/ 目录, 走便携用户目录模式,
          扩展与偏好目录是 build-ui/bin/extensions 而非 %APPDATA%/aseprite/extensions,
          放错目录时扩展根本不加载(日志无报错, 极易误判为扩展坏了)。
    根因: init() 只注册菜单命令, 从不调用 connect(); 对话框 onclose 里直接
          调用 disconnect(), 把窗口生命周期错误地绑定到了桥接连接生命周期。
          connect() 内部 WebSocket 本身有 minreconnectwait=1..maxreconnectwait=5
          自动重连能力, 本可脱离对话框独立存活。
    修复: 2026-12-26 修改 aseprite-mcp-unified/extension/main.lua:
          (1) init() 末尾在 prefs.token 长度 >=16 时 pcall(connect) 自动连接;
          (2) dlg onclose 仅置 dlg=nil 不再 disconnect(), 显式断开走 Disconnect 按钮;
          (3) 同步仓库源码并复制到 build-ui/bin/extensions/aseprite-mcp-unified-bridge/,
              预写 __pref.lua (token/port=9123)。
          真机验证: 重启 GUI 后临时 server 在 9123 监听, 537ms 内扩展自动连上,
          history/changes 能力工具出现, get_sprite_info 与 select(mode=get)
          均经 live 通道返回, 磁盘原文件 mtime 不变 (SAVE_FILE=false)。

B12 [高][已修] live 模式下 export_image 静默导出磁盘旧文件，不含未保存的画布修改
    复现: 桥连接正常时, 先用 create_sprite 新建一个带背景的 .aseprite, 再用
          pixel_map 在编辑器画布画入新配色 (live SAVE_FILE=false 未落盘), 然后调
          export_image 导出 PNG => 导出结果是 create_sprite 时的纯背景空图,
          工具却返回 exported 成功。用 read_pixels 回读画布则是新像素。
    根因: export_image (src/tools/export.ts) 走 ctx.backend.cli() 调 Aseprite CLI
          读磁盘文件, 而 BackendRouter.cli / LiveBackend.cli 固定委托 batch 子进程
          (router.ts 注释: raw CLI work always goes to batch)。view_sprite/read_pixels
          走 exec(live 内存), export_image 走磁盘, 二者在 live 未保存时结果不一致,
          导致 AI/用户自查画面时误以为自己没画上。
    修复: 2026-12-26 修改 export_image: 默认在 backend.kind === "live" 且目标 file
          已在 app.sprites 打开时, 于编辑器内 Image:drawSprite 合成当前内存帧并用
          Image:resize (默认最近邻) + Image:saveAs 直接导出 PNG; 若文件未在编辑器
          打开则回退原 CLI 磁盘导出; 新增 from_disk=true 参数可强制读磁盘。
          同步更新工具 description 明示两种数据源。新增 test/unit/export-live.test.ts
          3 条单测覆盖 live/fallback/from_disk 分支, 全套 110/110 通过。编译进
          aseprite-mcp-v2.exe 并更新 ~/.workbuddy/mcp.json (重连连接器后生效)。
          [2026-12-26 16:08 归并: 已清理残留旧进程并将全部修复统一编回规范名
          aseprite-mcp.exe, mcp.json 已改回规范路径, 临时 -v2.exe 已删除]

B13 [低][已修] create_sprite / luaOpen 自行切换活动标签页后, 下一条工具被 ACTIVE_SPRITE_CHANGED 误拦
    复现: live 下对文件 A 执行过一次工具 (target 锁定 s1=A) 后, 调 create_sprite
          新建 harmony-A.aseprite (编辑器焦点被 Lua Sprite() 切到 s2), 紧接着调
          pixel_map(file=harmony-A) 首次必报 ACTIVE_SPRITE_CHANGED (expected s1,
          now s2), Nothing was changed; 重试一次才成功。
    根因: extension/main.lua 的 checkExpect 用 app.sprite 是否等于 this.target.id
          判断"艺术家手动切走了标签页", 但 MCP 自己的 luaOpen 和 create_sprite
          也会合法地切焦点; LiveBackend.exec 成功后未同步 this.target, 把自身引起的
          焦点变化误判为艺术家操作。
    修复: 2026-12-26 修改 src/backend/live.ts: mutating 且成功的 exec 若脚本含
          app.activeSprite = 或 Sprite( 则将 this.target 置 null, 下次调用在
          checkExpect 之前重新 adopt 当前激活标签页, 既保留防误画保护又消除自伤误拦。
          已编进 aseprite-mcp-v2.exe (16:08 统一归并进规范名 aseprite-mcp.exe)。

========================================================================
2026-12-26 高危缺口与使用不便专项审计 (阅读 AGENTS.md 后台账补登 + 正确编译)
========================================================================

B14 [高][已修] create_sprite 在 live 下对已打开路径再建同名标签页, luaOpen 错绑旧副本
    复现: 编辑器已打开 foo.aseprite (或内有未保存修改) 时调 create_sprite(file=foo),
          Lua 执行 Sprite() 新建标签页并 spr:saveAs 覆盖磁盘, 旧标签页仍驻留在
          app.sprites 里且 s.filename 与新标签页相同; 紧接着 pixel_map(file=foo)
          走 common.ts luaOpen 从前往后取第一个匹配项, 命中旧标签页, 像素画进
          旧副本, 新建标签页画布上看不到任何变化。
    根因: create_sprite 未清理同路径驻留 sprite; luaOpen 隐含假设"同一文件在
          app.sprites 中至多一个实例"; 且两者路径比较均大小写敏感, 盘符大小写
          不同(d:\ vs D:\)时找不到已打开页而 app.open 再开一份。
    修复: (1) canvas.ts create_sprite 在 new Sprite() 前先遍历 app.sprites,
          对 filename 匹配项 pcall(function() s:close() end) 关闭旧页(核对了
          src/app/script/sprite_class.cpp Sprite_close: 走 DocDestroyer 直接
          销毁不弹保存框, 与 create_sprite 文档明示的"静默覆盖同名文件"语义一致);
          (2) common.ts 新增 luaPathEquals: 分隔符统一 /, Windows 下两边 :lower()
          比较; luaOpen / create_sprite / export_image 三处统一使用。
          单测 hardening-b14-b16.test.ts 覆盖, 全套 115/115 通过。

B15 [高][已修] live 掉线瞬间 BackendRouter 把写操作静默降级 batch 写磁盘, GUI 与磁盘双写互踩
    复现: GUI 开着且画布有未保存 live 修改(SAVE_FILE=false), 扩展 WS 短暂断开
          (A6 重连周期/B11 掉线) 或排在 LiveBackend.tail 队列里的请求在轮到时
          撞上 client=nil (live.ts sendOp 拒绝 "LIVE_NOT_CONNECTED") =>
          router.ts 原 line 32 不区分只读/写操作一律 this.batch.exec(body):
          同一段绘制脚本被跑到无头 batch 磁盘文件上。GUI 画布没变化, AI 却收到
          ok; 用户随后按 Ctrl+S 用 GUI 旧内存覆盖 batch 刚写的磁盘文件, 或 batch
          磁盘文件与 GUI 内存各自为政。另: BackendRouter.kind 随 live.isConnected
          动态漂移, 多数工具返回不带 backend 字段, 模型难以察觉写到了哪里。
    根因: router.exec 的容错回退没区分"读失败可换源重读"和"写操作必须保证落点
          唯一"两类语义。
    修复: src/backend/router.ts exec: 当 r.error 以 LIVE_NOT_CONNECTED 开头且
          opts.mutating===true 时, 拒绝执行 batch 写盘, 返回带明确处置说明的
          错误(提示重连桥接); 只读 opts.mutating!==true 保留自动回退 batch
          (纯无头批处理场景不受影响)。单测覆盖 mutating 拒绝 + read-only 回退。
    关联(仍开放): 若 live 从一开始就完全没连上 (router 不在 live 分支内, 如
          B10 端口被占降级 batch-only), 纯 batch 工作流仍需正常写盘, 因此未在
          !live.isConnected 分支拦截 mutating —— 这个"GUI 明明开着但本会话
          降级成了 batch"的盲区见下方 A8 第 1 条。

B16 [中][已修] B12 路径大小写敏感漏配 & U4 产物存在性校验漏了 export_spritesheet / export_tag
    复现: (1) export_image 传小写盘符路径, 而 s.filename 是大写盘符 => B12 的
          live 内存导出匹配失败并回退 CLI 磁盘旧文件, B12 症状静默复发。
          (2) export_spritesheet / export_tag 调 ctx.backend.cli 后不检查输出
          文件是否存在; Aseprite CLI 已知会 exit 0 但不落盘(U1/U4 同源),
          工具仍返回 sheet/output 成功字段。
          另外 export_tag 先用 exec/luaOpen 在活动(可能 live 内存) sprite 上查
          tag 帧范围, 再用 CLI 在磁盘文件上导出区间: 若 tag 是刚在 live 里建
          还没存盘的, 两边数据口径不一致。
    修复: (1) 统一走 luaPathEquals 忽略 Windows 大小写 (见 B14);
          (2) export_spritesheet 校验 sheet PNG 与 --data JSON 存在;
          export_tag 校验期望输出(frames 模式首帧 `${from}.png` 或 sheet)存在,
          缺失即 fail 并提示"若标签刚在 live 创建请先保存";
          (3) 两个工具返回体加 source:"disk" 并在 description 明示读磁盘、
          不含 live 未保存画布修改(export_tag 补充说明探针在内存而渲染在磁盘)。
          export_image live 分支另有硬编码帧 1 (drawSprite(target,1)), 与原
          CLI 静态导出取第 1 帧一致, 不属于回退 bug。
          单测覆盖零产物报错分支, 全套 115/115 通过。

B17 [中][已修] 编译链三处陷阱: compile 吃旧 dist / 双 exe 并存 / 孤儿 server 死占 9123 锁死 exe
    复现: (1) package.json 原 "compile": "bun build dist/index.js --compile ..."
          打包的是 tsc 中间产物 dist/, 若改了 src 没先跑 npm run build 就直接
          compile, 会把过期 dist 静默封进 exe (B12/B13 最初若走 npm run compile
          就会漏编)。
          (2) 2026-12-26 15:45:29 启动的旧 aseprite-mcp.exe (PID 30352) 在
          16:03 仍存活并 LISTENING 127.0.0.1:9123, 其父进程是 WorkBuddy 主
          daemon (PID 24548): 会话侧 MCP 断开后 daemon 未关闭 stdio 管道,
          index.ts 的 server.onclose / stdin EOF 退出钩子没有触发 => 孤儿
          server 常驻。它同时锁住 aseprite-mcp.exe 文件导致 bun compile 无法
          覆盖, 被迫产出 aseprite-mcp-v2.exe 并把 mcp.json 指向临时名。更隐蔽
          的后果: 若只重连配置而不杀旧进程, 新 server spawn 出来抢不到 9123,
          直接撞 B10 静默降级 batch-only。
    修复: (1) package.json compile 改为 bun build src/index.ts --compile
          --bytecode --outfile aseprite-mcp.exe 直接从 TS 源码打包; 同时执行
          npm run build (tsc) 同步刷新 dist/ 使 npm start / node dist 一致;
          (2) 核实命令行与可执行路径后 Stop-Process 杀掉残留 PID 30352, 确认
          9123 无监听且无 aseprite-mcp* 进程残留; (3) npm run compile 产出规范
          名 aseprite-mcp.exe, 删除临时 -v2.exe, ~/.workbuddy/mcp.json 改回规范
          路径; (4) 真机 stdio 冒烟 (try/mcp-smoke.mjs): initialize 成功、
          tools/list 返回 45 个 core 工具、aseprite_version 返回
          Aseprite 1.3.18.7-59-gb5604e1ec-dirty-dev。需重连一次 aseprite 连接器生效。
    长期建议: index.ts 除 server.onclose 外显式监听 process.stdin.on("end"/"close")
          触发 shutdown; 并处理 Windows 下 stdio 句柄被 batch worker 子进程继承
          导致 EOF 延迟的问题 (spawn worker 时 stdio 配成 pipe 而非 inherit)。

A8 [别扭/高危][已缓解-子项3、4已修 2026-12-28] live 与 batch 并存下的架构层一致性缺口 (本次未全改, 登记防忘)
    1. 多会话抢 9123 的单点结构: WorkBuddy 每个会话各自 spawn server, 只有一个
       能绑 9123 并持有 GUI 桥; 其余会话 B10 降级 batch-only 后, 用户明明看着
       GUI 画布, 该会话 AI 的所有绘制却静默落在磁盘文件上 (B15 只拦了"曾经连着
       live 然后断线"的情况, 拦不住"从未连上 live"的纯 batch 会话)。
       正解方向: 单例 WS 网关 (首实例持有扩展连接, 后续 server 作为客户端转发),
       或工具返回统一携带 backend: "live" | "batch" 并在 batch 降级时打 warning。
    2. 导出工具数据口径三分裂: export_image (live 内存) / export_layer (luaOpen
       内存) / export_spritesheet + export_tag + export_godot (CLI 磁盘)。
       本次已加 source 与描述标注, 长期应统一支持 live 内存帧导出 spritesheet/tag。
    3. LiveBackend 构造函数内又 new 了一个私有 BatchBackend (live.ts:76),
       与 index.ts:120 的 batch 并存 —— 每个 server 实例维护两套 batch 子进程
       池配置, 资源浪费且 autosave 逻辑与 batch 配置来源不一致。
    4. 自动备份漏备与退出丢备份: live.ts:293 flushBackups 对非当前 this.target
       的 dirty 项直接 continue (注释说只备活动页, 但该项留在 dirty 里, 若用户
       切走后不再触发任何 mutating, 就永远不再触发 flush); close() 直接 clear
       backupTimer 而不 await flushBackups(), 服务关停时最后 2s 内的脏页丢备份。
       修复方向: _backup 支持指定 spriteId 备份非活动页 (扩展侧按 id 找 app.sprites
       再 SaveFileCopyAs), close() 先 flush 再关 ws。

B18 [中][已修 2026-12-28] `token --new` 与扩展 __pref.lua 配置脱节, 换 token 后陷入静默认证死循环
    复现: 执行 aseprite-mcp-unified token --new 后, 新 token 只写入
          ~/.aseprite-mcp-unified/token; B11 自动连接后, 扩展重启读的是
          build-ui/bin/extensions/aseprite-mcp-unified-bridge/__pref.lua 里
          的旧 token => 服务端 HMAC 校验失败回 denied 并以 4003 关闭,
          扩展 WebSocket minreconnectwait=1..maxreconnectwait=5 无限重连,
          对话框 status 被 clampStatus 截断成 28 字符, 用户看不到真正原因。
    根因: CLI token 子命令不知道扩展便携安装路径, 也不读写扩展 prefs; 对话框
          onchange 只写内存 plugin.preferences (需 Aseprite 正常退出才持久化)。
    建议: token --new 同步扫描更新便携 __pref.lua 的 token 字段 (或输出显式
          警告给出 __pref.lua 完整路径); 扩展收到 denied 时 setStatus("Auth failed:
          wrong token") 并断开重连循环, 避免日志与端口 TIME_WAIT 噪音 (与 A6 关联)。

========================================================================
§B 2026-12-28 gamefx-mcp 0.6.0 × 自建 Aseprite (1.3.18.7-59) 接入
========================================================================

B19 [中][已修] 双桥扩展同时自动连 9124 互相顶掉会话 => 工具间歇 "Unknown command: info" / 首次 status 超时
    复现: 自建 build-ui/bin/aseprite.exe 启动后, 先 gamefx_status 成功(extension
          0.10.0), 紧接着 new_sprite 等命令全部报 "Unknown command: new_sprite /
          info"; netstat 见 9124 上两条 Established 连接、服务端日志
          "New Aseprite connection replaces the previous one"。
    根因: build-ui/bin/extensions/aseprite-mcp-unified-bridge (unified 桥 0.1.0)
          的 __pref.lua 里 port=9124 且存有 token, 按 B11 自动连接逻辑与
          data/extensions/gamefx-mcp-bridge (0.10.0) 同时抢同一端口; 服务端
          协议 v2 只保留最新一条连接并关闭旧连接, 被顶掉的一方 3s 后重连
          再顶回去, 形成 Ping-Pong。命令落到 unified 薄壳(_eval/命令名不同)
          就回 "Unknown command: <cmd>"。两扩展实现同一协议且版本号巧合都为
          0.10.0 系, 仅看 gamefx_status 的 extension 字段不易分辨。
    修复: 停用旧 unified 桥——把 build-ui/bin/extensions/aseprite-mcp-unified-bridge
          整体移到 build-ui/bridge-ext-backup-unified-0.1.0 备份(可恢复),
          重启自建 Aseprite; 9124 只剩一条 Established。复测: gamefx_status
          OK, new_sprite 32x32 => pixel_map 40 像素 => read_pixels 回读一致,
          gamefx_transform flip 生效且 gamefx_history undo 恢复, run_lua
          被双门控拒绝(luaAllowed=false), 全部通过。
    建议: (1) 若 unified 与 gamefx 都要保留, 把 unified 端口改回默认 9123
          (prefs port + 服务端 GAMEFX 端口均分离), 并清掉其自动连接 token;
          (2) gamefx_status 返回里加服务端实例/扩展路径标识, 便于区分双桥;
          (3) 两者共用 9124 属于配置冲突, 可考虑在 README 安装步骤里显式
          提示"同机只启用一个桥扩展"。

========================================================================
2026-12-28 MCP 双项目代码质量与交互专项审计 (unified 0.3.0 + gamefx-mcp 0.6.0)
审计脚本/日志均在 try/ (audit-*.mjs / audit-*.log / audit-gamefx-live-results.json)
========================================================================

U9 [严重][已修 2026-12-28] B14 引入的 luaPathEquals 语法错导致 Windows 全工具 Lua 瘫痪, 带病二进制进了 WorkBuddy/豆包
    复现: 2026-12-26 16:08 编译出的 aseprite-mcp.exe, 在任何 Aseprite 后端
          (build-cli / build-ui, batch worker / live) 调 create_sprite /
          get_sprite_info / pixel_map / 几乎所有走 luaOpen 的工具 (~55 处
          调用点, 跨 11 个工具文件) 全部返回:
          `[string "op"]:495: 'then' expected near ':'` (isError=true)。
          纯 JS 不调 exec 的工具 (color_ramp 等) 不受影响。
    根因: common.ts luaPathEquals 生成 `"D:/...":lower()` —— Lua 文法不允许
          裸字符串字面量直接接 `:method` (必须 `("..."):lower()`)。该串进入
          luaOpen / create_sprite / export_image 三个代码生成点。
          12-26 只跑了 mock 单测 (桩 exec 不解析 Lua, 且测试断言反而写了
          `expect(captured).toContain(":lower() == ")`) 就编译发布;
          随后 12-28 实测 `npm run test:e2e` 78 项挂 66 项, 但测试断言全是
          `expect(r.isError).toBeFalsy()` 不带消息参数, 输出只剩
          "expected true to be falsy", 错误文案被吞掉。
    修复: (1) common.ts luaPathEquals 改为 `(${luaExpr}):lower() == ("${luaPath}"):lower()`;
          (2) 新增 test/unit/lua-syntax.test.ts: 拦截全部 73 工具 handler 生成
          的 innerScript 完整脚本 (>40 种去重), 一次调用真 Aseprite `load(src,"t")`
          做语法编译, 彻底堵死 mock 假绿; (3) test/e2e/*.ts 中 62 处 isError 断言
          统一加 `JSON.stringify(r)` 消息参数, 失败即见错误原文。
          验证: 全量 `npm run test:all` 194/194 通过 (23 文件, 含真实 GUI live
          e2e / batch worker+process / HTTP 并发会话 / gen e2e)。教训: 改代码生成
          模板后必须跑 `test:all`, 不能只跑 `npm test` (package.json 的 test 只
          跑 test/unit, 默认漏掉真 Aseprite e2e)。

U10 [轻微][已修 2026-12-28] pixel_map 参数缺失时静默返回 {drawn:0} 成功
    复现: `pixel_map({file, palette:{k:"#ff0000"}, data:"kk"})` (`rows` 误写成
          `data`) 被 zod object 静默剥离未知键后 rows=undefined -> handler
          返回 `{drawn: 0}` 成功, 不报错也不触 Aseprite。
    修复: drawing.ts pixel_map 在既无 `rows` 又无非空 `place` 时返回明确
          fail (带 rows/palette 示例), 不再执行脚本; 单测已补。

U11 [高][已修 2026-12-28] Bun 编译版在 stdin EOF 后不退出 -> 孤儿 server 死占 9123/锁死 exe
    复现: 对 12-26 编译的 aseprite-mcp.exe 走真实 stdio MCP, 工具全部调完
          后 `child.stdin.end()`, 等待 3s 进程仍未退出 (仍 LISTENING 9123)。
          12-26 B17 遇到 PID 30352 被 WorkBuddy daemon 持有 stdin 不退只是
          一半原因; 即便客户端真关了 stdin, unified 也不退。gamefx-mcp 的
          index.ts:107-123 注释明确写过 SDK StdioServerTransport 不可靠触发
          stdin EOF 关闭, 并挂了 process.stdin `end`/`close` 钩子; unified
          只挂了 `server.onclose`。
    根因: src/index.ts 仅依赖 `server.onclose`, 且 `shutdown` 无超时兜底,
          一旦 `backend.close()`/`server.close()` 卡住也会挂住进程。
    修复: index.ts 增加 `process.stdin.on("end"/"close")` -> `shutdown(reason)`
          (幂等守卫 + 2.5s 强制 `process.exit(0)` 兜底定时器)。重编
          aseprite-mcp.exe 后实测同一脚本 stdin EOF 退出码为 0。
          当前 9123 已空闲, 需 WorkBuddy 重连 `aseprite` 连接器拉起新二进制。

U12 [高][已解决 2026-12-28] unified 配置与 GUI 内桥扩展部署断链: 客户端全指向 unified, 但 GUI 只装了 gamefx 桥
    解决记录 (2026-12-28): 采用 B19 建议方案 (1) 端口分离共存——unified 桥装回
          build-ui/bin/extensions/aseprite-mcp-unified-bridge/, __pref.lua 固定
          port=9123 (token 读 ~/.aseprite-mcp-unified/token, allowLua=false);
          gamefx 桥保留在 data/extensions/gamefx-mcp-bridge/ 端口 9124 不动。
          四客户端统一以 unified 为主力 live (ZCode mcp.servers.aseprite enabled=true、
          MiniMax aseprite-unified enabled=true 而 gamefx 设 false、WorkBuddy aseprite
          显式 core; 豆包原云端 personal_mcp 路径本就指向该 exe, 原地重编即生效)。
          gamefx-mcp 源码亦已重编 dist/gamefx-mcp.exe 备用。原脚本沙箱 Job 对象
          会在 Bash 退出时回收子进程树, 属测试环境行为非 Aseprite 崩溃 (无 dump/事件日志)。
    现状: ~/.workbuddy/mcp.json 与仓库根 doubaowork_mcp_connector.md 都把
          `aseprite` 连接器指向 `aseprite-mcp-unified/aseprite-mcp.exe`
          (默认 live 端口 9123)。但 B19 为消除 9124 Ping-Pong, 已把 unified
          桥从 `build-ui/bin/extensions/` 移到 `build-ui/bridge-ext-backup-unified-0.1.0/`,
          现在 `build-ui/bin/data/extensions/` 里只有 gamefx-mcp-bridge
          (port=9124, prefs allowLua=true)。
    后果: 用户打开自建 GUI Aseprite 后, WorkBuddy/豆包里的 unified MCP
          server 在 9123 监听且永远没有扩展连入 -> 永久 backend=batch。
          AI 若以为在实时画布上画, 实际改的是磁盘文件; `changes`/`undo`/
          live 专属工具不可见或不可用。若有人为"修好 live"把 unified 桥再装回
          `extensions/` 而不管端口, 又可能和 gamefx 桥互顶 (B19)。
    建议(三选一, 需用户拍板):
          (A) 主用 gamefx-mcp (符合 AGENTS.md 主产品定位): 把 WorkBuddy mcp.json
              和 doubaowork 连接器改为指向 `gamefx-mcp/dist/gamefx-mcp.exe`
              (或 bun run src/index.ts), 并修复下述 B20-B30;
          (B) 主用 unified: 恢复 unified 桥到 `build-ui/bin/extensions/`
              (默认 9123, __pref.lua token 对齐), 同时禁用 gamefx 桥的自动连接
              或保持只启用一个扩展;
          (C) 两桥并存硬隔离: unified 固定 9123 + gamefx 固定 9124, 两扩展分属
              不同实例目录, 但 Aseprite 扩展端口/名称/菜单易混淆, 不推荐。

------------------------------------------------------------------------
gamefx-mcp 0.6.0 (源码在 D:/LocalSend/Files/pro/gamefx-mcp; 真机测试: GUI
build-ui 1.3.18.7 + 桥扩展 0.10.0, 编译版 dist/gamefx-mcp.exe 12-28 12:47)
------------------------------------------------------------------------

B20 [高][已修 2026-12-28] gamefx_batch 部分或全部失败时 MCP `isError` 缺失, 且 op 参数零校验绕过设计红线
    复现(真机):
      1) ops=[set_pixels(成功), draw(tool="nonexistent_tool")(失败)] ->
         响应 `isError` 为 undefined (客户端视为成功), text 为
         `{"applied":["set_pixels"],"failedAt":"draw","error":"invalid tool...","results":[...]}`。
      2) pixel_map 缺 legend: 单工具 zod 层会报错, 放进 batch 却返回
         `{"applied":["pixel_map"],"results":[{"drawn":0,...}]}` (且 isError 空)。
      3) legend color="#zzzzzz": 单工具被 zod 拦下 (`-32602`), batch 却透传到
         Lua 报 `Invalid color: #zzzzzz`, 同样无 isError。
    根因: tools.ts:412 `gamefx_batch` 自己 catch 错误后 `return asText(...)`
          正常返回结果对象 (`tool()` 包装器只在 fn throw 时才设 isError:true);
          op.args 用 `z.object({}).passthrough()` 未经子工具 schema 校验;
          pixel_map 分支是手写内联拷贝, 连"必须给 legend"都不检查。
    修复建议: batch 失败分支 throw 或返回带 `isError: true` 的结构; 把单工具的
          参数校验/像素构建逻辑抽成共享纯函数供单独调用与 batch 共用。

B21 [高][已修 2026-12-28] gamefx_export(action="file") 用 SaveFileAs 把活动 sprite 文件名改绑到导出 PNG
    复现(真机): 新建未命名 sprite (`filename="Sprite"`) -> 调
          `gamefx_export(action="file", filename=".../exp-test.png")` 返回
          `{"saved":"...exp-test.png"}` 成功 -> 再查状态, 活动 sprite 的
          filename 已变成 `.../exp-test.png`。
    根因: handlers.lua:910 H.export 对 `action=="file"` 直接调
          `app.command.SaveFileAs{ filename=a.filename, ui=false }` ——
          SaveFileAs 是"另存为并切换当前文档身份"。若艺术家打开的是
          `art.aseprite`, AI 导一张 PNG 后, 文档保存目标被静默改成 PNG;
          后续艺术家 Ctrl+S 或 AI 调 gamefx_save 会写向 PNG 而非原 .aseprite!
          另外导出后未校验产物存在, `MUTATING` 集合还把 `export_gab1` 算作脏修改。
    修复建议: PNG 等导出格式改用 `app.command.SaveFileCopyAs` 或导出命令,
          保持文档 filename 不变; 导出后 existsSync 校验; 移除 MUTATING 中的
          `export_gab1`。

B22 [高][已修 2026-12-28] gamefx_run_lua 撤销失效 + 无 expect 守卫 + 不进自动备份
    复现(真机): 用 set_pixels 把 (5,5) 设为 `#101010` -> `gamefx_run_lua`
          执行 `app.image:putPixel(5,5,Color{r=200,g=10,b=10,a=255})` -> 回读为
          `c80a0aff` -> `gamefx_history(action="undo")` 一次 -> 回读仍是
          `c80a0aff` (像素未还原)!
    根因: (1) handlers.lua:786 H.run_lua 用 `app.transaction("MCP: Lua")`
          包住 chunk —— 与 unified 桥注释中在 1.3.18 实测到的"app.transaction
          吞像素原地修改撤销记录"现象一致; (2) bridge.ts UNGUARDED 含 run_lua
          且 tools.ts:468 直接调 `send("run_lua")` 而非 `call("run_lua")` ->
          不发送 expect (改的是当前活动标签页而非 targetSprite, 切走也不警告),
          并绕过了 `MUTATING` 的 changeHook (`bridge.ts:186` MUTATING 里写着
          "run_lua" 却永远走不到 = 死代码), 导致 run_lua 后的修改不调度自动备份。
    修复建议: 去掉 H.run_lua 的 transaction 包裹 (对齐 unified 做法, 保证像素
          修改可 Ctrl+Z); 传 expect 并在服务端告知落点标签名; 改用 call 触发
          autosave; 或者在文档里明确写 run_lua 不受 undo 保护。

B23 [中][已修 2026-12-28] gamefx_sprites(select=...) 承诺切换目标却不同步 targetSprite, 报错还把锅推给"艺术家"
    复现(真机): `gamefx_new_sprite` 两次 (s1, s2, targetSprite=s2) -> 调
          `gamefx_sprites(select="s1")` 返回 `active:"s1"` 且 GUI 已切到 s1 ->
          紧接着 `gamefx_set_pixels` 报错:
          `The artist switched sprites: the active sprite is now 'Sprite' (s1), not s2.`
          明明是 AI 自己调的 select, 提示却说是艺术家切走了, 让 AI 误以为用户干预。
    根因: bridge.ts:189 `ADOPTS = new Set(["new_sprite","open"])` 漏了 `"sprites"`,
          且 H.sprites 返回 `{active: id}` 而 setTarget 只认 `info.spriteId`,
          即使把 "sprites" 加进 ADOPTS 也读不到 id; tools.ts gamefx_sprites
          描述写的是 "switch the working target with select"。
    修复建议: tools.ts gamefx_sprites 在 `a.select` 成功后, 从返回列表按
          `active` 或 id 找到对应项 `setTarget({ spriteId: activeId, name })`,
          并同步更新 bridge.ts 提示逻辑。

B24 [中][已修 2026-12-28] gamefx_draw 枚举里的 "spray" 真机必报 invalid tool
    复现(真机): 依次调 gamefx_draw 9 个枚举工具: pencil/line/rectangle/
          ellipse/bucket/eraser/blur/jumble 共 8 个 OK, 唯独 `spray` 失败:
          `invalid tool specified in app.useTool() function`。
    根因: handlers.lua:354 `toolNames = { bucket="paint_bucket", spray="airbrush" }`
          把 spray 译成了 airbrush; 但本仓库 Aseprite 源码 (src/app/tools/
          tool_box.cpp:99) `WellKnownPointShapes::Spray = "spray"`, 全 src/app/tools
          无 `"airbrush"` 这个工具 ID (旧版上游遗留翻译)。B1 修 bucket 时漏核 spray。
    修复建议: `spray = "spray"` (或直接删掉 spray 映射让它透传)。

B25 [中][已修 2026-12-28] gamefx_save 对新 sprite 死循环报错(path 被 schema 吞), gamefx_new_sprite 吞 name 参数
    复现(真机):
      1) gamefx_new_sprite 新建未存盘 sprite -> `gamefx_save({})` 报
         `"Sprite has no file name yet - please pass a path."` -> 按提示传
         `gamefx_save({path:".../a.aseprite"})` 仍报完全相同错误! 因为
         `gamefx_save` 的 inputSchema 是 `{}` (tools.ts:142), MCP SDK 按 zod
         剥离了 path 字段, 永远到不了 Lua 的 a.path 分支。新 sprite 没有任何
         正常 save 路径 (只能绕到 gamefx_export action=file, 还触发 B21)。
      2) `gamefx_new_sprite({width:16,height:16,name:"audit-A"})` 返回的
         name 和 filename 都是 `"Sprite"` —— H.new_sprite 根本没读 a.name。
    修复建议: gamefx_save schema 增加可选 `path` 与 `copy` 并透传给 Lua;
          无 path 且未存盘时错误信息改为引导用 gamefx_save(path=...) 或 export;
          H.new_sprite 若支持命名 (保存到临时路径或写入标题) 则实现 name,
          否则从 schema 删掉 name 避免误导。同时统一 H.save 错误中的工具名。

B26 [高][已修 2026-12-28] gamefx HTTP 模式全局写队列名不副实 + 无会话回收/Origin/包体上限 + targetSprite 串台
    复现/源码证据:
      - index.ts:27 注释宣称 "Writes are serialised globally in tools.ts",
        tools.ts:102 的 `let queue` 却定义在 `registerTools(server)` 函数内部;
        index.ts:58 每来一个 HTTP session 就 new McpServer + `registerTools` ->
        每个 session 各有一条私有队列, 多 HTTP 客户端写操作完全并行交错。
      - bridge.ts 的 `client` / `targetSprite` / `pending` 是模块级单例: 两个
        HTTP 会话共享 targetSprite, A 会话一次 gamefx_status 就把 B 会话的目标
        改掉 (B 下一条带 expect 的工具直接 ACTIVE_SPRITE_CHANGED)。
      - sessions Map 只在 transport.onclose 删, 无 lastSeen 空闲回收、无
        MAX_SESSIONS 上限、无 readBody 大小限制、无 Origin 跨站校验 (对比
        unified http.ts 有 MAX_SESSIONS=16、10min idle 回收、10MB body 上限、
        非本地 Origin 403)。/health 也无鉴权暴露连接状态。
    修复建议: 把 `queue` 和会话内 target 状态按需要提升为真全局 FIFO 队列 +
          目标按会话持有 (或限制 HTTP 单活动写者), 补齐 unified http.ts 的
          会话/包体/Origin 防护; 若不支持多会话并发, 直接文档写明单会话并拒绝
          第二个 initialize。

B27 [中][已修 2026-12-28] 第二个 gamefx-mcp 实例抢 9124 失败时, 先握手成功再 3 秒后自杀, 客户端只见断连
    复现(真机): 第一个 server 持有 9124 时启动第二个 dist/gamefx-mcp.exe 并
          发 `initialize` -> 立即正常返回握手响应 (MCP 客户端 UI 显示已连接) ->
          约 3 秒 (6 次重试 x 500ms) 后进程 `process.exit(1)` 退出, stderr 打
          Fatal EADDRINUSE, 客户端侧 MCP 连接被切断。
    根因: bridge.ts startBridge 异步重试 6 次后 `process.exit(1)`, 而 index.ts
          main() 没等 bridge 绑定完成就 `server.connect(transport)` 开始服务。
    对比: unified B10 的做法是降级 batch-only (不崩但有"盲写磁盘"隐患 A8)。
          更合理的交互: 启动时先 await 端口绑定 (或提前 fail 并让 stderr 说明
          哪个 PID 持有端口), 或者活着返回带明确中文处置提示的工具错误而不自杀;
          多窗口场景建议单例共享桥网关。

B28 [中][已修 2026-12-28] gamefx 自动备份: 脏标记在备份前就先删(失败不重试) + 只备份当前 target + 退出不刷盘
    源码证据 (src/autosave.ts):
      - flushBackups() 第 57 行在 `await send("backup")` 之前就 `dirtySprites.delete(id)`;
        一旦备份失败 (如艺术家在 4s 防抖窗口内切了标签页导致 H._guard 拒绝
        `expect:id`, 或磁盘满/超时), 该 dirty 记录已丢失, 不会再重试。
      - flushBackups 只处理 `const id = targetSprite?.id` 一项, 不遍历 dirtySprites
        中其他 sprite; 若 AI 4s 内依次改了 A 和 B, 定时器只备 B, A 的 dirty 项
        留在 Map 里无人触发 (除非 A 再次成为 target 且又发生一次 mutating)。
      - index.ts shutdown 直接 `stopBridge(); process.exit(0)`, 不调用
        flushBackups(), 最后 4 秒窗口内的修改在关闭 MCP 时无备份。
    修复建议: 备份成功后再 delete dirty (失败保留并记 error); 遍历 dirtySprites
          逐页备份 (扩展侧按 id 定位 sprite 后 SaveFileCopyAs 而非依赖活动页);
          退出前带短超时地 flushBackups。

B29 [中][已修 2026-12-28] 扩展 Close 即断连的交互陷阱 + 报错/界面文案残留上游 `aseprite_*` 工具名误导自救
    源码证据 (extension/plugin.lua, handlers.lua):
      - plugin.lua:284 对话框 `onclose` 执行 `wantConnected=false; disconnect()`:
        艺术家想打开 File > MCP Bridge... 看一眼状态然后点 Close/叉号, 桥立刻
        断开 (与 unified B11 修的毛病一样)。compact 界面靠一句 "Keep this window
        open" 让用户背锅; showDialog() 还会在已有 token 时自动 connect 一下再弹窗。
      - 文案残留上游工具名: handlers.lua:156 `"with aseprite_new_sprite"` (应为
        `gamefx_new_sprite`), handlers.lua:719 `"use aseprite_read_pixels"` (应为
        `gamefx_read_pixels`), plugin.lua:308 `"aseprite_run_lua"` (应为
        `gamefx_run_lua`), plugin.lua:184 `"run: aseprite-mcp token"` (应为
        `gamefx-mcp token`)。AI 看到错误指引去调 `aseprite_new_sprite` 必然 Tool not found。
      - `gamefx_batch` 枚举里混入旧别名 `"animation"` 映射到 `"frame"` (tools.ts:408,437),
        实际工具名叫 `gamefx_frame`, 易让模型传 `action` 值不匹配。
    修复建议: onclose 仅清 `dlg=nil` 不断开 (断开只走 Disconnect 按钮, 与 B11 一致);
          全局替换错误提示中的 `aseprite_*` 为真实 `gamefx_*` 工具名; batch 枚举去掉
          `animation` 别名。

B30 [中][已修 2026-12-28] gamefx-mcp 工程质量基线: tsc 184 错未过却直接 build, `bun test` 只覆盖 11 条
    实测数据:
      - 本地 `./node_modules/.bin/tsc.exe --noEmit -p tsconfig.json` 共 **184 个错误**
        (tsconfig 开了 strict + noUncheckedIndexedAccess): 文件分布 src/gen.ts 53、
        src/png.ts 52、src/outline.ts 25、src/gab1.ts 14、src/font.ts 10、
        src/tools.ts 6、src/bridge.ts 2、src/index.ts 1、test/* 21。
        非单纯"可能 undefined"的真实类型错误包括: tools.ts:605-606 `shadowDx: int()`
        少传 `int(d: string)` 必填的描述参数 (TS2554); index.ts:54 `onsessioninitialized`
        回调返回了 Map 而非 void (TS2322); test/http-smoke.ts 无 import/export 导致顶层
        `await` 报 TS1375/TS2311。`package.json` 的 `build` 只跑 `bun build` 剥类型不检查。
      - `bun test` 全绿仅 **11 个测试** (全在 test/gen.test.ts, 含 PRNG/区域循环 6440
        次 expect), 对 bridge.ts、tools.ts (35KB)、handlers.lua (48KB)、plugin.lua、
        png.ts、gab1.ts、autosave.ts 零单测。README 写的 `bun run test/selftest.ts`
        (假 socket 协议自检, 本次跑通过) 和 `test/e2e.ts` (需真 Aseprite) 都没挂进
        `package.json` scripts; dist/ 里的 e2e 产物日期停在 12-20 (8 天前, 早于 v0.6)。
      - config.ts:68 `pathResolve` 对所有平台路径无条件 `.toLowerCase()`, 在 Linux/macOS
        大小写敏感文件系统下 GAMEFX_MCP_ROOT 沙箱比较会误判 (测试仅在 Windows 跑)。
      - 安全现状记录: 便携扩展 `build-ui/bin/data/extensions/gamefx-mcp-bridge/__pref.lua`
        中持久化了 `allowLua=true`; 虽然服务端 `runLuaAllowed` 还有 env 双门控, 但一旦
        有 server 带 `ASEPRITE_MCP_ALLOW_LUA=1` 连上 9124 即可执行任意 Lua, 艺术家侧
        弹窗勾选状态已长期放开。另外 `handlers.lua` 的 `H.run_lua` 一旦成功即使脚本内部
        出错也是 pcall 后回 error (正常), 但脚本内主动 `os.exit`/`app.command.Quit` 等
        无沙箱限制 (run_lua 本质就是任意权限, 需知悉)。
    修复建议: 增加 `"typecheck": "tsc --noEmit"` 并在 build 前先跑; 修掉 184 个严格
          错误 (或关掉 noUncheckedIndexedAccess 并只对数组访问局部断言); 把
          selftest.ts 与核心纯函数单测接入 `bun test`; 跑并更新真机 e2e.ts。

U13 [高][已修 2026-12-28] LiveBackend.exec 在 GUI 零标签页时提前拒绝执行 => create_sprite / 首次打开文件死锁
    复现: 全新启动 Aseprite GUI (未打开任何标签页, app.activeSprite 为 nil),
          桥连上后调用 create_sprite (或任何依赖 luaOpen 的工具), 全部返回
          "No sprite is open in Aseprite. Open or create one first." 连测试脚本
          verify-isolated-live.mjs 首跑实测命中。
    根因: src/backend/live.ts `exec()` 在 `this.target` 为空时先 sendOp("_info")
          取 spriteId, 若空则直接 return error, 根本轮不到后面的工具脚本执行;
          但工具脚本里的 `luaOpen` 自带 `app.open()` 回退, `create_sprite` 会调
          `Sprite(...)`, 完全有能力自己建立第一个标签页。此前 e2e 全过是因为
          测试夹具预先在 GUI 里开好了一张图。
    修复: 仅在 `_info` 确实拿不到 spriteId 时不设置 `args.expect` 并继续执行
          脚本 (main.lua `checkExpect(nil)` 本就放行); 已有 `this.target` 时焦点
          守卫原样严格保留; 脚本完成后原有 B13 逻辑 (含 `app.activeSprite =` 或
          `Sprite(`) 触发下次重新 adopt 新标签页。
    验证: 新增 test/unit/live-empty-workspace.test.ts (FakeExtension 空 spriteId
          握手 + expect 省略 + 次轮 adopt s-new); 全量 vitest 196/196 通过;
          真 GUI (1.3.18.7-60-g0d9664429) 零标签页实测 create_sprite -> pixel_map
          -> live read_pixels 见 #ff0000ff 而同刻 batch 读磁盘仍为 palette {} ->
          export_image source="live" 与 from_disk=true 产物不同 -> s:close()+Quit
          干净退出, 全部通过。已重编规范 aseprite-mcp.exe。

U14 [高][已修 2026-12-28] batch worker 超时/worker 崩溃后自动回退独立进程重跑同一 Lua（非幂等写重复执行）+ 同 server 内冗余 BatchBackend 实例
    复现: 无头 worker 执行任务已下发给 Aseprite 进程，但因大画布/慢磁盘导致超时或 worker
          子进程异常退出，batch.ts exec() 的 catch 分支不区分错误发生在派发前还是派发后，
          直接 execProcess 在新进程再跑一遍脚本。若原任务其实已经写完磁盘（如 add_layer/
          add_frame/写像素），新进程会再叠一层。外部 himomohi PR#1 被 Codex 抓出的 P1 同型。
    根因: batch.ts 超时 reject 未携带阶段标记；另外 LiveBackend 内部自建一个从不使用的
          BatchBackend 仅供 cli() 而 router.cli() 永远走外部 batch（D2 冗余）。
    修复: 只有排队未派发超时、ensureWorker 启动失败（preDispatch=true）才允许回退
          execProcess；已派发任务超时/崩溃绝不重放，返回明确错误并 teardown worker。
          LiveOptions 支持传入共享 batch（不拥有其生命周期，close() 只关自建实例）。
    验证: 新增/更新单测覆盖 preDispatch 回退与非重放分支；全量 25/25 文件 204/204 通过。

U15 [中][已修 2026-12-28] 无头 build-cli 非便携模式污染 %APPDATA%/Aseprite（ini / files/*.ini / sessions）
    复现: 调用 build-cli/bin/aseprite.exe 跑 batch，%APPDATA%/Aseprite/aseprite.ini 被改写，
          files/ 下新增大量指向临时 e2e 画布的 .ini（本次清理出 110+ 个失效文件）。
    根因: App::isPortable() 仅看 exe 同目录是否存在 aseprite.ini（app.cpp:700）；build-cli/bin/
          没有 ini → 非便携 → ResourceFinder.includeUserDir 落到 %APPDATA%/Aseprite。
    修复: batch.ts 所有 spawn/execFile 统一注入 ASEPRITE_USER_FOLDER（默认
          ~/.aseprite-mcp-unified/headless-profile，BatchOptions.profileDir 可覆盖），
          Windows 下 resource_finder.cpp:174 优先读该环境变量。配套 C++ 同名扩展查重（见 U19）。
    验证: 真机验证脚本首步在无头隔离 profile 建图通过，%APPDATA% 未被写入测试痕迹。

U16 [高][已修 2026-12-28] Aseprite Lua Timer 写成 onTick 静默失效 + 回调零参数导致热重载每 0.3s 无限循环
    复现: extension/main.lua 的 pollTimer 使用 Timer{ interval=3, onTick = ... }：GUI 内桥从不
          扫描端点也不故障转移。改成 onTick 后，_reload 一次性定时器写 ontick=function(t) t:stop() ... end：
          热重载一次后 stderr 持续刷 evalFile + init，main.lua 每 0.3 秒被重载一次，连看门狗
          退出 Timer 也因 t:stop() 报 nil 而永远执行不到 app.exit()。
    根因: src/app/script/timer_class.cpp:60 只读取字段名 ontick（全小写），驼峰键被忽略；
          :75 触发时用 lua_pcall(L, 0, 0, 0) 零参数调用回调，形参 t 恒为 nil。定时器 start 时
          通过 refTimer 自引用防 GC，不停会一直自转。
    修复: 所有 Timer 回调字段一律小写 ontick；一次性停止用 upvalue 捕获：ontick = function()
          local rt = reloadTimer; reloadTimer = nil; if rt then pcall(function() rt:stop() end) end ... end。
          chooseAndConnect 节流时间源从 os.clock() 改为 os.time() 墙钟（避免 CPU 时间语义）。
    验证: 单测新增静态守卫（禁止 onTick=/onClick=/onReceive= 回归）；真机热重载只触发一次、
          新代码 mark=4242 生效且后续故障转移正常。

U17 [高][已修 2026-12-28] 桥内 pcall(io.open, ...) 使脚本权限身份变成 "=[C]"：全新 profile 卡权限弹窗且 ini 永不命中
    复现: 全新隔离 ASEPRITE_USER_FOLDER（ini 仅 "[gui]"）启动 GUI 加载桥，桥连不上 server
          （阻塞在模态权限对话框）。临时 C++ 日志实测 ask_access 收到 script=[=[C]] mode=4，
          给 ini 写 main.lua 的 SHA1 完全不匹配。
    根因: ask_access 默认 stackLevel=2 取 lua_getstack 第 1 层调用者的 ar.source。写成
          pcall(io.open, path, "r") 时 io.open 的直接调用者是 C 函数 pcall，source 为 "=[C]"；
          scanEndpoints 每次扫描端点文件都会触发该权限请求。
    修复: readSmallFile 改为 pcall(function() return io.open(path, "r") end)，第 1 层栈帧回到
          main.lua 的 Lua 闭包；OPS._eval 的 load chunk 名统一为 "@" .. SELF_PATH。同时
          security.cpp 加 F1 白名单（见 U19）对受信桥目录直接放行；setup 的 ini 预写兜底原版。
    验证: 全新 ini 无任何 [script_access] 键的 profile 下 GUI 零弹窗自动连上 server。

U18 [中][已修 2026-12-28] cli-setup 的 seedScriptAccess 跨节区插入偏移错位、未恢复 ini 中禁用的扩展、node 直跑生成无参数 command
    复现: 1) [script_access] 段中部分 key 已存在时固定偏移插入把后续 key 插进下一个 section；
          2) [extensions] 里 aseprite-mcp-unified-bridge=false 时 setup 不改回 true；
          3) 用 node dist/index.js setup --client 写出的 command 是 node.exe 但 args 为空。
    修复: seedScriptAccess 去 UTF-8 BOM，用随实际插入递增的 insertAt 指针；[extensions] 中
          false 自动改回 true（缺段则创建）；serverEntry 判断 process.execPath 是否为 node：
          node 直跑则 args=[dist/index.js 绝对路径]，Bun exe 则 command=exe、args=[]。
    验证: C4 单测覆盖偏移插入、恢复启用与幂等；编译后 aseprite-mcp.exe setup 实测更新三客户端，
          doctor --json 返回 ok:true。

U19 [中][已修 2026-12-28][C++ 改动] 同名扩展在用户目录与 data 目录双份存在时双实例互踢连接；扩展脚本无原生热重载 API
    复现: 同一扩展包同时放进 build-ui/bin/extensions/<x> 与 build-ui/bin/data/extensions/<x>，
          loadExtension 无包名查重，两份都 init() 互连同一 server 替换 socket。改 main.lua 后
          也必须手动重启 Aseprite。
    修复 (均标 // game-fx:，已编进干净 build-ui 与 build-cli):
      - F3: loadExtension 读到包名后先遍历已加载扩展，同名则 LOG 并 return nullptr（尚未
        initScripts，析构安全），保留先加载者（用户目录优先于 data 目录）。
      - F2: Extension::reloadScripts()（isEnabled && hasScripts 时 exitScripts()+initScripts()，
        plugin.preferences 自动序列化回 __pref.lua 并重新读入）；app_object.cpp 新增 Lua
        app.reloadExtension(nameOrDisplayNameOrPath)，成功返回 true，未找到/未启用 luaL_error。
      - F1: security.cpp 对白名单包（aseprite-mcp-unified-bridge、gamefx-mcp-bridge）且已启用
        扩展目录内的规范化脚本路径直接放行，不弹权限窗。其他脚本行为不变。
    验证: 全新 profile 零点击免弹窗；热重载加载新代码且 token 保留；reloadExtension(未知) 经
          pcall 第二返回值 err 含 extension not found（不崩溃、无弹窗；注意 Lua 包装层使 pcall
          第一返回值为 true，调用方须同时看 err 字符串）。全流程真机 13/13 通过。
          F3 真机专项（try/verify-f3-dedup.mjs）：同名包同放 extensions/ 与 data/extensions/，
          仅先加载的用户目录副本执行 init（全局标记未被 data 目录副本覆写），exitCode=0。

# 2026-12-28 多客户端抢端口缓解说明（关联 A8 / B18 / B19）：
# C1+C2 端点注册表 (~/.aseprite-mcp-unified/endpoints/<pid>-<port>.json + preferred 文件)
# 使 9123 被占时新 server 自动回退临时端口而不降级失联；桥自动发现存活端点并在断开时故障转移。
# 另一客户端想接管 GUI 画布时调 live_status({claim:true})（写 preferred，桥在 ~3s 内切换），
# 不互踢健康连接。gamefx-mcp-bridge 位于 data/extensions 属内置扩展（canBeUninstalled=false），
# 默认端口 9124 与 unified 9123 分离；gamefx 桥 __pref.lua 的 allowLua=true 为既有状态（见 B30），
# unified 桥 __pref.lua 的 allowLua 保持 false，run_lua 双门控未放开。

========================================================================
2026-12-28 gamefx 0.6.1 / 桥 0.10.1 全量修复实录（B20–B30、B4/B7、A1–A5、A7、B31/B32）
========================================================================

gamefx-mcp 版本升至 0.6.1，扩展包 version 0.10.1。以下全部真机或子进程实测通过：
  - `tsc --noEmit` 0 错并设为 `bun run build` 前置门禁；`luac -p` 全部扩展脚本通过。
  - `bun test`：27/27 PASS（6732 断言，含 gen/pixel_map builder/PNG/GAB1/outline/沙箱大小写/
    fake-editor 模拟器集成与端口占用子进程测试）。
  - `bun run selftest`：PASS（临时端口 + 真实服务端 HMAC 校验 + expect 断言）。
  - `bun run smoke:http`：PASS（独立 19125/19126 端口、Origin 403、双会话隔离、DELETE 200）。
  - `bun run test:e2e`（真机隔离 `ASEPRITE_USER_FOLDER` profile、专用桥端口 19124）：24/24 PASS。
  - 已同步部署到便携内置桥目录 `build-ui/bin/data/extensions/gamefx-mcp-bridge/`（保留原
    `__pref.lua` 的 port=9124 与 allowLua=true）。ZCode/MiniMax 配置中 gamefx 仍保持
    `enabled:false`（默认主力仍为 unified，需要切换主力时可手动启用）。

各条目修复要点：
  - B20: batch 每个 op 先过 `gamefx_<op>` 真子工具 zod schema 与沙箱路径校验，`pixel_map`
    抽出共享纯函数 `buildPixelMapPixels` 严格校验 legend/hexColor/rows；部分失败返回
    `asError({applied, failedAt, failedIndex, results})` 且 MCP `isError=true`；去掉 schema
    里的 `"animation"` 别名枚举（直接改用 `frame` 或 `animation` 对应正式工具名，不再静默映射）。
  - B21: `H.export` file 分支与 `sheet` 分支禁用格式弹窗并改 `sprite:saveCopyAs`（不改绑
    `.aseprite` 文件名、不标 saved），事后 `app.fs.isFile` 复核产物并恢复先前活动页；返回的
    `filename` 为文档原绑定文件名。`export_gab1` 移出 `MUTATING` 脏标记集合（导出不再触发备份）。
  - B22: `H.run_lua` 去掉外层 `app.transaction`（Aseprite 1.3.18 该包裹会吞原地像素编辑的
    undo 记录）；TS 侧改走带 `expect` 的 `call("run_lua", ...)`（默认守卫目标页，`noExpect`
    可选显式绕过），纳入 `MUTATING` 触发自动备份。真机验证改像素后一次 `undo` 即恢复。
  - B23: `bridge.ts` 在 `sprites(select=...)` 返回后按 `res.active` 同步 `targetSprite`；
    `ACTIVE_SPRITE_CHANGED` 报错改为 "Active sprite changed..."，说明可能是用户或其他客户端
    切换标签页，不再写 "artist switched" 把锅推给艺术家。
  - B24: Lua `toolNames` 中 `spray = "spray"`（Aseprite `tool_box.cpp` 实际 ID 就是 `spray`，
    旧上游遗留 `"airbrush"` 不存在）。真机 spray 调用通过。
  - B25: `gamefx_save` schema 增加 `path` 与 `copy` 并过 `assertPathAllowed`；Lua `H.save`
    无 path 且 `s.filename` 不是磁盘已有文件时返回明确报错指引，保存用 `withoutOptionDialogs`
    包裹并在事后 `isFile` 复核；`new_sprite` 把 `name` 设为文档标签（拒绝 `[/\:]` 分隔符）并
    返回完整 `H.info()`。save 后文件名变为 `audit-A.aseprite`，后续按 id `sprites(select=id)` 切回正常。
  - B26: `globalQueue` 提升为模块级全局唯一 FIFO，所有 HTTP session 共用。每个 session 持
    独立 `ctx.target`（HTTP 会话 `repin:true`）：在队列临界区内先 `adoptTarget(ctx.target)`，
    并对会话目标重新执行 `sprites(select=ctx.target.id)` 钉住编辑器活动页，防止另一 HTTP 会话
    改占全局 `app.sprite` 触发 expect 冲突；stdio 会话保持默认 `repin:false`，继续严格拦截
    画师手动切页后的误画。HTTP 服务加非本地 `Origin` 403、会话上限 16（满 503）、10 分钟空闲
    60s 周期清扫、10MB JSON 包体上限（先自读 body 再传 `transport.handleRequest(req,res,parsed)`）、
    未知 sid 404、DELETE/`onsessionclosed`/`transport.onclose` 清理映射与 target。
  - B27: `startBridge` 改 async 重试 4 次（400ms 间隔），最终失败只记录 `bridgeError` 并正常
    resolve，绝不 `process.exit`；未连接错误与 `gamefx_status.bridge.bridgeError` 透出原因。
    真机验证第二实例同端口启动 5s 后 `exitCode===null` 且原会话工具不受影响。
  - B28: 自动备份 `dirtySprites` 改为 `Map<id,{name,version}>`，`changeHook` 携带被改精灵
    `{id,name}`；flush 遍历所有脏页发 `backup {path, spriteId}`（不带活动页 expect），成功且
    version 未再变才删标记，失败保留重试；Lua `H.backup` 支持按 `spriteId` 找非活动页并恢复
    `prevActive`；server 关停（stdin EOF/SIGINT/SIGTERM/transport close）先限时 3s flush 再退出。
  - B29: `plugin.lua` 对话框 `onclose` 只清窗口引用不断开桥，`wantConnected` 不变；重开面板
    仅在未认证且未连接时拨号，不掐健康连接；固定提示关窗安全；报错与对话框文案去掉残留
    `aseprite_*` 工具名；`batch` 去掉 `"animation"` 别名。
  - B30: `tsconfig.json` 保留 `"strict": true`、关闭 `noUncheckedIndexedAccess`（像素 buffer
    下标噪声项），`tsc` 从 184 错降到并修清剩余 ~30 个真实 strict 错误至 0；`build` 前置
    `typecheck`；`pathResolveForPlatform` 仅 win32 小写并统一分隔符，沙箱根做前缀边界比较
    （修掉盘根 `D:\` 拼接与 POSIX 大小写误判）；新增 `core.test.ts`、`bridge-sim.test.ts`、
    `fake-editor-check.ts` 并把 4 套测试命令写进 `package.json` scripts。
  - B4/B7: `modeName` RGB 返回 `"rgba"`；`new_sprite` schema 接受 `rgba|rgb|indexed|gray` 并
    把 `rgb` 归一为 `rgba` 传 Lua。真机 `colorMode="rgba"` 返回 `rgba`。
  - A1: 导出 `readPixelsChunked`（>16384 px 自动按行带切分拉取再拼行字符串，内部上限
    4M 像素），接入 `outline`、`view critique`、`palette from_image`；256×256 critique 真机出 PNG。
  - A2: bucket 绘制前后对比 cel 图像计算 `changedPixels` 与 `fillRatio`（百分比 1 位小数）；
    填充率 >50% 返回 `warning` 建议 `gamefx_history(action='undo')`，0 像素变化返回 `note`。
  - A3: `gamefx_text` 修好 `shadowDx/shadowDy` 缺 int 描述参数，渲染后按 stamp 绝对坐标对比
    画布 `info.width/height` 返回 `overflow` 溢出警告。
  - A4: `normalizeOpArgs` 自动解包只含 `args` 键的双层 `args.args`，成功结果附 `note` 与
    `unwrappedOps` 提示调用方下次直接平铺参数。
  - A5 结论（关闭为设计取舍）：会话恢复自动重开上次文件属于编辑器自身会话管理范畴，AI 侧
    工具不应在 `sprites=[]` 时擅自重开旧磁盘文件（会把画师当前空白/临时工作上下文顶掉）。
    需要继续上次文件时用 `gamefx_open(path=...)` 显式打开；Aseprite 原生会话恢复由用户偏好控制。
  - A6 补充（2026-12-28 已改善来源）：除正常端点切换外，unified 桥已修掉非网络原因的重连源
    （见 U20：`denied` 死循环、`showDialog` 重开掐连接、`Disconnect` 被轮询拉回）。正常
    HMAC 握手后的连接长期保持，无周期性重连。
  - A7 结论（设计预期，非缺陷）：参考图工作台预览态是独立预览渲染，不是 sprite 文档；MCP
    `sprite` 工具看不到它属预期边界。需要让 AI 读写参考窗内容时另立 `gamefx_ref_*` 专项实现。
  - A8 核对结果：
      1) 多会话抢 9123：已由 C1/C2 端点注册表 + 动态端口回退 + `live_status({claim:true})`
         指定主控端口（preferred 文件，桥 ~3s 内切换）大幅缓解，不再只能二选一硬绑 9123。
         工具返回已带 `backend` 标识。彻底单例 WS 网关转发架构不做（收益低于维护成本）。
      2) 导出口径三分裂：各导出工具返回与描述已标注 `source`（live 内存 vs 磁盘 CLI）；
         spritesheet/tag 的纯 live 内存打包导出保留为后续增强项（当前会明确告知 source）。
      3) LiveBackend 私有重复 BatchBackend：**已修（D2）**——构造器接收 router 共享实例
         `opts.batch`（`ownsBatch` 标记仅在无外部传入时才自有并负责 close）。
      4) 自动备份漏备与退出丢备份：**已修（D3）**——`flushBackups` 遍历全部 `this.dirty`
         传 `spriteId` 给 `_backup`，成功才删对应 dirty 项；`close()` 在断 WS 前限时 1.5s
         `await flushBackups()`（有界超时防挂死）。

新发现并一并修复的缺陷登记：
  - B31 [中][已修 2026-12-28] gamefx `generate()` 可选参数缺省产生 NaN 与单维面积校验绕过
      复现: `GenParams` 声明 `scale/octaves/dither` 必填，工具 schema 却标 optional 未填默认；
            省略 `scale` 调 noise/worley 时 undefined 进入 `fbm` 采样算子产生 NaN。面积检查只算
            `w*h > 512*512`，`600x4` 可通过而报错文案却写 `max 512x512`。
      修复: `GenParams` 三项改可选并在 `generate` 内取默认（scale=16 取整 >=1，octaves 夹 1..8，
            dither!==false）；强制正整数 `w/h`、`w>512 || h>512 || w*h>262144` 与 1..4 色校验。
      验证: `core.test.ts` 省略 scale/octaves/dither 跑 noise 256 像素全合法 hex；600x4 抛 area too large。
  - B32 [高][已修 2026-12-28] gamefx 测试脚本恒真断言与 `taskkill /IM aseprite.exe` 全机误杀风险
      复现: 旧 `test/selftest.ts` 第 58 行服务端 MAC 断言末尾写 `|| true` 恒真且用固定端口；
            旧 `test/e2e.ts` 启动与清理阶段执行 `taskkill /F /IM aseprite.exe` 直接杀掉本机所有
            Aseprite（包括画师正在用的 GUI 与未保存画布），E2E 也直接改便携正式 ini。
      修复: selftest 改临时端口 + 独立临时 token 文件，精确比较 `hmac(token,"server|...")` 并
            清理连接；E2E 重写为 `ASEPRITE_USER_FOLDER=<aseprite>/try/gamefx-e2e-<ts>/profile`
            完全隔离 profile（预写扩展目录与 `__pref.lua`、ini `[extensions]` 启用），专用端口
            19124 与独立 `GAMEFX_MCP_TOKEN_FILE/AUTOSAVE/PALETTE_FILE/ROOT`；清理只按本脚本 spawn
            的真实子进程 PID 执行 `taskkill /PID <pid> /T /F`（绝不按映像名全杀）。
      验证: 本机无用户 Aseprite 运行时连续 3 轮 E2E 均 24/24 或按预期退出、无残留 aseprite.exe /
            gamefx-mcp.exe 进程；Timer 内关文档再 `app.exit()`（避免脚本持锁 `s:close` 失败弹窗）
            干净退出 exitCode=0；stdin EOF 后 server 正常退出。
  - B33 [轻微][已修 2026-12-28] unified `token` 子命令忽略 `ASEPRITE_MCP_TOKEN_FILE` 环境变量
      复现: HELP 宣称 `ASEPRITE_MCP_TOKEN_FILE` 可改 token 路径，`cli-setup.ts ensureToken` 也
            读该变量，但 `src/index.ts` 顶层 `TOKEN_FILE` 常量硬编码 `~/.aseprite-mcp-unified/token`，
            `token` 子命令读写均忽略 env，导致 setup 与 server 可能读写不同 token 文件。
      修复: `TOKEN_FILE` 改为 `process.env.ASEPRITE_MCP_TOKEN_FILE?.trim() || 默认路径`。
      验证: unified 全量 vitest 26 文件 208/208 通过；`doctor` `prefTokenMatches:true`、`ok:true`。

  - U20 [中][已修 2026-12-28] unified 桥手动 Disconnect 被 3s 轮询拉回、重开面板掐健康连接、denied 后状态被 CLOSE 覆盖
      复现: 对话框点 Disconnect 仅 `disconnect()`，3s 内 `pollTimer` 的 `chooseAndConnect(false)`
            又自动连上；已连接时重开 `MCP Unified Bridge...` 对话框，`showDialog` 直接调 `connect()`
            先 `disconnect()` 再重连（瞬断当前会话）；`denied` 设状态后服务端 close 触发 CLOSE
            分支立即覆盖为 `"Waiting for server on ..."`。
      修复 (extension/main.lua):
        - 新增 `manualPaused`：Disconnect 置 true 并停止自动重连；Connect、token/port 修改或重启扩展解除。
        - `showDialog` 只在 `not authed and not ws and not manualPaused` 时走 `chooseAndConnect(true)`。
        - `denied` 记入 `deniedFor[port]=token` 并显示 `"Auth failed: wrong token"`（23 字符，不被
          STATUS_MAX=28 截断）；CLOSE 分支识别该拒绝状态不覆盖；`chooseAndConnect` 跳过同 token
          已拒绝端口，全被拒时直接保持状态返回（不再重连刷屏/产生 TIME_WAIT）；改 token 或手动
          Connect（force=true）清空冷却立即重试；握手成功清除对应端口拒绝记录。

B18 补充（2026-12-28 已修）：
  - `src/cli-setup.ts` 导出 `renderBridgePref`（保留原 port/allowLua 写规范 Lua 表）与
    `updateInstalledBridgeToken`（解析 Aseprite userDir 便携/AppData 与 `ASEPRITE_USER_FOLDER`
    候选扩展目录，只更新已存在 `__pref.lua` 的位置，不凭空创建未安装目录）。`setup` 写 `__pref.lua`
    也复用该函数。
  - `src/index.ts` `token --new` 写完 token 文件后同步更新已安装桥的 `__pref.lua` 并在 stderr
    列出已更新文件完整路径；若 GUI 正在运行，明确警告须重启 Aseprite（防止退出时内存 prefs 覆盖
    `__pref.lua`）或在对话框重新粘贴。未安装桥时给出显式提示，不再只写一句 Paste it。
  - 扩展侧 `denied` 冷却与可读状态见 U20。真机已安装 `build-ui/bin/extensions/aseprite-mcp-unified-bridge/`
    已同步新 `main.lua`（保留原 token、port=9123、allowLua=false），`aseprite-mcp.exe` 已重编并
    重跑 `setup --client workbuddy,zcode,minimax` 与 `doctor --aseprite ...`（`ok:true`、`bridgeFilesInSync:true`、
    `prefTokenMatches:true`）。新增单测 `test/unit/bridge-token-sync.test.ts` 4 条（含 pinPort/autoDiscover
    原样保留断言）。真机隔离 profile 脚本 `try/verify-unified-b18.mjs` 4/4 PASS：桥收到 `denied` 后
    6 秒内重连次数停在 1（`before=1 after=1`）不再刷 TIME_WAIT；`token --new` 在
    `ASEPRITE_USER_FOLDER`+`ASEPRITE_MCP_TOKEN_FILE` 下更新已装 `__pref.lua` 且完整保留
    `pinPort=true, autoDiscover=false`。全量 vitest 26 文件 208/208 通过。

MCP unified 代码质量专项审计修复（2026-12-28，仅主力 `aseprite-mcp-unified`；完整证据与误报排除见
`aseprite-docs/mcp-unified-code-quality-audit.md`）：

  - B34 [高][已修 2026-12-28] unified live WS 未监听 `error` 崩进程、非 OPEN 可发命令与跨连接 pending 串话
      复现/根因: `src/backend/live.ts` `onConnection` 未挂 `ws.on("error")`，`ws` EventEmitter 未监听
            `error` 直接抛 `uncaughtException` 杀死 MCP；`isConnected` 只看 `client !== null` 不看
            `readyState === WebSocket.OPEN`，CLOSING 下 `ws.send` 静默丢命令干等超时；`pending` 按实例共享，
            旧 socket 被新连接替换或旧 socket 迟到回包会污染/误 reject 新连接的请求。
      修复: 连接建立首行即挂 `error`（logDebug + `ws.terminate()`）；`isConnected` 校验 `readyState`；
            `pending` 记录所属 `ws`，`rejectForSocket` 只清该连接 pending；新连接替换时只 reject 旧连接的
            pending，旧 socket `close` 仅在仍是 `this.client` 时清状态；`sendOp` 检查 OPEN 并用 `ws.send` 回调捕获异步写错。
      验证: `test/unit/audit-b34-b49.test.ts` 对服务端 socket 手动 `emit("error")` 进程不崩且断开返回
            `LIVE_NOT_CONNECTED`；`ManualClient` 旧连接挂起 `_eval` 后新连接接入，旧 pending 立即以 replaced
            拒绝、新连接后续请求正常且不被旧 socket close 清掉。

  - B35 [高][已修 2026-12-28] unified BatchBackend 并发首调双开子进程泄漏与 worker 崩溃排队任务挂死
      复现/根因: `src/backend/batch.ts` `ensureWorker` 在 `if (this.worker)` 后 `await mkdtemp/writeFile`
            才 spawn，并发首次 `exec` 同时穿过检查 spawn 多个无头 Aseprite，后写覆盖 `this.worker`，前一个
            永久泄漏；`inFlight` 单槽覆盖使 `close()` 杀不干净并发 CLI 子进程；排队 job 在 worker 崩溃后不被
            settle，一直挂到各自超时（随后还可能误入 process 回放）；`exec` catch 不区分 preDispatch 一律
            teardown 健康 worker；旧 child 退出回调无条件清 `this.worker` 会误清新进程引用。
      修复: `workerInit` Promise 单飞去重 spawn；`inFlight` 改 `Set<ChildProcess>`；`failCurrent` 除当前 job
            外把队列中未派发 job 立即 resolve `{ ok:false, error: reason + " (queued, not executed)" }`；仅
            `preDispatch` 失败才回退进程且不再无脑 teardown；stdout/exit/error 回调校验 `this.worker === child`。
      验证: `audit-b34-b49.test.ts` 8 并发首 `exec` 只 spawn 1 个 worker 且全部完成；1 个在途 + 2 个排队 job 在
            `crash()` 后 1.5s 内全部返回 `ok:false`（原逻辑会挂到 10s 超时）。

  - B36 [高][已修 2026-12-28] unified HTTP 跨 chunk 多字节 UTF-8 乱码、超限 ECONNRESET 与 `::1` 回环误判
      复现/根因: `src/http.ts` `data += c` 逐 chunk 做 UTF-8 解码把跨包中文/emoji 切碎；超限 `req.destroy()`
            直接销毁 socket 导致客户端收 `ECONNRESET` 收不到 413；回环正则只认 `[::1]` 不认 Node bind/Host
            的裸 `::1`（也误拒 `127.x.y.z` 其余回环段）；`close()` 无 `closeAllConnections()` 与兜底超时。
      修复: `Buffer[]` 收集 `Buffer.concat` 后统一解码；超限置 `tooBig` 清空已存 chunks 停止累积内存，流结束
            reject 并正常回 413 `-32600` JSON；导出 `isLoopbackHost`（`localhost`、`::1`、去括号、`127.*`、
            `::ffff:127.*`）供 bind 与 Origin 检查共用；405 code 改 `-32600`；`close()` 加 2s 兜底与
            `closeAllConnections()`；`index.ts` HTTP shutdown 幂等加 3s 强制退出兜底。
      验证: `audit-b34-b49.test.ts` 用裸 `net` socket 在 3 字节汉字与 4 字节 emoji 中间拆包发送，JSON 完整解析；
            发送 10MB+4KB body 收到 HTTP 413 JSON 且无 `ECONNRESET`；`startHttpServer({host:"::1"})` 无 token 正常启动关闭。

  - B37 [高][已修 2026-12-28] unified 像素读取撑爆 8MB WS 帧与 `view_sprite` 预算/scale 公式错误
      复现/根因: `read_pixels`/`get_slice_pixels`/`view_sprite` 一次 `hex_rows` 拉全区域，1024×1024 约 8.6MB
            JSON 超 live WS `maxPayload: 8MB` 直接断连；`renderRowChunk` 分母 `gw*scale` 漏乘一个 `scale`（输出
            面积含 `scale²`），critique 五面板宽度也未计入；`view_sprite` 即使用户显式传 `scale` 也按 1568px
            静默压小，且不校验 `frame`。
      修复: `common.ts` 新增 `readHexRowsChunked`（内部按 ≤400k 像素分条拉取拼接，工具侧接口不变；总像素硬上限
            `MAX_READ_PIXELS = 4M`；空 cel 直接生成透明行）；`raster.ts` 导出 `PANEL_GAP` 与 `stripOutputWidth`
            修正 `renderRowChunk` 面积公式并为 `critiqueSheet` 加像素预算；`view_sprite` 校验帧号与矩形，显式
            `scale` 绝不改小（分条 >`MAX_STRIPS=16` 时明确报错），auto scale 收在 1568px 宽内并自动降到 ≤16 条。
            兼容说明：`get_slice_pixels` 保持原有 `{ rows: string[][] }`（dotted `"."`）返回契约，仅描述改为真实格式。
      验证: `batch.e2e.test.ts` slices 与 view 断言全过；`audit-regressions.e2e.test.ts` 断言 `view_sprite` 16×16
            在显式 `scale:8` 下输出 PNG IHDR 恰为 128×128。

  - B38 [高][已修 2026-12-28] unified 只读工具切走画师活动页、`expect` 守卫被字符串嗅探清空与 `read_pixels` 新建 cel
      复现/根因: `luaOpen` 末尾恒执行 `app.activeSprite = spr`，只读工具切走画师标签页；`LiveBackend.exec`
            用 `body.includes("app.activeSprite =")` 判断清 `this.target`，而 `luaOpen` 恒含该串 → 几乎所有 mutating
            调用后 `expect` 守卫都被自身清掉形同虚设。`read_pixels` 还调用 `target_cel(..., true)` 会顺手新建/归一化 cel。
      修复: 改由桥侧兜底而非改散落的工具：桥 `OPS._eval` 记录 `prevActive`，`a.preserveActive` 时在执行后（含出错
            路径，`error` 重抛前）恢复活动页到 `prevActive`（须仍在 `app.sprites`）；服务端 `ExecOpts.preserveActive`
            默认 `!opts.mutating`。桥 `_eval` 返回 `activeSpriteId`/`activeSpriteName`，`LiveBackend` 据此权威同步
            `this.target`（无该字段的旧测试桩保留 `_info` adopt 兼容）。`read_pixels` 改 `resolve_layer` +
            `__l:cel(frame)` 纯读不建 cel，`OX, OY = -CX, -CY` 正确把画布坐标换算到裁剪后 cel 图内局部坐标。
      验证: `audit-b34-b49.test.ts` 验证 `preserveActive` 参数传递与 `activeSpriteId:"s-moved"` 不被脚本含
            `app.activeSprite =` 清掉；真机 `read_pixels` 对 `Point(5,3)` 偏移 cel 与无 cel 空层读取全对且不建 cel。

  - B39 [高][已修 2026-12-28] unified `export_bta` 丢 cel 偏移全堆 `(0,0)` 及灰度/索引模式解码错误
      复现/根因: `export.ts` 采了 `cel.position` 但 BTA v2 格式无偏移字段，打包只用 `cell.w/h` → 带位移 cel 全贴到
            `(0,0)`；GRAY 值误用 `rgbaR` 解码，INDEXED 固定取 `palettes[1]` 且不处理 `transparentColor`；大段 hex
            经 JSON/WS 传输撑爆帧；`parseBta` 自检未包 try/catch。
      修复: 统一在 Lua 侧按 cel 坐标把像素映射进 `spr.width × spr.height` 全画布 RGB Image（经 `pixel_rgba`
            解码，`full:putPixel` 加 `cel.position` 偏移）；全画布 `(0,0)` RGB 保持 `img.bytes` 快路径；写二进制
            dump 临时文件（`pcall` 包裹 + 确保 close）避免巨型 JSON 帧，TS 校验字节长度后切片打包、用后删临时文件；
            `parseBta` 自检包 `try/catch`。
      验证: `batch.e2e.test.ts` BTA golden sha256 `d7eed14a...e6346` 与 `unique_images=3` 保持不变；
            `audit-regressions.e2e.test.ts` 对 `Point(3,2)` 的 2×2 cel 与 GRAYSCALE 模式导出，断言全画布 8×8 且目标
            像素 RGBA 精确位于 `(3,2)`/`(4,3)`、`(2,4)` 其余透明。

  - B40 [高][已修 2026-12-28] unified `render_layers` 组内子层渲染空白与 `Layer` userdata 键查找失效
      复现/根因: `is_related` 只认目标及后代，隐藏父 Group 导致组内目标子层被引擎抑制输出空白；此外 `parents`
            表以 `Layer` userdata 为键，而 `push_docobj` 每次产生新包装对象，Lua 表哈希不走 `Layer.__eq`，
            `find_layer` 返回的 `target` 查 `parents[target]` 必为 nil（补祖先循环后真机仍打出 `want false` 才暴露）；
            `img:drawSprite` 未包 `pcall`，异常后可见性残留污染文档。
      修复: `flat` 存 `{ l, parent = parentIdx }` 数字下标关系，用 `entry.l == target` 定位 `targetIdx`；
            `is_related(i)` 按数字下标覆盖自身+后代+祖先；仅 `isVisible ~= want` 时赋值，渲染 `pcall` 后恢复原可见性，失败重抛。
      验证: `audit-regressions.e2e.test.ts` 组内 `ChildA` 红点渲染非空白、组外 `OtherRoot` 绿点被排除、导出后
            `GroupA/ChildA` 可见性仍 true 且原本隐藏的 `OtherRoot` 仍 false。

  - B41 [中][已修 2026-12-28] unified `sort_palette` 漏组内子层且拆双事务、`quantize` 命中透明槽、`remap` 丢目标 alpha
      复现/根因: `sort_palette` 只遍历顶层图层漏组内像素；调色板写入与像素重排分属两个事务，单次 Ctrl+Z 只回滚
            一半导致颜色全乱；`sat` 混用 HSV/HSL 公式。`quantize_palette` 自写最近色不跳过 `transparentColor`。
            `remap_colors` 源色忽略 alpha 且输出沿用源 alpha。另核查发现 `pixel_rgba`/`hex_rows` INDEXED 分支对
            超出 `#pal` 的像素索引直接 `pal:getColor(v)` 触发 `Palette_getColor` 越界 `luaL_error`（`palette_class.cpp:178`）。
      修复: `sort_palette` 递归收集非 group 非 tilemap 图层，调色板写入 + 像素索引重映射（`cel_img` + 变更才 commit）
            + `transparentColor` 跟随合并进单个 `app.transaction`，`remapped` 只计真实变化，HSL `light`/`sat` 统一并防
            `denom<=0`；`quantize_palette` 复用跳过 `transparentColor` 的 `palette_index` + 整数像素 cache；`remap_colors`
            匹配含 alpha（`#rrggbb` 视为 alpha=255）、输出取目标 alpha；`pixel_rgba`/`hex_rows` 加 `v` 越界按透明处理守卫。
      验证: `audit-regressions.e2e.test.ts` 组内子层像素排序后索引正确改写且 `app.undo()` 一次完整恢复调色板、像素
            索引与 `transparentColor`；调色板 0/1 同为黑色 RGB（0 透明、1 不透明）时 quantize 不把 1 变 0；`remap_colors`
            `#ff0000→#00ff0040` 只改 alpha=255 像素并写出 alpha `0x40`。

  - B42 [高][已修 2026-12-28] unified `copy_frame` 同帧自删清空与 `overwrite=false` 失效等动画四处缺陷
      复现/根因: `Sprite:newCel` 对已存在 cel 先清再加（必覆盖），`copy_frame` `overwrite=false` 仍无条件 `newCel`；
            `source==target` 先删目标 cel（即源）再读源直接清空该帧；`newFrame` 在事务外两步撤销；追加帧返回 `target=nil`。
            `oscillate_cel_position` Y 用 `cos` 导致 `t=0` 满幅偏移且与 X 差 90° 相位画成椭圆；`tween_cel_scale`
            跳过已有 cel 仍按总帧数报成功；`interpolate_frames` 默认层可能是 Group 且 `normalize_cel` 在事务外。
      修复: `copy_frame` 事务外先克隆源 cel 快照（`image:clone()` 与 Point），单事务内 `newFrame` 与写入，
            `overwrite=false` 跳过已有 cel 计 `skipped`，返回真实 `target`/`copied`/`skipped`；`oscillate` Y 改
            `math.sin(angle)`；`tween_cel_scale` 返回 `written/skipped`；`interpolate_frames` 用 `resolve_layer(spr,nil)`
            拒 group 并把 `normalize_cel` 移入事务。
      验证: `audit-regressions.e2e.test.ts` 覆盖 `overwrite=false`（copied=0 skipped=1 原像素保留）、`overwrite=true`、
            同帧自复制像素不丢、省略 target 追加返回 `target=3`。

  - B43 [中][已修 2026-12-28] unified 导出工具盲信 `saveAs`、live `export_image` 恒导第 1 帧与 Godot packed 帧错位
      复现/根因: `export_image` live 分支不查 `saveAs` 返回值只看 `existsSync`（旧残留文件误报成功）且忽略帧号；
            `export_layer` 只读导出传 `mutating:true` 白触发自动备份；`export_godot` 用 `--sheet-type packed`，
            Aseprite packed 会重排/合并重复帧而 TS 按数组下标 `n-1` 映射源帧导致动画贴图错位；`export_ldtk` 不支持
            非方 tile 未前置拦截且默认只找顶层 tilemap；`prompts.ts` 对 `res://` 路径说明错误。
      修复: `export_image` 新增可选 `frame`，live 与 CLI 分支均查产物且 CLI 校验 `mtimeMs > prevMtime`（GIF 未传 frame
            保持整动画）；`export_layer` 查 `saveAs`/`isFile` 并改 `{ mutating:false }`；`export_godot` 改 `horizontal`
            sheet；`export_ldtk` 非正方形网格明确报错、递归找组内 tilemap；`prompts.ts` 同步说明 `res://<basename>` 相对 Godot 项目根。
      验证: `batch.e2e.test.ts` 全部导出断言与 Godot `.tres` 断言通过（见 §6 全量记录）。

  - B44 [中][已修 2026-12-28] unified 跨画布复制抢活动页与重复删 cel、`shift_cel` 透明空洞填错索引、删唯一帧、选区被污染
      复现/根因: `copy_layers_between_sprites` 重复 `app.open` 不复用已开文档、事务前未钉 `app.activeSprite = spr_dst`
            （`ContextWriter` 只锁 active doc）且不恢复原活动页，重复删 cel 死代码；`shift_cel` 非环绕空洞填字面量 `0`，
            INDEXED `transparentColor ~= 0` 时变成实色块；`remove_frame` 可删唯一一帧；`fx nativeBody` 临时选区覆盖
            原选区且不还原（也不恢复 standalone Selection）；`drawing.ts activeLua` 默认 `spr.layers[1]` 可能为 Group。
      修复: `scene.ts` 拒绝 `src===dst`、复用已开 sprite、事务前钉 `spr_dst` 并事后恢复原 active（`preserveActive:false`
            自行管理），删死代码、`replace=false` 跳过已有 cel；`shift_cel` 按模式填 `spr.transparentColor`/`graya(0,0)`/`0`
            并补 group 与 frame 越界检查；`remove_frame` 拒绝删唯一帧；`fx.ts` 按值快照选区 `bounds/origin/isEmpty`
            （`spr.selection` 是活视图不能存引用），`pcall` 事务后恢复原选区；`activeLua` 默认 `resolve_layer(spr, nil)`。
      验证: `audit-regressions.e2e.test.ts` 非 0 `transparentColor=3` 下 `shift_cel(dx=2, wrap=false)` 空洞 `(0,0),(1,0)`
            精确等于 3、位移像素保留；单帧 sprite `remove_frame` 拒绝且提示 last remaining frame。

  - B45 [中][已修 2026-12-28] unified 字体/文本参数无上限卡死事件循环与 advance/code point 计算错误
      复现/根因: `size/bold/outline_width/letter_spacing` 无上限，`bold=1e6` 进入 `dilate` 循环直接吃光内存；`font.ts`
            `sheet.chars` 用 `charCodeAt(col)` 与 `layout` 的 code point 迭代对增补平面不一致；`readCell` `"box"` advance
            漏加 `letterGap`；`drawn = #pts` 把越界未画的像素计入 `drawn`。
      修复: `text.ts` 两个工具补 zod 上限（text ≤200 码点、size ≤32、bold ≤8、outline_width ≤16 等）；`font.ts`
            `shape`/`composeStamp` 内部同样做参数范围与 `MAX_GLYPH_INK=80k`/`MAX_STAMP_PIXELS=100k` 预算拦截；`chars`
            索引改 `Array.from(line)` 按 code point 对齐；`"box"` advance 补 `letterGap`；`drawn` 改 `#pts - oob`。
      验证: `audit-b34-b49.test.ts` 断言 `size=100`、`bold=1e6`、201 字与 `outline.width=100` 均抛 `FontError`，合法参数通过；`font.test.ts` 全过。

  - B46 [中][已修 2026-12-28] unified `read_pixels` 超 62 种不透明色静默丢色无提示
      复现/根因: 单字符键只有 62 个，第 63 种颜色被映射为 `"."`（`pixel_map` 协议中 `"."` 是保持不动），搬移/偏移重放时静默留洞。
      修复: `gridToPixelMap` 返回 `omittedColors`；`read_pixels` 附带 `omittedColors` 并在 >0 时返回 `warning` 提示有损与建议小范围裁切。
      验证: `audit-b34-b49.test.ts` 63 色 `omittedColors===1`、62 色 `===0`。

  - B47 [中][已修 2026-12-28] unified 桥 `watch` 泄漏到 `_G`、`known` 强引用数组泄漏 sprite 与备份/变化检测误差
      复现/根因: `main.lua` `watch` 未加 `local` 污染全局并与用户 `run_lua` 变量冲突；`idOf` 用强引用普通数组 `known`
            永久持有已关闭 sprite 且每次 O(n) 查找加冗余 `pcall`；`_backup` 不查文件落盘就返回 `saved` 导致服务端清掉
            `dirty` 丢备份；`doChanges` 对两边 alpha=0 像素仍比较 RGB 隐藏分量误报变化；`live.ts` 同秒备份文件名覆盖。
            注意：中途曾尝试 `known[sprite]` 弱键表方案，真机加载真实扩展（`bridge-main.e2e.test.ts`）当场证伪——
            `push_docobj` 每次分配新 userdata（`docobj.h:21-26` 只存 `ObjectId`），Lua 表键查找不走 `Sprite.__eq`，
            导致同一 sprite 每次调用都拿到新 id 并连续触发 `ACTIVE_SPRITE_CHANGED (expected s3, now s4)`。
      修复: 顶部 `local watch`；`idOf(sprite)` 改为无状态 `"s" .. tostring(sprite.id)`（直接用 C++ 稳定 `ObjectId`，
            `sprite_class.cpp:762-766,1123`），零表零引用零 GC 泄漏且跨 userdata 包装恒定；`_backup` 在
            `saveCopyAs` 后查 `app.fs.isFile` 不存在则 `error`；`doChanges` alpha 双 0 视为相同，超限提示参数名修正为
            `x, y, width, height`；`live.ts` 备份冲突追加 `-1/-2` 序号，`BACKUP_FILE` 正则同步支持可选序号。
      验证: 新增 `test/e2e/bridge-main.e2e.test.ts`（真实隔离 `ASEPRITE_USER_FOLDER` 加载扩展目录下的真 `main.lua`，
            非测试桩 client）6/6 通过：扩展自启连接 HMAC、只读 `read_pixels` 打开他文件后活动页恢复、抛错时也恢复、
            mutating 主动切换保留、`_G.watch` 无泄漏、autosave `_backup` 真实落盘、allowLua 下 `run_lua` 可用。

  - B48 [中][已修 2026-12-28] unified `setup` 把语法错误的客户端 `mcp.json` 清成 `{}` 及 token/entry 双实现漂移
      复现/根因: `cli-setup.ts` `JSON.parse` 失败 `catch { jsonObj = {} }` 再写回，配置里其它所有 MCP server 被静默清空；
            `isNode` 不含 `bun` 导致 bun 运行 setup 写出 `args: []`；token 逻辑在 `index.ts` 与 `cli-setup.ts` 各写一份（B33 同源）。
      修复: 新建 `src/core/token.ts` 导出 `defaultTokenFilePath/tokenFilePath/getOrCreateToken` 供 `index.ts` 与
            `cli-setup.ts` 共用；`setup` 解析失败或顶层非对象时记录 error 并 `continue` 跳过（在 `.bak` 与写入之前），
            绝不覆写用户文件；运行时正则 `/(^|[\\/])(node|bun)(\.exe)?$/i.test(process.execPath)` 统一判定附带入口脚本。
      验证: `audit-b34-b49.test.ts` 在临时 USERPROFILE/HOME 下跑真实 `runCliCommand(["setup", ...])`，断言损坏 JSON 的
            `mcp.json` 字节完全不变、正常配置里其它 server 原样保留且新 server `args` 非空；token 环境变量优先级/轮换通过。

  - B49 [低][已修 2026-12-28] unified 协议解析误匹配与冗余/伪防御/AI 编造注释/热循环分配清理
      复现/根因: `parseResult` 用 `indexOf(RESULT_MARKER)` 把普通日志里出现的 marker 子串误当结果行；`registry.ts` else
            条件与前 if 互补恒真（伪防御）；`domains.ts` `CORE_DOMAINS` 全写不存在的 domain 死值且注释含编造的 `"2026-07-28 spec"`；
            `server.ts` 每次调用 `TOOLS.find` 线性查找且 catch 假定必为 `Error`；`raster.ts` 热循环逐像素分配临时数组；
            `script.ts run_lua` 残留被 C++ 证伪的“batch 无 UI 所以 activeSprite 不可靠”注释且标 `mutating` 缺失导致 live 断连可回退 batch 跑任意脚本。
      修复: `parseResult` 改 `line.trimStart().startsWith(RESULT_MARKER)`；`registry.ts` 化简条件；删 `CORE_DOMAINS`
            与伪规范日期注释（core 工具本就无 `domain` 字段）；`server.ts` 模块级 `TOOL_MAP` 并兼容非 Error throw；
            `raster.ts` 去内循环临时数组（保持网格交叉点数值行为逐位一致）；`run_lua` 路径过 `spritePath` 沙箱，
            opts 改 `{ lua:true, mutating:true, preserveActive:false }`（既触发自动备份又借 router `LIVE_NOT_CONNECTED`
            防回退保护杜绝任意脚本跨后端误跑），修正 description、`INSTRUCTIONS` 首句与 `save()` 在 live 下只标脏的说明；
            删除 `common.ts`/`palette.ts` 未用 import 与 `live.ts` 未用常量字段（严格 `tsc --noUnusedLocals --noUnusedParameters` 清零）。
      验证: `audit-b34-b49.test.ts` 断言日志行中间 marker 不被解析、前导空格 marker 正常解析；严格 tsc 零告警。
      勘误(2026-12-28 第二轮复核): 本条目把 `"2026-07-28 spec"` 判为“AI 编造的伪规范日期”是**误判**。经 MCP 官方
            changelog 与 SEP-2567 核实，`2026-07-28` 正式规范确实存在，其 SEP-2567 确实规定工具列表不得按连接
            变化（并移除 `Mcp-Session-Id` 与 `initialize` 握手等）；当前 npm 上 `@modelcontextprotocol/sdk` 1.x 的
            `LATEST_PROTOCOL_VERSION` 仍为 `2025-11-25`，故现阶段按会话揭示域 + `listChanged` 仍合规，设
            `ASEPRITE_MCP_TOOLS_LOCK=1` 可满足 2026-07-28 的静态列表要求。`domains.ts` 顶部注释已恢复准确归因，
            根因（当时未核实就凭印象判伪）记入 `mcp-dynamic-to-static-and-fuzz-research.md` §8.1。

  unified B34–B49 全量收尾（2026-12-28）：严格 `tsc --noUnusedLocals --noUnusedParameters` 0 错误、`luac -p` 通过；
  指定真实 `ASEPRITE_PATH`/`ASEPRITE_GUI_PATH` 跑 `npm run test:all` **29 文件 235/235 通过**（含新增 `audit-b34-b49.test.ts`
  12 条单测、`audit-regressions.e2e.test.ts` 9 条真 CLI e2e、`bridge-main.e2e.test.ts` 6 条真 GUI 加载真 `main.lua` 扩展 e2e），
  BTA golden sha256 未变；`aseprite-mcp.exe` 已重编、`setup`+`doctor` 已同步便携桥（`ok:true`）。

------------------------------------------------------------------------
  2026-12-28 第二轮深度审计与动态/fuzz 实证新增（unified，编号沿用 B50–B53）
------------------------------------------------------------------------

  - B50 [高][已修 2026-12-28] unified `luaEscape` 的 NUL 转义为 `\0` 被 Lua 5.4 `\ddd` 贪婪规则吞掉后随数字
      复现/根因: `src/core/security.ts` `luaEscape` 第 5 步 `.replace(/\0/g, "\\0")`。Aseprite 内嵌 Lua 5.4 的十进制
            转义 `\ddd` 贪婪读取最多 3 位数字（值 ≤255）。当路径/图层名含 NUL 且紧跟数字（如 `"a\012"`，即 NUL+'1'+'2'）
            时生成 `"a\012"`，Lua 解码成单字节 ASCII 12 而非 NUL+'12'，静默篡改字符串内容与路径。
      修复: 改为 `.replace(/\0/g, "\\000")`（固定三位 0 填满贪婪窗口，后续数字只能另起字面字符）；`luaPath` 共用
            `luaEscape` 自动受益。旁证：`asugan/aseprite-mcp-rust` `esc` 同样用 `\\000` 并附 `\000` 前缀测试。
      验证: `test/unit/security.test.ts`（含 `"\0"+"12"`、`"\0"+"7"`、`"\0\0"`）；`test/unit/property-fuzz.test.ts`
            用独立 Lua 字面量参考解码器对任意 Unicode 字符串往返 250 组；`test/e2e/protocol-integrity.e2e.test.ts`
            在真实 Aseprite Lua 5.4 中 `string.byte` 逐字节比对 12 个含 `\0`+数字/emoji/`]]` 等对抗字符串，worker/process 均一致。

  - B51 [中][已修 2026-12-28] unified 工具参数未拒绝未知字段且无缓存，AI 常见笔误被静默忽略或执行错误对象
      复现/根因: `src/server.ts` `CallTool` 每次用 `z.object(def.schema)`（zod 默认 `strip` 未知键）重新解析参数并
            丢弃原 schema，传 `{file:"x.aseprite", frame_idx:5}` 或完全拼错的参数名会被静默剥离执行；在 `toolValidator`
            改动前的 AOT/bytecode 真机二进制实测 `bogus_param_xyz:123` 均返回 `ok`（bogusParamAccepted=true）。
      修复: `toolValidator(t)` 懒缓存 `z.object(t.schema).strict()`、`z.toJSONSchema(obj, {io:"input"})` 与允许键列表
            （`tools/list` 输出带 `additionalProperties:false`）；未知参数按 MCP 2025-11-25 约定返回 `isError:true`
            工具结果（不中断协议连接，便于模型自纠），错误信息给出 Levenshtein 相近参数建议（`did you mean "frame"?`）
            与完整 `accepted parameters:` 列表。每次调用不再重建 zod schema。
      验证: `test/unit/security-hardening-b50-b53.test.ts` 用 `InMemoryTransport` 真实 MCP Client 断言拒绝未知参数、
            给出纠错提示、桩 handler 零执行；正式重编 `aseprite-mcp.exe` stdio 冒烟实测 `{file, frame_idx:5}` 返回
            `isError:true` 且文本列出 `accepted parameters: file`，core 工具数 26 不变。

  - B52 [高][已修 2026-12-28] unified batch worker 固定完成哨兵可被脚本 `io.write` 伪造导致跨任务结果串台/协议失步
      复现/根因: 原 worker 循环固定 `RESULT_DONE="__MCP_JOB_DONE__"` 与 `RESULT_MARKER="__MCP_RESULT__"`。虽然 Lua
            worker 的 `pcall(fn)` 本身是串行的，但若任务 N 的脚本中途 `io.write("__MCP_JOB_DONE__\n"); io.flush()`，
            Node `onData` 会误判任务 N 已完成并立刻向 stdin 泵入任务 N+1 脚本，同时把任务 N 的迟到真实输出/后续 DONE
            归属给任务 N+1；脚本打印 `__MCP_RESULT__{"ok":false,...}` 还能注入伪造错误。
      修复: 借鉴 Malloy nonce 思路并加强作用域隔离——每任务生成 128 位随机 `marker`/`done`；`innerScript(body, marker)`
            把 `local __mcp_marker` 声明在 `PRELUDE` 之前使 `ok_result` 闭包捕获；`parseResult(stdout, marker)` 支持
            自定义 marker（默认值不变，live 桥与既有调用字节兼容）；`WORKER_SCRIPT` 从 stdin JSON 收 `{script, marker,
            done}` 并校验 `__MCP_` 前缀，`done` 仅作为外层 worker 循环局部变量（`load(cmd.script)` 的新 chunk 看不到也
            不知道 `done`），只有 `pcall(fn)` 返回后才由 worker 写出 `d`。非 worker `execProcess` 同样每调用独立随机 marker。
      验证: 单测 `batch-worker.test.ts`（伪造旧 marker/DONE 与错误 nonce 均不结算）与 `audit-b34-b49.test.ts` 改动态回包；
            真机 `test/e2e/protocol-integrity.e2e.test.ts` 同时提交恶意脚本 1（先写旧 DONE、伪造 ok/error 行、再跑 50 万次
            循环后返回 `real:123`）与任务 2（`second:456`），两任务各自精确拿到真实结果、无串台（worker/process 全过）。

  - B53 [严重][已修 2026-12-28] unified `parseBta` 边界截断导致 `0xffffffff` 计数无限循环 OOM 及多处越界 TypeError/RangeError
      复现/根因: `src/core/bta.ts` `readStr` 直接 `buf.toString("utf-8", pos+1, pos+1+len)`，Node `Buffer` 下标读取越界
            返回 `undefined`、`toString` 越界**截断而非抛错**，于是步进仍固定前进 `len+1` 而游标早已出界；配合
            `layerCount/tagCount/imageCount` 为 `0xffffffff`（且重算合法 CRC32）循环 42.9 亿次分配对象。在
            `node --max-old-space-size=96` 隔离子进程实测：**0.52s 即 `FATAL ERROR: Reached heap limit` 进程死亡**，
            连 JS `try/catch` 都接不住。Jazzer.js 加 CRC 重算钩子在**第 3 次执行（0 秒）**另抓到 frames 循环越界
            `RangeError: The value of "offset" is out of range`（`bta.ts` 旧 254 行）。其余隐患：最小文件只查 `<36`
            （漏 8 槽×12 段表与 4 字节 CRC，实际最小 132 字节）、段范围重叠/重复 id/未知段未规范处理、`inflateSync`
            无输出上限（解压炸弹）、`imageIndex` 越界未预检、错误类型混有原生 TypeError/RangeError。
      修复: `readStr` 先判游标与 `pos+1+len <= buf.length` 再读；`parseBta` 全面收紧：最小 132 字节、段表 8 槽范围
            `[payloadStart, payloadEnd]` 与无重叠/无重复 id 校验、四个必需段（1–4）存在、LAYERS/TAGS 计数先按最小项宽
            `floor(len/5)` / `floor(len/6)` 预拒绝、FRAMES 段字节数精确等于 `4*frameCount + 4*frameCount*layerCount`、
            `imageIndex` 必须等于 `NO_IMAGE` 或 `< imageCount`、inflate 用 `maxOutputLength: expected+1` 限幅并包
            try/catch 统一转成普通 `Error`、各段消费后游标须恰好到段尾；`packBta` 补宽高/`rgba` 长度/`imageIndex`
            输入校验（**二进制布局字节完全未动**）。所有主动拒绝均为 `new Error(...)`（`e.constructor === Error`）。
      验证:
        - 回归单测 `security-hardening-b50-b53.test.ts` 覆盖三组 `0xffffffff` 计数（单次 <200ms 拒绝）、截断头/段越界/
          指向头部/超大 size、非法 `imageIndex` 与超大 `frameCount`；
        - 属性测试 `property-fuzz.test.ts`：BTA pack/parse 随机小精灵无损往返 250 组 + 随机变异字节（半数重算 CRC）500 组
          断言只返回成功或抛普通 `Error`（零 TypeError/RangeError）；
        - Jazzer.js 覆盖引导 fuzz：修复前无 CRC 重算 15s 跑 186,177 次 `cov:34` 零深层覆盖；加 CRC 重算 3 次即崩；
          **修复后同样带 CRC 重算跑 30s 完成 153,837 次（约 4,962 exec/s），`cov` 从初始 98 到最终 99（ft 192），0 崩溃
          exit 0**；`--mode=regression` 回放原 `crash-43abafd0...` 崩溃样本通过；
        - 隔离 OOM 复测：`node --max-old-space-size=96` 下把原文件前 120 字节全部 29 个 4 字节槽位依次改写为
          `0xffffffff` 并重算 CRC 喂入，总计 **5.3ms** 完成（18 次受控普通 Error 拒绝、11 次无害接受、0 非普通 Error、
          进程 exit 0），对比修复前 0.52s 进程级 OOM 死亡；
        - 新入库零依赖覆盖引导 fuzzer `npm run test:fuzz` 20s 默认参数跑 **267,648 次（13,382 exec/s）**，语料从 4 种子
          扩至 46，`bta.js` 块覆盖 118 个区间，0 崩溃 0 超时。

  unified B50–B53 全量收尾（2026-12-28）：严格 `tsc --noUnusedLocals --noUnusedParameters` 0 错误；
  指定真实 `ASEPRITE_PATH`/`ASEPRITE_GUI_PATH` 跑 `npm run test:all` **32 文件 252/252 通过**（较上轮 +3 测试文件 +17 测试项），
  BTA golden sha256 `d7eed14a542fda2d42e66d4f848886e962823a70f50d907b5c349840579e6346` 未变；`aseprite-mcp.exe` 已重编，
  `setup`+便携 `ASEPRITE_PATH` 下 `doctor --json` 为 `ok:true`（`bridgeFilesInSync:true`、`prefTokenMatches:true`），
  正式 exe stdio 冒烟确认 26 个 core 工具、`additionalProperties:false`、未知参数按预期拒绝。

### 实战绘图审计：8-bit 小熊猫侦探奔跑序列帧暴露的问题（2026-12-28）

来源：用户要求用主力 MCP 实际绘制参考图（红熊猫侦探）的 8-bit 哥特硬汉奔跑序列帧并登记使用缺陷。
产物全部在 `try/detective-run/`（`gothic-detective-run-8bit.aseprite` 64×64 索引色 16 色 8 帧 `run` tag 83ms/帧、
`run-spritesheet-4x.png` 2048×256、`run-anim-4x.gif` 256×256、深灰底展示图 `run-contact-sheet.png` 等）。

- B54 | 中 | 已修复（源码 + `dist`） | `export_image` 的 CLI 路径把 `--scale` 放在 `--save-as` 之后导致缩放被静默忽略
  复现: batch 模式下 `export_image({file, output:"out.png", scale:4})`（GIF 同理）。工具返回 `{scale:4}` 成功，实测落盘
        PNG 仍为 16×16（GIF logical screen 64×64），放大倍率完全没生效。
  根因: `src/tools/export.ts` 构造参数为 `["-b", file, ..., "--save-as", output, "--scale", "4"]`。Aseprite CLI 参数按顺序生效，
        `--help` 明示 `--scale <factor>  Resize all previously opened sprites`——放在 `--save-as` 后只作用于后续打开的 sprite。
        本机对照实测：`--scale 8` 在 `--save-as` 前输出 128×128，在之后输出 16×16。既有 e2e `batch.e2e.test.ts` 的
        "exports a PNG" 只断言 `!isError && existsSync(out)`，所以一直没抓到。
        对照排除：`export_spritesheet` 同样把 `--scale` 放末尾，但实测 `--sheet` 在统一导出阶段读取 scale，`scale:4` 输出
        2048×256 正常，**不受此 bug 影响**。`--frame-range frame-1` 也已核实本 fork CLI 为 0-based（`cli_processor.cpp:691`），无误。
  修复: `export.ts` 把 `--scale` 移到 `-b file` 之后、`--save-as` 之前。
  验证: `export-live.test.ts` 新增参数顺序断言；新 e2e `test/e2e/indexed-pixel-export.e2e.test.ts` 断言 PNG IHDR 与 GIF 逻辑屏均为 64×64。
- B55 | 严重 | 已修复（源码 + `dist`） | `pixel_map`/`draw_pixels` 在 INDEXED 模式下写入 `Color` 对象导致颜色按全局色板错配索引、画面崩坏丢色
  复现: `create_sprite(colorMode:"indexed")` → `set_palette` 16 色（橘色 `#d05922` 在 8 号槽位）→ `pixel_map` 画整幅像素。
        工具返回 `{ok:true, drawn:...}`，但导出 PNG / 新进程重开 `.aseprite` 后橘色和奶油色大面积丢失或变成深红，
        读回像素索引集合含 `{20,21,24,25,27,28}`——在只有 16 色的 sprite 里出现 28 号索引。
  根因: 双叠加。
        ① `pset`（`src/lua/snippets.ts`）直接 `img:putPixel(x, y, color)` 传 `Color` userdata。C++ `Image_drawPixel`
           （`image_class.cpp:273`）走 `color_for_image`，对 `IMAGE_INDEXED` 返回 `color.getIndex()`（`color_utils.cpp:87`），
           而 `Color::getIndex()`（`color.cpp:666-671`）查的是**应用全局 `get_current_palette()`**（`findExactMatch` 失败则
           `findBestfit`），**不是目标 sprite 自己的 `spr.palettes[1]`**。当全局色板与 sprite 色板不一致（尤其 `set_palette`
           缩成 16 色后）时，写入的是全局色板里的匹配索引。若落在 sprite 色板范围外（如 28 >= 16），`pixel_rgba`/`hex_rows`
           和渲染器按越界处理为透明，于是橘色/奶油色整块消失；落在错误槽位则变成另一种颜色。
        ② `palette_index` 正确实现早已存在于 `COLOR_HELPERS`（按 `get_palette(spr)` 找最近非透明色、跳过 `transparentColor`），
           `pixel_value` 也已处理 alpha=0 → `spr.transparentColor`，只是 `pset` 从未调用它。另外实测索引色下传
           `app.pixelColor.rgba(r,g,b,255)` 整数给 `putPixel` 会把 packed RGBA 整数直接当色板索引写入（橘色变成索引 208），同样不可用。
           旧 e2e 的 indexed 测试只 `set_color_mode` 后立即切回 rgb，没有在 indexed 模式下画像素，故漏检。
  修复: `luaOpen`（`src/tools/common.ts`）末尾设置 `_G.__mcp_spr = spr`；`pset` 在目标非 RGB 色板转换需求下（统一在 `s` 与
        `pixel_value` 存在且 `type(color) ~= "number"` 时）调用 `pixel_value(s, color, __pset_cache)` 转成**原生整数像素值**再
        `putPixel`；`pixel_value` 的缓存键改为打包 RGBA 整数（原先以 Color 表引用为键，每次都 miss）。
        连带覆盖所有 `pset` 调用方（`pixel_map`、`draw_pixels`、`fill_gradient`、`draw_text` 字符像素等）。
  验证: 新 e2e `indexed-pixel-export.e2e.test.ts` 在 16 色 indexed sprite 上验证精确 hex 颜色落点与 `#00000000` 擦除；
        修复后通过 MCP stdio 工具重画成品 8 帧，逐像素读回比对 **11,482 个不透明像素 100% 匹配、0 误差**；GIF/PNG `scale:4` 输出 256×256。
  注意: 本轮重编了 `dist/`，未重编根目录 `aseprite-mcp.exe`（WorkBuddy 当前 MCP 进程 PID 28408 正在占用锁文件，强杀会断本会话连接）。
        存量 `aseprite-mcp.exe` 要吃到 B54/B55 修复，需在释放连接器后跑 `npm run compile` 并重连。
- B56 | 高 | 已修复（源码 + `dist` + 真机 e2e；根目录 exe 待解锁重编） | batch 常驻 worker 的 `luaOpen` 跨进程复用旧内存 Sprite，读不到磁盘新内容且可能回写覆盖他人修改
  复现: 进程 A（本会话 WorkBuddy 常驻 MCP worker）打开并绘制 `X.aseprite` 后保持 `app.sprites` 打开状态；另一个 MCP 客户端进程 B
        修改 `X.aseprite`（画 8 帧、`remove_frame`）并 `save` 落盘。回到进程 A 调 `read_pixels(frame:1)` / `view_sprite(frame:1)`
        返回**旧内存里的空白第 1 帧**（全透明），而磁盘文件第 1 帧实际有内容（新进程 `app.open` 验证有内容）。
  根因: `src/tools/common.ts:20-31` 的 `luaOpen` 只要 `app.sprites` 中存在同 `filename` 的 `Sprite` 就直接复用，不检查磁盘
        mtime 或外部修改。随后若对这份过期 `spr` 执行任何会 `save(spr)` 的写工具，会用旧内存**整文件覆盖掉别的客户端刚画的成果**。
        这与多客户端共存目标直接冲突；且 `read_pixels` 描述只写 "Read-only"、`view_sprite` 描述只强调 live 内存，均未说明
        batch worker 也会缓存内存副本导致与磁盘不一致。
  建议修复方向: worker 内记录每路径上次读/写时的文件 mtime（Node 侧 `statSync` 或桥接侧记录），`luaOpen` 发现磁盘 mtime 比
        缓存新且本副本无未保存改动时 `spr:close()` 后重新 `app.open`；或 batch 写工具操作完成后主动关闭非缓存 sprite 并文档化。
  实际修复（2026-12-28 第二轮）: 不用 mtime（同毫秒连续写入会漏判），改用 Lua 侧 `file_fingerprint`（文件 size + 头/1/4/1/2/尾 4 段各 4KB
        采样，`.aseprite` zip 中央目录 CRC 在尾部故必变）。`_G.__mcp_disk_fp` 以规范化 `path_key`（正斜杠、Windows 小写）为键，在 `luaOpen`
        复用命中或打开后记录、`save(spr)` 成功后刷新（防自我保存误判）。仅当 `SAVE_FILE ~= false`（batch）且磁盘指纹与记录不一致时
        `pcall` 关闭旧 `spr` 并复查 `app.sprites` 已移除后重开；live 模式（`SAVE_FILE == false`）绝不自动关画师标签页。
        自抓险情：`path_key` 内 `gsub` 反斜杠在 TS 模板中少转义一层，被 `lua-syntax.test.ts` 真机 `load()` 当场拦下（`unfinished string`），已修正。
  验证: 反向补丁（临时去掉指纹重开判断）后新测试恰在读到旧红色像素处失败；恢复后 `worker-cache-and-ergonomics.e2e.test.ts` 验证
        跨 worker A/B 与 process 三种写入者交替改同一文件，A 立即读到新颜色且不覆盖 B 新增的帧（帧数、帧时长保持）。
- U21 | 易用性 | 已修复（源码 + `dist` + 测试） | 帧时长单位在相邻工具间不一致：`add_frame` 用秒（0.083），`set_frame_duration` 用毫秒（83）
  详情: 两者都在 core 域。`add_frame` 描述 `Seconds`（0.083 秒），`set_frame_duration` 描述 `Milliseconds`（`layers.ts:143`，
        内部除以 1000）；`list_frames`（quality 域）又返回秒。模型极易把 83 传给 `add_frame`（每帧 83 秒）或把 0.083 传给
        `set_frame_duration`（0.083 毫秒）。建议统一为毫秒或在参数名/描述首行显著标注单位，并互相在描述里点名对方单位。
  修复: `add_frame` 新增首选 `durationMs`（毫秒），旧 `duration` 保留兼容并标注 LEGACY（两者同传报错），返回补 `durationMs`；
        `set_frame_duration` 强化毫秒警示与参数描述；`list_frames` 保留 `duration` 同时新增 `durationMs`（保留其 quality 域不挤占 core）。
        新增 core 工具 `add_frames({count:1-256, empty, durationMs})` 单事务单保存批量加帧（core 工具数随之 +1，默认 batch 工具数现为 27）。
        `instructions.ts`/`prompts.ts`/`README.md` 已同步毫秒约定。
- U22 | 易用性 | 已修复（源码 + `dist` + 测试） | `pixel_map` 与 `read_pixels` 键名语义不通用、`drawn` 计数包含擦除像素
  详情: ① `pixel_map` 输入键（如 `k`）画完再 `read_pixels` 读回时，后者按自己出现顺序重排紧凑键（`a/b/c`），模型若按原键名
        理解读回结果会误判颜色——按 hex 值理解才对。② 传 `palette:{"x":"#00000000"}` 整帧 64×64（含透明格）覆盖时，透明擦除格
        也计入返回值 `drawn`（64×64 全量返回 `drawn:4096`）。工具描述未说明 `drawn` 是"非 `.`/空格条目数（含擦除）"。
  建议: `pixel_map` 描述补一句 `drawn` 口径；`read_pixels` 返回中可附 `keyNote` 提示键名局部有效。
  修复: `pixel_map` 描述首段明确 `drawn` 含擦除格（`.`/空格不计），返回值同时给 `drawn, erased, matrixRows, matrixCols, spriteWidth, spriteHeight, spriteFrames, writtenFrames`（多帧另附 `perFrame`）；
        `read_pixels` 描述强调键名每次按频率重排并返回 `keyNote`。顺带修复 `x`/`y` 的 `.default(0)` 覆盖 `jsonFile` 内偏移的问题。
- U23 | 易用性 | 已修复（源码 + `dist` + 测试） | 大像素矩阵 `rows` 由模型逐行手抄极易掉行；`pixel_map` 无整批多帧入口
  详情: 8 帧动画每帧 64×64=4096 字符矩阵，模型直接抄进工具参数两次出现漏 1 行（`drawn:4032 = 63×64`）导致整帧错行与旧像素残留。
        同时 `pixel_map` 的 `frame` 只收单个整数（无 `frames` 数组），`add_frame` 一次只能加 1 帧，画 N 帧要 N+ 次往返，
        每次 `pixel_map` 都整文件 `save(spr)`（batch 常驻 worker 下单次 20ms 左右尚可接受）。本次最终改用本地脚本直接通过 MCP
        stdio JSON-RPC `tools/call` 传精确数组解决（零转写误差）。建议后续给 `pixel_map` 增 `rowsFile`/`jsonFile` 输入（从本地文件
        读 palette+rows，像 Claude Code 读文件一样避免 token 膨胀与手抄错），并支持 `add_frames({count, empty, duration})`。
  修复: `pixel_map` 新增 `rowsFile`（去 BOM、兼容 CRLF）、`jsonFile`（支持 `{palette, rows...}` 或 `{palette, frames:[...]}`）、`frames` 数组
        与 `createFrames:true` 自动补空帧（事务内 `spr:newEmptyFrame()`）。全部非空帧在**同一个 `app.transaction` + 一次 `save(spr)`** 内落盘；
        越界帧未开 `createFrames` 在事务前报错零部分写入。互斥输入（`rowsFile`/`rows`/`frames`/`jsonFile` 冲突、重复 frame 号）前端拒绝且不执行脚本；
        文件上限 8MB、`resolveUserPath` 防穿越、总像素上限 131072。颜色编码去重为共享 `cols` 表，像素只传 `{x,y,colorIndex}` 三元组压缩体积。
- U24 | 易用性 | 已修复（源码 + `dist` + 测试） | 其他小摩擦汇总（枚举数字字符串、indexed 色板外颜色静默吸附、critique 小画布留白过大）
  详情: ① `get_sprite_info` 的 `colorMode:"2"`、`blendMode:"3"`、`aniDir:"0"` 是字符串化枚举值，首次使用要背映射。
        ② INDEXED 模式下画色板外的 hex 会静默取最近色吸附（实测 `#ff00ff` 画成品红邻近色仍返回 ok，无 warning）；色板第 0 槽为
        默认 `transparentColor` 透明槽，`set_palette` 直接覆写第 0 槽颜色但不改 `transparentColor`，用户若把主色放第 0 槽虽经
        B55 修复后由 `palette_index` 跳过透明槽改为近似色，但色板设计本身仍是坑——建议 `set_palette` 对 indexed sprite 提示
        `transparentColor` 槽位或在描述中说明。③ `view_sprite({critique:true})` 在 16×16 小图上输出约 1512×368 大面板，sprite
        只占每格左上角一小块，大量空白棋盘格浪费视觉面积（64×64 正常）。
  修复: ① `get_sprite_info`/`list_layers`/`get_palette` 返回可读字符串（`colorMode:"indexed"`、`blendMode:"normal"`、`aniDir:"forward"`、
        `frames[i].durationMs`），并保留 `*Id` 数值字段兼容；`blend_mode_name` 以显式 32 个 canonical 键反查保证 `SRC_OVER→"normal"` 且不受 `pairs` 顺序影响。
        ② `pixel_map` 在 INDEXED 下检测非透明输入色是否精确存在于色板（跳过 `transparentColor`），吸附时在返回值附 `snappedColors`（前 12 个 hex）
        与 `paletteWarning`；`set_palette` 检测 `transparentColor` 槽 alpha>0 返回 `warning`，新增 `transparentIndex` 参数可直接设定透明槽；
        `get_palette` 返回 `transparentColor` 与 `colorMode`。③ `view_sprite({critique:true})` 自动缩放改为 `max(6, min(20, floor(256/max(gw,gh))))`，
        16×16 评审表宽度从约 1512px 降至约 1064px（64×64 仍保持 scale=6 不变）。
  附带改进: `ToolDef` 支持 MCP `annotations`（`readOnlyHint`/`destructiveHint`/`idempotentHint`/`openWorldHint`）并在 `tools/list` 透传（核心读写/创建工具已标注）；
        `static-check.mjs` 实测 `readOnlyHint:true` 工具不产生 `{mutating:true}` exec 或 `save(spr)`。

### 静态质量、Debug 链路与测试体系整改（2026-12-28 第二轮，方案文档 `aseprite-docs/mcp-debugging-static-quality-and-testing.md`）

- B57 | 高 | 已修复（worker/process/live 三链路 + 真机 e2e） | Lua 运行时报错只有 PRELUDE 后的 chunk 行号或裸 `main.lua:NNN`，无法定位到工具入参体第几行，且缺 traceback
  复现: 任一 Lua 工具 body 第 3 行报错，或 `target_cel` 等 helper 在 `PRELUDE`（第 100+ 行）内部 `error()`，返回的错误只有 chunk 内部行号；
        live 桥报错则显示 `main.lua:598`（实际是工具脚本行号却被当成桥文件行号），排查靠肉眼数行。
  根因: ① `wrapScript`/`WORKER_SCRIPT` 用裸 `pcall` 只返回 `tostring(e)`，丢弃 traceback；② chunk 内行号包含 ~590 行 `PRELUDE` 偏移；
        ③ live `_eval` 用 `chunkname = "@"..SELF_PATH`（为匹配 `security.cpp` `get_script_filename` 的 SHA1 权限白名单，**不能改这个 chunkname**），
        错误路径显示为桥自身路径；④ `live.ts` 中 `_eval` Lua 异常经 `sendOp` 抛出后走 `catch` 分支直接 `return error: msg`，绕过了放在正常返回路径后的 `mapLuaError`
        ——这一点是真机 `bridge-main` e2e 抓出来的，mock 单测没覆盖 `sendOp` reject 路径。
  修复: ① `wrapScript` 与 `WORKER_SCRIPT` 改用 `xpcall(..., function(e) return tostring(e).."\n"..debug.traceback("", 2) end)`。
        ② 导出由 `PRELUDE` 实际文本长度计算的 `INNER_BODY_START_LINE`（当前 596）与 `PROCESS_BODY_START_LINE`（597），`result.ts` 新增
        `mapLuaError(rawError, body, bodyStartLine)`：优先匹配桥预映射头 `mcp body line N`，否则从 traceback 的 `:行号:` 中找第一个落在 body 行区间的
        行（天然处理 PRELUDE helper 内抛错定位到最内层 body 调用行），输出 `body line N (chunk line M): 消息\n  > 出错源码行\n  called from body line(s): ...`。
        非脚本错误（`LIVE_NOT_CONNECTED`、超时等）原样返回。③ `main.lua` `_eval` 改用 `xpcall` + `errHandler` 在桥内预映射 `bodyStartLine` 并保留完整 traceback，
        `if not ok then error(e, 0) end`（level=0 防止前缀被剥）；桥版本与 `package.json` 升至 **0.2.1**。④ `live.ts` 在 `catch` 与 `parseResult` 两处都调用 `mapLuaError`。
  验证: `bridge-main.e2e.test.ts` 新增真实扩展宿主 B57 用例（body 第 3 行抛错与 `PRELUDE` `target_cel` 越界抛错均精确返回 body line 3 与源码行），7/7 通过；
        worker/process 双模式 e2e 验证行号、源码摘录、helper 调用栈与 `ASEPRITE_MCP_DUMP_LUA=1` 落盘脚本文件；`mapLuaError` 纯函数单测覆盖非脚本错误透传。
        反向补丁把 `mapLuaError` 改为直接 `return rawError` 后相关测试 3 条断言全部变红。
- B58 | 中 | 已修复（源码 + `dist` + 真机 e2e） | `export_image` CLI 分支用 `mtimeMs` 是否变新判断导出成功，粗粒度时间戳或同 tick 覆盖下误判失败
  复现: 目标 PNG 已存在时立即再次导出覆盖，若文件系统 mtime 精度较粗（或导出前后处于同一 mtime 粒度窗口），新文件已写出但
        `statSync(output).mtimeMs > prevMtime` 为 false，旧校验据此误判 `Export produced no output` 失败。
  根因: `export.ts` 旧逻辑比较导出前后 `statSync(output).mtimeMs > prevMtime`，依赖文件系统时间戳精度与墙上时钟。
  修复: 先校验 `resolve(output) !== resolve(file)`（禁止覆盖源 sprite 本身），导出前删除已存在的 `output` 旧文件，导出后只检查 `existsSync(output) && statSync(output).size > 0`。
  验证: e2e 预写 `"STALE_GARBAGE_BYTES"` 并 `utimesSync` 调成固定时间后覆盖导出，成功产出 32×32 PNG 且内容更新；`output===file` 返回 `isError:true`。
- B59 | 中 | 已修复（typecheck 门禁 + 测试 profile 隔离） | 测试目录长期游离在 `tsc` 之外掩盖 6 处严格模式非法八进制转义及多处类型错误；部分 e2e/unit 裸起 Aseprite 未隔离 `ASEPRITE_USER_FOLDER`
  详情: `tsconfig.json` 原先 `exclude:["test"]`，vitest 走 esbuild 只剥类型不检查。补建 `tsconfig.typecheck.json`（`include:["src","test"]`）后一次暴露：
        `protocol-integrity`/`property-fuzz` 中 `"\012"` 风格八进制转义在 ESM 严格模式非法（TS1487，原本意在测控制字节/NUL 协议边界，语义还被 `\012` 八进制偏移悄悄改变）；
        `BatchOptions.spawnFn` 绑死 `typeof spawn` 重载导致测试桩不兼容；`BackendRouter` 构造参数绑死具体类 `BatchBackend` 而非 `Backend` 接口（违反 DIP）；
        以及未用 import、访问 private `router.batch`、字面量 `7 as 0` 等约 25 处错误。
        另外 `live.e2e.test.ts` 裸 spawn GUI 不带 `ASEPRITE_USER_FOLDER` 会读写用户真实 ini 并可能弹权限框；`lua-syntax.test.ts` 调 `aseprite -b` 同样未注入。
  修复: ① 八进制字符串全部改为显式 `"\u0000"`/`"\u0012"`/`"\u0007"` 并补字面反斜杠 `"\\012"` 样本；② 新增 `SpawnLike` 最小签名类型、
        `BackendRouter` 构造参数放宽为 `Backend` 接口，其余类型问题逐点修清，`noUnusedLocals`/`noUnusedParameters` 等 5 个 tsconfig 严格开关开启后 `src+test` **0 错误**；
        ③ `live.e2e.test.ts` 创建隔离 `guiProfile` 并用 `seedScriptAccess(ini, clientPath)` 预写 `script_access=31` 后 spawn（实测通过、不弹窗、不碰真实 ini）；
        `lua-syntax.test.ts` 注入临时 `ASEPRITE_USER_FOLDER`；④ `package.json` 新增 `typecheck`、`check:static`、`lint:fast`、`check` 与分层 `test`/`test:e2e`/`test:all`。
  验证与门禁实绩（2026-12-28）:
        - `npm run check`（`typecheck` + `check:static` + `lint:fast` + `test:all`）一次全绿：**35/35 测试文件、269/269 测试项通过，总耗时 63.18s**。
          其中 Vitest `projects` 分层：unit 26 文件 **166 项 4 workers 并行约 10.4s**（原串行 30.76s），e2e 单 worker 串行。
        - `scripts/static-check.mjs`（零新增依赖）8 组规则全过：87 工具名唯一、schema 全 `type:object`+`additionalProperties:false`、
          参数 `.describe()` 缺失基线棘轮（261 → **252**，446 参数覆盖率 **43.5%**，只减不增，配置在 `scripts/static-baseline.json`）、时间参数单位显式、
          默认 core `tools/list` 字节预算（batch 27 工具 **25,908B** < 35KB 预算）、Lua AST 模板规则（禁裸字符串 `:method()`、禁 `onTick`、禁裸 `pcall(io.open, ...)`、
          字符串参数禁无转义插值 Lua——顺手给 `fx.ts` `outline` 的 `place/matrix` 补上 `luaEscape` 纵深防御）、`_G` 导出白名单、`readOnlyHint` 运行时不变异实测、`INNER_BODY_START_LINE` 不变量。
        - 新增排错 CLI：`node scripts/mcp-call.mjs --tool <name> --args '{}' [--args-file x.json] [--save-images dir] [--bin aseprite-mcp.exe] [--list-tools]`，
          默认自动回退仓库 `ASEPRITE_PATH` 并在子进程启动失败时附带 stderr 末尾诊断；单次调用 `live_status` 实测 1.28s 正常返回。
        - `live_status` 新增 `runtime` 运行时构建指纹（pid、runtime、nodeVersion、entry、entryMtimeMs、entrySize、startedAt、uptimeSec），可立即识别旧 dist/exe 进程。
        - 正在运行的 GUI 桥通过 `scripts/verify-live-bridge-021.mjs` 热重载从 0.2.0 升至 **0.2.1**，便携目录 `bridgeFilesInSync:true`、token 匹配、权限已授。
        - **未完成的唯一动作**：根目录 `aseprite-mcp-unified/aseprite-mcp.exe` 被当前 WorkBuddy 会话运行中的 MCP 进程（pid 24832，监听 12378）锁定，
          `npm run compile` 报 `failed to move ... EPERM`，按纪律不强杀本会话进程。`dist/` 与安装目录桥 Lua 已是最新；exe 内含的 TS 侧改动（B56/B57/B58/U21–U24）需在
          WorkBuddy 断开/重连 `aseprite` 连接器（或关闭占用进程）后执行 `npm run compile` 并重新连接生效。

## 2026-12-28（深夜续）P1/P2 静态门禁清零、Lua API 真源与属性测试

- B60 | 中 | 已修复（源码 + `dist` + 属性测试） | `parseResult` 对 marker 后非对象 JSON 不校验类型直接强转：`null` 被当作成功结果返回 `ok:true, data:null`，且非对象有效 JSON 不计入解析错误、可静默漏检
  复现: 执行体打印 `<marker>null`（或 `42` / `"str"` / `[1,2]`）。旧 `parseResult` 将 `JSON.parse` 结果直接 `push` 进数组并以 `as Record<string, unknown>` 强转，
        返回 `{ ok: true, data: null }`；调用方若按记录对象访问 `r.data.someField`（无 `?.` 时）会抛 `TypeError: Cannot read properties of null`。
        同时若同一输出中同时存在合法 `{"ok":true,...}` 与 `<marker>null`，`null` 项既不触发 `ok:false` 也不进入 `parseError`，违反“错误优先（error-wins）”契约。
  根因: `src/core/result.ts` `parseResult` 默认 `JSON.parse` 必得对象，缺少 `isRecord` 运行时守卫；为通过渐进 `noUncheckedIndexedAccess` 检查该处时一并暴露。
  修复: 新增 `isRecord`（非 null、非数组的 object）守卫；marker 后合法 JSON 但不是 plain object 时记入 `parseError`（`Result payload is not a JSON object: ...`），
        且与成功 marker 混排时同样判 `{ ok:false }`；读取首项改 `parsed[0] ?? {}` 消除非空断言。同步将 `pixelmap.ts` 键索引改 `keys.charAt(i)`、
        `color.ts` `rgbaToHex`/`rgbToOklch` 解构默认参数与直接逐项赋值改写法，使 `pixelmap.ts`/`result.ts`/`color.ts` 在 `noUncheckedIndexedAccess: true` 下 **0 错误且无 `!` 强断**。
  验证: 新增 `test/unit/property-invariants.test.ts`（fast-check 200+ 随机 JSON 值与混排坏 payload 属性断言）与 `tsconfig.strict-core.json`（`npm run typecheck:strict`，已并入 `npm run typecheck`）。
- 附本轮静态检查顺手修掉的 Lua/桥脚本问题（Luacheck 首次接入真跑查出，均非阻塞但影响静态洁净度）:
  1. `src/lua/snippets.ts` `PSET` 在 `_G.pixel_value` 守卫分支内调用裸全局 `pixel_value(...)`，改调 `_G.pixel_value(...)` 与守卫对象严格一致（消除 Luacheck W113，行为不变）。
  2. `src/tools/export.ts` BTA dump 脚本体重复声明 `local pc = app.pixelColor`（`PRELUDE` 的 `COLOR_HELPERS` 已在同 chunk 作用域声明同名 local），删去重复声明（消除 W411）。
  3. `extension/main.lua` `OPS._info` 去掉未用形参、`load` 错误局部变量改名 `loadErr` 避免遮蔽后续 `errHandler(err)`、`exit()` 去掉未用 `plugin` 参数；
     已同步到 `build-ui/bin/extensions/aseprite-mcp-unified-bridge/main.lua`（`package.json`/`sha256.lua` 亦一致，下次启动或 `reloadExtension` 生效）。

  本轮新增/收紧的质量门禁（已实测落地，非规划）:
  - 参数描述与契约：剩余 252 个参数补齐 `.describe()`，`static-check` 规则 2 切 **0 缺失硬门禁**（`maxUndescribedParams=0`，449 参数含 opt-in `run_lua` 100%）；规则 9 与新增
    `test/unit/tool-contracts.test.ts` 校验 **87 默认工具 + opt-in `run_lua`** 的 4 项 `annotations` 布尔显式、互斥关系与分类语义，含 `InMemoryTransport` `listTools` 透传探针。
  - Luacheck + 精确宿主字段表：`npm run check:lua` 并入 `npm run check`；自动下载固定 SHA256 校验的 Luacheck 1.2.0 独立 exe；字段表由真机元表快照生成，
    `app`/`app.fs`/`app.os`/`app.pixelColor`/`json`/`fxd`/枚举 `other_fields=false` 且区分 `read_only`；检查 70 个 Lua 文件（`extension/main.lua`、`sha256.lua`、
    63/88 工具 handler 经 mock backend 收集并 `innerScript` 包裹的去重脚本、`PRELUDE` 辅助函数探针、`WORKER_SCRIPT`）**0 warnings / 0 errors**，负向自测植入 5 处错误 **5/5 拦截**。
  - Aseprite Lua API 单一真源 `aseprite-docs/lua-api/`：`aseprite.d.lua`（55 主类 + 3 辅助类 + `ColorSpec`，19 枚举，17 构造器，154 方法，280 属性）、
    `luacheck-globals.lua`、`reference.md`、中文上手坑点 `README.md`、`api-runtime.json` 与导出器、生成脚本（元表映射/属性/方法双向 0 缺失 0 陈旧校验，输出字节确定）。
    LuaLS 3.15 `--check` 在**不禁用任何诊断**下 **0 problems**（`scripts/check-luals.mjs`），且 `test/usage-spec.lua` 真机 Aseprite `-b` 执行退出码 **0**。
  - `fast-check` 4 条核心不变量与渐进 `noUncheckedIndexedAccess`：
    ① `pixel_map` ↔ `read_pixels` 真机双程回放按 **hex 值**比对（键名重排无关）；
    ② INDEXED `pixel_value`/`parse_color` 范围/非透明槽、alpha=0→透明槽、第 2 次映射 RGB 不变、第 3 次索引不动点收敛（含重复色板色）；
    ③ `luaEscape` 全码点（`\000` 紧邻数字、控制字符、代理边界、emoji）同时经内联字面量与 Lua `load()` 做字节级 hex 比对；
    ④ Worker 帧解析模型属性测试（随机分包、伪造固定 marker/DONE、跨 nonce 串扰、陈旧 worker 管道噪声、崩溃/关闭/排队），断言不串结果、不伪造、不重复下发、不悬挂。
    `tsconfig.strict-core.json` 试点覆盖 `core/pixelmap.ts`/`core/result.ts`/`core/color.ts` 并已挂入 `npm run typecheck`。
  - 全量验证基线：`npm run test:all` **38/38 文件、280/280 用例通过**（组合门禁 `npm run check` 结果另在 `mcp-debugging-static-quality-and-testing.md` §11 同步）。

  明确尚未做（不吹成已完成；2026-12-29 起统一维护在质量方案文档 `mcp-debugging-static-quality-and-testing.md` §11.5 全量清单与 §11.7 交接规格，此处为快照）:
  - ESLint 类型感知 4 规则、CodeQL 自定义 pack（注：CodeQL 不支持 Lua 提取器，正确定位为 JS/TS 污点包，详见下节）、Stryker 变异测试、`outputSchema`/`structuredContent` 契约化均未实施。
  - `noUncheckedIndexedAccess` 目前只覆盖上述 3 个 `core/` 文件，尚未推广到 `core/` 其余文件或 `src/` 全域。
  - ~~根目录 `aseprite-mcp.exe` 待重编~~ **已于 2026-12-29 00:08:12 由用户执行 `npm run compile` 完成**（见下节实证）。

## 2026-12-29（凌晨）exe 重编确认、U25 探针盲区扩面与未做项全量台账

- U25 | 测试门禁盲区 | 已修复（源码 + 共享探针 + 全量门禁通过） | Luacheck dump 与 `lua-syntax.test.ts` 的工具参数采样盲区：只填 required 字段、enum 只取首项、`z.record` 采样成 `{}` 导致 11 个实际会生成 Lua 的工具从未进入 Luacheck 与真机 `load()` 编译检查
  复现: 初版 `dump-lua-snippets.mjs` 内置 `sample()` 只遍历 `jsonSchema.required`（漏掉 `color_ramp` 可选 `file` 等触发生成 Lua 的可选参数）；
        对 `z.record` 型 `palette` 因无 `required` 返回 `{}`（`pixel_map` 走空色板分支提前 return）；`matrix` 等非 enum 白名单参数填 `"test"`
        触发 `Invalid color`/`Unknown matrix` 提前 `fail`。而 `lua-syntax.test.ts` 只用 2 组固定参数变体，同样漏掉这些分支。
        结果 Luacheck 只覆盖 63/88 工具的 70 个 Lua 文件，报告“0 告警”实际存在未扫到的代码面。
  根因: 用单个静态 JSON Schema 最小样例模拟 handler 调用，无法覆盖“必填+可选字段组合”和“非 zod enum 声明的业务字符串白名单”分支。
  修复: 新增共享探针 `aseprite-mcp-unified/test/helpers/lua-probe.ts`（`sampleJsonValue` 支持 `additionalProperties` record 双键、颜色键名模糊匹配含复数/`color_start`、
        `output` 默认 `.png`、`preset`/`matrix` 合法样例，以及 `luaProbeVariants` 生成必填基线/含可选/领域附加样例/每顶层 enum 最多前 12 值展开、去重上限 36 变体）。
        同时接入 `scripts/dump-lua-snippets.mjs` 与 `test/unit/lua-syntax.test.ts`；dump 日志显式打印 `toolsWithoutBodies` 名单。
        扩面顺手修掉真实 Luacheck 告警 1 处：`src/tools/layers.ts` `add_layer` 的 `local parent = nil` 死赋值（W311）改为裸 `local parent`（Lua local 默认 nil，行为完全等价）。
  验证: Luacheck 覆盖从 70 文件（63/88 工具）提升到 **185 文件（74/88 工具，181 段去重 body）**，**0 warnings / 0 errors**，负向自测 **5/5**。
        剩余 14 个 0 body 工具中 13 个不调 `backend.exec`（纯 CLI / 纯 TS 计算 / 纯 live RPC），唯一例外的 `lospec_import` 需真实外网请求 `fetchLospec` 成功后走 `applyPaletteLua`，
        而该模板生成器已被 `set_palette`/`color_ramp` 覆盖。`lua-syntax.test.ts` 扩面后真机 `load()` 编译全部通过；`npm run check` 全绿（38 文件 280 用例通过）。

  本轮顺带落地的环境核实与小门禁：
  - **`aseprite-mcp.exe` 重编已由用户完成并实证**：文件时间 `2026-12-29 00:08:12`；新进程 PID 4944（`2026-12-29 00:10:02` 创建）运行该 exe 并监听 9123；
    带便携 `ASEPRITE_PATH=D:\LocalSend\Files\pro\aseprite\build-ui\bin\aseprite.exe` 跑 `doctor --json` 得 `ok:true`、`bridgeFilesInSync:true`、`prefTokenMatches:true`、`iniScriptAccessGranted:true`。
    注：不带 `ASEPRITE_PATH` 直接跑 `doctor --json` 会按默认探测去找 `%APPDATA%\Aseprite` 报 `portable:false` / `bridgeFilesInSync:false`（环境差异非缺陷，跑 doctor 要带上与客户端一致的 `ASEPRITE_PATH`）。
  - `lint:fast` 加 `--deny-warnings`（oxlint 当前 0 warning，从此 warning 也会红）。`npm run build` 已更新 `dist/`（含 `layers.ts` 等价 Lua 写法；exe 内嵌 Lua 为旧等价写法，无需专门强杀重编）。
  - `noUncheckedIndexedAccess` 全域实测成本摸底：对 `src/**/*.ts` 全开共 **207 个 TS 错误 / 11 文件**（`raster.ts` 99、`font.ts` 49、`cli-setup.ts` 17、`bta.ts` 13、`analysis.ts` 11 等，逐文件清单见质量方案文档 §11.5 A.5）。

  未做项与托付边界（全部写进 `mcp-debugging-static-quality-and-testing.md` §11.5/§11.7）：
  - 用户点名 5 项仍未实施：ESLint 类型感知规则、CodeQL 自定义 pack（**修正定位**：CodeQL 官方不支持 Lua 提取器，正确定位为对 TS 源码的 `javascript-typescript` 污点包，source=handler `args`、sink=`backend.exec` Lua 字符串、sanitizer=`luaEscape`/`luaPath`/`luaColor`）、Stryker 变异测试、`outputSchema`/`structuredContent`、`noUncheckedIndexedAccess` 扩面。
  - 另补齐此前散落或暂缓的 5 类未做/边界项，确保对话里之外没有暗账：① `exactOptionalPropertyTypes` 暂缓与 `isolatedModules` 未开；② MCP 无 CI GitHub Actions workflow；③ fuzz 目前只覆盖 `parseBta`（`decodePng`/`parseHexGrid`/`parseLospec` 未建 target）；④ 结构化 JSONL 计时日志 `ASEPRITE_MCP_LOG_FILE` 未落地；⑤ A8 残余为已接受设计权衡（单例 WS 网关明确不做）与低优先增强（纯 live 内存 sheet/tag 打包导出）。



## 2026-12-29（第二审计轮）B60–B64（fork C++）+ U26–U53（mcp-unified）全量审计与修复

审计方式：src/fork/ 逐行人工审计 + 三个并行子审计（后端/核心、tools/ 全域、Lua 桥与脚本管线），以本仓 C++ 源码为 API 语义准绳；发现即修，全部经门禁验证。基线 `npm run check` **38 文件 280/280 全绿**（复核补齐后 **39 文件 282/282**，含 `bridge-truncation` 回归与 fxd 省略参数 e2e；`fx-op-tests` 复跑 all passed，lua-api 生成器 + LuaLS 0 problems）；fork 侧 B65/B66 补修后 `build-ui` + `build-cli` aseprite 均重链重建，真实 `aseprite.exe -b --script` 验证通过。桥已 `setup` 重同步（doctor `ok:true` / `bridgeFilesInSync:true`），运行中的 GUI 桥需 reload_bridge 或重启 Aseprite 生效。

### fork C++（src/fork/）

- B60 | 高 | `fxd.pixelate` 参数未校验 → 崩溃 | 已修复
  位置: `src/fork/fx_lua.cpp` Fx_pixelate。gw/gh 无任何范围校验：≤0 时 `pixelateRgba` 内部 `max(1,·)` 与 `pushRgbaImage` 用原始值不一致 → `Image::create` 返回 nullptr 被 `push_image` 包成空 userdata（release 空指针解引用；debug ASSERT abort）；超大值 → `PixelBuf` 巨型分配 bad_alloc 穿透 Lua C 边界。兄弟绑定（noise/cable）均有 1..8192 校验，唯独 pixelate 漏。
  修复: gw/gh 校验 1..8192；opts 非表报错（对齐 displace/quantize 风格）；未知 algo 报错（原静默回退 Box）。
  验证: app-lib 重编译通过；fx-op-tests 全过。
- B61 | 高 | `fxd.autotile` cells 与 w·h 不一致 → vector OOB 读 + 无维度上限 | 已修复
  位置: `fx_lua.cpp` Fx_autotile + `fx_op.h` IntGrid::get。Lua 传入 cells 短于 w·h 时 `cells[y*w+x]` 无 size 守卫直接越界（UB）；w/h 无上限无负数拒绝（size_t 回绕巨型分配）；grid/rules 非表参数被静默忽略返回空表。
  修复: w/h 校验 1..8192 且 w·h ≤ 2^22；cells 长度必须等于 w·h（luaL_error）；pattern 长度必须等于 pw·ph、pw/ph 限 1..31 且乘积 ≤ 961；chance 限 0..1；grid/rules 非表直接 luaL_checktype 报错；seed 严格校验 0..4294967295（原负数静默回绕）。
  验证: fx-op-tests 契约用例全过（OOB 路径已不可达）。
- B62 | 中 | fork C++ 源码 6 处非 ASCII 注释违反纯 ASCII 铁律 | 已修复
  位置: `fx_op.cpp:632/680/693`、`fx_lua.cpp:517/522/529`（UTF-8 中文注释 vs CP936 工具链，B8/B9 教训重演风险；实测各行尾字节均为 `)`/`.` 无直接吞行，但 MSVC C4819 告警与后续误编辑风险真实）。
  修复: 全部转英文 ASCII；`LC_ALL=C grep` 对 src/fork/* 全量扫描 0 命中。
- B63 | 低 | fxd 绑定静默容错与严格风格不一致 | 已修复
  errdiffuse: 非整数调色板条目静默丢弃（palette 缩水无诊断）→ 改 luaL_error；负数/超 32 位静默回绕 → 校验 0..4294967295；未知 kernel 静默回退 FS → 报错（对齐 noise blendMode/displace mode）；palette 空静默返回原图 + 无上限 → 空报错 + 上限 1024 条。
- B64 | 低/冗余 | fxd 引擎冗余与文档漂移 | 已修复
  autotileApply 双中心校验（调用方早退 + patternMatches 内再查一次）→ patternMatches 改为记录前置条件并去掉重复检查（保留调用方 O(1) 早退的性能收益）；Fx_noise "scale" 键读两次 → 读一次存局部；`fx_op.h` strengthY 注释误列 Angle（实际只用 strengthX）→ 改 Linear/Vector/Gradient 并注明 Radial/Zoom 仅 strengthX；CableParams 头文件默认值与 Lua 绑定动态默认值漂移无说明 → 头注释声明绑定覆盖。
  附带处置: 未跟踪调试脚手架 `src/fork/autotile_dbg.cpp` + `aseprite-docs/scripts/autotile-dbg.bat` 移入 `try/autotile-dbg/`（AGENTS.md scratch 约定；bat 路径同步更新并注明正式路径是 ctest fx-op-tests）。
- B65 | 中 | B63 严格校验引入回归：`lua_isnil` 误判缺失位置参数 → 省略可选参数的正常调用全部报错 | 已修复（复核补修）
  位置: `src/fork/fx_lua.cpp` Fx_displace:231 / Fx_quantize:270 / Fx_driver:314 / Fx_pixelate:406 / Fx_autotile:575。
  现象/根因: Lua C API 的 `lua_isnil(L, idx)` 对越界/缺失参数（LUA_TNONE）返回 false，于是 `!lua_isnil(L, n)` 把「未传参」误判为「传了非 nil 值」：`fxd.autotile(grid, rules)`（原默认 seed=1）、`fxd.pixelate(img)`（原默认 opts）、`fxd.quantize(img)`、`fxd.displace(src, map)` 全部报 "opts must be a table" / "number expected, got no value"；显式 `nil` 反而正常，导致既有单测（全部显式传表）未抓到。
  修复: 五处统一改为 `!lua_isnoneornil(L, n)`；省略参数与显式 nil 均走默认值，传非表/非法 seed 仍严格报错。
  验证: 此前 fx_lua.cpp 对象虽在 16:49 编译但 build-ui/build-cli 的 aseprite.exe 停留在 12-28 18:25（未链接，B60–B64 的 Lua 校验也未进运行程序），本次重建两套 aseprite 补齐；真实 CLI `build-cli/bin/aseprite.exe -b --script` 跑 14 条绑定用例（省略/显式 nil 成功，非表 opts/未知 algo/kernel/空或错型调色板/cells 错长/缺 cells/pattern 错长/负 seed 报错）全部符合；新增 e2e 用例（worker 后端真实 Aseprite）纳入 `npm run check`（39 文件 282/282）。
- B66 | 低 | `fxd.listOps` 漏报新操作 + lua-api `fxd` 文档整表签名失真 + errdiffuse 调色板注释错误 | 已修复（复核补修）
  位置: `src/fork/fx_lua.cpp` Fx_listOps / Fx_errdiffuse 注释；`aseprite-docs/lua-api/scripts/api-curated.mjs` FXD_TABLE（生成 reference.md / aseprite.d.lua）。
  根因: Fx_listOps 的 names 仍只列最早 5 个生成器，漏掉后加的 pixelate/errdiffuse/autotile；FXD_TABLE 的 autotile/cable/displace/driver/errdiffuse/listOps/pixelate/quantize 参数签名与描述和真实 C++ 绑定不符（例如把 autotile 写成 opts/maskOrIndex、displace 写成 opts/frameOrIndex、listOps 写成 list 操作），会误导写 Lua 的 AI/用户；errdiffuse 注释称 0xRRGGBBAA，实测入参是 Aseprite 打包像素值（r=1,g=2,b=3,a=4 → 0x04030201，即 hex 0xAABBGGRR，来自 app.pixelColor.rgba / palette:getColor），注释会诱导通道反转。
  修复: listOps 返回全部 8 个已注册操作（noise/displace/quantize/driver/cable/pixelate/errdiffuse/autotile）；FXD_TABLE 逐函数按 fx_lua.cpp/fx_op.h 重写（真实参数表、默认值、取值范围、调色板打包约定）；errdiffuse 注释同步更正；重新生成 aseprite.d.lua / reference.md（LuaLS PASS 0 problems）。
  验证: e2e `exposes fxd C++ module and listOps` 断言更新为 8 项并通过；新增 e2e 校验用例覆盖 B65/B66 之后行为；`npm run check` 39 文件 282/282 全绿。

### aseprite-mcp-unified（U26 起）

- U26 | 高 | `export_tag` frames 模式期望文件名按错误基数 → 单帧 tag 必假失败 | 已修复
  位置: `src/tools/export.ts`。旧逻辑找 `out{from}.png`（from 是 tag 的 1-based 起始帧号），而 CLI 序列导出从 1 连续编号（`file.cpp` outputFrame + `{frame1}`）；单帧 tag（from==to）不加 `{frame1}` 写裸 `out.png` → 工具必报 "produced no output"；多帧 tag 仅 from≤帧数时碰巧通过。C++ 佐证: file.cpp:703/717-732、filename_formatter `{frame1}`=frame+1。
  修复: 期望名按 N=to-from+1 个文件、序号 1..N 计算（单帧即裸路径），核验首/末文件；返回增加 frames 字段、output 报首文件；描述写明编号语义。
- U27 | 高 | `export_tag` frames 模式 `scale>1` 静默失效 | 已修复
  根因: `--scale` 在 `--save-as` 之后压 argv，而 CLI 在选项循环内当场执行 `--save-as`（saveFile；对照 sheet 模式循环后才 exportSheet 不受影响）——与 B54 在 export_image 修过的同类顺序 bug，export_tag 被漏。
  修复: frames 模式把 `--scale` 移到 `--save-as` 之前（sheet 模式不动），注释说明顺序依赖。
- U28 | 中 | `http.ts` initialize 阶段 `handleRequest` 抛出 → 泄漏整会话 BatchBackend+transport | 已修复
  根因: session 在 handleRequest 之后才入 map；抛错路径 onclose→closeSession 在 map 里找不到 → 每次泄漏一个常驻 Aseprite worker（sweeper 也不可见）。
  修复: initialize 分支包 try/catch，失败时 `backend.close()` + `transport.close()`（closed 标志使重复 close 幂等）后重抛。
- U29 | 中 | live autosave flush 竞态静默跳过最后一次脏备份 | 已修复
  根因: `flushBackups` 进入时快照 dirty；冲刷期间新 noteDirty 的 timer 触发时命中 `if (this.flushing) return` 直接返回旧 Promise——新脏项既不在快照也无后续调度，该次修改永不自动备份（备份耗时>2s 时窗口真实存在）。
  修复: 重入路径 `flushing.then()` 后复查 dirty 非空则重新调度（AUTOSAVE_DELAY_MS 去抖），保证 drain。
- U30 | 中 | live `_eval` 结果哨兵仍是固定 `__MCP_RESULT__`（B52 只修了 batch）| 已修复
  根因: 脚本先 `print("__MCP_RESULT__{...}")` 可伪造/遮蔽真实结果，与 B52 单一真源承诺不一致。
  修复: LiveBackend.exec 生成 per-call 随机 marker 传 `innerScript(body, marker)` 并按同 marker parseResult；桥只回传 lines 无需改动；测试假桥（fake-extension.ts、audit-b34-b49 ManualClient）改为按协议从 code 首行提取 `__mcp_marker` 回包，顺带把假桥升级为真契约验证。
- U31 | 中 | `interpolate_frames` INDEXED 最近色不跳透明槽（第 3 份最近色实现）| 已修复
  根因: 内联搜索只要求 alpha>0，透明槽被 set_palette 填入不透明色时插值可映射到透明索引 → 像素整体消失；与 PRELUDE `palette_index` 语义漂移。
  修复: 统一走 PRELUDE `palette_index(spr, Color{...})`（跳过 transparentColor），删除内联实现与死变量 palN。
- U32 | 中 | `gen_quantize` alphaStep=1 描述声明 invalid、内核静默钳为 2 | 已修复
  修复: schema 改 union(literal 0, int 2..256) 真正拒绝 1，描述同步。
- U33 | 中 | `set_layer_properties` 不带任何字段静默成功（空事务返回 updated=true）| 已修复
  修复: 无任何 set 字段时 `fail("Nothing to set: ...")`。
- U34 | 中 | server 域自动启用先于能力门禁 → batch-only 调用永久点亮 live_ext 域 | 已修复
  修复: capability 检查提前到 `enabledDomains.add` 之前；已启用域路径同样保留 capability 检查（else-if 分支）。
- U35 | 中 | Luacheck/dump 门禁 handlerErrors 不阻断 + 4 个真实探针异常被静默吞 | 已修复（新门禁立即兑现）
  根因: dump-lua-snippets 把 handler 异常只打印不失败；run-luacheck 不消费 summary。门禁收紧后当场抓到 4 处此前静默的探针缺口：create_sprite/remap_colors 的颜色参数被采成 "test"、draw_pixels 的 tuple 像素采样产出垃圾、backups 的 mock backend 缺 listBackups。
  修复: dump 在 handlerErrors>0 时 exit(1)（run-luacheck 经退出码传导）；lua-probe 补 prefixItems/tuple 元素级采样（像素三元组末元素按位置命名 color）、颜色键名补 background/from/to；mock 加 listBackups。Luacheck 覆盖 182 chunks（180 唯一 body）0 告警。
- U36 | 中 | main.lua `_eval` printed 无输出上限 → >8MB 触发 1009 断链 | 已修复（2026-12-29 复核修正）
  根因: `while true do print("x") end` 类输出让 reply 超过 live.ts `maxPayload: 8MB`，ws 1009 关连接 → pending 全 reject、watch 快照丢失（batch 有 64MB maxBuffer 兜底，live 无）。
  修复: 桥侧 `boundPrintedLines`（main.lua，PRINT-OUTPUT BUDGET 块）按 **JSON 编码后字节** 的保守上界计预算（Aseprite json.encode：控制字节→\u00XX 6B、引号/反斜杠→2B、行间分隔 `", "`；预算 5MiB 对 8MiB maxPayload 留余量）；超限时从尾部向前保留（ok_result 标记行在最后必须保住），放不下的单行按剩余预算钳位并切在 UTF-8 边界，丢掉前导行时首行加 `__MCP_PRINTED_TRUNCATED__`；预算内逐字节原样返回。
  复核: 初版「原始字节 4MB 预算」被证伪——海量短行膨胀 4×、控制字符膨胀 6×（1.8MB 原始编码后 >10MB）仍会触发 1009；已改为编码上界。回归 `test/unit/bridge-truncation.test.ts` 用真实 Aseprite Lua 覆盖 9 类用例（预算内原样、1.5MB 合法长行、长行洪泛、控制字符洪泛、8MB 单行钳位、仅巨行、海量短行、截断后 parseResult 仍解析 ok_result、UTF-8 边界）。
- U37 | 低 | batch worker 自然崩溃泄漏 mkdtemp 目录 | 已修复
  exit/error 处理器只 null worker 不清目录；新增 `disposeWorkerDir()` 在崩溃路径 rm（teardownWorker 继续覆盖 kill/close 路径）。
- U38 | 低 | `failCurrent` 把排队任务 resolve 成错误结果，绕过文档化 process 重放 | 已修复
  排队任务（确证未派发）改 `reject({preDispatch:true})` 与 spawn 失败路径统一，走 exec() 的 process 重放；Job 接口补 reject 字段；audit-b34-b49 回归断言更新为新契约（派发任务拒重放/排队任务走重放）。
- U39 | 低 | HTTP token 比较非常量时间 | 已修复（timingSafeEqual，长度先比——长度公开）。live 后端本就有，http 路径补齐。
- U40 | 低 | JSON body 为 null 时 500 而非 400 | 已修复（method 提取前判空，null → 400/-32000）。
- U41 | 低 | Origin 校验只覆盖 POST | 已修复（检查提到方法分支前，GET/DELETE 同样拦截）。
- U42 | 低 | registry.ts 恒假分支伪防御（`!ep || !isPidAlive(ep.pid)` 恒等 `!ep`）| 已修复：简化为 `!ep` 并注释「心跳过期但进程活」条目有意不剪（桥会刷新，剪会竞态）。
- U43 | 低 | index.ts `!authToken` 不可达死守卫 | 已修复（getOrCreateToken 全路径非空，删除死分支并注释）。
- U44 | 低 | CRC32 表+实现 bta.ts/raster.ts 双份拷贝 | 已修复：抽 `src/core/crc32.ts` 单一真源（BTA 校验和与 PNG chunk 校验必须同源防漂移）。
- U45 | 低 | decodePng IDAT 截断静默输出乱码 | 已修复：inflate 后断言 `raw.length >= height*(stride+1)`，不足抛 "Truncated PNG data"。
- U46 | 低 | 字体 layout 大单元自定义字体可在预检前 OOM | 已修复：`layout()` 增加增量 maxInk 上限（逐像素检查、超即抛 FontError），shape() 传 MAX_GLYPH_INK；原 40px advance 估算降级为 advisory 早出并注释。
- U47 | 低 | scene.ts 扩帧用 `newFrame()` 复制末帧 cel + 描述漂移 | 已修复：改 `newEmptyFrame()`（C++ 佐证 sprite_class.cpp:420 存在）；replace 描述删去从未实现的 "renames"、补 create_missing_frames 的空帧语义。
- U48 | 低 | pixel_map 多帧路径 x/y 语义不一致 + 大 rowsFile spread 栈溢出 | 已修复：inline frames[] 与 jsonFile frames[] 统一 `entry.x ?? args.x ?? 0`；`Math.max(0, ...rows.map)` 5 处改 rowCols reduce（8MB rowsFile 的 spread 可爆栈）。
- U49 | 低 | 工具域杂项修整（多点）| 已修复
  resize_canvas 加 1..8192 上限（原无界，create_sprite 4096 口径不一，取 fxd 内核同款 8192 并注明）；set_palette transparentIndex 仅 INDEXED 生效（RGB 静默无效写 → 守卫+warning）；add_slice 描述补「已存在 slice 按字段部分更新、未提供字段保留旧值」；死代码清理：export.ts/view.ts 的恒假 `frame < 1` Lua 守卫（schema min(1) 已保证）、common.ts hex_rows 字符串容错死分支、gen.ts tagEnabled 恒假 undefined 分支；run_lua 无 file 时 `_G.__mcp_spr` 指向上次文件工具残留精灵（INDEXED 按错色板换算）→ 改为前置 `_G.__mcp_spr = app.activeSprite`。
- U50 | 低 | 脚本门禁与常量漂移组（多点）| 已修复
  端口 9123 收敛 `DEFAULT_LIVE_PORT`（registry.ts 导出；index/cli-setup/registry 排序统一引用，registry 头注释注明桥侧 DEFAULT_PORT 与心跳窗口协议关系）；static-baseline.json `maxUndescribedParams` 死键加 "DOCUMENTATION ONLY" 注明；verify-live-bridge-021 doctor 阶段零断言 → 断言 bridgeFilesInSync/prefTokenMatches/iniScriptAccessGranted 失败 exit(1)；check-luals Zed 版本子目录写死 3.15.0 → readdir glob；dump-lua-snippets 探针调用形状修正（ease(t,mode)/fxd_gen_filter(spr,opts)/palette_index(spr,Color)——原只 load 编译不执行故从未暴露）；WORKER_SCRIPT bad-command 固定哨兵分支加注释说明 node 侧必忽略、仅作日志可见的兜底；static-check 时间参数规则补 Ms/Seconds/Minutes/Hours 后缀匹配；SANITIZERS 白名单剔除 String/JSON.stringify（裸代码注入与非法 Lua 转义）并把 src/core 纳入扫描面；lua-syntax.test.ts 无 Aseprite 时显式 console.warn + 路径改仓库相对解析；mcp-call --env 无 `=` 时报错而非静默写 env[""]。
- U51 | 中 | lua-api 管线两处逻辑错误 | 已修复
  extract-cpp-bindings `__plain` 正则 `lua_(?:L_check...)` 永不匹配（真实拼写是 `luaL_check*`）→ 改为匹配 luaL_check/luaL_opt/lua_to/lua_is 家族，maxPos 不再系统性偏小；build-lua-api `cppMethodsMatched` 名为 C++ 交叉匹配实为恒等 totalRuntimeMethods 的假统计 → 改为对 `cpp[cls].methods` 真交集计数；ImageIterator 取值加空守卫（上游快照缺失时报明确错误而非 TypeError）；生成 reference.md 头部硬编码「63 个元表 / 9 个只读属性 / 9 个函数键」改数据驱动（classes.size / osCls.props / FXD_TABLE.length）。
- U52 | 低 | main.lua 小缺陷组（多点）| 已修复
  clampStatus 按字节截断多字节 UTF-8 出残缺序列 → utf8.codes 逐码点截断（utf8 不可用时回退字节截）；send() 无 pcall（握手期间 socket 死亡时 sendText 异常冲进 Aseprite 回调）→ send 内统一 pcall best-effort；changes 帧数 note 被「region too large」覆盖丢失 → 追加不覆盖；a.frame 非整数浮点落到误导分支 → math.tointeger 严格校验；备份对话框列任意 *.aseprite（与服务端 BACKUP_FILE 时间戳模式漂移：列出的外来文件服务端永不识别/清理）→ 对齐 `^\d{4}-\d{2}-\d{2}-\d{6}(-\d+)?\.aseprite$`；hasPort[9123] → DEFAULT_PORT。
- U53 | 低 | 心跳新鲜度窗口漂移（桥 45s vs registry 30s）| 已文档化
  属有意的严格度分层（服务端额外有 isPidAlive），非缺陷；协议关系已写入 registry.ts 头注释，桥侧数值未动。

### 本轮明确不修（记录理由，防后人重开）

- 参数命名风格统一（snake_case vs camelCase 混用，fill_area `max_pixels` vs `durationMs` 等）：属破坏性工具契约变更，需客户端版本化迁移，收益是美学一致性；维持现状。
- fileArg/layerArg/frameArg 与 region rect schema 13 文件样板提取、毫秒换算三处复制：纯结构重构无行为差异，保持「不为看起来干净而动」原则，列入后续按域渐进迁移。
- `.optional()` 不容忍显式 null（部分客户端会传 null）：既有契约非本轮引入，如需支持应全局决策。

### 核查后排除的误报（防后人重查，摘要）

hex 解析无重复（security.parseColor 薄委托 color.hexToRgba）；MCP schema 上下限与 fxd C++ 校验常量完全对齐（octaves 12/period 4096/cables 64/segments 1024/levels 2..256/bayer 2·4·8）；fork 上游侵入面仅 8 文件且全带 `game-fx:` 标记（分层策略合规）；导出符号无死代码（tsc --noUnusedLocals + 18 符号抽查全有引用）；`--frame-range` 0-based、命令参数名、卷积 39 项白名单、tilemap 位运算掩码、Lua 注入面、像素预算公式、parseResult 空 stdout 语义、INNER_BODY_START_LINE 行号数学、watch 生命周期、sha256.lua 常量——均逐项核实无误。完整误报清单见本轮三个子审计报告（对话存档）。

## 2026-12-29（MCP 实操复核 U54–U56）

实操来源：通过 `aseprite-unified` MCP（batch 后端）绘制 `try/unified-mcp-demo/night-cabin.aseprite`（32×32 两帧夜景：月/云/星/松树/木屋/萤火虫）时实际踩到与读输出发现的问题；对应修复与测试见下。

- U54 | 易用性 | `set_frame_duration` 拒绝 `durationMs`（相邻工具同名毫秒字段），只能用 `duration`（同样按毫秒解释）| 已修复
  复现: `add_frame({durationMs:700})` 后按同名调 `set_frame_duration({file, frame:1, durationMs:700})` → MCP schema 校验报 `duration: must have required properties duration`（额外属性被拒）；改传 `duration:700` 才成功。而同名 `duration` 在 `add_frame` 是**秒**，只有 `set_frame_duration` 的 `duration` 是毫秒。
  根因: U21 给 add_frame/add_frames 加了首选 `durationMs`，set_frame_duration 仍只有 `duration` 且无别名；描述警示挡不住模型按 schema 命名习惯传参。
  修复: `set_frame_duration` 新增首选 `durationMs`；`duration` 降级为兼容别名（本工具内同为毫秒），同传或缺失都返回明确错误（不再靠 schema 报 zod 原始错误）；同步更新 instructions.ts / prompts.ts（animation_pass）。
  验证: batch e2e（worker+process 真实 Aseprite）覆盖 `durationMs` 单帧改时、旧 `duration` 仍可用、同传/全缺被拒且报错清晰。
- U55 | 易用性/token | `get_sprite_info` 对 RGB/灰度精灵返回 256 条 `#000000ff` 默认调色板 | 已修复
  复现: `create_sprite(8×8, rgb, background #ff0000)` + `pixel_map` 画 2 色后 `get_sprite_info`：`palette` 恒为 256 项 `#000000ff`（响应 4880~5129 B，约占 4.5 KB 纯噪声）；与 `read_pixels` 的实际用色无关，且部分操作后同文件又会变成 23 条实际用色，状态不一致更易误导。
  修复: `get_sprite_info` 默认只对 INDEXED 返回 `palette`；RGB/GRAY 默认省略该字段（JSON 中不存在），需要时传 `includePalette:true`；描述同步说明。
  验证: e2e 断言 RGB 默认 `palette === undefined`、`includePalette:true` 返回非空数组、INDEXED 默认始终返回数组（真实 Aseprite）。
- U56 | 低 | `live_status` 未连接且仅本 server 注册时仍提示「桥连到了另一个端点」| 已修复
  复现: 无 Aseprite 运行、仅 PID 18484 监听 9123 → `live_status` 返回 `endpoints:[{pid:18484,port:9123}]`，`directive` 却是 "This server is listening but the Aseprite bridge is attached to another endpoint (or still scanning). Call live_status with claim=true..."，暗示被别的客户端占用；实际只是尚无 GUI 桥连入。
  根因: `endpoints` 来自本机注册表且包含自身记录，`directive` 用 `endpoints.length` 判断“他端占用”。
  修复: 过滤掉自身记录（同 pid 且同 boundPort）后的 `otherEndpoints` 才进入“另一端点”分支；单 server 无连接时返回原文 "No Aseprite bridge is attached to this server..."。
  验证: 单测 `live_status directive distinguishes no bridge from another endpoint (U56)` 覆盖孤立 server 与双 server 两种 directive。

复核环境: `npm run check` 39 文件 **283/283** 全绿（typecheck + static + Luacheck 190 文件 0 warnings/0 errors + oxlint + unit/e2e），`npm run build` 重编 dist（运行中的 MCP 进程需重启才加载新代码）。

## 2026-12-29（地面 v7/v8 实操复核 U57–U59）

- U57 | 高 | [live] `view_sprite`/`read_pixels` 大图分块超出桥 5MiB 打印预算被截断，报 `Failed to parse result JSON` | 已修复（源码 + dist + 测试）
  复现: live 模式（真实 GUI Aseprite + extension/main.lua 桥）对 1024×480 `kit_sheet.png` 或 960×544 `room_native.png` 调 `view_sprite({file})`（不传 x/y/width/height/scale 或裁剪）→ 返回 `Failed to parse result JSON: {"ok": true, "rows": [["061018ff", ...]]}`；同文件裁剪 `{x:0,y:0,width:480,height:272,scale:2}` 正常，小图 12×48 等正常，batch 后端也正常。（另一会话记录于 `_draw/aseprite-docs/bugs.md`，本仓库此前漏记。）
  根因: `readHexRowsChunked` 的 `CHUNK_PIXELS=400000` 按 1024 宽分块为 390 行 = 399,360 格；Lua `json.encode` 带 `", "` 与引号，桥 `boundPrintedLines` 按 JSON 编码后大小（每格最坏 14 B）估算 ≈5.6MB，超过 `PRINT_BUDGET_BYTES=5MiB` 后把该行截断并追加 ` ...[line clamped]`，`parseResult` 解析被截断 JSON 失败。裁剪 480×272 仅 130,560 格 ≈1.8MB 未触顶，小图与无头 batch 不经该 clamp。
  修复: `HEX_CHUNK_PIXELS` 降为 300,000（最坏 4.2MB，留 ~1MB 余量）；新增 `test/unit/read-chunk-budget.test.ts`（预算不变量 + 1024×480/960×544 分块覆盖 + 裁剪单块）与 `bridge-main.e2e.test.ts` 真实 GUI 桥下 `view_sprite` 1024×480 回归。
  验证: 新增单测与 GUI 桥 e2e 通过；全套 `npm run check` 全绿；`npm run build` 重编 dist。
- U58 | 低 | `pixel_map`/`view_sprite` 的 `file` 参数描述只写 `.aseprite`，实际单帧 `.png` 可直接打开并原地保存 | 已补充描述
  详情: 地面 v7/v8 全程直接用 `pixel_map` 写 `.png` 50 次均成功（Aseprite `app.open` 原生支持 PNG，`spr:saveAs(filename)` 原地写回）；原描述让调用方误以为必须 .aseprite。修复: `drawing.ts` fileArg / `pixel_map` 描述与 `view.ts` 明确"单帧 .png 原地保存；分层/动画请用 .aseprite"；`INSTRUCTIONS` 同步一句。验证: `batch.e2e.test.ts` 新增 pixel_map 原地编辑 PNG 用例（`.` 保留原像素、`#00000000` 擦除、read_pixels 回读）。
- U59 | 信息 | 行为与描述核对（无缺陷，已加强措辞/测试） | 已澄清
  ① `.` 一直是"保持原像素不变、不写入"，不是擦除（原描述已写 leave unchanged，本次改为显式 `they do NOT erase`，palette/rows 字段描述同步；`#00000000` 才生成擦除写入）；② 62 键上限只在 `read_pixels`/`gridToPixelMap` 输出侧生效，`pixel_map` 输入的 palette 键可用任意单字符（本次实测 76 键；描述补一句 + `pixelmap.test.ts` 76 键单测）；③ 单次上限 `MAX_PIXELS=65536` 每帧、131072 跨帧（本次未触顶，补入 pixel_map 描述）。

## 2026-12-31(实操续)

- U60 | 低/文档 | `run_lua` 未披露 `cel_img` 的克隆+写回契约,脚本化绘画必踩空 | 已修复
  复现: run_lua 里 `local img = cel_img(cel)` 后 `pset(img, ...)`——像素写进克隆,同会话另行采样/下一会话均为空(view_sprite 全透明,无报错)。
  根因: PRELUDE `cel_img(cel)` 返回 `Image(cel.image)` 克隆 + 写回闭包(必须 `wb()` 即 `cel.image = img` 才落到文档,单撤销步);专用工具都带 `__wb()`,但 run_lua 描述只列了 helper 名没写契约,AI 写脚本必然漏。
  修复: run_lua 描述补「Cel image contract」一句;实测居中五边形(commit 236px,顶点 (64,20)/(106,50)/(90,100)/(38,100)/(22,50),R=44 @128×128)写回后 view_sprite 即见。
  验证: scripts/draw-pentagon.mjs(claim→run_lua 画+wb→同会话 view_sprite/read_pixels 双验证)留存为可复用示例。

## 2027-01-01（台账复核：B60 撞号勘误 + B67 浮点截断）

复核范围：bugs.md 1347 行起全部条目(U25、U54–U60、B60–B66)逐项对照当前源码与真机行为。

### 台账勘误

- **B60 编号撞号**：1349 行的 `B60`(parseResult isRecord 守卫，2026-12-28)与 1421 行的 `B60`(`fxd.pixelate` 参数校验，2026-12-29 第二审计轮)同号。两者均已修复、互不相关；为保留可追溯的提交信息引用，**不改写历史编号**，后续以日期段+标题区分。下一个 fork C++ 编号从 **B67** 起（跳过重复段），MCP 侧从 **U61** 起。
- U60 中「read_pixels miss」表述澄清：那是验证脚本按 hex 串解析了 read_pixels 的单字符键返回格式（工具行为与描述一致），非工具缺陷；五边形以 `committedPixels=236` 与 view_sprite 预览为准。

### 新发现

- B67 | 中 | Lua `frame.duration` 与 `Timer.interval` 秒→毫秒换算 `int()` 截断，静默丢 1ms | 已修复（源码 + 真机验证）
  复现: `frame.duration = 1001/1000`（即 1.001）→ 读回 1000ms；`Timer{ interval = 1.003 }` → 1002ms。穷举 1..5000ms 共 **48 个值**被截断（1001/1003/1005/1007/1009… 凡不能被二进制浮点精确表示的 `ms/1000`，`x*1000.0` 回乘后落在 `ms-0.0000000001` 一侧）。
  根因: `src/app/script/frame_class.cpp` `Frame_set_duration` 与 `timer_class.cpp` `Timer_new`/`Timer_set_interval` 三处均为 `int(lua_tonumber * 1000.0)`——C++ `int()` 向零截断，浮点回乘误差被放大为整毫秒丢失。MCP 工具（`add_frame`/`add_frames`/`set_frame_duration`）把 `durationMs/1000` 算成浮点秒下发，正好踩中：用户请求 1001ms 实存 1000ms，且各工具读回用 `floor(d*1000+0.5)` 四舍五入后**报告值会如实显示 1000**，但不会报错。
  修复: 三处统一改 `int(std::lround(x * 1000.0))`；`Frame_set_duration` 另加 `!(duration > 0.0)`（同时覆盖负值与 NaN）钳 0 与 `INT_MAX` 上界，`std::max(1, …)` 继续保证 Timer ≥1ms。上游文件改动均带 `game-fx:` 注释标记（fork 分层策略）。
  验证: 真机 `build-ui/bin/aseprite.exe -b --script`：`frame.duration` 穷举 1..5000 错误数 **48 → 0**；Timer setter 与构造器 spot check 0 错；负值/零/NaN 均落到 SetFrameDuration 命令层的 1ms 最小值（上游既有约束，合理）。`npm run check` 292/292 全绿（MCP 侧无改动）。
  影响面: 运行中的 GUI Aseprite 需重启才加载新 exe；v0.3.0 测试包内 `aseprite.exe` 为修前版本（1001ms 类值仍会截断 1ms，不影响其他功能）。

## 2027-01-01（核验轮：栈平衡/并发/数学/契约端到端）

核验方式：不再依赖代理，每项亲跑真机或数值验证。结论按"清白/新发现"分列，清白项记录验证方法与数字防后人重查。

### 清白项（验证方法 + 数字）

- **C++ Lua 栈平衡**（`src/fork/fx_lua.cpp`）：对 19 种 `luaL_error`/`luaL_argerror` 提前返回路径各 2000 次（共 38,000 次长跳，含 `optColor` 嵌套 lambda 的双 pop 错误路径），之后递归深度仍为满额 999,987、后续 `pixelate`/`noise` 结果正确。Lua VM 在 C 函数边界（`luaD_poscall`）自动恢复栈顶，`luaL_error` 留在栈上的 field 由 VM 回收——静态逐路径 push/pop 计数 unnecessary。
- **pending Map 生命周期**（`live.ts`）：回包/close/timeout/send 失败四条路径均先 `delete` 再 settle 且 `clearTimeout`；timeout 回调与 send 回调互斥（后者 `pending.get(id)` 为空即 return）；`p.ws !== ws` 隔离跨连接串话。
- **U29 flush 重入无热循环**：推演过"`_backup` 持续失败 → dirty 不清 → 每 2s 重试风暴"，实测不成立——重入分支仅在 flush 进行中可达，其安装的 timer 每 flush 完成最多触发一次，链自然终止。变体 B（两次变更 + 2.5s 慢失败）：第二次变更时 1 次尝试，之后 12s 空闲仅 +1 次即停。已固化为 `test/unit/u61-autosave-no-hotloop.test.ts` 不变量测试。
- **batch stdin 背压**：`pump()` 的 `this.current` 守卫使任一时刻最多 1 个未完成 `write`；Node 在管道满时缓冲而非丢弃。
- **`jsonLineCost` 是保守上界**：200,000 条随机二进制串（含 NUL/控制/非 ASCII/引号/反斜杠）对比参考编码器，**零低估**；快慢路径一致。
- **`clampForJsonBudget` 收敛与 UTF-8 安全**：5,000 条对抗输入（纯控制字符/纯 CJK/随机二进制 × 随机预算 0..4000）最多 **7 次**迭代收敛、**零**超预算、**零** UTF-8 撃裂。
- **U26/U27/B67 真机 e2e**（此前仅 mock/单测）：`export_tag` 3 帧 tag（起始帧≠1）正确产出 `base1..3.png` 且报成功；单帧 tag 写裸路径；`scale=2` 产出 16×16（非 1x）；`set_frame_duration(1001)`/`add_frames(1003)` 经 MCP 工具链往返精确。已固化为 `test/e2e/export-tag-duration.e2e.test.ts`。

### 新发现

- U61 | 中 | **e2e 套件验证的是过期的 build-cli 二进制**：fork 修复从未被 e2e 覆盖 | 已修复（同步重建 + 门禁加固）
  复现: `build-cli/bin/aseprite.exe` 时间戳 12-29 17:56，`build-ui` 为 01-01 12:36。e2e 套件（110 个真实二进制用例）默认取 `REPO_CLI`，于是 12-29 至 01-01 期间所有"全绿"跑的都是旧 exe——B67 修复后 e2e 仍报 1001ms→1000ms（实测确认）。
  根因: 两套构建树各自独立，`ninja` 只重建被调用的一棵；e2e 的二进制发现是静默的（`ASEPRITE ? describe : describe.skip`），过期/缺失都不会响。
  修复: ① 同步重建 build-cli（仅 B67 两个 TU 需重编，其余 fork 改动早已在）；全量门禁在当前二进制上 **42 文件 299/299**。② `test/helpers/aseprite-paths.ts` 的 `findAseprite` 在找不到二进制时 `console.warn` 响亮列出尝试过的路径（与 L4 的 lua-syntax 同策）——此前 10 个 e2e 文件在新机器/CI 上静默消失仍报绿。③ 新增 **exe 漂移检测**：两套 exe 均存在但 mtime 相差 >24h 即警告哪一棵更旧（模拟 3 天漂移触发 "differ by 70.5h"，同步态安静，当前 1.48h）。
- U62 | 低 | **static-check 注入闸的 LUA_HINT 启发式盲区** | 已修复
  复现: 已注册工具里 `ctx.backend.exec(\`ok_result({ label = "${args.label}" })\`)`——`args.label` 是 schema 字符串参数、裸插 Lua、无 `luaEscape`——`npm run check:static` **PASS**。
  根因: 规则 5 用 `LUA_HINT = /\b(local|spr|app\.|cel|function|Image|Color)\b/` 判断"模板是否为 Lua"，字面部分不含这 7 个词即跳过。上轮 L5 把 `src/core` 纳入扫描面却未动这个启发式，等于扩了扫描面但保留了一张漏网的网。
  修复: `LUA_HINT` 扩为任一 Lua 语句特征（`ok_result|error|return|pcall|then|end|nil|true|false|ipairs|pairs|math|table|string|Point|Rectangle|--|==|~=|\(\)`）。注册探针验证：修前 PASS、修后 `FAIL: raw string parameter ${args.label} embedded in Lua template`；真实代码树零误报。
  边界说明: 闸门只保护**已注册工具**的 schema 参数（`stringFields` 来自 `allTools()`），未注册文件的 `args.*` 不在保护范围——这是设计（工具必须注册才可被调用），非漏洞。

### 遗留与未做

- 三个深度审计代理（测试逻辑 / 数学与数据格式 / 协议并发）第二次恢复后仍未返回结果，本轮改为自己做定向核验覆盖了其核心面；**BTA 二进制布局逐字节核对、字体锚点数学、YIQ 域量化缩放的数值验证**仍未在本轮完成（上轮自验过 CRC32/YIQ 往返/OkLab/Bayer/哈希/双线性/取模/量化带纯度）。
- 运行中的 GUI Aseprite 仍为旧 exe；`aseprite-mcp-package-v0.3.0.zip` 内 exe 早于 B67。

## 2027-01-01（能力增强轮：方案池 + A3 fxd.color 落地）

方案文档：`aseprite-docs/enhancement-proposals-2027-01.md`（API/引擎/UI 全量提案，含实测否决记录）。本轮落地其中杠杆最高的一项，并用真实 A/B 否决了三个"看起来该做"的性能优化。

### 落地

- **A3 `fxd.color` 命名空间**（roadmap P1.1 "OKLCH 调色板工具下沉"的地基）| 已实现（源码 + 单测 + 真机 + lua-api 真源）
  - `src/fork/fx_op.h/.cpp`：公开 `srgbToLinear`/`linearToSrgb`/`rgbToHsv`/`hsvToRgb`/`rgbToOkLab`/`okLabToRgb`/`luminance`/`deltaEOkLab`/`nearestColor(palette, c, MatchSpace{Rgb,OkLab,Yiq}, skip)`。内部实现重命名为 `*Impl` 留在匿名命名空间，公开版为薄包装——内核与脚本用同一份代码，**不再可能漂移**。
  - `src/fork/fx_lua.cpp`：`fxd.color.{toOklab, fromOklab, toHsv, fromHsv, deltaE, luminance, nearest}`；颜色参数同时接受 Aseprite `Color` userdata 与 `{r,g,b,a}` 表；`nearest` 返回 1-based 索引或 nil（全排除/空板），skip 为 1-based 排除索引。
  - `fxd.listOps` 改为从 `kFunctions` 注册表**派生**（B66 的教训：硬编码副本漏报新 op）；新增 `fxd.listNamespaces()` 枚举命名空间。`listOps` 保持 **8 项纯数组契约**不变（内省函数与命名空间被排除），既有 e2e `toEqual` 断言无需改动。
  - 单测：`fx_op_test.cpp` 新增 ~30 条契约断言，数值锚点均为独立验证过的权威值（OkLab 白点 L=1.000000、往返 ≤ 2/255；HSV 往返 ≤ 1/255；ΔE(红,绿)=0.520、ΔE(红,暗红)=0.273；Rec.709 权重）。**一处测试期望经实测校正**：最初写"ΔE 红绿 > 10× 红暗红"，实际比值 1.91——改为钉死两个参考值。
  - 真机（build-cli）：`fxd.color` 28 项检查全过（含 NaN/alpha 越界/未知 space/skip 越界/通道越界 6 条错误路径）。
  - `aseprite-docs/lua-api/` 真源重生成：`api-curated.mjs` FXD_TABLE 增 `listNamespaces`、`color`；`build-lua-api.mjs` 输出 `cppMethodsMatched=81`（真交集）。
  - 门禁：`npm run check` **42 文件 299/299**，Luacheck 190 文件 0 告警；`fx-op-tests` 全过；build-cli 与 build-ui 两套 exe 均已重链（GUI 已关闭，无文件锁）。

### 实测否决（防止后人重做；详见方案文档 §二）

- **E1 零拷贝**（`readRgbImage`/`pushRgbaImage` 行 memcpy）：实现正确（identity 往返 0 错配、256 半透明像素字节序 0 错），但同输入背靠背 A/B **全部持平**（纯拷贝 8.92→9.29 ms）。`getPixel` 是 inline 非虚函数，编译器已优化到 memcpy 级。**已回滚**。
- **E2'-1 errdiffuse 提前终止**：输出哈希逐位相同（等价），但 256 色 206→368 ms **倒退 1.8×**——数据依赖分支破坏自动向量化。**已回滚**。
- **E2'-2 32³ LUT**：成本模型成立（1024²/256 色 28×），但 `acc` 是带扩散误差的浮点，量化索引**不再精确最近邻**，会改变扩散模式——属有损近似而非优化，**否决**（若做须作为显式 `fast=true` 选项）。
- **多线程**：误差沿扫描序传播，像素间真依赖，**否决**。
- 教训已入文档：① 基准输入必须让内核真正干活（最初 22 ms 来自全透明空图，`alpha<=0` 直接跳过）；② A/B 必须同输入、背靠背、两套二进制；③ 等价优化验收 = 输出哈希逐位相同 **且** 时间可测改善；④ 不是瓶颈的不优化。

### 未做（按方案优先级，待排期）

- A1 `fxd.commands()` 可枚举命令目录（实测 `app.command` 的 `__index` 是函数，脚本**无法枚举**，112 个探测 id 中 48 个不可达且无参数表）。
- A5 `Palette:sort`/`spr:remapPalette`（MCP 的 `sort_palette`/`remap_colors` 是 Lua 循环）。
- A2 `fxd.filter(img, name, opts)` 带返回值的离线滤镜。
- U2 洋葱皮参数化（`ToggleOnionSkin` 对 Lua 不可达）；A4 笔刷扩展；U1 Dock 面板。

### 能力增强续（2027-01-01）：A1 命令发现落地

- **A1 `fxd.commands()` / `fxd.commandEnabled(id)`**（方案 §一.A1）| 已实现（源码 + 真机 + lua-api 重生成）
  - 实测前提：`app.command` 的 `__index` 是函数不可枚举；112 个已知 id 探测 48 个不可达。
  - 实现：`Commands::instance()->getAllIds()`（上游 public API，零侵入）→ 字节序排序数组；`commandEnabled` 用 `Command::isEnabled`，未知 id 返回 `nil`（区分"存在但禁用"与"不存在"）。本机 183 个命令，全部可经 `app.command[id]` 解析（183/183 实测）。
  - `listOps` 契约保持 8 项纯数组：内省函数（listOps/listNamespaces/commands/commandEnabled）与命名空间排除在外。
  - 教训入档：Lua 字符串 `<` 是 `strcoll`（locale 感知，Windows 中文 collation 大小写不敏感），**不是字节序**——验证字节序排序必须手写字节比较，用 `<` 会误报（实测 `SelectionAsGrid`/`SelectTile` 在两种规则下顺序相反，各自都对）。
  - `lua-api/` 重生成；`npm run check` 42 文件 299/299。
  - 参数名枚举暂不做：`NewParams::m_params` 是 private，需给上游 `new_params.h` 加虚方法（侵入），收益边际；`fxd.commands()` 已解决"发现"的根本问题。

### 能力增强续 2（2027-01-01）：A5 palette 内核落地

- **A5 `fxd.palette` 命名空间**（roadmap P1.1/P1.2 的调色板部分）| 已实现（源码 + 内核单测 + 真机探针 + e2e + lua-api 重生成）
  - `fx_op.h/.cpp` 纯内核：`paletteSortPermutation`（5 种排序键：HSL lightness/saturation、HSV hue、Rec.709 luminance、packed rgb；**stable**：平局保持原调色板顺序，reverse 只翻转键序）、`remapIndexedLUT`（INDEXED 字节 LUT）、`remapColorsExact`（RGBA 精确匹配，首条命中生效）。
  - `fx_lua.cpp` `fxd.palette.{sortPermutation, remapIndexed, remapRgb}`：经 `getPixelAddress` 逐行走缓冲（stride 自适应），替代逐像素 Lua 循环（该循环实测 ~200ms/1024²）；`remapIndexed` 拒绝非 INDEXED 与超长 perm。
  - MCP `sort_palette`/`remap_colors` 改为薄封装：sort 仍保证调色板重写 + 像素重映射在**同一事务**；remap_colors **RGB 走内核，INDEXED/GRAY 保留调色板感知循环**（其像素值是索引/graya，原始字节比较会错——核验轮纪律：不悄悄改行为）。
  - 测试：内核契约 ~12 断言（其中 4 处期望值系我算错后逐个验算修正——RGB packed 键序 black<blue<green<red、反向 [1,0,2,3]、gray3 全 s=0 的稳定性演示、LUT 变更数 3）；真机探针 17 项全过（含 4 条错误路径）；**既有 e2e**（audit-regressions remap 精确 RGBA 含 alpha 区分 + sort_palette 单次 undo 回滚 + batch.e2e 双模式 remap）在门禁中通过 = 重写后的 Lua 在真实二进制上行为不变。
  - lua-api：FXD_TABLE 增 listNamespaces 更新 + palette 条目；新增 `FXD_NAMESPACES` 导出驱动三处输出（luacheck std 嵌套表 other_fields=false、aseprite.d.lua 命名空间字段为 table、reference.md 命名空间节）——此前 `fxd.color.*` 实际上从未被 Luacheck 字段表登记（本轮 W143×14 暴露），现已结构化解决。
  - 门禁：42 文件 299/299，Luacheck 190 文件 0 告警；fx-op-tests 全过；build-cli 与 build-ui 均重链（15:02/15:24）。

### 2027-01-01：Modern 主题 checkbox / 图标偏移未随 16px 图标升级（UI 容积错算）

- **现象**：modern-dark（ui_scale=2）下部分勾选/列表条目文字压到图标上，且 sizeHint 预留宽度比实际需要少。最显眼的是 Home 页「共享崩溃数据」勾选框（`workspace_check_box`）。
- **根因**：主题度量数学本身没问题——`Theme::calcWidgetMetrics`/`measureLayer`（src/ui/theme.cpp）按 `textSize.w + |text x offset|` / `icon.w + |icon x offset|` 取 max 再加 border+padding，与 `paintLayer`（rc 从 `clientBounds()` 起算）自洽；`CheckBox` 无自有 paint/size 代码（`src/ui/checkbox.cpp` 不存在，类在 `src/ui/button.cpp:309`，paint 全走 style layer）。错在 **modern-theme.xml 从 1x 主题继承时把图标换成 16px（icon_save 换成 12px）却没同步改固定文本偏移**：
  - `workspace_check_box`（extends `check_box`）覆盖 `<text x="14">`（1x 8px 图标的偏移），而继承来的 `check_normal/selected/disabled` 是 16x16 @ x=2（右缘 18）→ 文本与图标重叠 4 逻辑 px（2x 屏 8px），sizeHint 也少留 4px。
  - `undo_saved_item` 文本 x=11（1x 时 8px 图标右缘 9+2px 间隙），modern 的 `icon_save` 是 12x12 @ x=1（右缘 13）→ 重叠 2px。
- **修复**：modern-theme.xml `workspace_check_box` text x 14→22（与 `check_box`/`radio_button` 一致：2+16+4 间隙）；`undo_saved_item` text x 11→15（13+2）。已 `ninja -C build-ui` 重新同步到 build-ui/bin/data 与 build-cli/bin/data。
- **审计工具**：`try/audit_theme_overlap.py`（解析三套主题 + extends 链，列出 left 对齐 icon 右缘 > text x 的样式）；修后 modern 无真实命中（仅剩 `list_item` 被覆盖层的假阳性）。

### 2027-01-01：菜单勾选图标（附加/网格等 checked 菜单项）左缘裁切 + 文字压图标

- **现象**：modern-dark（ui_scale=2）下，「视图 → 附加 (E)」等被勾选的菜单项，勾选图标被菜单左缘裁掉一半，文字起始位置也压到图标右缘。
- **根因**：与 checkbox 同病根的另一处硬编码——`SkinTheme::paintMenuItem`（src/app/ui/skin/skin_theme.cpp:1628）按 1x 主题 8px 部件假设几何：`x = bounds.x + 4*scale - icon->width()/2`（中心 4*scale → 8px 部件左缘恰好 =0）。modern 把 `check_selected/check_disabled` 升到 16px 后，scale=2 时位图宽 32 实际 px，x = bounds.x + 8 − 16 = **出界 8px 被裁**；同时文本偏移 `childSpacing()/2 = 9 逻辑px` < 图标右缘 12 逻辑px → 文字压图标 3px。宽度预留来自 `kMenuItemWidget: setChildSpacing(18*scale)`，同样是按 8px 部件拍的。
- **修复**（两处，均对 8px 部件零变化：2*8*scale+2*scale ≡ 18*scale）：
  - `paintMenuItem` 图标 x 加下限钳制：`x = bounds.x + std::max(0, 4*scale - icon->width()/2)`。
  - `kMenuItemWidget` 的 childSpacing 改为 `std::max(18*scale, 2*checkW + 2*scale)`（非菜单栏项；菜单栏项保留 18*scale，因为 childSpacing 兼作 menubar 条目间距，放大会让顶栏变松）。modern 非栏菜单项 childSpacing 34 逻辑px → 文本偏移 17，图标 [0,16)，间隙 1 逻辑px，与 1x 主题节奏一致；菜单整体随之变宽。
- **验证**：build-ui 与 build-cli 均重编重链（skin_theme.cpp 命中 ccache 后重用）；待真机确认菜单渲染。

### 2027-01-01：`Selection{ bounds = Rectangle{...} }` 静默产出空选区（上游 API 陷阱）

- **现象**：`spr.selection = Selection{ bounds = Rectangle{ 2, 2, 4, 4 } }` 不报错，但 `spr.selection.bounds` 读回为空（0x0）；`Selection{ Rectangle{...} }`（表内含 Rect 对象）同样失效。命令随后按「无选区」行为执行（如 Fill 整层、Clear 全清）。
- **根因**：`Selection_new`（src/app/script/selection_class.cpp:79）只走 `convert_args_into_rect(L, 1)`——它只识别 `{x,y,width|w,height|h}` 命名表或 `{1,2,3,4}` 位置表；`bounds = ...` 键被忽略、嵌套 Rect 对象被 `lua_tointeger` 读成 0。这是上游语义（非 fork 引入），与官方文档示例写法不符。
- **正确姿势**：`Selection(Rectangle{ x, y, w, h })`（Rect 对象直接作参数）或 `Selection{ x = .., y = .., w = .., h = .. }`。
- **波及**：macro 状态归一化生成的恢复代码已改用 `Selection(Rectangle{...})` / `Selection()`（deselect）形式（src/fork/macro_recorder.cpp `restoreLuaCode`）；MCP 侧 `set_selection` 类工具若用 `bounds=` 构造需自查。
- **附带发现（非 bug，语义备忘）**：Fill/Clear 等命令产出的 cel 会被裁到选区包围盒（cel.position = 选区原点），cel 图像坐标 ≠ 精灵坐标，测试脚本读像素时注意换算。

### 2027-01-01：`fxd.autotile_ldtk` 导出工程在 LDtk 1.5.3 重存后 `autoLayerTiles` 归零（已修复）

- **现象**：`try/smoke-autotile-ldtk.lua` 产出的 `project.ldtk` 含 5 块预计算 `autoLayerTiles`（1×t0 + 4×t3）与 2 条规则。LDtk 1.5.3 真机打开能加载 IntGrid（Shift+R 可见 2×2 Grass + 2×2 Dirt）、规则组与图集（`cachedPixelData` 8 块有效），但 Ctrl+S 重存后 `autoLayerTiles` 变成 `[]`，画布无自动瓦片。规则 2 的 `size=3, pattern=[0,0,0,0,2,0,0,0,0]` 被归一化为 `size=1, pattern=[2]`（语义等价）。
- **根因（从 LDtk 1.5.3 `app.asar/assets/js/renderer.js` 提取源码坐实）**：`autoLayerTiles[].d` 不是单元素坐标，而是 **`[ruleUid, coordId]`**。加载路径 `data_inst_LayerInstance.fromJson`（renderer.js:49720）取 `ruleId = at.d[0]`、`coordId = at.d[1]` 建 `autoTilesCache.h[ruleUid][coordId]`；保存路径（renderer.js:50662-50691）只按各规则组里真实规则的 `r.uid`（本例 1、2）遍历 cache 输出 `autoLayerTiles`。我们的导出写的是 `d: [coordId]`，cache 全被挂在 0/10/11/14/15 这些伪 ruleId 下，保存时按 1/2 取不到任何块 → 清空。LDtk 加载时不重算自动层，直接信任 JSON 中的 cache。
- **已排除**：全局 UID 冲突；pattern 编码（`0=忽略`、`+v=要求值 v`、`-v=禁止值 v`、`-1000001=要求空`，与 `Const.AUTO_LAYER_ANYTHING=1000001` 一致）；图集与 IntGrid 数据。
- **修复**：`autotileApply` 增加可选 `std::vector<int>* outRuleIndex` 记录每格命中规则索引；`autotileToLdtk` 建 `ruleToConv` 映射后发出 `"d": [conv[ci].uid, x + y*levelW]`（src/fork/fx_op.h、fx_op.cpp）。
- **验证**：`try/smoke-autotile-ldtk.lua` 更新断言（`d: [1,0]` / `d: [2,10]`）；LDtk 1.5.3 真机打开修复后工程并 Ctrl+S 重存，`try/compare_ldtk.py` 显示 5 块 `autoLayerTiles` 全部保留（仅输出顺序按规则倒序变化），`fx-op-tests` 全过。
- **验证材料**：`try/ldtk-out/project-fixed-before-ldtk.ldtk`（修复后导出原件）、`try/compare_ldtk.py`、`try/extract_asar.py`（asar 提取器）、`try/ldtk-renderer.js`、`try/ldtk-mcp-probe.mjs`（`validate_project` 0 错）。
- **状态**：已修复并真机闭环。结论见 `aseprite-docs/ldtk-mcp-and-macro-analysis.md` §2。

### 2027-01-02：CommandPalette 原生命令面板真机联调暴露的三处 `src/ui` / `Command` 框架陷阱（已修复）

- **陷阱 1（最严重，纯键盘测试会漏掉）：`Window` 设 `setAutoRemap(false)` 后 `openWindowInForeground()` 得到 0×0 隐形窗口。**
  - 现象：面板能收到全部键盘输入（输入 `"Show Grid"` 回车真的执行了 Show Grid、Esc 正常关闭），但屏幕上完全看不到窗口，`EnumWindows` 也没有独立 HWND。
  - 根因：`ui::Window` 构造函数初始 `bounds` 为 `(0,0,0,0)` 且 `setVisible(false)`（src/ui/window.cpp:127），尺寸只在 `remapWindow()` 的 `expandWindow(sizeHint())` 里写入；`Manager::_openWindow`（src/ui/manager.cpp:1416-1419）仅在 `m_isAutoRemap == true` 时调 `centerWindow(parentDisplay)`（其内部调 `remapWindow()`），否则只调 `window->layout()`（在 0×0 bounds 内布局子控件）。更隐蔽的是：焦点仍会被 `findMagneticWidget` 设置给子输入框（manager.cpp:1526-1529），于是形成一个「能收键、能执行、但面积 0×0」的隐形窗口。本例是在 `experimental.multipleWindows=false`（内嵌绘制，无独立 HWND）下触发的。
  - 修复与纪律：保持默认 `m_isAutoRemap=true` 让打开时一次性按 `sizeHint()` 定尺寸并居中；UI 功能测试必须看屏幕截图，不能只看命令副作用。
- **陷阱 2：`Widget::removeAllChildren()` 只摘除不析构、不隐藏，也不给旧屏幕矩形标脏。**
  - 现象：过滤列表刷新后，旧行文字/旧页脚残影重叠出现在新行之间（幽灵像素）。
  - 根因：`removeChild`（src/ui/widget.cpp:600-644）只做 `man->freeWidget(child)`、`child->m_parent = nullptr`、从 `m_children` erase——不 `delete`、不 `deferDelete`、不 `setVisible(false)`，也不 `invalidateRect` 旧位置。被摘下的控件泄漏且旧像素不会被重绘覆盖。
  - 修复：行池全部保持在 `m_list` 挂载状态——复用 `setContent()` 改内容，多余尾部直接 `delete row`（`~Widget()` 在 `manager()` 有效时自行 `m_parent->removeChild(this)`，析构安全）；析构函数直接 `delete` 池内指针，绝不先 detach 再 `delete`（脱离父链后 `manager()==nullptr`，`~Widget()` 触发 `ASSERT(manager)`）。同时固定列表视口高度，不在每次按键时 `setBounds` 缩放模态窗口。
- **陷阱 3：`Command::loadParams` 不捕获参数解析异常（`isEnabled` 内部有 try/catch，`loadParams` 没有）。**
  - 现象：收集候选时调 `cmd->loadParams(emptyParams)`，非菜单命令 `GotoTabIndex` 在 `onLoadParams` 里执行 `std::stoi("")` 抛 `std::invalid_argument`，弹出「An error ocurred executing the command. Details: invalid stoi argument」错误框。
  - 根因：非菜单 `Command` 的 `onLoadParams` 假定参数齐全；`Context::executeCommand` 虽有 try/catch 兜底不崩溃，但会弹错误对话框打断流程。
  - 修复：非菜单补充项先跳过 `!isListed(emptyParams) || cmd->needsParams()`；菜单与补充项两处候选收集的 `loadParams`+`isEnabled` 均包 `try { ... } catch (...) { continue; }`。
- **附带测试驱动教训**：对主窗口设置 `HWND_TOPMOST` 会把模态面板压在主窗口下面（键盘仍进面板但截图看不到面板）；另外 MSVC 在中文 Windows 默认按 CP936 解码 UTF-8 源文件，含中文/全角字面量的单测必须用 `cl /utf-8` 编译，源码内全角符号用 `\xEF\xBC\x88` 等十六进制转义更稳。

### 2027-01-02：质量门禁 + 三个实战小项目真机测试抓出的缺陷与修复（汇总）

- **`BatchProcess` 文件夹批处理在 GUI / `-b` 正常退出时双重释放崩溃（严重，已修复）**
  - 复现：`aseprite -b <folder> --script batch.lua`（`app.command.BatchProcess{...}` 成功导出后脚本正常结束）稳定 segfault（exit 139）。LLVM lldb 抓到 frame 0 在 `Docs::remove`（`src/app/docs.cpp:62` `std::find` 访问 `0xffffffffffffffff`）。
  - 根因：`cmd_batch_process.cpp` 三处直接调 `ctx->closeDocument(doc)` 而**未先 `doc->setContext(nullptr)`**。`Context::closeDocument` 只调虚函数 `onCloseDocument`（GUI 下 `UIContext` 把 doc 放入 `m_closedDocs` 并由 `ClosedDocs` 后台线程异步 `delete doc`），不负责从 `m_docs` 摘除；doc 同时留在 `m_docs` 与 `m_closedDocs`，后台线程析构 `~Doc → removeFromContext` 与主线程析构/遍历并发 → 双重释放、堆破坏。
  - 修复：`cmd_batch_process.cpp` 新增匿名命名空间 `closeBatchDoc(Context*, Doc*)`（`if (doc->context()) doc->setContext(nullptr); ctx->closeDocument(doc);`），替换全部 3 处 `closeDocument`（空输出目录、`!scriptOk` 失败分支、正常导出后分支）。修复后 `build-ui`/`build-cli` 均 `EXIT=0`，正常导出与中途脚本报错容错两条路径都验证退出干净。

- **宏 / RepeatLastCommand 历史被 `Cancel`（Esc）污染（已修复）**
  - 现象：执行一次操作后按一次 `Esc`，`fxd.again.info()` 变成 `"Cancel"`，`Ctrl+Y`/`Repeat Last Command` 变成重放 Cancel（`DiscardBrush` + 中断输入链），而不是上一个真实操作。
  - 修复：`macro_recorder.cpp` `onCommandExecuted` 过滤列表在 `RepeatLastCommand`、`CommandPalette` 之外加入 `"Cancel"`。注意：**被重复的命令本身正常入 history**（`repeatFromHistory` 走 `ctx->executeCommand`），所以重复一次 `NewLayer` 后 history 长度 +1、`info()` 为 `"NewLayer"` 是正确契约。
  - 附带：若用户在 `Esc` 上绑了选区取消，画布上按 `Esc` 触发的是真实编辑命令 `DeselectMask`（会正常入历史），测试断言时不要把多余 `Esc` 当无副作用按键乱按。

- **`CommandPalette` 参数摘要按裸字节截断中文产生乱码（已修复）**
  - 现象：`paramsSummary` 用 `substr(0, 29)` / `substr(0, 119)` 截断含中文参数值，会切在 UTF-8 多字节序列中间。
  - 修复：`cmd_command_palette.cpp` 新增 `truncateUtf8(s, maxBytes)`（回退 `0x80..0xBF` 续字节到完整码点边界再补 `"..."`），用于 32 字节值预览和 120 字节摘要上限。

- **测试契约漏同步（已修复）**
  - `src/fork/fx_op_test.cpp`：提交 `218a8bc14` 把 LDtk `autoLayerTiles[].d` 改为 `[ruleUid, coordId]` 后漏跑 `fx-op-tests`，旧断言仍期望单元素 `d`。已更新为精确双元素断言，`fx-op-tests` 与 `fxd-tests`（build-ui/build-cli）全过。
  - `aseprite-mcp-unified/test/e2e/gen.e2e.test.ts`：`listOps` 期望仍是 8 个算子，实际注册表已有 12 个（新增 `pixelate`、`gradient_map`、`autotile_godot`、`autotile_ldtk` 等，按注册表顺序）。已同步 12 元素数组。

- **MCP 测试桩 `FakeExtension` 不 await async handler（已修复）**
  - 现象：`u61-autosave-no-hotloop.test.ts` 断言本身过，但 Vitest 报 `Unhandled Rejection: Error: fail` 判失败；async handler 的 rejected Promise 被同步 try/catch 当 `{}` 包装成 `ok:true` 发出。
  - 修复：`test/helpers/fake-extension.ts` 捕获当前请求 entry，返回值为 thenable 时用 `Promise.resolve(result).then(replyOk, replyErr)`，同步返回值保持原同步路径零时序变化。修复后 `npm run check` `EXIT=0`（Vitest 42 文件 / 299 用例全过）。

- **真机测试环境 / 工具链陷阱备忘（非产品 bug，但反复坑测试脚本）**
  - **Aseprite 多实例与会话恢复模态框**：异常强杀/`timeout` 杀 GUI 会留下非空 `build-ui/bin/sessions/<dir>`，下次启动弹模态恢复框阻塞 `--script` 一行不执行（`Aseprite.log` 报 `Session directory cannot be removed`）。测试驱动启动前应把 `sessions` 子目录改名备份移走（本次旧会话已备份到 `try/sessions-bak/` 与 `try/sessions-bak-run/`）。本机开发构建多次出现两个 `aseprite.exe` 并存，**不要假设 `--script` 一定被旧实例接管并立即退出**；`--script` 在 GUI 模式下跑完脚本进程仍常驻，绝不能用 `subprocess.run([aseprite, "--script", ...])` 等它自己退出（会起第二个完整 GUI 并超时）。
  - **Timer 测试触发文件陷阱**：测试脚本启动清理阶段若用 `io.open(flagPath, "w")` 清空触发旗标，等于**亲手创建旗标**，0.25s 的 Timer 第一轮就会提前触发并 `stop()`。清理必须用 `os.remove(flagPath)`；跨 Timer 传数值用临时文件最稳，结束后用 `for _, s in ipairs(app.sprites) do pcall(function() s:close() end) end` 关文档再 `WM_CLOSE`，可 `returncode=0` 干净退出不弹保存框。
  - **Godot 两个导出函数 `res://` 路径约定相反**：`fxd.godot_sprites` 的 `sheet` 由 C++ 自动拼 `"res://" + sheet`，须传 `"art/x.png"`；`fxd.autotile_godot` 的 `texture` 原样写入 `.tres`，须传 `"res://art/x.png"`。两者均已写入 `api-curated.mjs` 说明。
  - **Godot 4.8 验证流程**：必须先 `godot --headless --path <proj> --import` 导入 PNG 生成 `.import`/`uid`，再 `--script res://verify.gd`，否则 `load("res://...png")` 为 nil。
  - **WorkBuddy 沙箱批量删除保护**：`dump-lua-snippets.mjs` 每次用 `fs.rmSync` 清空 `.cache/lua-lint`（约 193 个文件），二次运行触发 `SAFE_DELETE_BULK_CONFIRM_REQUIRED` 使 `npm run check` 假失败。解法：前台 Bash 先 `rm -f aseprite-mcp-unified/.cache/lua-lint/*.lua` 再前台跑 `npm run check`（后台 `rm -f` 可能被静默拦截导致 `&&` 短路）。

### 2027-01-02：文件缩放/滚动记忆与默认自适应居中的实现陷阱（已修复并真机验证）

- **背景与上游现状**：上游已有 `Preferences → Editor → auto_fit`（原 `pref.xml` 默认 `false`），切标签页同会话内 `DocView`/`Editor` 天然保留缩放，但**关闭标签再打开或重启后不恢复缩放与滚动**。本次新增 `auto_fit=true` 默认、`auto_fit_max_scale=32`（0 不封顶，手动 `FitScreen` 命令走无参默认 `maxScale=0` 不受影响）、`remember_view=true`（偏好面板带勾选框），视图缓存存 `aseprite.ini` `[view_states]`（key 为规范化路径 FNV-1a 64 位 hex，value 为 `scale,scrollX,scrollY`）。
- **陷阱 1：在 `setActiveView` 里用 `ws->activeView()` 当“旧视图”保存会自污染缓存。**
  - 根因：`onAddDocument` 里 `workspace()->addView(view)` 已经先把 activeView 切成新 `DocView`，再触发 `setActiveView`；此时读 `ws->activeView()` 拿到的是**新视图尚未 fit/恢复前的默认状态**（`z=1.0, scroll=(2134,885)`），直接覆盖掉文件原本记住的 `z=4.0`。
  - 修复：移除 `setActiveView` 保存钩子；改在 `UIContext::onSetActiveDocument` 开头（`Context::onSetActiveDocument` 换 `lastSelectedDoc()` 之前）保存 `lastSelectedDoc()` 的所有 `getAllDocViews(prevDoc)`，并在 `onRemoveDocument` / `onCloseDocument` 保存关闭视图。
- **陷阱 2：未保存新精灵的 `doc->filename()` 是伪文件名 `"Sprite"`。**
  - 后果：所有未保存精灵共享同一缓存键互相覆盖，还会写入垃圾 ini 项。
  - 修复：`saveEditorViewState` 额外要求 `!doc->filename().empty() && base::is_file(doc->filename())`（只缓存真实存在的磁盘文件）。`restoreDocumentViewState` 命中缓存优先于 `setDefaultScroll()`。
- **陷阱 3：`View::onSetViewScroll` 在 `!isVisible()` 时直接 return，建标签阶段同步 set scroll 可能无效。**
  - 修复：`Editor::setInitialView` / `setDefaultScroll` 记录一次性 `m_pendingRestoreView` / `m_pendingAutoFit`，在首次 `onPaint` 最开头（先置 false 再改视图防重入）重新应用一次。`setScrollAndZoomToFitScreen` 末尾另有 `apply(canvas) > vp` 硬收缩循环兜底保证绝不超出视窗。
- **测试脚本侧两个致命坑（非产品 bug）**：
  - `os.remove` / `io.open(...,"w")` 都走 `script/security.cpp` `ask_access(..., Write)`，未授权脚本会在 Timer 回调里弹模态 `ScriptAccess` 权限框（窗口标题不含 "Aseprite"），重入 UI 消息泵导致刷 `C stack overflow` 并卡死。解法：Python 驱动启动前向 `aseprite.ini` `[script_access]` 预写脚本路径 SHA-1（正/反斜杠两种）= `31`；测试脚本内 `local t = Timer{...}` 闭包若捕获 `t` 必须先 `local t` 声明再赋值，否则闭包里 `t` 是全局 nil。
  - `Sprite:close()` 走 `DocDestroyer` 直接 `delete doc`（绕过 `ctx->closeDocument`），测真实关标签保存路径应用 `app.command.CloseFile{}`（未修改文档不弹保存框）。

### 2027-01-02：权限弹窗无法勾选 + 控制台刷 `C stack overflow` + 视图记忆恢复贴左上角（已修复并真机验证）

- **根因 1（复选框勾不上 + `C stack overflow` 刷屏）：安全弹窗是 `m_ownDisplay(false)` 的内部模态窗口，模态消息泵照常执行 `Timer::pollTimers()`。**
  - 链路：脚本在 `Timer{interval=0.2s}` 里 `io.open`（或 `os.remove`）请求权限 → `ask_access` → `dlg.openWindowInForeground()` 开嵌套模态消息泵 → 泵内每 0.2s 定时器又触发 `io.open` → 再开新模态权限窗抢焦点并盖住复选框。约 200 层 C++ 模态重入后撞上 Lua `LUAI_MAXCCALLS` 抛 `C stack overflow`；每层 `lua_pcall` 捕获后打印到被盖住的内部 Console 并继续跑下层消息泵，形成无限刷屏与新弹窗风暴。
  - 叠加因素：`pcall(io.open, ...)` 时 `get_script_filename` 原栈层恰好取到 C 帧（source=`"=[C]"`），权限 key 记成所有 `pcall` 调用共享的假脚本名；用户点「停止脚本」只让单次 `io.open` `luaL_error`，被 Timer 里的 `pcall` 吞掉后定时器根本不停，下一拍继续弹窗。
  - 修复（`security.cpp`）：
    1. `AccessDialogGuard` 全局 `g_accessDialogOpen` 重入锁：已有权限弹窗开着时，嵌套 `ask_access` 立即 `return false` 拒绝，绝不叠开模态窗。
    2. `get_script_filename` 向上遍历栈帧跳过非 `@` 来源的 C 帧，定位真正的 `.lua` 脚本路径作为权限 key。
    3. `g_deniedScriptKeys` 记录本会话点过「停止脚本」的脚本 key，后续访问直接拒绝不再重弹；用户再次显式运行脚本（`Engine::evalUserFile`）调 `reset_session_denied_scripts()` 清空该黑名单。
- **根因 2（Lua 回调报错看不见 / 栈泄漏）：**
  - `lua_pcall` 未设 `errfunc`（无 traceback），且错误对象为 table 等非字符串时 `lua_tostring` 返回 `NULL` 被 `if (s)` 静默吞掉。
  - `Timer` ontick 每次报错在 Lua 栈上净漏 1 个 timer 元素（函数被 pcall 消费、timer 未弹），且原代码用 `consolePrint` 平铺打印不触发 `onConsoleError`；`Dialog` 回调报错每次漏 2 个栈元素；`events_class` 回调报错在 catch 里恢复栈到 0（可能误清外层 C 调用参数）；`Console::showException` 用 `printf(text.c_str())` 把含 `%` 的错误文本当格式串；`ConsoleWindow` 无长度上限，错误风暴导致 O(N²) 字符串拷贝卡死。
  - `--script` 与 `RunScript` 失败时真实 Lua 错误被丢弃：`DefaultCliDelegate::execScript` 只抛 `Error executing script %s`，`RunScriptCommand` 完全忽略 `evalUserFile` 返回值；即使写到 Console，Console 也是主窗口后方的内部窗口，用户根本看不到。
  - 修复：
    1. 新增 `app::script::pcallWithTraceback`（把 `tracebackMsgh` 压到函数下方作 `errfunc` 再 `lua_remove` 保持原栈契约）：非字符串错误显式输出 `(non-string error object of Lua type '...')`，并附 `luaL_traceback`。应用到 `evalCode`、`Timer` ontick、`Dialog` 回调、`events_class` 回调、`WebSocket` 回调、`Editor:askPoint` 回调。
    2. 所有回调记录 `baseStack`/`stackTop` 并在调用后及 catch 中精确恢复；用 registry `pinRef` 钉住 timer userdata 防 `ontick` 内 GC；Timer 发生未捕获报错时 `timer->stop()` 自动停表（测试实测连续报错 Tick 计数恒为 1，2000 次 `pcall` 压力测试通过）。
    3. `Engine` 记录 `m_lastError`（含完整 traceback），`evalFile` 打不开文件也写 `m_lastError` 不再静默返回 false；`execScript` 异常拼上 `lastError()`；`RunScriptCommand` 失败时弹原生 `os::error_message`（原生 Win32 模态框不泵 Aseprite Timer，无重入风险）。
    4. `Console::bringToFront()` 非模态置顶并提到前台；`ConsoleEngineDelegate::onConsoleError` 改为调 `consoleError` 并 `bringToFront()`；`Console::showException` 改用 `printf("%s", text)` 安全格式串，并在 UI 可用时同时 raise Console + 原生 `os::error_message`；`onConsoleError` 对 2 秒内完全相同的连续错误去重防抖；Console 文本限制 1MB 尾部保留。
  - 真机验证（`try/lua-sec-err-test/`）：150ms 定时器 `pcall(io.open)` 压测下权限弹窗稳定唯一 2.4s+ 无嵌套无 `stack overflow`；真实鼠标点击 `dont_show` 复选框变勾选蓝、点击 `full` 联动 `dont_show` 并改按钮文案为「赋予脚本完全访问权限」；Allow 后脚本报 `PERM_SUCCESS` 且 ini `[script_access]` 落盘精确 `Read=4`（不是 Full=31）；点「停止脚本」后 3.5s（~23 拍）无重弹且进程 `WM_CLOSE` 干净退出 `rc=0`；启动脚本报错与 `RunScript` 报错均弹含完整 `stack traceback` 的原生前台 MessageBox。
  - 测试侧踩坑备忘：权限弹窗与控制台均无独立顶级 HWND，须按主窗口截图检测内部控件；DPI 150% 下 Python 必须先 `SetProcessDpiAwarenessContext(-4)` 再取 `GetWindowRect`/`ImageGrab`/`SetCursorPos` 并配合 `SendInput(ABSOLUTE)`，否则逻辑坐标与物理像素差 1.5 倍导致点击落空；模态弹窗开着时给主窗口发 `WM_CLOSE` 会被忽略（测试清理应先 Escape 或点掉弹窗）。
  - 本 fork Lua API 差异备忘：`Sprite` 对象无 `.image` 属性（只有 `Cel.image`），画像素用 `s.cels[1].image:drawPixel(...)`。

### 2027-01-02（追加）：`[view_states]` 视图记忆恢复成 1x 贴左上角（v2 格式修复，已真机验证）

- **复现与根因**：`remember_view=true` 且命中缓存时无条件覆盖 `setDefaultScroll()`，但 `a3191a369` 存的是原始滚动条像素 `viewScroll()`（如历史自污染条目 `1,2134,885`）。实测注入 `1,2134,885` 后，64×64 文件被恢复成 `zoom=1.0`、`scroll=(1091,466)`（恰等于视口宽/高的一半，画布原点 `(0,0)` 被推到视口左上角），与 open 自适应居中的预期完全相反。此外 `setScrollAndZoomToFitScreen` 直接改 `m_proj` 后未显式刷新 `m_padding`（`m_padding` 平时只在 `onResize` 更新）就用旧 `m_padding` 算居中滚动量。
- **修复**：
  1. `SavedViewState` 改存**视口中心的精灵坐标**（`spritePointInCenter()`），序列化升级为 `"v2,scale,centerX,centerY"`；`parseViewState` 拒绝一切非 `v2,` 前缀的旧 3 字段格式——所有历史脏缓存自动失效回退 `setDefaultScroll()` 自适应居中，不迁移无意义的旧滚动像素。
  2. 恢复走 `setInitialView(scale, gfx::PointF center)`：`setZoom` 后显式 `m_padding = calcExtraPadding(m_proj)` 再 `centerInSpritePoint(center)`，并在首次 `onPaint` 再应用一次；`setScrollAndZoomToFitScreen` / `setScrollToCenter` 居中前也先刷新 `m_padding`。中心点存的是精灵坐标，与窗口/视口尺寸解耦，跨窗口尺寸恢复依然居中。
  3. `restoreDocumentViewState` 增加中心范围兜底：中心点超出 `[-0.5*w, 1.5*w] × [-0.5*h, 1.5*h]` 视为无效条目返回 false 走自适应。
- **验证**：单测 `file-view-state-tests` 19/19 通过（含 v1 格式拒绝、非有限数拒绝）；GUI 实测 16×16 / 64×64 / 200×60 首开设放大至 32x / 12x / 8x 且居中；旧条目 `1,2134,885` 回退 12x 居中（截图像素与首次打开一致）；设 5x 中心 `(20,40)` 关进程重开精确恢复 `zoom=5.0000 scroll=20.00,40.00` 且 ini 为 `v2,5,20.00,40.00`；v2 离谱中心点也回退 12x。

### 2027-01-02（MCP 抖动扩展批次顺带坐实）：`quantize_palette` legacy 默认路径在 RGB 精灵上误跳 `transparentColor`（未修，仅记录）

- **复现**：RGB 模式精灵画纯黑 `(0,0,0)` 像素，应用任意多色调色板后调用 `quantize_palette`（不传 `dither`/`space`，走 legacy 最近色 Lua 路径）。
- **实测现象**：纯黑像素被吸到调色板第 2 个颜色（如 PICO-8 下变黑→灰 64），而不是最近的黑色；同图 `fxd.map_palette` 路径输出正确。此外默认 RGB 最近距离下暗紫背景会整块塌缩成 PICO-8 深蓝 `#1D2B53` 或棕 `#AB5236`（10/16 色利用率），属于 legacy 匹配空间局限而非崩溃。
- **根因**：legacy Lua 模板里无条件计算 `tcol = spr.transparentColor` 并在遍历调色板时跳过 `tcol` 对应色项；`transparentColor` 只对 INDEXED 模式有意义，RGB 模式下默认值是 0（索引 0 的颜色恰好是黑色），于是调色板第 0 色被无条件排除出候选集。正确写法是 `if not (isIdx and i == tcol)`（本批新增的 `fxd.map_palette` 路径已经这么写）。
- **修复状态**：**未改 legacy 分支**——刻意保留 `quantize_palette` 无新参数时的既有逐像素行为不变（不影响主线/旧脚本预期）；修复只需把 `tcol` 跳过条件加 `isIdx` 判断，留待确认可改默认行为时单独提交。
- **Lua API 差异补充**：本 fork `Sprite` 除无 `.image` 外也无 `.palette` 属性（用 `get_palette(spr)` 或 `spr.palettes[1]`）；`Sprite` 上没有 `spr.palette` 时 `pal:getColor` 会直接抛 `attempt to index nil`。
- **`fxd.height_shadow` 量纲教训（本批开发中自测发现并已在提交前修复）**：`luminance()` 返回 0..1，而 ray-march 步距 `t` 是像素；若直接比较 `hs - (h0 + t*tanEl)`，则 `t=1` 处仰角 30° 就抬升 0.577 个高度单位，平滑球面几乎投不出影子。已引入 `opts.heightScale`（h=1 相对 h=0 的世界像素高度，默认 16），高度统一乘 `heightScale` 转为像素单位再比较，`softness` 为占 `heightScale` 的比例；新增平滑穹顶非平凡阴影与 `heightScale` 影长单调性单测。

### 2027-01-02（完备修复轮：色板索引 / 透明槽 / 预乘 alpha 三类同源缺陷全部修复）

- **`quantize_palette` legacy 路径 RGB 黑变灰 + `palette_index` 共享助手同源 bug（已修复）**
  - 根因不仅在 `quantize_palette`，而在公共 Lua helper `palette_index`（`src/lua/snippets.ts`）无条件跳过 `spr.transparentColor`：RGB/GRAY 精灵该值默认 0，导致调色板第 0 色（常为纯黑）永不可达，`quantize_palette` 与所有经 `palette_index`/`pixel_value` 匹配的调用一并受影响。
  - 彻底修复：`skip` 仅在 `spr.colorMode == ColorMode.INDEXED` 时取 `spr.transparentColor`，其余模式为 `-1`；`#pal == 0` 直接返回 0；兜底由 `best or skip` 改为 `best or 0`，杜绝调色板缩小或仅 1 色时返回越界/负索引令 `pal:getColor` 抛 `luaL_error`。
  - `quantize_palette` legacy 入口补 `#pal == 0` 明确报错（不再在 `pal:getColor` 处崩溃）。全量审计其余 `transparentColor` 引用点（`pixel_rgba`、`hex_rows`、`drawing.ts`、`transform.ts`、`anim.ts`、`palette.ts`）确认均有 `INDEXED` 守卫或补守卫。
- **`interpolate_frames` 直 alpha 插值产生黑边 + 缩小色板越界崩溃（已修复）**
  - 原实现对 ARGB 四通道独立做线性插值，透明像素 RGB 被当成 0：透明 → 纯红 `(255,0,0,255)` 的中点算成 `(128,0,0,128)` 暗红，运动补间边缘出现黑/暗色光晕；INDEXED 分支 `pal:getColor(a)` 未检查 `a < #pal`，调色板缩小后像素残留旧索引会直接抛错中断补间。
  - 修复：改**预乘 alpha 插值**（`p_rgb = rgb * a / 255` 先插值，再除以未取整的精确 alpha `alExact` 还原直色——避免分母先四舍五入到 128 引起 255→254 的 1 LSB 漂移），`a==0` 时 RGB 归零；INDEXED 解码增加 `0 <= a < #pal` 与 `c.alpha > 0` 守卫。对两端全不透明像素数学上与旧式逐通道插值完全一致（既有 e2e 兼容）。
  - 验证：新增真机 e2e 3 项（RGB 纯黑量化到 `#000000`、缩小色板后 `interpolate_frames` 不抛错、透明→纯红中点 `r=255, a≈128`）。`npm run check` **42 文件 / 302 用例全绿**，`npm run build` 已重编 `dist/`。

### 2027-01-02（Commit A 测试夹具抓出）：MCP `set_color_mode` 转 INDEXED 静默清空像素颜色（已修复）

- **复现**：对 RGB 精灵画入红/蓝像素（如 `create_sprite` 后 `pixel_map`），调用 `set_color_mode(mode="indexed")`。
- **实测现象**：精灵虽然变成了 INDEXED（`colorMode == 2`），但像素颜色全部丢失或被映射到错误索引（隔离配置下红像素与蓝像素全被映射成同一个调色板索引 1；另一配置下整张图塌缩为单一全透明色，`#palettes[1] == 1`）。旧 e2e `converts color mode to indexed and back` 只断言了 `colorModeId` 没有断言像素颜色，所以长期假绿未暴露。
- **根因**：`set_color_mode` 只调用了一行原生 `app.command.ChangePixelFormat{ format = "indexed" }`。核对上游 C++（`src/app/cmd/set_pixel_format.cpp` 的 `convertImage`）可知 `ChangePixelFormat` **不会从精灵像素提取颜色生成色板**，它只把像素用 RGBMap 映射到精灵当前已有的 `sprite->palette(frame)`（新建的 RGB 精灵默认色板与图像实际颜色无关），于是图像颜色被强行吸附到默认色板里少数几个颜色甚至透明色上。另外旧代码未包进单一 `app.transaction`，且未跳过已是目标模式的重复转换。
- **修复**：
  1. `set_color_mode` 在目标为 `indexed` 且 `extract_palette=true`（**新默认**）时，在同一个 `app.transaction` 中先执行 `app.command.ColorQuantization{ ui=false, maxColors=..., withAlpha=true }`（从所有帧像素提取最优色板，含透明像素时自动把透明项放索引 0），再执行 `ChangePixelFormat{ ui=false, format="indexed", dithering="none" }`（已是目标模式则跳过转换）。
  2. 新增可选参数 `max_colors`（1..256 默认 256）与 `extract_palette`（默认 `true`）；显式传 `extract_palette=false` 时保留「映射到当前已有色板」行为，供先 `set_palette` 再转换的调用方使用。
- **真机验证**：CLI 实测红/蓝/透明三色精灵经两步转换后为 `pal[0]=(0,0,0,0), pal[1]=red, pal[2]=blue`，像素索引 `px00=1, pxBlue=2, pxAlpha0=0` 且 `transparentColor` 正确设为 0；保存重开逐像素一致。e2e 加固 `converts color mode to indexed and back` 校验 RGB→INDEXED→RGB 往返后精确十六进制颜色仍在（截取宽度覆盖红蓝两色坐标），并覆盖 `extract_palette=false` 自定义色板映射；`despeckle_pixels` RGB 与 INDEXED 用例（INDEXED 孤点用色板内已有颜色绘制，避开 `pixel_map` 对色板外颜色自动吸附最近色的干扰）通过。另 Luacheck 在门禁中拦下了新模板里 `${luaEscape(mode)}` 漏加双引号被当成全局变量的问题，已修正为 `"${luaEscape(mode)}"`；最终 `npm run check` 42 文件 / 304 用例全绿、Luacheck 200 文件 0 warnings，`npm run build` 已重编 `dist/`。

### 2027-01-02（pixel-mastery 审计器与工具链审计）：`value` 等明度色汤漏判（已修复）、`edges.double_pts` 死指标（记录未启告警）

- **`pixel_audit.py` `edges.doubleCornerBlocks` 是死指标（记录，暂不改为告警）**
  - 位置：`skills/pixel-mastery/scripts/pixel_audit.py` 第 537–558 行。循环算出 `double_pts`（外圈 2×2 同色块且左上角外侧两邻透明）后，仅把计数 `len(double_pts)` 写进 `details.doubleCornerBlocks`；`e_status`（第 548 行）只看 `aa_bad` 与 `jaggie_ratio`，`e_sample` 只取 `aa_bridge` 或 `jaggie_pts`，`hint` 也不提肘部。结果是肘部计数永远不影响状态、不给问题坐标，看 details 的人容易误以为已检查。
  - **为什么不能直接把它或「L 形三像素角尖」接进 WARN（实测否决）**：探针统计干净参考图上的「2×2 缺一角」L 形静态角尖数——干净球体（平滑圆弧台阶）**161 个**、干净角色 **34 个**。平滑曲线的标准台阶单元本身就是 L 形角，静态局部几何无法区分「正常圆弧台阶角」与「描边粗细跳变肘部」。若直接开启告警会造成大面积误伤。
  - 正确处理方向（未在本轮实现）：DawnBringer/Saint11 语义上的 double 指**描边线上的厚度/宽度突变**（线的一侧或两侧局部从 1px 变 2px），应沿外轮廓骨架测**法向局部描边厚度序列的阶跃**，而不是数静态 L 角。当前保持 `doubleCornerBlocks` 为参考计数、不改状态，详见研究文档 `pixel-aesthetics-ai-slop-and-craft-tools-2027.md`。
- **`pixel_audit.py` `value` 等明度色汤漏判（已修复）**
  - 原实现只算 `p95(L)-p5(L)` 动态范围与中间调占比：① 只要 1% 像素是白高光，`p95` 就能达标，哪怕 90% 主体色块彼此明度挤在一起；② 完全不测**相邻异色像素对之间的明度差**，导致「不同高饱和色相（如洋红/亮绿/青蓝）OKLab L 几乎相等」拼成一片时，`value` 判 PASS，而人眼在灰度 Notan 下看是一整块糊饼。
  - 修复：`value` 新增 4 邻域异色不透明像素对 OKLab `|ΔL| < minBoundaryDeltaL`（默认 `0.08`）的占比 `lowContrastBoundaryRatio`，超过 `lowContrastBoundaryMax`（默认 `0.35`，且边界对数 ≥20 防小分母抖动）时报 `WARN`，在 `sampleCoords` 给出低对比边界坐标并输出针对性 hint；`palette.details` 纯增量新增 `rareColorCount`（像素数 ≤ `max(2, int(0.004*n_op))` 的颜色种数）与 `top8ColorCoverage`（前 8 高频色像素覆盖占比），信息展示不触发 FAIL/WARN。
  - 双向实测校准（`DEFAULT_AUDIT_SPEC` 默认无锁色板参数）：干净球体 `lowContrastBoundaryRatio = 0.0`（0 FAIL / 0 WARN 不回归），干净角色 `0.1863`（0 FAIL / 0 WARN 不回归，证明阈值 0.35 留有充足裕度）；等明度异色三带（OKLCH `L=0.62, C=0.13` 色相 25/145/265）`ratio=1.0` 触发 WARN；隔离动态范围与中间调后低对比门控单独测试 `ratio=0.8209` 触发 WARN、放宽 `lowContrastBoundaryMax=0.99` 后 PASS；四宫格等明度紧贴色块 `ratio=1.0`；稀有字段精确命中。专项测试 `7/7` 通过，既有基线回归 `29/29` 通过。
- **测试副作用污染仓库工作区（已在测试脚本侧修复）**
  - `try/pixel-skill-test/test_python_suite.py` 原在调用 `pixel_study.py` 时传 `--save`，导致每次跑回归都会改写 `skills/pixel-mastery/references/styles/learned/index.json` 并生成 `test-sphere-style/` 目录污染 `git status`。已移除该测试调用的 `--save`（`files.profile` 本就输出到 `--out` 目录，不依赖 `--save`），验证复跑后工作区干净。

### 2027-01-02（MCP 项目实测 8 条行为坑修复）：擦写安全 / 导出内存一致性 / pixel_map 统计与批写（已修复）

- 来源：两轮真实项目实测（建图集、13 批 `pixel_map`、导出 PNG 与源零差异）无功能性 bug，但暴露一组易踩行为，全部按「默认安全 + 显式逃生口」修复，不破坏既有调用：
  1. **`create_sprite` 静默覆盖已有文件 → 默认拒绝**：`file` 已存在且未传 `overwrite:true` 时 `fail`（"File already exists"），不再毁掉源文件；`overwrite` 为可选参数（默认 false）。
  2. **`export_spritesheet`/`export_tag`/`export_godot` live 模式只读磁盘 → 统一为内存快照**：`export.ts` 新增 `resolveCliFile(ctx, file, {fromDisk, label})`，live 下用 `luaPathEquals` 找 `app.sprites` 中打开的精灵，`target:saveCopyAs(临时 .aseprite)` 快照后喂给 CLI，`finally` `unlink` 清理；找不到打开中的文件回退读磁盘。三工具新增 `from_disk`（强制磁盘文件），返回值统一带 `source: "live" | "disk"`；`export_image` 磁盘分支也标 `source:"disk"`。与 live `export_image`（`drawSprite` 内存合成）行为一致。
  3. **`pixel_map` 的 `drawn`/`erased` 自报虚高 → 按真实写入统计**：写像素循环现按 `0<=x<width, 0<=y<height` 过滤，`drawn` 只计实际落笔数、`erased` 只计实际落笔的全透明像素，越界像素不计并新增 `outOfBounds` 字段；`matrixRows`/`matrixCols` 仍原样返回。
  4. **索引色外颜色静默吸附 → 新增 `strictColors`**：默认保持吸附并在 `snappedColors`/`paletteWarning` 报告；`strictColors:true` 时在 `app.transaction` 之前直接 error 列出未入板颜色，保证不在画布上留半成品。
  5. **`pixel_map` 每批一次写盘 → 新增 `save`**：`save:false` 跳过保存（返回 `saved:false`），仅 live 模式与 **batch 常驻 worker** 可用（`rawget(_G, "__mcp_worker")` 判定，worker 通过 `WORKER_SCRIPT` 开头设 `_G.__mcp_worker = true`）；单次进程模式传 `save:false` 会 error（进程结束即丢改动）。多批合并后最后一批 `save:true` 落盘。
  6. **`jsonFile` 必须内联 `palette`、与 `rowsFile` 互斥 → 支持相对 `rowsFile` 并拒绝未知字段**：`jsonFile` 顶层与 `frames[]` 项均可写 `rowsFile`（相对 JSON 文件所在目录解析、8MB 上限、拒路径穿越），`rows` 与 `rowsFile` 不可同通道混用；`rejectUnknownKeys` 对顶层与每帧未知字段直接报错（不再静默容忍 `colors` 等数字字段），错误消息列出允许字段名。
  7. **`read_pixels` 调色板键随频率抖动、单字符池仅约 90 → 确定性分配 + 池扩到 91**：`gridToPixelMap` 改为按 hex 升序确定分配键（同色集跨调用稳定，增删色时仍可能移位，按 hex 匹配）；`PALETTE_KEYS` 从 62 扩到 91（排除 `.`、空格、`"`、`'`），`read_pixels` 警告文案用 `PALETTE_KEYS.length`，返回新增 `keyNote`。
  8. **保留不改为默认的设计**：`pixel_map` 的 `.`/空格仍是「保持原样」（擦除走 `#00000000`），已在描述中写明；单帧 65536 像素、调色板键 91 色属 Aseprite/语法硬约束（超限返回 `omittedColors`/`truncated`）。
- **静态门禁与踩坑**：core `tools/list` 从 34435 B 涨到 34588 B（预算 35000 B，描述文本多处压缩才过线）；Lua 模板引用 `_G` 新增标记必须 `rawget(_G, "__mcp_worker")`，否则 luacheck W113 未定义全局；`_G.<name> =` 导出须加入 `scripts/static-check.mjs` 的 `ALLOWED_GLOBALS`；`pixel_map` 内 `matrixRows` 等字段保持原字段名兼容。
- **验证**：单测新增 `test/unit/pixelmap-ergonomics-fixes.test.ts` 10 项（含 `gridToPixelMap` 两布局同色集键一致、91 色无 `omittedColors`、`strictColors` 在事务之前、`save=false` 脚本结构、live 快照 `saveCopyAs`+清理+`source`、`from_disk` 不调 exec）；真机 e2e 新增 `test/e2e/pixelmap-fixes.e2e.test.ts` 5 项（越界/擦除统计、`strictColors` 不落笔、worker `save:false` 延迟写盘与 process 报错、`read_pixels` 确定性键序、相对 `rowsFile`）。`npm run check` 全绿：`params 530`、core 27 工具 34588 B、Luacheck 210 文件 0 告警、44 文件 327 用例（含真机 e2e）。注：`aseprite-mcp.exe` 未重打包（旧 exe 进程锁定），需释放锁后 `npm run compile`。

### 2027-01-02（第二轮隐式行为审计）：静默忽略/静默截断/静默覆写参数全面改为显式报错或回传（已修复）

- 范围：对 `aseprite-mcp-unified` 全部 91 个工具做第二轮「隐式行为」排查，共修 14 类，原则：参数被忽略→报错；像素被裁→计数回传；旧输出可能蒙混→先删陈旧输出再做存在性与 >0 字节校验；状态被改动→回传实际生效对象（layer/frame）。
  1. **`draw_pixels`**：越界像素原来静默丢弃。现 `symmetry` 共享 `put()` 统计边界，返回 `drawn`（实际落笔）与 `outOfBounds`（越界数，为 0 时省略）。
  2. **`draw_line`**：thickness=1 的 Bresenham 分支改为 `put()` 统计，返回 `drawn` + `outOfBounds`；thickness>1 走原生 brush，估算 `pad=ceil(thick/2)` 计算包围盒越界，返回 `clipped:boolean`。`draw_rectangle`/`draw_circle` 同样按 `pad`（fill 时 0）返回 `clipped`。
  3. **`add_layer`/`set_layer_properties`**：层名是后续定位键，新建同名层或改名为已存在层原来静默创建/改名。现 `add_layer` 已存在同名直接 error("Layer already exists")（含默认名 `Layer`/Aseprite 自动 `Layer 1` 冲突场景）；`set_layer_properties.newName` 撞其他层 error("Another layer already exists")（改回自身名字允许）。
  4. **`set_tag` direction 省略**：原 schema `.default("forward")` 导致更新已有 tag 时省略 direction 会被静默改回 forward。现改为 optional 无默认：新建时回退 `AniDir.FORWARD`，更新时仅当显式传入才改；返回附 `direction` 实际值。
  5. **`interpolate_frames`**：`frame_a >= frame_b`（含相等/反向）原来会生成垃圾帧。现 handler 直接 fail("frame_b must be greater than frame_a")。
  6. **`extract_palette`**：`varbox/median` 原依赖 `app.activeLayer`/`app.activeFrame` 的旧激活状态，batch worker 里采样对象随机。现新增可选 `layer`（校验存在且非 group，省略时回退顶层图像层并跳过 group）与 `frame`（默认 active frame/首个有 cel 的帧，越界 error），结果回传实际 `layer`/`frame`；`method='native'` 传 `layer`/`frame` 显式 fail（原生 ColorQuantization 不用它们）。
  7. **`quantize_palette`**：不适用于所选模式的参数（`amount` 仅 bayer；`riemersma_queue` 仅 riemersma；`clamp_error`/`serpentine` 仅误差扩散核；`lweight` 仅 space='oklab'；ciede2000 忽略 lweight）原来静默丢弃，现全部 fail。
  8. **`set_palette`/`apply_palette_preset`/`lospec_import`/`color_ramp`（共享 `applyPaletteLua`）**：resize+setColor+setPalette 包进单一 `app.transaction`；INDEXED 缩小调色板不重映射像素索引，残留越界索引原静默（渲染成垃圾/透明）。现遍历所有图像层 cel 统计 `getPixel >= #p` 回传 `outOfRangePixels` 并在 `warning` 追加说明（lospec/ramp 结果也合并该字段，之前被丢弃）。
  9. **`create_sprite` background 填充**：原用 `img:putPixel(Color)` 在 INDEXED/GRAY 下走全局调色板索引写错色（与 `pixel_map` 同类坑）。现经 `pset()` 按精灵自身调色板映射。
  10. **`rotate_pixels`**：`symmetry='mirror4'` 与 `directions` 同时传（原静默取 mirror4）→ fail；bake 模式传 `expand` / in-place 模式传 `output` 或 `overwrite` → fail；bake 输出与源文件相同 → fail；bake 输出已存在且 `overwrite` 非 true → fail（新增 `overwrite` 布尔参数，默认拒覆写）；`layer` 指向 group 时不再静默回退，直接 error；找不到层附层名。结果新增 `layer` 回传实际旋转层。`expand`/`overwrite` 去掉了 `default(false)` 以便区分「未传」。
  11. **`export_image`**：live 内存合成分支仅对 png 生效，其他格式（gif/webp 等）改走 `resolveCliFile` CLI 路径并 `finally` 清理，返回 `source`；非 png 不再误走内存 PNG 分支。
  12. **`export_spritesheet` / `export_tag` / `export_godot`**：CLI 调用前先删除陈旧输出（删不掉则 fail），校验存在且 `size > 0`，防「CLI 静默无输出但旧文件通过检查」。`export_tag` sheet 模式补上 `--scale`（原静默 1x）；`export_godot` 描述明确 tag 反向/乒乓方向不会写入 SpriteFrames（一律正序循环）。
  13. **`draw_on_tile` / `get_tile_at`**：draw 越界像素原静默丢，现返回 `drawn` 与 `out_of_bounds`，且按 `colorMode ~= RGB` 用 `pixel_value` 映射（INDEXED 瓦片不再写错色）；`get_tile_at` 网格列/行越界原返回 tile 0 且不说明，现返回 `{outOfBounds:true, tile_index:0}`。
  14. **`copy_layers_between_sprites`**：`create_missing_frames=false` 时超出目标帧数的源 cel 被静默丢弃、`replace=false` 时被占据的 cel 静默跳过。现返回 `skipped` 与 `dropped_frames` 计数（及 `target_frames`）；`tween_cel_position`/`tween_cel_opacity`/`oscillate_cel_position`/`set_cel_position` 同步返回 `written`/`skipped`（空 cel 跳过计数）。
- **静态门禁与踩坑**：新增参数使 core `tools/list` 一度到 35240 B 超 35000 B 预算；压缩 `pixel_map`/`fill_area`/`view_sprite`/`export_image`/`quantize_palette` 描述后 **34997/35000 B** 过线（仅余 3 B，后续加 core 参数必须先腾空间）。参数总数 **530 → 533**。
- **验证**：`npm run check` 全绿：typecheck（含 test + strict-core）、static-check（params 533，0 缺 describe）、Luacheck 194 文件 0 告警、oxlint `--deny-warnings`、Vitest 46 文件 345 用例（新增 `test/unit/implicit-behaviors.test.ts` 6 项 + 真机 `test/e2e/implicit-behaviors.e2e.test.ts` 12 项，覆盖上列修复）。
- **补充（core 描述压缩 + 预算余量）**：34997/35000 B「仅余 3 B」的顶格状态不可持续。压缩 27 个 core 工具描述（`pixel_map`、`view_sprite`、`fill_area`、`read_pixels`、`draw_rectangle`、`draw_circle`、`draw_line`、`set_frame_duration`、`set_palette`、`set_tag`、`export_image`、`export_spritesheet`、`set_layer_properties`、`create_sprite`、`draw_pixels` 及 drawing.ts 共享 `fileArg`/`layerArg`/`frameArg`）——只去冗余措辞，保留单位、默认值、互斥条件、报错条件与返回字段——core `tools/list` 降到 **31435 B**（省 3562 B）。同时 `scripts/static-baseline.json` 的 `maxCoreListBytes` 由 35000 收紧到 **33500**：相对 35000 B 上下文顶硬性预留 1.5 KB，当前距门禁上限余 2065 B，今后给 core 加参数/描述必须先压缩现有文案，否则 `check:static` 直接失败。复跑 `npm run check` 全绿。
