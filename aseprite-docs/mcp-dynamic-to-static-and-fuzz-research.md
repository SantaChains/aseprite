# 从动态运行到静态产物：Bun/V8 编译真相、动态优化可转移性、模糊测试闭环与外部 Aseprite MCP 架构启示

日期：2026-12-28（第二轮深度调研与实证）
作者：蓁（在 project game-fx 工作区完成源码精读、本机基准、真机 Aseprite 联调与缺陷闭环）

测试环境（全部为本机实测，不是文档抄录）：
- Bun `1.5.0`（注意：Bun 内部 `process.version` 打印 `v26.12.1`，这是 Node 兼容标识，真实引擎版本须看 `Bun.version`）。
- Node `v22.23.4`（V8 引擎，含 TurboFan/Maglev/Sparkplug、Inspector、SEA、`--permission` 权限模型）。
- Aseprite 本仓库构建：`build-cli/bin/aseprite.exe`（无头批处理）与 `build-ui/bin/aseprite.exe`（GUI/便携目录，Lua 5.4）。
- 原生 PGO 对照工具链：Go `1.25.6`、Clang `23.1.7` + `llvm-profdata`。
- 测试工具：`vitest 4.1.12`、`fast-check 5`（本轮新加 devDependency）、Jazzer.js `@jazzer.js/core 4`（隔离装在 `try/`，非项目依赖）。
- 外部参考仓库全部克隆在 `try/ref-research/`（`.gitignore` 忽略，不入库），下文引用其精确 commit 与文件行号以便复核。

---

## §1 结论速览（先回答核心问题）

| 问题 | 明确判定 | 关键证据（本文对应节） |
|---|---|---|
| `bun build --compile`（含 `--bytecode`）是纯原生静态文件吗？ | **不是。** 它是“嵌入完整 JavaScriptCore（JSC）运行时副本的单文件可执行程序”。产物内仍有字节码解释器和 JIT。`--bytecode` 只把 parse/部分编译提前到构建期，不关闭 JIT。 | 本机 `--compile --bytecode` 稳态耗时 704.34ms，与 `bun run` 直接跑 TS 的 JIT 705.40ms 完全一致（§3.3）。 |
| `bun compile`（Bun 1.5 AOT）是纯静态裸机器码吗？ | **比 bytecode 更接近，但仍不是零运行时裸机程序。** 业务代码编译为机器码、无 JIT；但可执行文件内仍链接了 JSC 运行时、GC 与解释器（运行期动态代码如 `new Function`/部分动态正则回退解释器执行）。不支持交叉编译与宏。 | 本机 AOT 实测稳态快 1.71x、峰值内存减半；但内置对象原型只读、字符串动态代码仍在解释器跑（§3.1–3.2）。 |
| Bun AOT 能让我们 MCP 服务器更快更稳吗？ | **有价值但不应盲目替换主力构建。** 服务器体积从 160.33 MiB 降到 84.59 MiB（缩 47.2%），真机绘图链路跑通；但 MCP 是长驻 stdio 进程，吞吐瓶颈在 IPC/子进程/绘图而非 JS 算术；`--aot-harden` 在本基准反而慢 1.83x。建议作为可选发布物持续观察。 | 真机 `create_sprite` 155ms vs bytecode 156ms，`pixel_map` 两者均 `drawn:12`（§3.5）。 |
| 用 Node 的 V8 能像 Java 那样做动态优化、错误/内存排查、fuzz 吗？ | **能，工具链相当成熟**（分层 JIT、`--trace-opt/--trace-deopt`、Inspector/CDP CPU/Heap profile、`--heapsnapshot-near-heap-limit`、`--permission`、Jazzer.js 覆盖引导 fuzz、fast-check 属性测试）。 | 本机抓到 TurboFan 优化、`overflow`/`wrong map` deopt 与连锁代码作废日志（§4.1）。 |
| V8 动态优化过的结果能烘焙成静态原生二进制（像 GraalVM native-image 那样）吗？ | **不能直接烘焙 JIT 机器码。** V8 编译出的机器码是带 map 守卫、内联缓存补丁与 deopt 回退边的运行时投机代码，进程退出即弃。Node 快照只存堆对象不存 JIT 码，SEA/compile cache 只省解析编译。 | 快照回放时又出现 2 次 JIT optimizing 事件（§4.3）。 |
| 动态画像能用于“更安全的静态源码/静态二进制”吗？ | **分四条路线，不能混为一谈：** ① 静态语言 PGO（Go/LLVM/GraalVM）确实烘焙进固定原生机器码，但收益有正有负（本机 Go 快 ~10%，三组 C 实验持平到慢 36.6%）；② 封闭纯初始化部分求值（Prepack，已归档）可用普通离线预计算替代；③ trace 提议类型/不变量 + 静态证伪（TypeWriter/MonkeyType/Daikon）；④ fuzz/属性测试发现问题 → 固化为 schema 校验、断言与回归测试。 | 四组 PGO 实测与 B50–B53 fuzz 闭环（§5、§6）。 |
| `node:vm` / `vm2` 能作为不可信 JS 的安全沙箱吗？ | **不能。** 进程内沙箱共享同一 V8 堆与解释器，历史上多次逃逸与补丁回退。MCP 层的安全治理要靠能力面收敛（`allowLua=false`、域锁、路径策略、参数 strict 校验）和 OS 级进程隔离，不能宣传成沙箱。 | vm2 CVE 与补丁回退时间线（§6.4）。 |

一句话总结：**“把动态运行的画像直接变成更安全的静态二进制”在 V8 里做不到；业界真正奏效的是“静态编译器吃画像（PGO/AOT）”与“动态执行找错 + 静态契约兜住（fuzz + schema/type invariant）”。后者我们已经跑通并留在仓库里。**

---

## §2 外部优质 MCP 与工具生态精读（9 个新克隆仓库）

本轮刻意挑选**此前未参考过**的项目源码精读，而不是只看 README 或 npm 简介。

### 2.1 参考仓库清单（commit 固定）

| 仓库 | 固定 commit | 语言/定位 | 核心看点 |
|---|---|---|---|
| `MalloyTheDev/aseprite-mcp` | `0ed4218` | Python，重交互协议严谨性 | 每次启动 nonce 哨兵、按文件路径集合锁、像素改动自报告、`apply_operations` dry-run 与未知参数拒绝 |
| `asugan/aseprite-mcp-rust` | `de3554d` | Rust | `build.rs` + `include_str!` 静态 Lua 模板、`@@` 槽位替换、`\\000` 转义 |
| `mattt/aseprite-mcp` | `9b965de` | Go，极简 2 工具（`execute_lua`/`inspect_export`） | `boundedBuffer` 继续排空管道防背压并标 `truncated`、skill frontmatter/链接单测、诚实声明 workspace 非沙箱 |
| `Jofdiazdi/aseprite-mcp` | `a5233c1` | Go，live/batch 统一调度 | `dispatcher.lua` 只收白名单 `{op,args,id}`、`revision` 乐观并发、`UnlinkCel` 断链接保护、读像素上限 |
| `Vollkorn-Games/aseprite-mcp` | `28900e7` | TypeScript，静态 Lua + JSON 参数 | `--script-param params=<JSON>` 零字符串插值、`MCP_READ_ONLY`、无状态 HTTP、PNG image content |
| `letsagents/aseprite-mcp` | `4233d5d` | TypeScript | 分层边界清晰；但测试全 mock、无真机验证 |
| `modelcontextprotocol/servers`（官方） | 本地克隆当前版 | TS 官方参考服务 | filesystem 新增 `--read-only`、`--read-only-dir`、`--confine-roots`，明确提示 Roots 协议走向废弃 |
| `cloudflare/agents`（`packages/codemode`） | 本地克隆当前版 | TS，Code Mode | `DynamicWorkerExecutor` 用 Cloudflare Worker Loader isolate 隔离执行模型代码；`search`+`execute` 双工具压缩 schema |
| `CodeIntelligenceTesting/jazzer.js`（安装精读） | npm `@jazzer.js/core` 4 | C++/JS，覆盖引导 fuzz | 与 Java Jazzer 同一团队的 V8 分支：libFuzzer 驱动 + V8 8-bit counter 插桩 |

### 2.2 六个新 Aseprite MCP 的机制与短板（源码级核对）

1. **MalloyTheDev/aseprite-mcp（协议防御最细）**
   - nonce 机制在 `src/aseprite_mcp/core/luagen.py:9-56, 1439-1515`：成功/失败行分别是 `@@ASEMCP:<nonce>@@` 与 `@@ASEMCP_ERR:<nonce>@@`（成功与失败前缀按构造就不同）。`new_nonce()` 注释（`:40-41`）指出关键原则：“payload 在 nonce 生成之前序列化，nonce 绝不出现在被测试脚本的输入数据中”——这样脚本无法预先在字符串常量里嵌入哨兵骗过解析器。`scripts/check_docs.py:399-422` 甚至写了文档测试，禁止文档把无 nonce 的旧常量描述成现役协议。
   - 像素写入自报告：结果附带 `pixels_written` / `pixels_clipped` / `pixels_outside_selection` / `linked_frames_also_changed`（`tests/test_facets.py:202`、`tests/test_linked_cels.py:156-186` 断言），而且测量代码自身包在 `pcall` 里——报告测量失败不能把真正的绘图事务拖失败。这直接命中了像素工具“AI 以为画了其实画在选区外/链接帧被连带改了”的高频错觉。
   - `apply_operations`（`src/aseprite_mcp/tools/batch.py:39-70`）：先纯 Python 校验 op 列表（拒未知字段、指出出错 op 下标），`dry_run=True` 只返回校验计划不落盘，正式执行原子事务。另有 `scripts/release_gate.py`：真机测试若被跳过（skip）算发布门禁失败，不是绿灯。
   - 短板/不照搬处：它的 `_drain_tail`（一次脚本进程跑到 EOF 再截尾部输出）适合每次新起 `aseprite -b` 短进程的模型；我们是常驻 worker + 多任务队列，照搬 EOF 排空等于放弃 worker 复用。它的 nonce 按进程启动生成一次；我们在常驻 worker 内按任务生成 128 位随机 nonce，安全性更强（见 §6.5）。

2. **asugan/aseprite-mcp-rust**
   - 用 `build.rs` 把 `.lua` 静态文件 `include_str!` 进编译期，槽位标记 `@@...@@` 替换；`esc` 用 `\\000` 转 NUL。这为我们 B50 把 `luaEscape` 从 `\0` 改成 `\000` 提供了跨语言独立旁证。
   - 不照搬处：Rust 强类型编译期模板槽位很舒服，但它不做我们这种 80+ 工具 + 域动态揭示的 TS 动态 schema 体系，硬套 `@@` 字符串替换反而会弱化 TS 模板函数的类型推导。

3. **mattt/aseprite-mcp（极简主义与诚实边界）**
   - 只有 `execute_lua` 和 `inspect_export` 两个工具，把专业工作流交给仓库内 `.agents/skills/aseprite-lua` 技能文档，并用 `skill_test.go` 校验 skill frontmatter 与相对链接有效。
   - `internal/aseprite/runner.go:74-132` 的 `boundedBuffer`：超过 `limit` 后**继续接收并丢弃写入的字节**，只置 `truncated = true`，而不是像 Node `execFile` 超 `maxBuffer` 那样杀子进程或让管道写端阻塞。
   - `README.md:107-108` 原话：“The workspace check confines the paths that the tools accept and inspect to one directory. It does not sandbox the Lua interpreter.”——直说 workspace 只是路径参数过滤，不沙箱 Lua 解释器。这种诚实态度值得所有 MCP 作者学习。
   - 对照我们：我们的 `batch.ts:119` 用 `execFile(..., { timeout, maxBuffer: 64*1024*1024 })`。有超时和 64MB 上限（比 Vollkorn 缺超时/maxBuffer 好），但非 worker 的 `execProcess` 一旦脚本输出海量 print 超过 64MB，`execFile` 会杀子进程并抛错；worker 模式因为 `onData` 只保留 marker 行（其余丢弃），内存反而更安全。

