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

B7 [中][开放] new_sprite colorMode 之外的静默归一
    (同 B4 类: 参数与返回不一致, 建议统一处理)

A1 [别扭][开放] view/critique 16384px 上限不自动分块
    注: unified 侧已有 chunked views 修复(90da02c), 桥扩展待同步
A2 [别扭][开放] bucket 无填充量反馈/上限(曾致全画布洪水, 修复耗 20 次
    clear; autosave 备份救场)
A3 [别扭][开放] text 溢出容器无提示(COMBO x64 66px > 气泡 62px)
A4 [别扭][开放] batch draw op 参数嵌套易写错(args.args 双层)
A5 [别扭][开放] 会话恢复不重开上次文件(sprites=[] 需手动 open)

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
A7 [设计][开放] 参考窗预览态不是 sprite 文档, MCP 的 sprite 工具看不见
    参考窗内容 —— 属预期行为; M4 的 gamefx_ref_* 工具将桥接此缺口