4. **Jofdiazdi/aseprite-mcp（白名单操作与乐观并发）**
   - live 与 batch 共用 `dispatcher.lua`（`package.go:23` 三件套打包），只接受 `{op, args, id}` 的白名单操作分发，**不接收任意 Lua 字符串**。对 open source 分发场景，`allowLua=false` 的极端形态就是“完全没有 `run_lua` 工具，只暴露 op 白名单”。
   - `revision` 乐观并发控制：`service.go:43`（注释说明 Lua dispatcher 在排队后还会于 UI 线程复核 revision）、`service.go:202-203`（revision 不匹配返回 `Failure{Code:"stale_revision", Message:"get_document and use its current revision"}`），`save_test.go:55` 测了“快照期间文档被改动 → 拒存”。对 AI 和人同时在同一个编辑器里画画的场景，这比单纯 `app.transaction` 更能防止 AI 拿旧上下文覆盖人的新改动。
   - 细节保护：`UnlinkCel` 断开链接前快照并恢复 `app.range`；`writable(l)` 检查组内父链可写；单次读像素上限 262,144。

5. **Vollkorn-Games/aseprite-mcp**
   - 亮点：`src/aseprite-executor.ts:13,36-38` 用 `aseprite -b --script-param operation=<op> --script-param params='<json>' --script <path>` 传参，**零 Lua 字符串插值**（参数经 JSON 在 Lua 里 `json.decode`）；`MCP_READ_ONLY`（`src/index.ts:41`）只读模式；无状态 Streamable HTTP 避免长连接状态漂移。
   - 实测源码反例（引以为戒）：`aseprite-executor.ts:70` 用 `trimmed.startsWith("{")` 判断 stdout 哪行是错误 JSON——如果用户脚本 print 一行普通 JSON 对象文本或错误前缀带其他字符就漏检/误判。这正是我们 B49 收紧 `parseResult` 行首匹配、B52 改每任务随机 marker 的原因。
   - 为什么我们不改用它家的 `--script-param`：Windows 进程 argv 上限约 32,767 字符，大的 `pixel_map`/多帧脚本参数超限时 `--script-param` 直接失败；我们当前走“临时 `.lua` 文件（process）/ stdin JSON（worker）”天然没有 argv 长度限制，配合 B50 `\000` 修复与 B52 per-job marker 已消除对应风险。`--script-param` 适合**小而固定**的批处理参数，不适合大像素矩阵。

6. **letsagents/aseprite-mcp**
   - 分层职责（server → tools → bridge/executor）干净，但测试全部 mock 后端，没有真实 `aseprite` 进程跑通路径。对照本仓库血泪教训（U9 纪律、B47 弱表键被真机当场证伪、B50 八进制/字节转义）——**mock 测试通过不能证明 Aseprite 行为正确**，这也是我们坚持把新增测试同时覆盖到 `test/e2e/` 真机 Aseprite 的原因。

### 2.3 通用 MCP 官方动向与 Cloudflare Code Mode

- **官方 `mcp-servers` filesystem**（`src/filesystem/index.ts:128-133, 190-198`）：新增 `--read-only`（只暴露只读工具）、`--confine-roots`（限制客户端 Roots 协议下发的目录范围），注释（`:3`）专门说明 CLI 选项解析的演进。注意官方 MCP 最新正式规范已推进到 **`2026-07-28`**（SEP-2567：工具列表不得按连接变化、移除 `Mcp-Session-Id` 与 `initialize` 握手、废弃 Roots/Sampling/Logging 等），而本仓库当前安装的 `@modelcontextprotocol/sdk` 1.x 的 `LATEST_PROTOCOL_VERSION` 仍为 `2025-11-25`。
  - 对我们的落点：当前默认动态揭示域 + `listChanged` 在 `2025-11-25` 下合规；设 `ASEPRITE_MCP_TOOLS_LOCK=1` 即可满足 `2026-07-28` 的“列表不随连接/调用变化”。`domains.ts` 顶部注释已写明这层关系。
- **Cloudflare `packages/codemode`**：
  - 思路：不把几百上千个工具 schema 塞进 `tools/list`（Cloudflare 官方举过 2500+ 端点占 >117 万 token 的例子），只暴露 `search` 与 `execute` 两个工具，让模型写一段 JS 代码在 `DynamicWorkerExecutor`（`src/executor.ts:259-333`）的独立 Worker isolate 里调用工具，结果只回传最终需要的部分。执行封装在 `run-code.ts:21-38`，支持把日志一起返回。
  - 它的安全边界比 `vm2` 认真得多：跑在独立 Worker isolate 里，`DynamicWorkerExecutorOptions`（`:271`）默认 `fetch() and connect() throw — sandbox is fully isolated`（默认禁外网，显式注入 binding 才放开）。这再次印证 §6.4 的结论：可靠隔离靠**独立执行环境 + 默认无网络**，不是 `node:vm` 上下文包装。
  - 对我们是否适用：**不照搬“让模型写任意 JS 当工具编排层”作为主模式。** Aseprite 场景总共 26 个 core 工具（`tools/list` 全量 schema 远低于上下文压力），我们已经有“默认 core 26 个 + 隐藏 11 个域按名直调自动揭示”的方案，token 开销已经很省。但如果未来做“跨多个 MCP（Aseprite + Godot + 文件系统 + 腾讯文档）上百工具编排”，Code Mode 的 `search` + 受限代码执行思路值得另做一层编排器，而不是塞进 Aseprite MCP 本体。

### 2.4 对我们架构/功能/实现的启示汇总表

| 机制 | 来源 | 本轮动作 / 建议级别 | 理由与落点 |
|---|---|---|---|
| 每任务随机 128 位 marker/done 哨兵，完成信号不可由脚本伪造 | Malloy nonce | **已落地（B52，且加强）** | `batch.ts` + `snippets.ts` + `result.ts`；`done` 不进 guest chunk 环境，只有 `pcall` 返回后才输出 |
| 工具参数 `.strict()` 拒绝未知键 + 相近参数名纠错提示 | Malloy `apply_operations` | **已落地（B51）** | `server.ts` 缓存 `z.object(...).strict()` + Levenshtein 提示 + `accepted parameters` 列表 |
| 路径/字符串 `\000` 三位定长转义 | Malloy/asugan 旁证 | **已落地（B50）** | `security.ts` `luaEscape` |
| 像素写入自报告（`pixels_written`/`clipped`/`outside_selection`/`linked_frames_also_changed`），测量包 `pcall` | Malloy | **P1 建议采纳** | 对 `pixel_map`/`draw_pixels` 等绘图工具在 `PRELUDE`/事务尾部用 `pcall` 包裹测量，返回真实写入数与选区外像素数，减少 AI 幻觉；测量失败不影响主结果 |
| `dry_run`（只校验计划不改画布） | Malloy `apply_operations` | **P1 建议局部采纳** | 优先给 `fx`/`transform`/`palette` 等批量破坏性工具加 `dry_run`，返回将改动的层/帧/像素预算；不必给所有简单工具硬加 |
| `revision` 乐观并发 / 陈旧基线拒写 | Jofdiazdi | **P1 调研，先限写场景** | live 模式已有 `expect`（active sprite/frame）守卫，但对“同一 sprite 内用户手动改了像素”尚未感知 revision；可对批量替换类工具加可选 `expectedRevision`（读像素时返回 revision 哈希） |
| `boundedBuffer` 超限继续排空并标 `truncated` | mattt | **P1 小改** | 把 `execProcess` 的 `execFile` 换成 `spawn` + 自写有界收集器（到 64MB 后丢弃多余块但继续读管道），避免海量 print 把子进程杀掉后丢失最后已打印的结果行 |
| `release_gate`：真机测试被跳过视为发布失败 | Malloy | **P1 建议加 CI 脚本** | 本仓库已要求跑 `npm run test:all` 必须设 `ASEPRITE_PATH`/`ASEPRITE_GUI_PATH`；可在 e2e 加 `ASEPRITE_E2E_REQUIRED=1` 时遇到找不到 exe 直接 `throw` 而不是 skip |
| `MCP_READ_ONLY` / 只读工具面 | Vollkorn / 官方 filesystem | **已有等价（域锁 + `allowLua=false`），可补只读 env 开关** | 目前靠 `ASEPRITE_MCP_TOOLS_LOCK=1` + `run_lua` 不在 core 控制；若要一键只读，可在 `initialDomains()` 过滤掉纯写域，但涉及画布里 `draw` 与 `export` 的语义区分，非本轮必改 |
| 纯 mock 测试声称支持某 Aseprite 版本 | letsagents 反例 | **明确拒绝** | 任何 Lua 生成模板/协议改动必须跑 `npm run test:all`（vitest 全量含 `test/e2e`） |
| `--script-param` 传任意大 JSON 脚本参数 | Vollkorn | **不采纳为主通道** | Windows argv 32,767 字符硬上限；现有 stdin JSON / 临时文件更稳 |
| Code Mode（`search`+`execute` 让模型写代码编排） | Cloudflare | **本体不采纳，留作跨 MCP 编排参考** | 26 个 core 工具不需要代码模式压缩；且 Aseprite 里让模型写任意代码不能默认放开 `run_lua` |

---

## §3 Bun 编译产物解剖：纯原生静态文件吗？

### 3.1 三种构建模式的本质区别

| 维度 | `bun src/index.ts`（直接跑） | `bun build --compile --bytecode` | `bun build --compile`（普通单文件） | `bun compile`（= `bun build --compile --aot`，Bun 1.5 实验性） |
|---|---|---|---|---|
| 业务代码形态 | TS 转 JS → 字节码 | 字节码嵌入 exe | JS bundle 嵌入 exe | SSA IR → **机器码**嵌入 exe |
| 是否内嵌 JSC 运行时 | 是（bun.exe 本体） | 是 | 是 | **是**（仍含 JSC 解释器、GC、内存管理） |
| 运行时是否有字节码解释器 | 有 | **有** | 有（也可编译） | **有**（动态代码回退用） |
| 运行时是否有 JIT | **有** | **有**（本机实测证实） | **有** | **无** |
| 构建期做什么 | 运行时即时编译 | 构建期把函数编译成字节码，省去冷启动 parse | 打包压缩 | 先做 TS 类型检查（错则不产出二进制），再做类型推断/对象可达性分析/函数证明并生成机器码 |
| 跨平台交叉编译（`--target`） | 不适用 | 支持 | 支持 | **不支持（仅本机平台）** |
| 宏（macro） | 支持 | 支持 | 支持 | **不支持** |
| `.env` / `bunfig.toml` | 自动加载 | 自动加载 | 自动加载 | **AOT 下默认不自动加载** |
| 运行时从磁盘加载外部代码 | 随意 | 受打包资源约束 | 受打包资源约束 | 需加 `--aot-allow-code-from-disk` 才允许 `import()`/`require()`/`new Worker()` 读磁盘外部代码 |
| 内置原型（`Object.prototype` 等） | 可改 | 可改 | 可改 | **默认只读**，修改抛 `TypeError`（防原型污染，但对 monkey-patch 库不友好） |
| 单进程默认堆上限 | 常规 JSC 默认 | 常规 | 常规 | **默认单线程 32GB 上限**（`--aot-huge-heap` 解除） |
| 调试 | 完整支持 | 完整支持 | 支持 | 不支持常规断点（可用 `--compile-inspector` 或源码级定位） |
| 源码保护 | 无 | **无**（字节码可用工具反编译/还原结构，官方明示不用于混淆） | 仅 minify 级别 | `--no-compile-function-source` 让 `fn.toString()` 返回 `[native code]`；`--obfuscate` 剥离函数名/源码位置到外挂 `.map`（仍非加密） |

关键认知纠偏：
1. **字节码（bytecode）不等于机器码，更不等于静态链接。** 字节码是喂给解释器的中间指令，性能曲线由运行时解释器 + JIT 决定。这就是为什么 `--bytecode` 跑热循环和 `bun run` 一样快（一样靠 JIT 兜底）。
2. **Bun 的 AOT 不是 GraalVM 传统意义上的“封闭世界无解释器 AOT”。** Bun 官方 `CompileBuildOptions.aot` 说明里明确写了运行期字符串代码（如 `eval()` 或 `new Function()` 传入字符串）“runs in the interpreter”。所以它保留了 JSC 解释器作为动态语义兜底，换来的是秒级构建（本机 2.4s）与无 JIT。代价是二进制里依然有解释器与 GC 的内存面，也依然受“原型只读、ShadowRealm 不支持、`?raw`/`?url` import 语法不支持（需改 `with { type: "text" }` / `"file"`）”等兼容性约束（官方 Compatibility 页）。
3. 外挂共享运行时：若要多发几个 AOT 二进制，官方支持 `--no-compile-runtime` 编出业务部分，运行时用 `bun --aot-program-file <file>` 共享同一个 Bun 运行时副本，避免每个小工具都背一个 70MB 运行时。

### 3.2 本机核心计算基准矩阵（25 轮内部循环）

基准内容（`try/research-lab/bench.ts`，仓库外实验脚本）：每轮执行 OKLCH 颜色空间 2 万次浮点运算、`gridToPixelMap`/`composePixelMap` 像素映射、128×128 `renderView` PNG 编码（zlib+CRC32）、`packBta`/`parseBta` BTA2 二进制往返、`luaEscape` 字符串转义，混合模拟 unified MCP 的核心纯计算负载。每个 exe 内跑 25 轮取 median。所有 Bun 变体 checksum 全部为 **`724826077`**（逐位一致）。

| 构建变体 | 体积（MiB） | 稳态 median (ms) | 相对 JSC JIT | median maxRSS (KiB) | 结论 |
|---|---:|---:|---:|---:|---|
| `bun run`（TS 直接 JIT） | — | 705.40 | 1.00x | 66,980 | 基线 |
| `--compile --bytecode` | 156.57 | 704.34 | 1.00x（快 0.15%，即无差） | 53,960 | **直接证明 bytecode 模式运行时仍开 JIT** |
| `--compile --minify` | 155.03 | 704.36 | 1.00x | 66,500 | 压缩 bundle 不影响热态峰值 |
| **`bun compile`（AOT）** | **73.93** | **412.37**（min 403.61） | **0.585x（快 1.71x）** | **33,768** | **纯计算快 1.71x，峰值内存减半，体积缩 52.8%** |
| AOT + `--aot-harden=proof-checks,bounds-checks` + `--no-compile-function-source` | 74.45 | 756.03 | 0.93x（比 JIT 还慢 1.07x） | 35,580 | harden 比自家 AOT 慢 **1.83x**，checksum 仍一致 `724826077` |
| `--bytecode-order`（先跑真实 `--bench 25` 采 ~70KB `.order` 画像再重编字节码） | 156.57 | 712.90 | 0.99x | 57,524 | 小模块图上字节码排放顺序无热态收益 |

补充 Node/V8 对照（同一 TS 核心用 `bun build --target=node` 打成 bundle 后在 Node v22.23.4 上执行）：

| 变体 | 稳态 median (ms) | checksum | 说明 |
|---|---:|---|---|
| Node v22 正常 JIT（Turbofan+Maglev） | 1,985.48 | `724840948` | **比 Bun 慢 2.81x**（JSC 在浮点/向量化上本轮负载明显强于 Node 默认配置） |
| Node `--jitless` | 6,664.28 | `724840948` | 无 JIT 比 V8 JIT 慢 **3.36x**，checksum 与 V8 JIT 一致 |
| Node `--no-turbofan` | 7,874.19 | `724840948` | 关掉顶层优化层，掉到 Sparkplug/Maglev 基线 |
| Node `--no-turbofan --no-maglev` | 7,863.42 | `724840948` | 只剩 Sparkplug 基线编译 |

**极其重要的工程发现——跨引擎浮点非位级一致：**
Node/V8 的所有变体之间 checksum 完全一致（`724840948`），但与 Bun/JSC 的 checksum（`724826077`）**不同**！根因是 `Math.cbrt` / `Math.sin` / `Math.cos` / `**` 等超越函数在不同引擎实现（fdlibm vs 系统/自有数学库）的末位舍入不保证跨引擎位级相同。本项目 `rgbToOklch`/`oklchToRgb` 大量使用 `Math.cbrt`。
- 直接影响：**凡是对 `renderView`/颜色计算结果做 golden hash 或跨运行时差分断言，不能跨 Bun 与 Node 直接比浮点派生哈希**（或者必须先量化成整数色值/像素再比，且注意 gamut 边界 ±1 LSB）；同引擎内部的 JIT/AOT/`--jitless` 之间则是位级稳定的，适合做差分不变量。

### 3.3 冷启动与 `--compile-jit-policy`：非交错 A/B 测出的“假翻倍”

单独非交错测试曾测得 `--compile-jit-policy=8`（延迟启动期 JIT 分层阈值）的 `--ping` median 67.1ms，对比 bytecode 141.4ms，看似“冷启动快一倍”。但 **25 轮随机顺序交错 A/B** 复测后（消除 Windows Defender 实时扫描缓存与时段漂移）：

| 程序 | min (ms) | median (ms) | p75 (ms) |
|---|---:|---:|---:|
| `bun-jit-policy8` | 62.7 | 108.2 | 116.8 |
| `bun-bytecode` | 66.5 | 110.8 | 131.7 |
| `bun-compile-minify` | 68.4 | 110.4 | 124.3 |
| `bun-aot` | 61.7 | 104.8 | 114.5 |
| `bun-aot-harden` | 59.7 | 107.8 | 119.7 |

真实服务器 `--help`（25 轮交错）：

| 二进制 | min (ms) | median (ms) |
|---|---:|---:|
| `mcp-server-aot --help` | 71.3 | **123.9** |
| `mcp-server-bytecode --help` | 90.8 | **135.7** |
| 现役生产 `aseprite-mcp.exe --help`（重编前） | 91.7 | **143.4** |

结论：`--compile-jit-policy=8` 的“快一倍”主要是测量噪声（交错后 108.2 vs 110.8ms，仅 2.4% 且在抖动范围内）。AOT 对冷启动也只有 ~10% 中位数收益。**MCP 是长驻 stdio 进程，且批处理任务复用常驻 worker，冷启动只发生一次，所以 AOT 对 MCP 的核心吸引力是“二进制体积减半 + 峰值内存减半 + 无 JIT 攻击面”，不是吞吐翻倍。** 另外 `.order` 字节码排序官方给的大 CLI 案例收益主要在冷启动与启动内存（官方案例冷启动 1.0s→0.53s、启动内存降 40MB），我们的小入口模块图吃不到明显收益。

### 3.4 真实 MCP 服务器 AOT 构建与运行实测

构建入口 `src/index.ts`（294 个打包模块），设 `ASEPRITE_PATH` 后运行：

| 指标 | AOT（`bun compile`） | bytecode（现役 `--compile --bytecode`） |
|---|---:|---:|
| 构建耗时 | 2.438s | 2.106s |
| 产物精确字节 | **88,701,952 B（84.59 MiB）** | **168,115,712 B（160.33 MiB）** |
| MCP stdio `initialize` + `tools/list` | 正常，返回 **26** 个 core 工具，前 5 顺序 `create_sprite, get_sprite_info, resize_canvas, draw_pixels, pixel_map` 完全一致 | 同样 26 个，顺序一致 |
| 真机工具 `create_sprite`（`file` 参数） | 155ms，`ok:true` 真建出 `.aseprite` | 156ms，`ok:true` |
| 真机工具 `pixel_map` | `{"drawn":12,"ok":true}` | `{"drawn":12,"ok":true}` |
| 修复 B51 前对 `{file, bogus_param_xyz:123}` | `bogusParamAccepted: true`（两版都静默接受！） | `bogusParamAccepted: true` |

进一步做瘦身与防逆向实验：
- AOT + `--trim --no-compile-function-source --obfuscate`：产物 **78,071,296 B（74.45 MiB）**，比默认 AOT 再小 11.96%，比现役 bytecode 小 **53.56%**；同时生成外挂 `mcp-aot-trim-obf.exe.map`（5,350,259 B = 5.10 MiB）和 95 B 的 `.map.js`。
- `--obfuscate` 把符号名/源码位置映射放进外挂 `.map`，**发布时绝不能把 `.map` 一起发给不可信用户**；但即便加 `--obfuscate`，exe 里仍留有协议字面量/错误字符串等数据（例如扫描字符串可见 BTA 相关数据仍在；不加 `--obfuscate` 时 `renderRowChunk` 等函数名也在二进制字符串里）。**“编译成机器码” ≠ “源码不可读”。**

#### 为什么 `--trim` 没能裁掉它看似该裁的运行时代码？

原本预期：在入口先执行 `z.config({ jitless: true })`，让 zod 的 `allowsEval` 探针直接返回 false，配合 `--trim` 裁掉未用到的 CLI/eval 设施。
实测反驳了这个直觉：
1. 带 `z.config({jitless:true})` 再 `--trim` 的产物是 **80,041,472 B（76.33 MiB）**——仍然保留相关运行时，并未因探针返回 false 而裁掉。
2. 看 zod 4.6.7 源码 `node_modules/zod/v4/core/util.js:218-233`：
   ```js
   export const allowsEval = /* @__PURE__*/ cached(() => {
     if (globalConfig.jitless) { return false; }
     if (typeof navigator !== "undefined" && navigator?.userAgent?.includes("Cloudflare")) { return false; }
     try {
       const F = Function;
       new F("");        // <- 第 229 行，触发 --trim 保守保留的关键
       return true;
     } catch (_) { return false; }
   });
   ```
   `--trim` 的保守性来源是**源码词法扫描**——构建日志明确写着保留原因是 `the program calls eval() or new Function()`，位置指向 `zod/v4/core/util.js:229:13`（`new F("")` 中变量 `F` 赋自 `Function`，构建期静态分析标记为代码生成调用）。**只要打包源码里出现 `eval`/`new Function` 字样（哪怕被 `if (false)` 包着），`--trim` 就保守保留整个动态代码运行时。** 这是静态安全保守原则的正常行为，不应把它误当成“运行时没执行就会裁”。
3. 附带好结论：`zod` 在 `--disallow-code-generation-from-strings` 与 `=strict` 模式下均实测正常（`z.object({x:z.number(), s:z.string().min(1).default("hi")})` 输出 `ZOD_OK {"x":5,"s":"hi"}`），说明 zod 4.6.7 的动态校验器在禁 codegen 下有非 `Function` 回退路径。

#### AOT 的 `--explain` 报告告诉了我们什么？

`bun check --aot --explain`（只分析不产出二进制）或 `bun compile --explain=json` 输出（实测存于 `try/research-lab/aot-explain.log`）：
- 汇总：`accesses.byName: 54`、`calls.unknown: 61`、`causes: 54`（共 54 处导致不能生成最快静态代码的因果点）。
- 排名最靠前的慢路径（`rank 1`）在 `src/core/bta.ts:213`：`sections.set(id, buf.subarray(off, off + size))` —— Bun 编译器不知道 `Buffer.prototype.subarray()` 返回什么具体类型（`unknown-object`），连带后面 19 处循环内读操作只能插动态类型守卫。
- 其余典型项：`bta.ts` 的 `Buffer.alloc` / `writeUInt32LE` 方法接收者类型不明、`pixelmap.ts:104` 动态属性名 `palette[k]`、`pixelmap.ts:101` Map 迭代元素类型丢失、`raster.ts:73` 数组元素存在性检查。
- 构建警告（非错误）：
  - `src/cli-setup.ts:136` 与 `:244` 模板字符串拼正则 `new RegExp(\`...${k}...\`)` 触发 `TS100058: the pattern of this regular expression isn't a constant`（运行期用解释器编译该正则）。
  - note：`3 regular expressions in ajv ... 1 in ajv-formats ... 9 in zod are compiled at run time`（ajv 和 zod 内部拼接正则，在 AOT 下由解释器处理）。

对 AOT 实用性的最终判断：
- 我们的 AOT 基准即便有 54 处未完全证明的地方，纯计算仍快 1.71x、RSS 减半；真机工具链全通。
- 如果未来想认真推 AOT 版 `aseprite-mcp.exe`：优先把 `bta.ts` 等内部热路径里的 Node `Buffer` 读写换成纯 `Uint8Array` + `DataView`（带显式类型），可大幅减少 `unknown-object` 与动态 callee 守卫——但注意 `Buffer` 是 `Uint8Array` 子类，`inflateSync`/`writeUInt32LE` 接口换 `DataView` 后务必保持返回类型和字节序一致并重跑 `bta.test.ts` golden sha256。
- **当前主力发布仍建议 `--compile --bytecode`（或评估 `--compile --bytecode --no-compile-function-source` 是否破坏 zod 后保持现状），AOT 作为 `compile:aot` 实验性 npm script 存在即可，不进默认安装链路。** 原因：AOT 仍在实验期，不支持交叉编译/宏，原型只读与动态正则回退属于新的行为边界，不能拿 26 个工具跑通就证明 82 个全量工具在复杂图层/文本/脚本场景零回归。若决定上 AOT，前提是跑一遍全量 `test:all` 指向 AOT 二进制本身（现在 e2e 跑的是仓库源码/CLI）。

### 3.5 安全视角：AOT 买到的是什么？

- **减少 JIT 攻击面（真实收益）**：正常 JSC JIT 会在运行期生成可执行机器码页（现代 W^X/JIT-write-protect 机制虽有缓解，但 JIT 编译器本身仍是复杂的攻击面，JIT spray 类攻击靠可控立即数嵌入机器码）。AOT 产物无 JIT，业务代码的机器码在构建期固定，运行时只剩解释器（C++ 固定代码），堆/栈布局随机化（ASLR）配合静态代码更符合经典原生程序的防护模型。
- **消除部分反编译便利性（有限收益）**：`--no-compile-function-source` 使 `fn.toString()` 返回 `[native code]`，不再从内存中直接拿出源码文本；`--obfuscate` 去掉内嵌函数名。但字符串常量、协议 JSON 结构、Lua 模板字符串仍在二进制里，懂逆向的人照样能读。**防君子不防专业逆向。**
- **不是沙箱**：AOT 二进制照样能调用 Node `fs`、网络、`child_process` 与 Aseprite API。进程权限边界没有任何收敛。
- **harden 的代价**：`proof-checks` 官方自标在紧类型循环慢约 5x、`bounds-checks` 慢约 1.7x；我们混合基准加了 harden 慢 1.83x。且 harden 失败时打印 `internal AOT error` 后直接 `abort()`（进程级终止，JS `try/catch` 接不住）。对本项目而言，harden 更适合抓 bug 的专项测试构建，不适合作为默认生产配置。

---

## §4 V8 的动态优化能导出成静态二进制或更安全的静态源码吗？

### 4.1 先看 V8 在动态运行时到底做了什么（本机原始证据）

运行 `try/research-lab/v8/deopt-demo.js`（先让函数在稳定 shape/小整数上热循环触发优化，再注入大整数溢出与不同 shape 对象）配合 `node --trace-opt --trace-deopt`：

抓到的真实输出节选（完整 JSON 在 `try/research-lab/v8-results.json`）：
```
[completed optimizing 0x03beefdc3889 <JSFunction sumPoint ...> (target TURBOFAN)]
[completed optimizing 0x0160c761b471 <JSFunction ...> (target TURBOFAN) OSR]
[bailout (kind: deopt-eager, reason: overflow): begin. deoptimizing ... <Code TURBOFAN>, ... bytecode offset 44, deopt exit 8, FP to SP delta 128, ...]
[completed optimizing ... (target TURBOFAN) OSR]
[bailout (kind: deopt-eager, reason: Insufficient type feedback for generic named access): begin. ... deopt exit 7 ...]
[bailout (kind: deopt-eager, reason: wrong map): begin. deoptimizing ... <JSFunction sumPoint> ...]
[marking dependent code 0x... <Code TURBOFAN> ... for deoptimization, reason: code dependencies]
```
用 `--jitless --trace-opt` 重跑同一程序：优化事件 **0 次**，程序最终数值输出（`before-deopt s=...`、`after-deopt s=...`）**完全一致**，但纯计算慢了 3.36x（§3.2）。

这组日志把 V8 的本质暴露得很清楚：
1. TurboFan 优化是在**赌类型**：赌 `sumPoint` 的点坐标 `x` 是 int32 小整数（无 `overflow`），赌对象 `map`（隐藏类）一直是同一个（无 `wrong map`），赌调用的属性读取有已知反馈（`Insufficient type feedback`）。
2. 一旦赌注错了，必须立刻 **deopt（反优化）** 回解释器字节码，并精确重建解释器栈帧（日志里的 `bytecode offset`、`deopt exit`、`FP to SP delta` 就是在恢复被优化器省掉/合并掉的局部变量与寄存器状态）。
3. 最狠的是最后一条 `marking dependent code ... reason: code dependencies`：**一个函数的类型假设失效，会把内联了它或依赖同一 map 假设的其他函数的已优化机器码一并标记作废（连锁作废）**。

### 4.2 为什么 V8 JIT 机器码不能像 Java 字节码那样“导出为可分发静态程序”？

把上面的事实叠起来，答案在工程上是硬否决：

1. **代码里嵌着只有本进程堆才有效的指针**：被内联的常量字符串、函数对象、map 地址都是当前进程 GC 堆地址（`0x03beef...`），换进程就失效；代码对象本身在代码空间内还要重定位与嵌入 IC（内联缓存）跳转槽。
2. **代码必须与运行时 deopt 栈帧协议配套**：JIT 代码里有 `deopt exit 8` 这样的边，跳去特定的解释器回退入口，假设了当前 Ignition 字节码偏移、解释器帧布局。单独把机器码摘出来，没有任何东西能在假设破裂时接住它并继续正确执行。
3. **V8 的 `node:vm` 编译缓存/SEA code cache 缓存的是编译结果，不是热优化机器码**：
   - `useCodeCache` 缓存的是 V8 **code cache**（字节码与未优化代码骨架），不含 TurboFan 按反馈特化的热循环机器码。

所以：“让 V8 跑热了，把优化后的代码存下来下次直接用”这条路，V8 官方架构就没设计为可跨进程持久化热机器码。

### 4.3 启动快照（Snapshot）、Compile Cache、SEA 三项本机实测

这三项常被混淆为“Node 的 AOT/静态编译”，实测把三者的真实收益钉死：

#### A. V8 启动快照（`v8.startupSnapshot`）
- 用 `v8.startupSnapshot.setDeserializeMainFunction(...)` 在构建快照进程里预计算一个 65,536 元素的查找表（LUT）留在堆里，`node --build-snapshot --snapshot-blob=snap.blob` 生成 **5,998,208 B（约 5.72 MiB）** 的 blob。
- 用该 blob 启动新进程：堆里的 LUT 完整恢复（`lut12345` 值精确等于预期的 `111134`），说明**“堆里的数据”确实被快照保存了**。
- 但是给快照回放进程加 `--trace-opt`，**回放阶段依然出现了 2 次新的 JIT optimizing 事件**！铁证：**快照存的是堆对象图（常量表、闭包对象、配置数据），不存 TurboFan 已优化机器码，热代码进新进程后依然要重新 JIT。**
- 裸进程冷启动墙钟对比（含进程创建开销）：无快照 median 165.51ms vs 快照 162.19ms——进程启动开销占主导，只预建 64K LUT 时墙钟几乎看不出差。对本项目有意义的用法是：如果以后有超大型预计算静态表（例如巨型色彩 LUT 或瓦片邻域规则表），快照能省掉每次启动的表构建时间，但对 26 个工具的 schema 初始化而言收益极小。

#### B. `module.enableCompileCache` / `NODE_COMPILE_CACHE`

踩坑修正后的真实数据（此前曾用非法参数 `--compile-cache=off` 测出 102ms 的“假快”——进程启动即报错退出，耗时自然短！所有有效测试必须加 `r.status === 0 && stdout.includes(预期标记)` 硬断言，对照组应传 `NODE_COMPILE_CACHE: ""`）：

| 负载 | 禁用缓存 median (ms) | 热缓存 median (ms) | 缓存目录文件数 | 结论 |
|---|---:|---:|---:|---|
| 单个 660KB 大脚本 | 202.98 | **181.65**（省约 10.5%） | 1 | 大文件 parse/compile 省了一笔 |
| 200 个小 CJS 模块 | **478.89** | 551.80（反而慢 15.2%） | 1 | 缓存查找/序列化与 Windows 杀软扫描开销抵消了收益 |

Compile cache 只省语法解析与字节码生成，不省进程启动、模块执行和 JIT。

#### C. Node 22 SEA（Single Executable Applications）

本机 Node v22.23.4 实测经典 SEA 流程（注：Node ≥25.5 才内置 `node --build-sea` 一键命令，本机需手写 JSON 配置 + `node --experimental-sea-config` + 第三方 `postject` 注入）：
- 坑 1：主脚本用 `.mjs`（含 `import`）直接生成 SEA blob 报 `SyntaxError: Cannot use import statement outside a module` 和 `Cannot generate V8 code cache`——Node 22 SEA 主入口要求 CJS（或先用 esbuild/bun 打包成单文件 CJS）。改 `.cjs` 后 `genStatus:0` 成功。
- 坑 2：`postject` 注入成功后明确输出警告：
  `warning: The signature seems corrupted!`
  **原因与影响**：官方 `node.exe` 带 Microsoft Authenticode 数字签名，`postject` 往 PE 资源段里塞 blob 改写了已签名内容，导致原签名失效。如果拿它内部分发运行一般没事（SmartScreen 可能多拦一下未识别发布者），但如果对外发布，等于破坏了 Node 官方二进制签名链，需要用自己的代码签名证书重签 `node.exe`。
- 产物实测：SEA exe 大小 **83.12 MiB** 级别（`exeSizeMB: 83.12`），运行输出 `{"sea":true,"node":"v22.23.4",...}` 正常。
- 冷启动对比（同一台机器）：SEA exe 冷启动 median **204.25ms** vs 直接 `node sea-main.cjs` **203.95ms**——**SEA 启动一点都不比直接跑脚本快**。它的唯一卖点是“单文件分发、用户不用装 Node”，跟 Bun `--compile --bytecode`（156 MiB）相比体积差不多是 `node.exe` 本体大小，既没有原生 AOT 加速，也没有缩小运行时。

#### D. Node `--permission` 权限模型在 Windows 下的真实边界

权限模型是提升稳定性的安全设施，不是编译优化，顺带在本机测了它的可用粒度：

| 命令行授权（均加 `--permission`） | 结果 |
|---|---|
| `--allow-fs-read=D:\`（根盘） | **启动成功**；脚本内读授权内文件 `OK`、读未授权外部文件 `ERR_ACCESS_DENIED`、写未授权文件 `ERR_ACCESS_DENIED`、未授权 `spawn` `ERR_ACCESS_DENIED` |
| `--allow-fs-read=D:\LocalSend\`（子目录） | **进程启动即退出（status 1）**，报 `ERR_ACCESS_DENIED` at `Object.realpathSync (node:fs:2727)` → `node:internal/modules/cjs/loader` `_findPath` |
| `--allow-fs-read=<脚本具体文件路径>` | 同上，`realpathSync` 阶段被拒退出 |
| `-e` 内联脚本只给 `--allow-fs-read`（cwd 范围） | 同样失败 |

结论：
- 在 Windows 上，CJS loader 启动时会向上逐级 `realpathSync` 解析目录，因此**必须给模块所在盘根（如 `D:\`）读权限**（或配合 `--allow-fs-read` 多路径）才能正常加载文件模块；目录级最小授权在 Node 22.23.4 Windows 下并不顺滑。
- 即便正常工作，它拦截的是 **Node 的 JS API 层**（`fs`/`child_process`）。如果进程里加载了原生 `.node` addon，addon 直接调 Win32 `CreateFile` 根本不走 Node 权限检查；同样它管不到子进程 Aseprite 自身的文件读写。所以它适合作为“防 AI 生成脚本误调 `fs.readFileSync` 乱翻用户目录”的一层防护，不能替代容器/低权限用户账户/Windows AppContainer 这种 OS 沙箱。

### 4.4 那“动态运行 → 更安全的静态源码”到底有没有可行路径？

有，但不是把 JIT 反编译回 JS（那是死路），而是下面三种被学术界和工业界验证过的范式：

1. **动态提议 + 静态证伪（Trace → Candidate → Verifier）**
   - **MonkeyType**（Meta/Instagram 开源）：Python 运行时收集函数参数与返回值的真实类型 trace，据此生成 `.pyi` 类型 stub 文件（不直接改业务源码，先生成独立静态注解），然后交给静态类型检查器 **mypy** 校验。trace 没跑到的分支会漏掉联合类型成员，但 mypy 能立刻抓出“返回值类型和函数体不一致”的错。
   - **TypeWriter: Neural Type Prediction with Search**（ESEC/FSE 2020）：神经模型根据运行时上下文/命名预测类型，再用**渐进式类型检查器（gradual type checker）**不断证伪、回溯搜索修正——模型只负责“提候选”，类型检查器负责“把关”。
   - **Daikon**（Ernst 等，IEEE TSE 2001 / ICSE 1999 起）：在程序运行时从变量取值中动态归纳“likely invariants”（疑似不变量，例如 `x >= 0`、`y = 2*x + 1`、数组长度 ≤ 某上限），用统计显著性过滤巧合，输出候选后置条件/前置条件——但这些只是**候选**，官方方法论也强调需静态验证或人工确认才能升格为可信契约。
   - **本项目的对应落地方式（已经做过且最划算）**：绝不让 trace 自动改源码，而是让运行时探针/fuzz 暴露“真实输入域”，再把验证过的约束写成 TS `strict` 类型、zod schema、数值范围断言。本轮 B51 就是典型：`CallTool` 动态跑真实客户端调用，确认 zod 默认 strip 导致错误参数静默通过 → 静态固化为 `z.object(...).strict()` 与 TS `ToolValidator` 缓存结构 + 单测契约。这比 MonkeyType 自动往仓库里写类型注解干净得多，也杜绝了 trace 覆盖不全带来的错误收窄类型。
2. **构建期部分求值（Partial Evaluation）：Meta Prepack**
   - Prepack（`facebook/prepack` → 后移入 `facebookarchive/prepack`，14.1k stars，2018-10 停止活跃开发、2022-02 归档）曾是 Meta 寄予厚望的技术：用 Babel AST 在构建期解释执行一段 JS，把初始化时的常量计算/对象图折叠成一段纯赋值的高效 JS 源码输出。
   - 为什么连 Meta 都把它归档了？因为**通用 JS 求值会触碰宿主环境（DOM、Date、随机数、getter、原型链副作用、GC 时序）**，只有纯函数且输入完全封闭的初始化逻辑才能安全部分求值，证明“某段代码无副作用且不依赖宿主状态”的成本极高。
   - 本项目该学什么：不学 Prepack 做通用 AST 解释器，而是做**离线纯数据预计算**——把确定不变的表（如 5×7 位图字体、OKLCH→sRGB 固定 LUT、调色板缓存）用离线脚本算好存成普通 `.ts` 常量模块入库，再写单测验证与运行时公式一致。结果可审查、可 diff、无运行时黑盒，收益和安全性都更高。Bun 的 `--compile --bytecode` 与 bundler 的 `define`/常量折叠已经覆盖了普通表达式级的静态折叠。
3. **静态编译期消费画像（PGO）**：见下一节，这是唯一真正能把运行时信息“烘焙”成更快静态机器码的成熟路线。

---

## §5 真正能把动态画像烘焙进静态机器码的路线：PGO（含反例）

### 5.1 业界成熟 PGO 形态

| 工具链 | 命令/参数 | 画像形式 | 烘焙进什么 |
|---|---|---|---|
| Go PGO | `go build -pgo=cpu.prof` | `runtime/pprof` CPU profile（或生产采样） | Go 编译器据此做画像引导的**内联决策与去虚拟化**、热冷块布局，生成纯静态原生机器码 |
| LLVM / Clang PGO | `-fprofile-generate`（训练）→ `-fprofile-use`（正式编译） | `.profraw` → `llvm-profdata merge` 成 `.profdata` | 基本块计数 → 分支预测权重、热冷函数/块重排、间接调用值画像（Indirect Call Promotion）与内联 |
| Oracle GraalVM `native-image --pgo`（Java 路线代表） | 企业版 `--pgo-instrument` 跑画像 → `.iprof` → `--pgo` 构建 | `.iprof`（方法调用频率、分支/类型画像） | 封闭世界静态原生镜像里的方法内联、分支布局、去虚拟化——**Java 世界最接近“运行后得到更优静态二进制”的官方路线**（社区版 CE 的 `-O2/-O3` 不含完整 profile-guided 内联收益） |

注意 GraalVM 与 Bun AOT 的关键不同：GraalVM 传统 `native-image` 会分析整个封闭世界并把可达 Java 方法全部 AOT 编译为原生机器码（现代 GraalVM 也支持受限的 profile/运行时编译选项，但标准 native image 不依赖运行时 JIT）；代价是构建时间以分钟计、封闭世界假设严格（反射/动态代理需配置）。Bun AOT 是秒级构建、保留解释器处理动态兜底——两者都叫 AOT，别混为一谈。

### 5.2 本机四组 PGO 实测（一个正面例子 + 三个不赚/反亏例子）

所有变体运行前都用变动种子参数防止编译器把循环不变量外提，校验 checksum 完全一致以证明输出语义未变：

| 实验 | 负载特征 | 无 PGO median (ms) | PGO median (ms) | 变化 | 二进制大小 | checksum |
|---|---|---:|---:|---|---|---|
| **Go PGO**（接口 `Op.Apply` 约 88% 调用 `HotOp`） | 单态热点明显 → 画像引导去虚拟化 + 内联 | 0.620 | **0.557** | **快 10.2%** | 2880KB → 2882KB（+2KB） | 均 `adb55656829af739` |
| **Clang 小型 switch 字符分类** | 分支少、热代码本就完全装进 L1 I-cache | 34.475 | 34.800 | 持平（+0.9% 噪声） | 均 151KB | 两组双 checksum 均相同 |
| **Clang 64 槽间接函数指针表**（54 槽指向 `h0`，其余分散） | 高度偏向单一目标的间接调用 | 153.58 | 168.995 | **变慢 10.0%** | 均 150KB | 均 `876644f71488833d` |
| **Clang 4096 叶大分支树（Zipf 偏斜）** | 巨型嵌套分支体、代码体量超 L1 I-cache（`tree_pgo.c` 605KB 源码） | 1625.92 | 2220.52 | **变慢 36.6%** | 277KB → 276KB | 均 `174d517d9b9b61d` |

（其中间接调用组加 `__declspec(noinline)` 时也测过：base 152.607ms vs PGO 174.055ms，去掉 `noinline` 后依然慢 10%。用 `-Rpass=inline` 检查：PGO 把 `init_table`/`run_dispatch` 内联进了 `main`，但没有内联热目标 `h0`；`llvm-profdata show --counts` 确认函数/块计数已真实采集，总数 720,002,016。）

为什么看似画像这么准（84% 的间接调用都指向 `h0`），PGO 反而更慢？
1. **现代 CPU 硬件分支预测器（BTB/TAGE）本身就已经把“84% 指向同一目标”的间接分支预测得很准**，硬件级预测不需要编译器插软件守卫。
2. 编译器基于画像做的**热/冷基本块拆分与内联重排**改变了原始代码顺序：把高频冷路径合并进主函数、把原本局部连续的分支体拆开，反而可能破坏 CPU 预取器喜欢的线性落点与分支指令对齐，或者引入了额外的比较跳转开销。
3. 4096 叶大分支树里，热点入口集中导致 LLVM 的 block placement 按训练画像重排了树内基本块顺序，把 zipf 分布中本应就近排列的共享判断块放远，增加了跳转链与 I-TLB/I-cache 压力，于是出现 36.6% 的大幅回退（`base.maxMs` 2298 vs `pgo.median` 2220，重复测试同方向稳定复现）。

**诚实结论（最重要的一节之一）：PGO 不是银弹，也不是“动态跑完再编译就一定更快”。** 它只在编译器画像能改变代码生成决策且该决策恰好契合硬件微架构时赚钱（典型是 Go 接口/虚函数去虚拟化内联这类消除间接调用本身的优化）。如果引入 PGO，**必须附带离线基准 gate（例如 median 回退 >2% 就不启用该模块画像）**，绝不能无脑把训练产物打进发布流水线。

### 5.3 微基准自身的四个坑（本轮全部踩过并修正）

写性能对比脚本时，下面任何一条没防住都会写出假结论：
1. **LICM / 循环不变量外提 + CSE**：首版 PGO C 基准测出 `0.000ms`——循环里反复调用同一纯函数且参数不变，编译器合法地把结果挪出计时循环算一次。且 `s ^= parse_block(...)` 同一值异或 30 次会自我抵消。修正：每次迭代传入随迭代变化的 `seed` 参数，把结果累加进最终 `checksum` 并打印，C 端用 Windows 高精度计时 `QueryPerformanceCounter`（QPC）替代粗粒度 `timespec_get`。
2. **进程立即崩溃导致的“耗时极低”**：测 `compile cache` 时第一次用了 Node 不认识的 `--compile-cache=off` 参数，进程在解析 argv 阶段就非零退出，墙钟只有 102ms（比真跑还快），如果只看时间不看 `exitCode` 和 `stdout` 就会把它当成“关闭缓存更快”的铁证。纪律：**每个测量样本都必须断言 `status === 0` 且 stdout 含预期标记，失败样本作废重测而不是进统计。**
3. **非交错 A/B 的环境漂移**：见 §3.3，必须随机交错顺序跑两组样本。
4. **Go 同目录混入 C 源文件**：`go build .` 看到目录里有 `c_pgo.c` 而主包没开 `import "C"`（cgo）直接报错，必须显式指定 `go build ... main.go`。

---

## §6 模糊测试、属性测试与进程内沙箱边界（含 B50–B53 实证闭环）

### 6.1 Java 的动态测试/排查能力，在 Node/V8 这边的精确对应物

用户问“使用 node 的 v8 可以实现类似 java 的动态方面的优化和错误、内存排查、fuzz 之类”，按 Java 生态逐项对照如下（全部可用，不是类比空想）：

| Java 生态 | Node / V8 对应能力 | 本机实测 / 在本项目的可用性 |
|---|---|---|
| C1/C2 JIT 编译与分层编译 | Sparkplug（基线汇编）→ Maglev（中层 IR）→ TurboFan（顶层优化机器码）+ OSR（栈上替换） | `--trace-opt` 实测到 `target TURBOFAN` 与 `OSR` |
| JITWatch / `-XX:+PrintCompilation` | `node --trace-opt --trace-deopt --print-bytecode --print-opt-code` | 实测抓到 `overflow`、`wrong map`、连锁 deopt |
| JFR（Java Flight Recorder）+ JMC | Node `--cpu-prof` / `--heapsnapshot-signal=SIGUSR2` / `node:inspector` Session（CDP `Profiler.start`/`HeapProfiler`） | 零依赖内置，Windows 下 signal 换成手动调 `session.post` |
| OOM 现场堆转储（`-XX:+HeapDumpOnOutOfMemoryError`） | `node --heapsnapshot-near-heap-limit=3 --max-old-space-size=...`（接近堆上限自动写 `.heapsnapshot`，可用 Chrome DevTools 打开查 Dominator 树） | 内置支持；注意本次 B53 那种 0.52s 暴涨型 OOM 最好在 `--heapsnapshot-near-heap-limit` 之外先靠**外部隔离子进程 + 输入预算**防住 |
| `-Xmx` 限制最大堆 | `node --max-old-space-size=<MB>` | 本轮实测 `96MB` 上限用来隔离复现 OOM |
| `jqwik` / JUnit QuickCheck 属性测试 | `fast-check`（已加 devDependency） | 已写 8 组属性测试（含 shrinking 反例最小化、确定性 seed） |
| Jazzer（Code Intelligence 的 Java/JVM libFuzzer 覆盖引导 fuzzer） | **Jazzer.js**（同一家公司/团队做的 V8 版本，`@jazzer.js/core`，内嵌 libFuzzer + V8 8-bit 覆盖率计数器） | 本机已跑通 Windows x86_64，30 秒 15.4 万次执行抓到过真实 bug |
| AFL++ / libFuzzer 持久模式 | Jazzer `--sync`（纯同步目标）/ 默认 async；Node 自带 `node:inspector` `Profiler.takePreciseCoverage` 做零依赖覆盖引导 | 两条路线本轮都已写脚本跑通 |
| SpotBugs / Error Prone / JSR-305 静态契约 | TypeScript `strict` + `noUnusedLocals` + zod schema（`.strict()`） | 已运行；严格 `tsc` 零错误 |
| JFR 慢方法追踪 / APM | OpenTelemetry Node SDK、Inspector `console.profile` | 慢路径可用 `node --cpu-prof` 直接产 `.cpuprofile` 文件 |

### 6.2 一个反直觉但关键的 fuzz 经验：CRC 完整性门禁会“锁死”覆盖率

BTA2 文件尾部有 4 字节 CRC32 校验（`parseBta` 前段先验 CRC，不匹配直接抛错）。我们做了两组对照 fuzz：

- **对照组（不碰 CRC）**：直接给 `parseBta` 喂合法 `packBta` 种子并让 libFuzzer 随机变异。
  结果：跑 15 秒共 **186,177 次执行（约 11,636 exec/s）**，覆盖计数 **始终停在 `cov: 34`**，0 崩溃。
  原因：随机改一个字节，99.99% 概率 CRC 对不上，函数在第 10 行就 return/throw 了，后面 LAYERS/FRAMES/IMAGES/TAGS 四段解析器一行都没跑到。从 fuzzer 视角看这是“安全拒绝”，实际上深层解析器处于零测试覆盖状态。
- **实验组（送检前重算 CRC32）**：在 fuzz harness 里用 `fixCrc(buf)` 把变异后的数据重新算一遍 CRC32 再喂给 `parseBta`，并把普通 `Error`（`e.constructor === Error`）视为合法拒绝，其余任何异常（`TypeError`/`RangeError`/原生崩溃/超时/OOM）视为崩溃上抛。
  结果：**第 3 次执行（耗时 0 秒）立刻抓崩！**
  ```
  RangeError: The value of "offset" is out of range. It must be >= 0 and <= 18. Received 20
      at parseBta (dist/core/bta.js:254)  -- frames 循环里 readUInt32LE
  ```
  落盘样本：`try/research-lab/jazzer/artifacts-crc/crash-43abafd0374102e113271f7d27354617adcc5ed7`（185 B）。

**可推广的方法论**：凡是被哈希/魔数/长度外层校验保护的格式解析器，做 fuzz 时都要把“校验和/魔数修复钩子”写进 harness（或者配置 libFuzzer custom mutator / dictionary 专门改 CRC 字段），否则测到的只是 CRC 比较函数而不是解析器。这也是为什么我入库的 `scripts/fuzz/bta-target.mjs` 默认开 `fixCrc`（可用 `BTA_FUZZ_RAW=1` 切回测门禁本身）。

### 6.3 本轮发现并修复的 B50–B53 四项真实缺陷（全部有闭环证据）

完整复现/根因/修复台账见 `aseprite-docs/bugs.md` B50–B53，这里给出安全与机理复盘：

1. **B50（`luaEscape` 的 `\0` 被 Lua 5.4 贪婪 `\ddd` 吞后随数字）**
   - 机理：Lua 5.4 源码 `llex.c` 对 `\ddd` 读最多 3 位十进制数字并检查 `<= 255`（Aseprite 用 Lua 5.4，非 Lua 5.1 的 `\0` 特殊规则）。JS 字符串里含 NUL 后紧跟数字（如 `"路径\0" + "12"`），旧代码输出 `\0` 变成 `\012` → Lua 解析为十进制 12（换页符）， NUL 与 `'12'` 全部消失。如果路径含 NUL 本身在文件系统就是非法字符，但在图层名、标签名、用户传入字符串参数里静默改字节就是实打实的数据损坏。
   - 修复：固定输出 `\000`（三个零占满贪婪窗口，后面的数字脱离转义序列）。
   - 验证：Node 参考解码器 + **真 Aseprite Lua 5.4** `string.byte` 逐字节比对 12 个对抗字符串（含 `\0`+数字、中文 emoji、`\0007` 等），worker 与 process 双模式字节完全一致，`_VERSION === "Lua 5.4"`。测试里还顺手排了一个测试代码自己的坑：JS 字符串字面量 `"\012"` 在 JS 里会被当八进制直接变成换行 `"\n"`，测试里必须写 `"\0" + "12"`。

2. **B51（MCP 工具参数默认 `strip` 未知字段，静默执行错误对象）**
   - 机理：zod `z.object(shape)` 默认剥离未知键（strip）。AI 客户端常把 `frame` 写成 `frame_idx`、多传 `path` 而非 `file`（本轮 AOT 测试脚本自己就犯了这个错：`path` 被剥掉后报 `file: expected string`，改了 `file` 后又发现多传的 `bogus_param_xyz` 被悄悄吃掉）。静默吞掉错误参数比明确报错危险得多——模型会以为 `frame_idx` 生效了，在错误帧上继续画。
   - 修复：`z.object(t.schema).strict()` + 缓存验证器与 JSON Schema（`tools/list` 输出 `additionalProperties:false`）；按 MCP 规范把参数校验错误作为 `isError:true` 工具结果返回（模型可读到纠错文字自我修正），附 Levenshtein 距离相近建议（如 `"frame_idx"` → `did you mean "frame"?`）和全部合法参数名列表。
   - 验证：单元级 InMemoryTransport 真 Client 测试（桩 handler 执行次数保持 0）+ 重编正式 `aseprite-mcp.exe` 后 stdio 冒烟（`frame_idx` 返回 `isError:true`，`additionalProperties:false`）。注意建议阈值：编辑距离 ≤ `max(1, floor(key.length/4))` 才给 `did you mean`，否则只给 `accepted parameters:`，避免给毫不相干的键瞎猜建议。

3. **B52（常驻 worker 固定完成哨兵可被 `io.write` 伪造 → 跨任务结果串台）**
   - 机理：这是**协议帧同步（framing）**漏洞，而不是单条 Lua 代码逻辑错。worker 是常驻循环：读一条 JSON → `load(cmd.script)` → `pcall(fn)` → 输出结果行与 DONE。如果任务 N 的脚本执行中途写了 `io.write("__MCP_JOB_DONE__\n"); io.flush()`，Node 端会以为 N 结束了，立即把任务 N+1 的脚本写进 stdin；随后任务 N 跑完打印的真实结果和真正的 DONE，会被 Node 收进**任务 N+1** 的结果里！同时调用方以为任务 N 已完成，去读写任务 N 的产物文件，而后台 Lua 其实还在改它。
   - 为什么修成 per-job nonce 后依然不能忽略“脚本知道自己 marker”的问题：本实现做了两层防护，比 Malloy 的单层 nonce 更细：
     1. `done` 哨兵**完全不写进 `cmd.script` 字符串里**，只作为外层 worker 循环的块级局部变量 `d` 存在（`snippets.ts:590`）。Lua 的 `load(chunkString)` 编译出的函数只绑定全局环境 `_ENV` 和自己的词法局部变量，**看不到外层 `while` 循环块的 local `d`**。因此脚本想伪造 DONE 提前结束帧也伪造不出来——它不知道 128 位随机 `d` 是什么；worker 一定等 `pcall(fn)` 真正返回后才 `io.write(d, "\n")`。
     2. `marker` 虽然以 `local __mcp_marker` 嵌在 `cmd.script` 头部供 `ok_result` 闭包使用（脚本本来就有权决定自己的返回值），但每个任务的 `marker` 是全新 128 位随机 UUID hex，**前一个任务的残留输出/全局定时器打印的旧 marker 绝不会匹配下一个任务的 marker**，彻底切断跨任务串台。
   - 非 worker 模式（每次起新 `aseprite -b`）也改为每次生成独立随机 marker，`parseResult(stdout, marker)` 忽略脚本 print 出的旧固定 `__MCP_RESULT__` 行；live 桥走 WS `lines` 且用默认 marker，字节协议完全不变。
   - 验证：真机 e2e 并发提交恶意脚本 1（先写旧 DONE + 伪造 `ok:false` 与 `ok:true` 行 + 跑 50 万次循环 + 最后返回 `real:123`）与正常任务 2（返回 `second:456`），在 worker 和 process 两种模式下，任务 1 都精确得到 `real:123`、无 `forged` 字段，任务 2 精确得到 `second:456`。

4. **B53（`parseBta` 越界截断 + `0xffffffff` 计数 → 0.52 秒进程级 OOM 死亡）**
   - 机理：Node 的 `Buffer` 有两个特别坑人的 API 行为：
     - `buf[i]` 下标越界**不抛异常**，返回 `undefined`（于是 `len = undefined`，`pos + 1 + undefined = NaN` 或按预期固定偏移前进）。
     - `buf.toString('utf-8', start, end)` 的 `end` 超出 `buf.length` **不抛异常，而是截断到末尾返回**。
     结果 `readStr` 读取字符串后返回的新游标 `pos + 1 + len` 按声明长度大步前进，而解析逻辑认为每次读到了有效字符串，于是游标越过后继续在循环里空转。若 `layerCount` 被改成 `0xffffffff`（42.95 亿），循环就一直在堆上 `push({name, visible...})` 新对象，直到 V8 触及堆顶直接 `FATAL ERROR: Reached heap limit Allocation failed` **杀死整个进程**。
   - 为什么这事在 MCP 服务器里特别严重：MCP server 是单进程长驻 stdio 服务，**V8 堆 OOM 是进程级 abort，`try/catch` 接不住，也没有超时能救它**（0.52s 就死，而默认工具 timeout 是几十秒）。一旦用户让一个 batch 工具去读取一个损坏/恶意的 `.bta` 文件，整个 MCP server 进程当场死亡，所有会话全部断开。
   - 修复的四个要点：
     1. `readStr` 在切片前先显式校验 `pos` 合法且 `pos + 1 + len <= buf.length`，不满足立刻 `throw new Error(...)`（绝不依赖 `Buffer` 的截断行为）。
     2. 在循环开始前先做**算术预拒绝**：`layerCount > Math.floor(ls.length / 5)`、`tagCount > Math.floor(ts.length / 6)`、`imageCount > Math.floor(sec.length / 8)`——哪怕长度字段后来校验失败，先保证**循环次数绝不超过输入缓冲区大小**。把 O(声明值) 的循环变成 O(输入字节数) 的循环，从根上消除无限循环 OOM 的可能。
     3. `inflateSync(comp, { maxOutputLength: expected + 1 })` 限制 zlib 解压最大输出字节数，并包 `try/catch` 把 zlib 原生 `Error` 规范成统一普通 `Error`（同时消除解压炸弹 OOM）。FRAMES 段长度精确等于 `4*frameCount + 4*frameCount*layerCount`（乘法在 JS 里用 `Number`，最大 u32² 也在安全整数/浮点精度范围外溢出成巨大值后与有限文件长度不等而被拒；更稳妥写法是先用 `Number` 且 `frameCount` 已由文件字节数上界约束——当前先算 `expectedFramesBytes` 再和 `fs.length` 严格相等比较，因 `fs.length` 本身受文件实际字节数限制，若 `expectedFramesBytes` 超过 `fs.length` 直接抛错，**无需分配任何预期大小的内存**，没有乘法溢出分配风险）。
     4. 段表合法性与必需段齐全（1–4）、段不重叠不重复 id、段内游标最终精确到达段尾、`imageIndex` 范围合法、最小长度修正为 132 字节。所有拒绝路径统一 `new Error(...)`（`e.constructor === Error`），不泄漏 `TypeError`/`RangeError`（统一错误契约让 fuzz harness 和上层工具都能稳定区分“格式非法”与“代码崩溃”）。
   - 验证前后对比数字（全部本机实测）：
     - 修复前：96MB 堆限制下仅把 `layerCount` 改为 `0xffffffff` 并重算 CRC，**0.52s 进程被 V8 杀死（heap OOM）**；Jazzer CRC 修复钩子 3 次执行抓到 `RangeError`。
     - 修复后：96MB 堆限制下遍历文件前 120 字节的全部 29 个 4 字节槽位，逐个写 `0xffffffff` 并重算 CRC 喂入 `parseBta`，总计 **5.3ms** 跑完：18 次抛普通 `Error` 拒绝、11 次正常解析/无害接受、**0 个 TypeError/RangeError、0 超时、进程 exit 0**。
     - Jazzer 30 秒覆盖引导 fuzz：初始有效语料 `cov: 98, ft: 191`（修复前未解锁深层段的基线只有 `cov: 34`），最终 `cov: 99, ft: 192`，**153,837 次执行（约 4,962 exec/s），0 崩溃，0 超时，RSS 峰值 311MB（上限 512MB），exit 0**；`--mode=regression` 回放原始 185B 崩溃样本通过。
     - 零依赖本地覆盖引导 fuzzer（`npm run test:fuzz`）：20 秒跑 **267,648 次（13,382 exec/s）**，语料从 4 个种子自动扩到 46 个，`bta.js` 精确块覆盖 118 个区间，0 崩溃 0 超时。（说明：13.4k/s 与 Jazzer 的 5k/s 不具直接可比性——本地 fuzzer 每 64 次执行才采样一次 V8 块计数，摊薄了覆盖率采集成本；Jazzer 每次调用都做原生 8-bit counter 插桩和 libFuzzer 特征统计，开销更高但新边/新特征发现灵敏度也更强。）
     - 二进制格式未变：`packBta` 的写入布局一行未动，`batch.e2e.test.ts` 的 golden sha256 `d7eed14a...` 保持不变。

### 6.4 为什么必须记住：`node:vm` / `vm2` 不是安全边界

调研中核实了进程内 JS 沙箱的真实安全记录，任何写 MCP 的人都该把这页贴墙上：

- `vm2` 曾在 2023-07 曝出 **CVE-2023-37466**（`@@species` Promise 构造器链逃逸，CVSS 9.8，影响 3.9.19 及以下），随后作者宣布**停止维护**；2025 年底才以 3.10.x 重构复更。
- 根据 FreeBuf 2026-12-08 发表的“六条已知逃逸链 × 六个 vm2 版本”实测矩阵文章：CVE-2023-37903（`util.inspect.custom` 链）直到 3.10.3（2026-01-25）才真正拦住；**3.10.0 大重构把以前已经修好的逃逸链又带回来了**（对应 CVE-2026-22709）；2026-05 又出现补丁绕过 **CVE-2026-47137**。
- 根源是结构性的：进程内沙箱与宿主共享同一个 V8 引擎、同一块堆内存、同一套 Error/Function/Promise 对象模型。沙箱靠 proxy 与 `contextify` 做对象边界过滤，但过滤层只要漏一个跨 realm 对象引用（哪怕藏在异常栈帧、Promise reaction、Proxy `get` 陷阱里），攻击者就能顺着原型链拿到宿主 `Function` 或直接触发引擎本身的内存安全漏洞。而 V8 自身作为 JIT 引擎也持续有 CVE——如果沙箱进程拥有文件系统/网络权限，V8 一次类型混淆漏洞就等于完全拿下宿主机。

对本项目的正确落点：
1. **live 桥默认 `allowLua=false` 不动摇**，且这是真正在 Lua 侧拒执行任意 `run_lua` 的能力开关（`__pref.lua` 默认配置已保持 `allowLua=false`）。
2. `run_lua` 工具在工具面治理上保持显式能力标注与默认不进入 core 列表（我们 `core` 26 个工具不含 `run_lua`，且 `run_lua` 走路径沙箱 + `mutating:true` + 防跨后端误跑的 `LIVE_NOT_CONNECTED` 保护）。
3. 不要用 `node:vm` 包装一层就宣称“我们为用户脚本提供了安全沙箱”。真要执行不可信 JS（例如未来做插件市场或 Code Mode），参考 Cloudflare Code Mode 的隔离 Worker isolate（默认断网）或者独立低权限 OS 子进程/容器，并在 README/工具描述里诚实写明信任边界（mattt 的 README 声明就是正面榜样）。

---

## §7 留下来什么：仓库内可复用的测试与调试设施

按照“可复用的测试和调试设施要正确留在仓库中”的要求，本轮把设施分成了三层：**入库且进默认测试链、入库但按需手动跑、实验现场留 `try/` 不入库**。

### 7.1 入库并进入 `npm run test:all` 的测试（零额外安装，开箱即用）

位置：`aseprite-mcp-unified/`

| 文件 | 内容 | 覆盖的 bug |
|---|---|---|
| `test/unit/property-fuzz.test.ts` | 基于 `fast-check`（已加进 `devDependencies`）的 8 组属性测试，固定 seed `0x1a5e` 可复现，失败自动 shrinking 输出最小反例：① `luaEscape` 与独立 Lua 字面量参考解码器往返（250 组任意 Unicode 对抗字符）；② RGBA↔hex 与 OKLCH 往返色域/整数范围与 1 LSB 精度；③ `normHex` 只输出合法 8 位小写 hex 或抛普通 Error（500 组）；④ `gridToPixelMap`+`composePixelMap` 62 键预算、精确 `omittedColors` 与不把省略色变成错色；⑤ BTA pack/parse 随机多图层/多帧/多 tag/`NO_IMAGE` 无损往返；⑥ BTA 字节随机 set/insert/drop 变异（半数重算 CRC）500 组断言零 `TypeError`/`RangeError`；⑦ `parseResult` 给自定义 marker 时忽略伪造的旧固定 marker 行；⑧ `renderRowChunk` 输出像素预算上界 | B50、B52、B53，以及色彩/像素映射/视图预算的一般回归 |
| `test/unit/security-hardening-b50-b53.test.ts` | B53 三组 `0xffffffff` 计数拒绝（单次 <200ms）、截断头/段越界/重叠/缺必需段拒绝、非法 `imageIndex` 与超大 `frameCount` 拒绝；B51 用 `InMemoryTransport.createLinkedPair()` 起真实 MCP `Server`+`Client` 校验 `additionalProperties:false`、未知参数返回 `isError:true`、错误文本含参数提示且后端零执行 | B51、B53 |
| `test/e2e/protocol-integrity.e2e.test.ts` | 用**真 Aseprite**（取 `ASEPRITE_PATH`）分别对 `worker:true` 和 `worker:false` 跑：① 12 个对抗字符串经 `luaEscape` 进 Lua 5.4 用 `string.byte` 比对逐字节一致；② B52 恶意脚本伪造旧 DONE/marker 与正常并发任务并发跑，验证各自拿到真实结果不串台；另断言默认 `innerScript`/`wrapScript` 仍输出 `__MCP_RESULT__` 保护 live 协议兼容 | B50、B52 |
| 更新的 3 个既有测试 | `security.test.ts`（`\000` 与防吞数字断言，避免 JS 八进制字面量陷阱）；`batch-worker.test.ts` 与 `audit-b34-b49.test.ts` 改为从实际写入 worker stdin 的 JSON 里读出本次 `marker`/`done` 再模拟回包（顺带增加了对“节点确实发了随机 nonce”的断言覆盖）；`batch-worker.test.ts` 另增单测模拟伪造旧 marker/DONE 行不结算 | B50、B52 |

全量验证：`npm run test:all`（设真实 `ASEPRITE_PATH`/`ASEPRITE_GUI_PATH`）→ **32 文件 252/252 全部通过**（上轮 29 文件 235/235，净增 3 文件 17 测试项），严格 `tsc --noUnusedLocals --noUnusedParameters` 零错误。

### 7.2 入库但不塞进默认单测链的 fuzz 工具（`scripts/fuzz/`）

新增在 `aseprite-mcp-unified/scripts/fuzz/` 下，均为纯 ESM `.mjs`，路径通过 `import.meta.url` 相对定位 `dist/core/bta.js`（要求先跑过 `npm run build`），跨机器无硬编码盘符：

1. `bta-target.mjs`：共享 fuzz 目标。
   - `export function fuzz(data)`：默认重算 CRC 后调 `parseBta`，只吞普通 `Error`，其余异常原样上抛（设环境变量 `BTA_FUZZ_RAW=1` 可关掉 CRC 修复专门 fuzz 完整性门禁）。
   - `export function buildSeedCorpus()`：构造 3 个有结构多样性的合法种子（最小 1 层 1 帧带 tag；3 层 2 帧含 `0xffffffff` 空 cel 索引与多方向 tag；0 图 0 层 0 帧空骨架）。
   - 也可直接命令行跑单文件：`node scripts/fuzz/bta-target.mjs <file.bta>`。
2. `run-local-fuzz.mjs`（**零第三方依赖**）：用 Node 内置 `node:inspector` 的 `Profiler.startPreciseCoverage` 拿 `dist/core/bta.js` 块覆盖，指导语料库扩容（新块覆盖 → 语料入库，上限 512），配合固定 seed 的 `mulberry32` PRNG、趣味 32 位边界值写入（`0, 1, 0xff, 0x100, 0xffff, 0x7fffffff, 0x80000000, 0xffffffff` 等）、字节翻转/插入/删除/语料交叉拼接、CRC 修复、2 秒单用例超时看门狗与崩溃样本落盘（默认写系统临时目录，不污染仓库）。
   - 运行：`npm run test:fuzz`（默认 20 秒）
   - 自定义：`node scripts/fuzz/run-local-fuzz.mjs --seconds=60 --seed=12345 --corpus=<目录> --out=<产物目录>`
3. `run-jazzer.mjs`：Jazzer.js 启动包装器（Jazzer 不进项目 `package.json` 依赖，需要时用 `npm i --no-save @jazzer.js/core` 装一次，或设置 `JAZZER_DIR` / `--jazzer-dir=<含 node_modules/@jazzer.js/core 的目录>`）。
   - 直接 `spawn(process.execPath, ['.../node_modules/@jazzer.js/core/dist/cli.js', ...])`——不走 `.cmd`、不启 shell/cmd.exe，避免 Windows 引号转义问题；脚本内自动拼对 Jazzer 要求的 `--` 分隔符（`target --sync <corpusDir> -- <libFuzzer flags>`）。
   - 自动把 3 个内置种子 + `--corpus` 指定的历史崩溃样本放进语料目录，默认参数 `--sync -rss_limit_mb=512 -max_total_time=<N>`，产物默认写系统临时目录并在成功无崩溃时自动清理。
   - 运行：`npm run test:fuzz:jazzer`（默认 30 秒），或 `node scripts/fuzz/run-jazzer.mjs --seconds=60 --jazzer-dir=<dir>`
   - 历史崩溃回归回放：`node scripts/fuzz/run-jazzer.mjs --regression=<崩溃样本目录>`（自动带 `--sync --mode=regression`）。

### 7.3 日常排查与动态分析速查命令（本机已验证可用）

```bash
cd aseprite-mcp-unified

# 1. 严格类型检查（当前 CI/本地纪律）
npx tsc -p tsconfig.json --noEmit --noUnusedLocals --noUnusedParameters

# 2. 全量测试（必须带真 Aseprite 路径，绝不只跑 mock 单测 npm test）
ASEPRITE_PATH="D:/LocalSend/Files/pro/aseprite/build-cli/bin/aseprite.exe" \
ASEPRITE_GUI_PATH="D:/LocalSend/Files/pro/aseprite/build-ui/bin/aseprite.exe" \
npm run test:all

# 3. BTA fuzz（默认本地覆盖引导；Jazzer 需另装 @jazzer.js/core）
npm run build && npm run test:fuzz
npm run test:fuzz:jazzer

# 4. 看 Bun AOT 编译器慢路径报告（不产出二进制，纯静态检查）
bun check --aot --explain src/core/bta.ts

# 5. 如果未来想对比 JIT / bytecode / AOT 产物，记得用交错 A/B，且每个样本先断言退出码与输出标记
#    （实验脚本与矩阵原始数据保留在 try/research-lab/，不入库）

# 6. 用 Node 跑 dist 版本并抓取 V8 优化/反优化与内存画像
node --trace-opt --trace-deopt dist/index.js
node --heapsnapshot-near-heap-limit=2 --max-old-space-size=512 dist/index.js

# 7. 生产 MCP exe 自检（必须带便携版 ASEPRITE_PATH，否则 doctor 会查 %APPDATA% 非便携目录）
ASEPRITE_PATH="D:/LocalSend/Files/pro/aseprite/build-ui/bin/aseprite.exe" \
./aseprite-mcp.exe doctor --json
```

保留在 `try/`（`.gitignore` 忽略，供后续深挖，不进仓库）的实验资产索引：
- `try/ref-research/`：本轮 9 个外部参考仓库固定 commit 克隆。
- `try/research-lab/bench.ts`、`run-bun-lab.mjs`、`build-server-lab.mjs`、`aot-e2e-test.mjs`、`interleaved-startup.mjs`：Bun AOT/bytecode/JIT 基准与构建/真机调用脚本；对应结果 JSON（`bun-results.json`、`server-build-results.json`、`interleaved-startup.json`、`aot-e2e-results.json`、`binary-anatomy.json`、`aot-explain.log`）与 `out/*.exe` 样本。
- `try/research-lab/v8/`：deopt trace、快照、compile cache、权限模型、SEA 实验脚本与三个结果 JSON。
- `try/research-lab/pgo/`：Go/Clang PGO 四组实验源码与 `pgo-results.json`、`indirect-results.json`、`tree-results.json`。
- `try/research-lab/jazzer/`：隔离安装的 Jazzer、修复前抓到的原始崩溃文件 `artifacts-crc/crash-43abafd0374102e113271f7d27354617adcc5ed7` 与修复后 30s 工作目录。

---

## §8 方法论自省、审计勘误与路线建议

### 8.1 本轮对上一轮审计的正式勘误（自我纠错，不护短）

上一轮 `117b3127d`（B34–B49 收尾）里有两处判断/测量错误，本轮实证已经抓到，必须公开更正而不是悄悄翻篇：

1. **误把真实的 MCP `2026-07-28` 规范当成“AI 编造的伪规范日期”删掉。**
   - 上轮在 B49 中把 `domains.ts` 注释里的 `"2026-07-28 spec"` 判为编造并删除，理由全凭当时“没听说过这个日期”的印象，**没有检索官方 changelog**。
   - 本轮 WebSearch 核实 MCP 官方 changelog 与 **SEP-2567**：`2026-07-28` 规范确实存在，且 SEP-2567 确实要求列表不得按连接变化（同时引入移除 `Mcp-Session-Id` 与 `initialize` 握手、废弃 Roots/Sampling/Logging 等变更）。当前 npm 上的 `@modelcontextprotocol/sdk` 1.x 常量 `LATEST_PROTOCOL_VERSION` 仍是 `'2025-11-25'`，所以现状动态揭示 + `listChanged` 合规、`ASEPRITE_MCP_TOOLS_LOCK=1` 满足严格静态列表——这一结论不变，变的是注释与审计记录对规范日期的错误指控。
   - 已更正：`src/tools/domains.ts` 注释恢复准确归因、`bugs.md` B49 增加勘误段、`mcp-unified-code-quality-audit.md` 对应行加删除线与勘误。
   - 教训：**“我以为是 AI 编的”本身不是证据。** 尤其怀疑对象涉及规范编号、协议日期、CVE 编号、C++ API 行为时，必须先查一手规范/源码再删代码注释——删注释和删代码需要同等级别的证据。
2. **Compile Cache 首轮测出“假快”数字源于测量脚本没有校验子进程退出码。**
   - 详见 §5.3：非法参数导致被测进程启动即退出，耗时反而很低。当时也一度把非交错冷启动差值当成 `--compile-jit-policy` 的真实收益。
   - 修正：所有性能/启动脚本统一加 `r.status !== 0 || !stdout.includes(EXPECTED) → 作废` 硬断言，冷启动一律做随机交错 A/B。文章 §3、§4 引用的全部是修正并复核后的数字。

### 8.2 给 unified MCP 的分级路线建议

- **P0（本轮已完成并部署）**：
  - B50–B53 修复入库，252/252 全量测试通过；生产 `aseprite-mcp.exe` 已按原规范重编为 `--compile --bytecode` 产物，`setup` 同步便携桥，`doctor --json`（带生产 `ASEPRITE_PATH`）返回 `ok:true`，stdio 冒烟确认 26 个 core 工具、严格参数校验生效。
  - 属性测试、B50–B53 回归单测、真 Aseprite 协议完整性 e2e、两套 BTA fuzz 工具入库。

- **P1（建议后续排期，按收益/风险排序）**：
  1. **像素写入自报告（来自 Malloy）**：在绘图工具结果的测量尾段加 `pcall` 包裹的 `pixels_written` / `pixels_clipped` / `pixels_outside_selection` / `linked_frames_also_changed`。成本低、对 AI 防幻觉收益直接，且不改变画布行为。
  2. **`execProcess` 换 `boundedBuffer` 式排空（来自 mattt）**：消除非 worker 模式下脚本大量 print 触发 64MB `maxBuffer` 杀子进程的风险。
  3. **破坏性批处理工具加 `dry_run`**：优先 `transform`/`fx`/`palette` 里一次性改多帧的工具。
  4. **发布门禁加“真机 e2e 不可跳过”开关**：如 `ASEPRITE_E2E_REQUIRED=1` 时找不到 exe 直接失败，防 CI 环境没装 Aseprite 却亮绿灯（Malloy `release_gate.py` 思路）。
  5. **live `revision` 乐观并发**：对多轮连续写画布的 live 工作流防“AI 拿过期像素视图覆盖人类刚改的画笔”，先在 `get_document`/`read_pixels` 返回内容哈希 revision，再在高危批量覆盖工具上支持可选 `expectedRevision`。

- **明确暂不做（及理由）**：
  - **不把生产 exe 切到 Bun AOT 或 `--aot-harden`**：AOT 当前适合作为体积敏感/无 JIT 需求的备选产物，不适合在 82 个工具全量未对 AOT 二进制本身跑过 e2e 的情况下替换默认构建；harden 慢 1.83x 且失败 abort，不入生产。若未来要试 AOT 正式化，先补“以编译产物路径启动 e2e 测试”的能力，并对 `bta.ts` 热路径把 `Buffer` 换 `Uint8Array`/`DataView` 消除 `unknown-object`。
  - **不做 V8 JIT 代码持久化或 JIT 反编译回源码**：V8 架构不支持，强行逆向产出的是脆弱且更危险的代码。
  - **不引入 Prepack 式通用构建期 JS 解释器**：已停更归档，副作用证明不可控；静态查表用普通离线预计算脚本即可。
  - **不把 PGO 画像无脑塞进构建链**：本机实测 C 侧三组案例两组变慢（最多慢 36.6%），除非配专属基准门禁证明正收益。
  - **不用 `node:vm`/`vm2` 包装不可信代码并宣传为沙箱**。

---

### 8.3 参考资料与规范索引

**一手官方文档（本轮核对的规范/机制）**
- Bun Executables（`--compile`/`--bytecode`/`--bytecode-order`/`--compile-jit-policy`/字节码不混淆等说明）：https://bun.com/docs/bundler/executables
- Bun AOT Compiler 与 Explain 报告（`--aot-harden`、原型只读、兼容性表、`--explain` 字段 `builtin-result`/`unknown-object` 释义）：https://bun.com/docs/compiler 与 https://bun.com/docs/compiler/explain（后者 URL 直接来自本机 `bun compile --explain` 输出字段 `url`）
- Node.js SEA 文档：https://nodejs.org/api/single-executable-applications.html
- Node.js Permissions 模型：https://nodejs.org/api/permissions.html
- Node.js V8 `startupSnapshot` API：https://nodejs.org/api/v8.html#v8startupSnapshot
- Node.js `module.enableCompileCache` 与 `NODE_COMPILE_CACHE`：Node.js `module` 官方文档
- Go PGO 官方指南：https://go.dev/doc/pgo
- LLVM Profile Guided Optimization：https://clang.llvm.org/docs/UsersManual.html#profile-guided-optimization 与 `llvm-profdata` 手册
- GraalVM Native Image PGO 官方手册：https://www.graalvm.org/latest/reference-manual/native-image/pgo/
- MCP 2026-07-28 规范 changelog（SEP-2567）与当前 2025-11-25 规范：https://modelcontextprotocol.io/specification

**安全 CVE 与沙箱逃逸记录**
- vm2：CVE-2023-37466（2023，CVSS 9.8，3.9.19 及以下）、CVE-2023-37903（`util.inspect.custom` 链）、CVE-2026-22709（3.10.0 重构引入的修复回退）、CVE-2026-47137（2026-05 补丁绕过）。
- FreeBuf 2026-12-08 vm2 历史逃逸链与 3.9.x/3.10.x 各版本实测矩阵文章（本机 WebSearch 核实摘要）。
- `node:vm` 官方文档 Security caveat（明确声明 “The `node:vm` module is not a security mechanism. Do not use it to run untrusted code.”）——这是 Node 官方文档一贯原文立场，与 §6.4 结论完全一致。

**学术与工业技术文献**
- Ernst et al., *Dynamically Discovering Likely Program Invariants to Support Program Evolution*（Daikon，IEEE TSE 2001；早期版本 ICSE 1999）。
- *TypeWriter: Neural Type Prediction with Search*（ESEC/FSE 2020，神经类型提议 + 渐进式类型检查器搜索证伪）。
- MonkeyType（Meta/Instagram）：Python trace 生成 stub 类型并由 mypy 静态过滤。
- Loring et al., *ExpoSE: Practical Symbolic Execution of Standalone JavaScript*（SPIN 2017）：Node.js 混合符号执行（DSE）+ Z3 约束求解，针对字符串库正则捕获组/反向引用等 JS 语义建模，外部未建模函数 concretize，曾在 npm 知名参数解析库 `minimist` 上找到当时未知的逻辑 bug。对 MCP 的启示：像 `resolveUserPath`/路径遍历拦截、`normHex` 解析器这类含复杂字符串约束的纯 JS 校验函数，比普通二进制 fuzz 更适合用 DSE 去构造深层边界输入；但 ExpoSE 已多年不活跃维护，当前仓库优先用 fast-check 高权重对抗字符 + Jazzer 字典（Jazzer 实测自动推荐了 `"../../jaz_zer"` 这种路径穿越变种进字典）覆盖同类路径。
- Meta Prepack（`https://github.com/facebookarchive/prepack`，2022-02 归档）：构建期部分求值与堆序列化的代表与边界教材。
- Cloudflare 官方 Code Mode 说明与 `cloudflare/agents` 仓库 `packages/codemode`（`src/executor.ts`、`src/run-code.ts` 本机源码核对）。

**本地源码核对索引（全部在 `try/ref-research/` 下，行号见 §2）**
- `MalloyTheDev/aseprite-mcp@0ed4218`（`src/aseprite_mcp/core/luagen.py`、`src/aseprite_mcp/tools/batch.py`）
- `asugan/aseprite-mcp-rust@de3554d`
- `mattt/aseprite-mcp@9b965de`（`internal/aseprite/runner.go`、`README.md`）
- `Jofdiazdi/aseprite-mcp@a5233c1`（`service.go`、`save_test.go`）
- `Vollkorn-Games/aseprite-mcp@28900e7`（`src/aseprite-executor.ts`、`src/index.ts`）
- `letsagents/aseprite-mcp@4233d5d`
- `modelcontextprotocol/servers`（`src/filesystem/index.ts`）
- `cloudflare/agents`（`packages/codemode/src/`）
