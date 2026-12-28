# 工程排错、调试、测试与静态代码质量方法研究（Aseprite game-fx / MCP 体系）

日期：2026-12-28
适用对象：本仓库 `game-fx` fork（C++ 核心 + Lua 脚本/扩展）与 `aseprite-mcp-unified`（主力 MCP：TypeScript 工具层 + 常驻无头 worker + WebSocket live 桥），兼及 `gamefx-mcp` 与 `try/ref-research/` 下的外部 Aseprite MCP 实现。
姊妹篇：`mcp-dynamic-to-static-and-fuzz-research.md`（Bun/V8/PGO/Jazzer 实测）、`mcp-unified-code-quality-audit.md`（B34–B49 逐行审计）。

---

## 0. 结论先行（按本仓库投入产出比排序）

本项目不是普通 Web 后端。它的特殊性决定了通用方法论必须裁剪后才能用：

1. **绝大部分业务逻辑住在“TS 模板字符串拼出来的 Lua”里。** 通用 TS linter 看不见 `load()` 之后的代码；通用 CodeQL 也看不见拼进 Lua 字符串的注入面。最有效的静态手段是**自研轻量模板静态检查 + 把生成 Lua 抽成真实 `.lua` 文件喂给 Lua 静态检查器（Luacheck / LuaLS）+ 真机 `load()` 编译测试**。
2. **最痛的不是“没有测试”，而是“测试假绿”和“跑的根本不是刚改的代码”。** B54（`--scale` 顺序错误）有 e2e 测试却只断言 `existsSync(out)`；`protocol-integrity` 等测试写了严格模式非法的八进制转义（TS1487），因为 `tsconfig.json` 把 `test/` 排除、vitest 走 esbuild 不报错；B54/B55 源码和 `dist/` 已修但运行中的 `aseprite-mcp.exe` 被锁未重编，调用方继续踩旧 bug。**先消灭假绿和版本漂移，再堆覆盖率数字。**
3. **错误信息缺行号、错位、无堆栈，是排错慢的第一技术原因。** 当前 live 桥把所有 `_eval` 脚本 chunk 名设为 `@SELF_PATH`（为了权限哈希继承），又把 `main.lua:行号:` 前缀正则剥掉；batch 报 `op:412:`，其中 411 行是共享 `PRELUDE`。开发者拿到错误既不知道对应工具代码哪一行，也看不到调用栈。**行号映射 + 出错源码行摘录 + 精简 traceback** 是低成本高杠杆的第一步。
4. **测试运行慢主要来自一刀切的串行配置。** 实测 25 个纯单测文件：`fileParallelism:false, maxWorkers:1` 耗时 **30.76s**；改 `--file-parallelism --maxWorkers=4` 后 **9.75s（3.15×），25/25 全绿**（单测端口全用 `port:0`，无冲突）。应当用 Vitest `projects` 把单测并行、真机 e2e 串行拆开，而不是全仓共用一个串行开关。
5. **参数契约与单位缺乏静态门禁。** 实测 86 个工具、436 个参数中 **261 个（59.9%）没有 `.describe()`**。帧时长一边收秒一边收毫秒（U21）、`pixel_map` 手抄 64 行掉 1 行仍报 `drawn:4032` 成功（U23），都能用零依赖的 schema 静态检查在合并前拦截，而不是靠模型“下次小心”。

反直觉但明确的“不要做的事”：

- **不要**为了好看一次性开 `noUncheckedIndexedAccess`：实测当前 `src/` 产生 **211 个 TS 错误**，强行修会诱发大量非空断言（`!`）反而降低安全性。按目录/模块渐进迁移。
- **不要**把桥 `_eval` 的 `load(a.code, "@"..SELF_PATH)` chunk 名改掉来“修正报错文件名”：`security.cpp` 的 `get_script_filename()` 靠 `ar.source` 计算脚本权限 SHA1 和桥目录白名单，改掉会让 `io.open`/`WebSocket` 权限哈希失配或触发弹窗。正确做法是保留 chunk 名，把报错位置映射回 body 行号。
- **不要**全仓追 100% 行覆盖率或全量变异测试。像素网格缓冲索引天然大量 `arr[y*w+x]`，硬凑行覆盖只会催生无断言测试。盯 `src/core/**` 纯函数分支覆盖 + 高价值模块变异分数。

---

## 1. 实测基线与证据盘点（2026-12-28 本机）

所有数字均在本机 `aseprite-mcp-unified` 上实测得出（命令附后，可复跑）：

| 检查项 | 实测结果 | 暴露出的工程问题 |
|---|---|---|
| `tsc --noEmit --noUnusedLocals --noUnusedParameters --noFallthroughCasesInSwitch -p tsconfig.json` | **0 错误** | 三个零成本严格开关当前未开 |
| `tsc` 额外加 `--noImplicitReturns --noImplicitOverride` | **0 错误** | 同样可立即开启 |
| `tsc --noEmit --noUncheckedIndexedAccess`（`src/`） | **211 个 `error TS`** | 索引访问风险真实存在，但需分批治理 |
| `test/**/*.ts` 按 `strict` 跑 `tsc --noEmit`（tsconfig 已 `exclude: ["test"]`） | **6 个错误，全部为 TS1487 八进制转义**（`protocol-integrity.e2e.test.ts` 5 处、`property-fuzz.test.ts` 1 处） | 测试文件不参与 typecheck，非法严格 TS 靠 esbuild 宽松转译混入测试；`"\012"` 被作者当“反斜杠+012”或 Lua 转义写，语义失真 |
| `oxlint 1.99.0 src test`（本机全局已装） | 6 个八进制转义 error + 14 个 warning（未用 import/参数 4 处、`no-useless-spread` 等） | 零依赖快速 lint 现成可用，但没接入 `npm run` 脚本 |
| 工具 schema 描述完备性（`z.toJSONSchema` 遍历） | **86 工具 / 436 参数 / 261 参数缺描述（40.1% 覆盖）** | 模型只能猜 `x/width/color/opacity/frame` 语义和单位 |
| 字符串参数原样 `${args.xxx}` 拼 Lua 扫描 | **0 处直接违规**（仅 1 处 JS 报错提示文本含 `args.preset`） | B50 系列加固有效，值得写成防回归门禁锁死成果 |
| 单测串行 vs 并行（4 workers） | **30.76s vs 9.75s**（均 25 文件 156 测试通过） | Vitest 全局 `fileParallelism:false` 拖慢每次反馈 |
| 测试子进程 profile 隔离 | `lua-syntax.test.ts` 裸跑 `aseprite -b` **未传 `ASEPRITE_USER_FOLDER`**；`live.e2e.test.ts` GUI 子进程也**未传**，依赖真实 profile 中固定路径的预信任 `script_access` 哈希 | 测试会污染/依赖开发者真实 Aseprite 配置；`resource_finder.cpp:174` 确认 `ASEPRITE_USER_FOLDER` 优先级最高，可彻底隔离 |

相关上游与本仓库 C++ 侧资产：

- 根目录已有 `.clang-tidy`（含项目定制禁用清单）、`.clang-format`、`.github/workflows/clang_tidy.yml`（`ZedThree/clang-tidy-review@v0.23.1` + `CMAKE_EXPORT_COMPILE_COMMANDS=on`）。
- 本机已装 **LLVM clang-tidy 23.1.7**、**Node 22.23.4**、**Bun 1.5.0**、全局 **oxlint 1.99.0 / eslint 10.17.0**（缺本地 `typescript-eslint` 插件配置）；未装 luacheck / lua-language-server / stryker。
- 嵌入式 Lua 版本以 `third_party/lua/lua.h` 为准：**Lua 5.4.6**（不是 Lua 5.1/LuaJIT——可用整数子类型、位运算、`//` 整除；Luacheck 应配 `std = "lua54"`，LuaCATS 配 `"runtime.version": "Lua 5.4"`）。
- C++ 侧 F1/F2/F3 与 `fxd` 改动均带 `// game-fx:` 标记，可用 `rg '// game-fx:' src/` 精确圈定 clang-tidy 重点检查范围（避免对整个上游百万行代码树全量扫）。

---

## 2. 横向结合相关项目：哪些做法值得吸收

### 2.1 `gamefx-mcp`（`D:/LocalSend/Files/pro/gamefx-mcp`，同体系姊妹项目）

- **`typecheck` 独立脚本 + build 前置类型门禁**：它的 `package.json` 有 `"typecheck": "tsc --noEmit -p tsconfig.json"`，`build` 强制 `bun run typecheck && ...`；`tsconfig.json` 把 `test/**/*.ts` 一并 `include`。
  - 对 unified 的启示：unified 的 `build` 只跑 `tsc` 且 `exclude` 测试，`npm run build` 不检查测试文件。应补独立 `typecheck` 覆盖 `src` + `test`，并让全量测试命令前置或并行执行。
- **严格开关写明“为什么关”的注释文化**：gamefx 的 tsconfig 明确注释 `noUncheckedIndexedAccess` 因像素平铺缓冲 `(x,y)` 计算索引而关闭，靠测试兜底。unified 若暂不开该开关，也应把理由和 211 错误基线写进 tsconfig/文档，防止后人盲开盲改。
- **测试命令分层命名**：`test`（单测）/ `selftest` / `smoke:http` / `test:e2e` 各司其职。unified 当前 `npm test` 只跑 `test/unit`（曾因此被踩坑：改了 Lua 模板只跑 `npm test` 就以为完事），文档和脚本注释必须显式强调 **改 Lua/模板/桥后唯一验收命令是 `npm run test:all`**。
- **Bun 单文件可执行与 Node 双跑差异**：gamefx 以 `bun run` 为主，unified 生产用 `bun build --compile --bytecode` 出 `aseprite-mcp.exe`、开发用 `node dist/index.js`。前面研究已证实 `--bytecode` 仍含 JSC 解释器/JIT；对排错的含义是——**JS 异常堆栈与 source map 在 `--bytecode` exe 内行为不同**，凡涉堆栈/source map 疑难应先用 `node dist/index.js` 复现对照（见 §5.4）。

### 2.2 外部 Aseprite MCP 调研样本（`try/ref-research/`）

- **`asugan-rust-mcp`（Rust）**：`Cargo.toml` 引入 `jsonschema = "0.37"` 做 JSON Schema 校验。对应到 unified：目前 `ToolResult` 只返回 `content: [{type:"text", text: JSON.stringify(...)}]`，`server.ts` 没有 `outputSchema` / `structuredContent`，也没有工具 `annotations`（`readOnlyHint` 等）。模型判断“哪个工具只读”只能靠读描述字符串里的 `"Read-only"`。**先补静态契约校验（返回 JSON 关键字段与类型断言 + `annotations`），再按 MCP SDK 支持逐步引入 `outputSchema`。**
- **多数小体量 MCP 库（Malloy、letsagents 等）**：只配 `typecheck` 或薄 mock 测试，几乎没有真机 e2e 与属性测试。这正是它们频繁出现“返回成功但像素错色/索引越界”的原因（本项目 B55 若在纯 mock 下同样会绿——mock 无法模拟 `Color::getIndex()` 查全局色板）。**教训：凡跨进 C++ 宿主语义的边界，mock 只能测协议格式，真机 Aseprite 测试不可替代。**
- **Aseprite 上游自带资产**：
  - `tests/` 下有大量 Lua 脚本在真实 Aseprite 内执行断言；上游 CI 用 `clang-tidy` review + `lint_commit.yml`（提交信息格式检查）。
  - `security.cpp` 白名单/权限模型、C++ Lua 绑定（`src/app/script/*_class.cpp`）是脚本 API 的**唯一真源**——B55 的 `Color::getIndex()`、B38 的 `push_docobj` userdata 身份问题、U21 的枚举值，全部靠查这里定案，不能凭网上旧版 API 文档。

---

## 3. 从真实缺陷反推根因类别：让每类检查对准一类血案

把 B34–B59 与 U21–U24 按根因归类，可以避免“为了上工具而上工具”：

| 根因类别 | 代表案例 | 最有效的针对性防线 |
|---|---|---|
| A. 宿主 Lua/C++ API 语义错觉 | B55 `putPixel(Color)` 查全局色板；`app.color` 不存在；Timer `onTick` 拼写；`Layer` userdata 作 table 键 | LuaCATS 类型定义 + 真机 `load()`/执行测试 + 基于 C++ 源码核对过的领域静态规则 |
| B. 字符串模板生成代码 & 编码边界 | B50 `luaEscape` NUL 贪婪 `\ddd`；CLI `--scale` 顺序；`load` 行号偏移；JS 测试里 `"\012"` 八进制混淆 | 自研模板静态扫描 + `load()` 编译检查 + 字节级断言 + 严格 TS 检查测试目录（抓 TS1487） |
| C. 跨进程/跨会话状态与产物漂移 | B56 常驻 worker 复用旧内存 Sprite 并覆盖磁盘新成果；live `SAVE_FILE=false` 与磁盘分歧；运行中 exe 锁定未重编 | 磁盘内容指纹失效缓存 + `live_status`/doctor 报告运行时构建指纹 + 统一入口自检 |
| D. 异步、并发与协议生命周期 | B34 WS 未监听 `error`、跨连接 pending 串话；B35 `ensureWorker` 双 spawn 竞态；B52 固定 marker 可伪造 | `no-floating-promises`/`no-misused-promises` + `fc.commands` 模型测试 + 每任务随机 nonce |
| E. 解析器/二进制输入边界 | B53 `parseBta` 越界/inflate 炸弹/契约不统一；Jazzer CRC 盲区 | `fast-check` 结构化模糊 + Jazzer（修 CRC 后再喂）+ 资源上限 |
| F. 弱断言假绿测试 | B54 e2e 只查 `existsSync`；indexed 测试画完立刻切回 RGB；测试文件不被 tsc 检查 | 断言产物尺寸/像素值 + 反向补丁（变异）验证 + `tsconfig` 纳入 `test/` |
| G. 模型接口人体工学（LLM-facing UX） | U21 单位秒/毫秒混用；261 参数无描述；U22 读回键重排；U23 手抄矩阵掉行 | schema 参数描述/单位静态门禁 + `annotations` + `rowsFile`/`frames` 批量输入 + 回执自检字段（返回 `matrixRows` 对 `spriteHeight`） |

---

## 4. 静态维护代码质量：可落地的技术分层

### L0. TypeScript 编译器严格基线（零依赖，最高性价比）

分三批推进，避免大爆炸式改坏语义：

**第一批：立即开启（实测 0 错误，零行为变更）**

在 `tsconfig.json` 中增加：

```jsonc
{
  "compilerOptions": {
    "strict": true,
    "noUnusedLocals": true,
    "noUnusedParameters": true,
    "noFallthroughCasesInSwitch": true,
    "noImplicitReturns": true,
    "noImplicitOverride": true
  }
}
```

同时把测试纳入类型检查：新增 `tsconfig.typecheck.json`（继承 `tsconfig.json`，`"noEmit": true, "rootDir": ".", "include": ["src/**/*.ts", "test/**/*.ts"]`），并加脚本：

```json
"typecheck": "tsc -p tsconfig.typecheck.json --noEmit"
```

这一步直接抓住 `protocol-integrity` 那 6 个 TS1487 错误——它们本身就是 B50 测试输入被八进制转义悄悄改写的隐患。

**第二批：精选 `strictTypeChecked` 价值项（配 ESLint 类型感知规则）**

- `noPropertyAccessFromIndexSignature`：可逼开发者对 `Record<string, any>` 的索引访问显式写 `args["x"]`，但本项目工具 handler 大量使用 `args.foo`，改动噪音大，暂不建议硬开。
- `exactOptionalPropertyTypes`：在 zod `.optional()` 默认注入 `undefined` 的项目里，会导致 `{ x: undefined }` 与 `{ }` 类型冲突，成本偏高，暂缓。
- `isolatedModules`：未来若切换构建器/加 SWC 时需要，提前开启基本无害。

**第三批：`noUncheckedIndexedAccess` 渐进治理（当前 211 错）**

只对纯函数、边界解析模块单独建严格子配置（如 `tsconfig.strict-core.json` 只包含 `src/core/pixelmap.ts`、`src/core/bta.ts`、`src/core/result.ts`），先用真值收敛到 0，再挂进 `typecheck` 防回退。严禁用满屏 `!` 消错——那是把编译器检查变成自欺欺人。

### L1. 快速 Lint（oxlint 打底，ESLint 类型感知补深水区）

**oxlint（本机已装 1.99.0，毫秒级，无插件依赖地狱）**

建议落 `.oxlintrc.json` 并加脚本 `"lint:fast": "oxlint src test extension"`（Lua 由专门的 L2/L3 工具查）：

- 开启 `correctness`（默认即含 `no-octal-escape`、未用变量等）。
- 对本仓库审计出的 `no-useless-spread` / `no-useless-fallback-in-spread` 噪音：顺手清掉（5 处改动都极小），保持 warning 清零，这样 CI 能用 `--deny-warnings` 守干净基线。
- 测试中确需表达 NUL 字节时，统一写显式 `"\u0000"` 或 `"\\012"`（双反斜杠），从根上不再出现八进制字面量，也就不需要给 `no-octal-escape` 开白名单。

**ESLint flat config + typescript-eslint（深水区规则，oxlint 非类型感知版本覆盖不全）**

如果后续愿意引入本地 devDependencies（`eslint`、`@eslint/js`、`typescript-eslint`），不必全量搬 `strictTypeChecked`（噪音太大），只精准启用 4 条对本项目有真实杀伤力的规则：

1. `@typescript-eslint/no-floating-promises` —— B34/B35 一类异步漏 `await` 直接导致未处理拒绝或竞态。
2. `@typescript-eslint/no-misused-promises` —— 防止把 async 函数传给 `setTimeout`/`on("data")` 后异常无人接。
3. `@typescript-eslint/switch-exhaustiveness-check` —— 对工具域、消息类型分发兜底。
4. `no-restricted-syntax` 自定义 ban：禁止 `@ts-ignore`（要求写带解释的 `@ts-expect-error`）。

> 若不想增加 npm 安装负担，也可以用**零依赖 Node 自定义静态检查**（见 L2）覆盖本项目特有风险，通用 Promise 规则留给 `oxlint` 类型感知生态（tsgolint）成熟后再评估。

### L2. 本仓库专属零依赖静态检查器（`scripts/static-check.mjs`）——填 CodeQL/ESLint 的盲区

本项目最有特色的一道防线。**纯 Node ESM + 已有 `zod`/`tsx` 即可跑，无需新增第三方包**，挂到 `npm run check:static` 和 CI。

**① 工具 schema 契约静态门禁（直接消灭 U21/U24 土壤）**
- 工具名全局唯一；每个 `inputSchema` 必须为 `type:"object"` 且 `additionalProperties:false`（B51 成果锁死）。
- 参数 `.describe()` 非空检查：**对新增工具/参数要求 100%**；存量 261 个缺描述项用“基线白名单（文件或清单）+ 只减不增”策略收口（记录存量清单，新增参数缺描述即报错，修一个删一个，防止基线数字反弹）。
- **单位关键词强制**：参数名或描述涉及 `duration`、`timeout`、`interval` 时，描述里必须出现明确单位词（`seconds`/`second`/`s` 或 `milliseconds`/`ms`，且不能与参数命名冲突）。`durationMs` 参数名带 `Ms` 也要在描述写 `Milliseconds`。
- `tools/list` 默认核心工具面 JSON 体积预算（例如 core schema 序列化后 < 35KB）：防止工具描述膨胀悄悄吃掉每次对话的模型上下文窗口。
- 工具 `annotations`（`readOnlyHint`/`destructiveHint`）存在性抽查：标记 `readOnlyHint:true` 的工具实现体中不得出现 `save(` / `saveAs(` / `{ mutating: true }`（除非有注释豁免理由）——这条静态规则能直接防 B38/B43 那种“只读导出触发自动备份/改内存状态”的回退。

**② 生成 Lua 的领域静态规则（把血泪坑写成正则/模板扫描）**

扫描 `src/lua/snippets.ts` 与所有 `src/tools/*.ts` 中的 Lua 模板片段（可用 `innerScript(body)` 生成完整文本统一扫）：

| 规则 | 拦截的真实坑 | 建议写法 |
|---|---|---|
| Lua 字面量裸调方法 `"..." :lower()`（引号后紧跟 `:ident(`） | Lua 语法错误：“attempt to index string value”（裸字面量须加括号） | 写成 `("..."):lower()` 或先赋局部变量 |
| `onTick` 作表键出现在 Lua 代码里 | Aseprite Timer 只认小写 `ontick`（C++ 绑定实证） | 强制 `ontick` |
| `io.open(` 被直接塞进无 `function() ... end` 包裹的 `pcall(io.open` | `security.cpp` 用 `debug.getinfo` 取栈帧 source，C 闭包使 source=`=[C]`，权限哈希失配 | 必须 `pcall(function() return io.open(...) end)` |
| 字符串参数原样 `${args.<stringField>}` 未经 `luaEscape`/`luaPath`/`luaColor` 进入 Lua 体 | Lua 代码注入 / 引号截断 | 强制走 `src/core/security.ts` 包装函数（当前实测 0 违规，设为只减不增门禁） |
| 新增未登记 `_G.<name> =` 全局导出 | 桥与 worker 全局命名空间污染（如 B44 `_G` 泄漏、`main.lua` 变量污染） | 维护 `_G` 导出白名单（现有 `find_layer`/`pset`/`pixel_value` 等），超单需显式加白名单 |

### L3. 嵌入式 Lua 静态分析（关键前提：先把 Lua 从 TS 字符串里“掏出来”）

**核心障碍**：Luacheck、Selene、LuaLS 都只吃 `.lua` 文件；本项目 90% 的 Lua 逻辑嵌在 TS 模板字符串里，它们默认根本扫不到。

**解法：`scripts/dump-lua-snippets.mjs`（导出桥接与 PRELUDE 供静态检查）**

- 用 tsx 导入 `src/lua/snippets.ts` 的 `PRELUDE`、`WORKER_SCRIPT` 与 `extension/main.lua`、`extension/sha256.lua`，原样写入临时目录（如 `.cache/lua-lint/` 或系统临时目录）并**用真实 Aseprite 先跑一遍 `load()` 编译预检**（比任何第三方 Lua 编译器都准，因为 Aseprite 可能裁过标准库语法）。
- 预生成 `build/lua-lint/` 下独立工具脚本或抽取 `main.lua` 的 `PRELUDE` 依赖为桩定义（`---@meta` 声明 `find_layer`、`ok_result`、`save` 等签名，避免 `undefined-global` 噪声淹没真问题）。

**三道 Lua 工具链的角色分工（Lua 5.4.6）：**

1. **Luacheck**（快、稳，抓拼写与未使用局部变量、意外全局写入）
   `.luacheckrc` 要点：
   - `std = "lua54"`。
   - `read_globals` 声明宿主只读全局：`app`、`json`、`Color`、`Image`、`Sprite`、`Point`、`Rectangle`、`Size`、`Brush`、`Palette`、`ColorMode`、`BlendMode`、`AniDir`、`SpriteSheetType`、`SpriteSheetDataFormat`、`RangeType`、`Align`、`FlipType`、`Ink` 等（对照 `engine.cpp` 中 `lua_setglobal` 注册清单生成，别凭记忆漏项/多写）。
   - `globals`（允许赋值的全局）：`SAVE_FILE`、`print`（桥内 `_eval` 会临时重定义 `print`）——其余一律禁止赋全局。这一条能直接抓出“忘了写 `local` 污染 `_G`”类 bug。
   - 自定义 `fields` 细表：给 `app.fs`、`app.pixelColor`、`app` 常用字段配 `fields` 并设 `other_fields = false`，即可抓 `app.fs.joinPth` 这种拼写错。注意 `app` 由 C++ `app_object.cpp` 动态建表，字段清单应从 `app_object.cpp` 提取核对。
2. **LuaLS + LuaCATS（`aseprite.d.lua`）做类型与返回契约检查**
   - 维护一份 `aseprite.d.lua`（`---@meta`），只覆盖本项目真正用到的宿主 API（约 60–80 个类/函数即可起步，不求覆盖 Aseprite 全部 API）：
     - `---@class Sprite` 标出 `colorMode: number`、`transparentColor: integer`、`palettes: Palette[]`、`filename: string`、`isModified: boolean`；
     - `Image:putPixel(x: integer, y: integer, color: integer|Color)`（重点注明 INDEXED 下建议传整数索引）；
     - `app.fs.fileSize(path: string): integer`、`app.open(path: string): Sprite?`（返回可空！）。
   - `.luarc.json`：`"runtime.version": "Lua 5.4"`、`"workspace.library": ["./types"]`、`"workspace.checkThirdParty": false`、`"diagnostics.globals": ["SAVE_FILE"]`。
   - CI 命令：`lua-language-server --check <dumpedDir> --checklevel=Warning --configpath=...`。先在 `main.lua` 与 `PRELUDE` 上把 `undefined-global`、`assign-type-mismatch` 清零，再扩展覆盖工具 body。
3. **运行时 `load()` 编译门禁（已有 `test/unit/lua-syntax.test.ts`，继续保留）**
   - 这是离真相最近的一道门（LuaLS 再强也模拟不了 Aseprite 裁剪后的标准库与全局表），要补齐两点：
     - 给它的 `execFileSync` 加上 `env: { ...process.env, ASEPRITE_USER_FOLDER: <临时隔离目录> }`，修掉裸跑污染 profile 的问题；
     - 不只测“每个工具默认参数生成的 body”，还对 `pixel_map` 多帧、新参数组合生成的 Lua 做覆盖（§5 新测试同步扩展）。

### L4. CodeQL、C/C++ 静态分析与 Sanitizer

**CodeQL（GitHub 免费，适合本仓库开源分支）**

- **JS/TS 面**：`build-mode: none` 即可跑内置 `js/code-injection`、`js/command-line-injection`、`js/path-traversal`。但要注意默认模型不认识 MCP SDK 的 `req.params.arguments` 是不可信 source——需要写自定义 QL pack 扩展 `Source` 和 `Sink`（参考 `CodeInjectionCustomizations.qll` 中扩展 sink 的机制）。
- **自定义“Lua 代码注入” taint 模型**：`Source` = `ToolDef.handler` 的 `args` 参数（或 zod parse 结果）；`Sink` = `backend.exec(...)` / `innerScript(...)` / `wrapScript(...)` 的字符串参数；`Sanitizer` = `luaEscape`、`luaPath`、`luaColor`、`luaEscape` 包裹后的模板。这样一个 CodeQL 查询就能跨文件追踪“用户传入 `layer` → 某中间变量 → 拼进 `body` → `exec`”的完整污染路径，比 §L2 的单行正则强得多，且能自动发现跨函数流。
- **C/C++ 面**：`build-mode: manual`，CMake 开 `-DCMAKE_EXPORT_COMPILE_COMMANDS=ON`，只构建相关 target（全量 Aseprite 构建在 CI  runner 上较重，可用 `compile_commands.json` 存在后限制路径/超时，或夜间跑）。
  参考工作流结构（CodeQL action v4）：

```yaml
strategy:
  matrix:
    include:
      - language: javascript-typescript
        build-mode: none
      - language: c-cpp
        build-mode: manual
```

**C/C++ 静态与动态防线（结合本仓库已有 `.clang-tidy` 与 F1/F2/F3 自研改动）**

- **clang-tidy 精准跑自研改动**：仓库已有 `.clang-tidy` 和 `clang_tidy.yml`（上游 PR review 机制）。自研 fork 只需保证我们新增的 `src/fork/*` 与 `// game-fx:` 修改文件纳入 `compile_commands.json` 检查，本机命令示例：
  `clang-tidy -p build-ui <改动cpp路径> --quiet`（注意与 MSVC 头文件兼容时可用 `-extra-arg=/imsvc...` 或优先在 Ninja + clang 配置下生成 compile_commands）。
- **编译器告警与 `/analyze`**：MSVC 下对自研 C++ 文件单独评估 `/analyze`（不建议全上游开 `/WX`）；Clang 下 `--analyze`。
- **ASan / UBSan（强烈推荐给自研像素/格式代码）**：建独立 `build-asan` 配置（Clang 或 MSVC `/fsanitize=address`），跑 `tests/` 与 MCP 生成的复杂像素脚本。凡涉及 C++ 指针、像素缓冲、文件解码的新原生下沉功能（按 AGENTS 高性能功能须下沉 C++ 的要求），合并前过一次 ASan 比跑十次 Lua 单测更能防崩溃。
- **libFuzzer / AFL++**：针对原生格式解码（`.aseprite`/BTA/自定义瓦片格式解析）写 C++ fuzz target。Lua 侧 `parseBta` 已经用 Jazzer 验证过“CRC 不修会漏深度变异”的教训（见姊妹篇），原生 fuzz 同样要注意校验和/容器结构约束。

---

## 5. 高效 Debug 与排错：打通“TS → 传输 → worker/桥 Lua → C++”链路

### 5.1 先看清这个项目的 7 个典型排错陷阱（全部来自实战）

1. **报错位置是假的或被删掉了。** live 桥 chunk 名是 `main.lua`，`cleanError` 又用 `gsub("^[^\n]-%.lua:%d+: ", "")` 把行号删掉；batch 报 `op:NNN`（含 PRELUDE 偏移）。结果：报错了也不知道工具代码哪行错。
2. **只有 `tostring(err)`，没有 `debug.traceback`。** 深层 helper（`target_cel` → `resolve_layer` → `normalize_cel`）内部抛错，只回最内层一行消息，不知是谁调进来的。
3. **“我明明改了代码，跑出来还是老样子”。**
   - 情况 A：常驻 worker 里 `luaOpen` 复用了旧内存 Sprite（B56），磁盘已被另一个客户端改掉，读回仍是旧画面，甚至把旧内存存盘覆盖新成果。
   - 情况 B：改的是 `src/`，重跑了 `npm run build`（更新 `dist/`），但客户端配置指向的是 `bun build --compile` 出的 `aseprite-mcp.exe`；exe 正被运行中的 MCP 子进程锁定（EPERM）没能重编，或者改了没重启连接器。
4. **live 内存 ≠ 磁盘文件。** live 下 `SAVE_FILE=false`，工具返回 `ok:true` 只代表改了 GUI 内存；随后调用走 CLI 的导出工具若没走内存分支，读的是磁盘旧文件。
5. **stdout 是生命线。** MCP stdio server 往 stdout 打一行普通日志就会污染 JSON-RPC 流（`print` 在 Aseprite worker 里又是结果通道）；桥 `_eval` 临时劫持了全局 `print`，嵌套脚本若保存并恢复错引用，结果行就丢了。
6. **权限弹窗卡死无头/自动流程。** 非白名单路径脚本或 `pcall(io.open, ...)` 导致的 `=[C]` source 哈希失配，在 GUI 下静默弹对话框，外部测试表现就是“超时 30 秒”。
7. **真机 GUI e2e 与用户正在用的编辑器互相干扰。** 测试若连默认 9123/9124 端口或复用用户 `build-ui` 配置目录，会撞占会话或弹窗。

### 5.2 立即可用的代码级排错改进（本次同步实现）

- **B57：错误行号精确映射回 body + 出错源码行摘录 + 精简堆栈**
  - TS 侧导出 `INNER_BODY_START_LINE`（由 `innerScript` 前缀按换行数精确计算，不靠手估常数）。
  - batch `WORKER_SCRIPT` 与 `wrapScript` 改用 `xpcall(..., errorHandler)` 捕获 traceback。
  - live 桥 `_eval` 保留 `@SELF_PATH` chunk 名不动（权限安全），接收服务端传来的 `bodyStartLine`，在 `xpcall` 错误处理器里把 `<SELF_PATH>:<chunkLine>: msg` 改写成 `mcp body line <bodyLine>: msg` 并附精简 traceback，最后以 `error(msg, 0)` 抛出（避免 `cleanError` 二次剥离）。
  - TS 侧统一 `mapLuaRuntimeError(errText, body, bodyStartLine)`：解析出 body 行号 N 后，从当前调用生成的 `body` 文本里抽出第 N 行源码附在错误里（`  > <code>`），并清理无意义的 C 栈帧。
  - 验收必须用真 Aseprite 跑 `innerScript("local a=1\nerror('boom')")` 断言映射出的 body 行号确实为 2（防偏移公式算错 1 行）。
- **B56：常驻 worker 文件指纹自动失效（杜绝“读旧内存 + 回写覆盖新盘”）**
  - 在 Lua `HELPERS` 实现轻量磁盘指纹：读取文件总字节数 + 首/中/尾各若干 KB 的字符串拼接（`.aseprite` 是 zip 容器，文件中部/尾部含 central directory 与 CRC32，任何像素/帧/色板改动都会改变指纹；比单看 mtime 更可靠，且不受同毫秒连续写入影响）。读取失败用 `pcall` 降级为 `nil`（退回旧复用行为，绝不因此反复重开）。
  - `_G.__mcp_disk_fp[normPath]` 记录“当前打开的这份内存 `spr` 对应的磁盘指纹”。在 `luaOpen` 末尾初始绑定、`save(spr)` 写盘成功后立即刷新（以及 `create_sprite` 的 `saveAs` 后调用 `mark_sprite_synced`）。
  - **仅在 batch（`SAVE_FILE ~= false`）生效**：`luaOpen` 找到已打开的 `spr` 且磁盘当前指纹非空、与已记录指纹不一致时，先 `s:close()` 再重新 `app.open`，保证拿到磁盘最新内容。live 模式（`SAVE_FILE == false`）绝不自动关标签页/重开——那是画师的未保存画布。
  - 注意 close 失败（如文档被事务锁定抛 `LockedDocException`）要显式报错，不能 `pcall` 吞掉后继续拿旧 `spr` 用。
- **运行时构建指纹（让“跑的哪份代码”一眼可查）**
  - 在 `live_status` 返回的 JSON 里附带 `runtime` 信息：`pid`、入口脚本路径（`process.argv[1]` / `import.meta.url`）、入口与 `dist/index.js` 的 `mtimeMs`/`size`、Node/Bun 运行时版本与版本标识、进程启动时间 ISO 字符串。
  - 配合 `doctor` 或 `live_status`，排查“改了没生效”时第一步对比客户端正在跑的进程 PID/入口 mtime 与磁盘上刚 build 的 mtime，10 秒定位，不再盲猜。
- **结构化调用日志（走 stderr，绝不走 stdout）**
  - 在 `server.ts` `CallToolRequestSchema` handler 外层加统一计时与 `logDebug`：工具名、耗时 ms、backend kind、ok/error、错误首行。现有 `DEBUG=true` 环境变量开关直接可用；后续如要持久化可扩展为 `ASEPRITE_MCP_LOG_FILE=<jsonl路径>`（append-only，单行 JSON）。

### 5.3 自检、复现与回放工具箱（把“一次性临时脚本”固化为正式工具）

在 `aseprite-mcp-unified/scripts/` 提供两个维护型 CLI（纯 `.mjs`，Node ≥20 直接跑，不经 tsx 也可执行）：

**① `scripts/mcp-call.mjs` —— 一条命令调任意 MCP 工具（解决 U23 与日常复现）**

```bash
# 内联 JSON 参数，直接走仓库最新 dist/index.js（绕开未重编的 exe）
node scripts/mcp-call.mjs --tool get_sprite_info --args '{"file":"try/a.aseprite"}'

# 从 JSON 文件读取大 payload（8 帧 64×64 rows 不再由模型手抄进命令行引号）
node scripts/mcp-call.mjs --tool pixel_map --args-file try/detective-run/frame4.json

# 用打包 exe 测生产形态 + 把返回的图片存成 PNG 供肉眼检查
node scripts/mcp-call.mjs --bin ./aseprite-mcp.exe --tool view_sprite \
  --args '{"file":"try/a.aseprite","frame":4}' --save-images try/debug-view
```

实现要点：使用官方 SDK `Client` + `StdioClientTransport`（继承干净 env、按需注入 `ASEPRITE_MCP_FORCE_BATCH=1` 或 `ASEPRITE_PATH`），打印耗时、`isError`、文本内容摘要；`--save-images <dir>` 把 `type:"image"` 块解码写盘并打印文件路径。这样画师的 `.aseprite`、模型输出的 JSON 文件和工具结果之间**零手抄转写**，且每次都能指定跑 `dist` 还是 `exe`。

**② 失败 Lua 自动落盘（opt-in）与 `aseprite -b` 直接回放**

- 当环境变量 `ASEPRITE_MCP_DUMP_LUA=1` 时，`BatchBackend.exec` 对失败任务把 `wrapScript(body, marker)` 写入 `tmpdir()/aseprite-mcp-dumps/<timestamp>-<rand>.lua`，并在返回 `error` 尾部追加 ` (script dump: <path>)`。
- 排查者拿到路径后直接执行 `aseprite -b --script <path>` 单步看完整 stdout/stderr（绕开 MCP 协议层，判断问题在 Lua/C++ 还是在协议封装）。
- 默认关闭落盘（避免敏感图层数据在磁盘无感堆积）；`try/` 内存放真实复现脚本时也建议用脱敏小样例。

### 5.4 TS / 进程 / C++ 三层断点调试实操

- **Node / Vitest 断点**：
  - 单测单文件调试：`node --inspect-brk ./node_modules/vitest/vitest.mjs run test/unit/pixelmap.test.ts`（或 `npx vitest --inspect-brk --no-file-parallelism ...`），Chrome 开 `chrome://inspect` 或 VS Code attach。
  - 独立 stdio server：`node --enable-source-maps --inspect-brk dist/index.js`（source map 已在 tsconfig 开启 `sourceMap:true`，务必加 `--enable-source-maps` 才能在堆栈里看到 `.ts` 行号）。
  - Bun 打包 exe 堆栈与 Node 行为有差异：凡复杂 JS 异常先 `node dist/index.js` 对照；Bun 1.5 支持 `bun --inspect dist/index.js` 本地断点，确认是否打包器引入差异。
- **worker / 桥内部断点思维**：Aseprite 内嵌 Lua 不支持常规 Node inspector；不要试图在 `load` 里下断点。高效做法是：
  - 用 `lua-syntax.test.ts` 的批量 `load()` 思路做语法定位；
  - 用 `string.sub` 二分切分 body（或注入分段 `ok_result` 前的 `print(marker .. ...)`）定位首个出错语句；
  - 用新增的 body 行号映射 + `debug.traceback` 直接定位到具体语句。
- **C++ 断点（自研 F1/F2/F3 / `fxd` / CLI 行为）**：
  - `build-ui` 带 PDB（RelWithDebInfo/Debug），用 Visual Studio（`D:\IDEA\vs26`）或 `cdb` 启动 `build-ui/bin/aseprite.exe -b --script repro.lua` 复现无头崩溃。
  - 排查“参数顺序/CLI 行为”（如 B54）时，断点打在 `src/app/cli/cli_processor.cpp`（本 fork `--frame-range` 在 `cli_processor.cpp:691` 附近按 0-based 处理）比看外部猜测快得多。
  - 只按自己拉起的 PID 结束进程树，严禁按映像名批量杀 `aseprite.exe`（会误杀用户正在画图的 GUI）。Windows 沙箱下 Bash 退出会通过 Job 对象连带杀掉未脱离的子进程——需要保留 GUI 时要用真正脱离任务管理的方式启动并记录 PID。

---

## 6. 运行测试的高效体系：分层、并行、属性、变异、契约

### 6.1 测试分层与 Vitest 并行配置（直接实测落地）

当前 `vitest.config.ts` 对全部测试设 `fileParallelism:false, maxWorkers:1`。拆分两个 project：

- `unit`（`test/unit/**/*.test.ts`）：`fileParallelism: true, maxWorkers: 4`（实测 9.75s vs 30.76s）。约束：单测不得绑定固定端口（统一 `port:0`），凡起 `aseprite` 子进程必须传隔离 `ASEPRITE_USER_FOLDER`。
- `e2e`（`test/e2e/**/*.test.ts`）：保持 `fileParallelism: false, maxWorkers: 1`。原因：真机 GUI 桥接会连固定/发现端口、占活动窗口，盲目并行反而引入 flaky。
- `test`（`test/helpers` 或特殊桥测试按性质归位）：`protocol-integrity.e2e.test.ts` 等需要起多个无头进程跑随机字节的放 `e2e`；`lua-syntax.test.ts` 虽只跑一次进程编译几十个字符串，归 `unit` 也无端口冲突（已验证并行通过）。

脚本设计：

```json
"typecheck": "tsc -p tsconfig.typecheck.json --noEmit",
"test": "vitest run --project unit",
"test:e2e": "vitest run --project e2e",
"test:all": "vitest run",
"check": "npm run typecheck && npm run check:static && npm run test:all"
```

> 纪律重申：`npm test` 以后是**并行单测（快，日常高频跑）**，但凡改 `src/lua/`、`src/tools/` 的 Lua 模板、`extension/*.lua` 或 `server.ts` 契约，必须跑 `npm run check`（或至少 `npm run test:all`）。这条必须写进 README/AGENTS 提示，不再靠口头记忆。

### 6.2 消灭“弱断言假绿”：断言产物真值 + 反向补丁验证

B54 的教训是 `existsSync(out)` 在旧文件残留、尺寸错、空白图时全部通过。本项目凡产生**文件或像素**的工具，e2e 断言必须满足三选二：

1. 文件头/结构字段值正确（PNG IHDR 宽高 = `readUInt32BE(16/20)`，GIF logical screen = `readUInt16LE(6/8)`，`.aseprite` 用独立新进程重开读回）；
2. 像素值精确匹配（例如 `read_pixels` 映射 hex 后逐格比对预期矩阵，或用内置 `decodePng` 抽查像素）；
3. **陈旧文件免疫**：先删旧输出或预写一个内容不同的小文件再导出，验证确实被替换（注意 `export_image` 原来用 `mtimeMs <= prevMtime` 判替换，在同时间粒度覆盖下会误报失败——改用“先删目标输出 + 验证存在且非空”，用 `utimesSync` 把旧输出 mtime 调到过去做回归测试）。

**反向补丁验证（穷人版 mutation testing，零依赖，可立即做）：**
对关键回归测试，本地维护一个小脚本或手动检查清单，验证“把 bug 改回去，测试一定会红”：
- 把 `export.ts` 的 `--scale` 临时挪回 `--save-as` 后 → `indexed-pixel-export.e2e.test.ts` 必须失败；
- 把 `pset` 改回不调用 `pixel_value` → indexed 精确色 e2e 必须失败；
- 把 B56 指纹校验关掉 → 跨进程陈旧缓存 e2e 必须失败。
这比追求一个漂亮的 mutation 百分比更能证明“这个测试真的在守这条 bug”。

### 6.3 `fast-check` 属性测试（已装依赖，扩面性价比极高）

仓库已有 `fast-check` 与 `test/unit/property-fuzz.test.ts`。建议补齐以下 4 条高价值不变量（全部纯 TS 或单次批量 Lua 执行，毫秒到百毫秒级）：

1. **`pixel_map` ↔ `read_pixels` 往返等价**：随机生成小尺寸（4×4 ~ 16×16）、4~8 色调色板与稀疏 `rows`（含 `.`、空格、擦除 `#00000000`），绘制后用 `read_pixels` 读回，把双方 `palette + rows` 展开为 hex 矩阵比较——**必须比较 hex 值，绝不比较单字符 key**（U22 键重排是特性不是 bug）。这一条属性测试若早存在，B55（indexed 错色）和 U22 误解一次就会暴露。
2. **色板映射幂等性**：在 INDEXED 随机调色板下，`pixel_value(s, parse_color(c))` 得到的索引所对应的 hex，再用同一函数映射，必须得到相同索引（幂等，不漂移、永不返回越界索引或透明索引——除非输入 alpha=0）。
3. **`luaEscape` 全码点字节往返**：随机 Unicode（含代理对边界、NUL、`0`–`9` 紧随 NUL、换行、CR、`"`、`\`、UTF-8 中文/emoji），拼成 Lua 数组 `load()` 执行后逐字节与 JS `Buffer.from(str, 'utf8')` 比对。替代手写的 `"\012"` 案例，一劳永逸覆盖 `\ddd` 贪婪坑。测试里 NUL 一律用 `"\u0000"` 写，消灭 TS1487。
4. **Worker 帧解析模型测试（`fc.commands`）**：模拟随机交错到达的 `{script, marker, done}`、伪造旧 marker 行、换行分包、worker 中途退出，断言结果只归当前 nonce 任务、queued 任务不悬挂、不做重复执行。

### 6.4 变异测试（StrykerJS）：小范围、按模块、先验证 runner 可用

- 目标：量化 `src/core/`（`bta.ts`、`color.ts`、`pixelmap.ts`、`raster.ts`、`security.ts`、`result.ts`）里“断言到底有多强”。
- 配置要点（落地前必须先跑 1 个文件冒烟验证 Vitest 4.1.12 与所装 `@stryker-mutator/vitest-runner` 版本兼容；Stryker 在部分 Vitest 新版本上会出现变异体插桩后测试不失效的假存活问题）：
  - `mutate` 只列 `src/core/*.ts`（排除 `src/tools/**` 大段 Lua 字符串模板——模板里的字符串改动会被当成变异体，杀掉它们必须靠 e2e，放进单测变异只会虚高“存活率”或逼出无意义断言）。
  - `checkers: ['typescript']`、`thresholds` 初期设为观测值（如 `low: 60, break: 50`），随存量被杀死逐步上调；`incremental: true` 并把报告目录加进 `.gitignore`。
- 更省钱的替代：**第 6.2 节的反向补丁验证 + 每季度一次手动对 `core/` 关键函数跑 Stryker `--mutate` 局部抽查**。不用为变异测试搭重型常驻 CI。

### 6.5 覆盖率、契约快照与 MCP 规范一致性

- **覆盖率（`@vitest/coverage-v8`）**：只把 `src/core/**` 的分支覆盖作为参考指标（初期不设硬 `break` 阈值，先出报告看盲区），单看 `branches` 比 `lines` 有用。工具层 `src/tools/*.ts` 大量是 Lua 模板字符串，TS 行覆盖再高也没检查字符串里面一个像素对没对——这是本项目读覆盖率报告最容易自欺的地方。
- **契约快照测试**：把 `tools/list`（默认 core + 全部 domain 展开两份）规范化（去掉 `description` 或保留但排序固定）存成快照文件。改 schema、删参数、收紧 enum 时快照 diff 必须经人工确认。配合 `additionalProperties:false` 和 Levenshtein 纠错提示（B51 已有）形成完整契约演进纪律。
- **MCP 规范一致性（conformance / Inspector）**：
  - 本地交互调试用官方 Inspector（`package.json` 已有 `inspector` script），注意它默认跑 `node dist/index.js`——若 dist 未 build 会测旧代码。
  - 发布前可用官方 `@modelcontextprotocol/conformance`（或固定版本的 SDK 测试套件）对 HTTP/stdio 初始化、list、call 错误通道做基准核对。牢记前面研究勘误：协议版本常量以已装 SDK 实际值（当前 `2025-11-25`）为准，规范存在 2026-07-28 修订（SEP-2567），不要凭旧注释删除有效兼容代码（B49 勘误教训）。
  - 工具错误分流测试：参数 schema 不符、未知参数 typo 必须返回 `isError:true` 且含修正建议（当前 SDK 包内行为），业务失败（越界帧、缺图层）也返回 `isError:true` 带可操作建议，绝不让异常逃逸成进程崩溃或连接超时。另加 stdout 纯净性测试（子进程 stdio 客户端能正常完成握手与工具调用本身即最强断言）。

---

## 7. CI 分层门禁建议（快 → 慢，失败即停在最便宜的一层）

| 层级 | 内容 | 预期耗时（本机量级） | 触发时机 |
|---|---|---|---|
| Gate 1 静态秒级 | `npm run typecheck`（含 test）+ `npm run check:static`（自研模板/schema 规则）+ `oxlint src test` | 3–8s | 每次本地提交前 / pre-commit |
| Gate 2 并行单测 | `vitest run --project unit`（4 workers） | ~10s（实测 9.75s） | 每次保存后 / push 前 |
| Gate 3 真机回归 | `npm run test:all`（串行 e2e + 并行 unit） | 数十秒级 | 改 Lua/模板/桥/协议/导出后**必跑**，PR 必跑 |
| Gate 4 模糊与原生 | `npm run test:fuzz`（本地 20s）、Jazzer（可选 Java 环境）、C++ ASan 测试与 clang-tidy（自研文件） | 30s–分钟级 | 改解析器、安全边界、C++ 原生下沉代码时 + nightly |
| Gate 5 契约/安全深度 | CodeQL（JS/TS `none` + 自定义 Lua sink pack；C/C++ `manual`）、Luacheck / LuaLS（对 dump 出的 Lua 检查）、Stryker 增量（`core/` 纯模块） | 分钟级 | PR nightly / 发布前 |

---

## 8. 分阶段落地路线图与验收指标

**P0（本次立即落地，零新增 npm 依赖）**
1. 修复本轮全部已登记剩余缺陷：B56（worker 磁盘指纹刷新与防覆盖）、B57（Lua 报错 body 行号+源码行+traceback）、B58（`export_image` 同 mtime 误判）与 U21–U24 中可无损落地的项，新增 B59（测试 profile 未隔离与八进制非法转义）并修复。
2. `tsconfig.json` 开启 5 个实测 0 错误严格开关；新增 `tsconfig.typecheck.json` 与 `npm run typecheck` 覆盖 `src`+`test`。
3. Vitest `projects` 拆分 `unit`（并行 4 workers）/`e2e`（串行），`npm test` 默认走快测，`npm run test:all` 保持全量真机。
4. 落地 `scripts/static-check.mjs`（工具 schema/单位/描述基线 + Lua 模板 5 条领域规则）与 `scripts/mcp-call.mjs`（命令行精确调用工具与存图）。
5. `live_status` 输出运行时构建指纹，失败 Lua 支持 `ASEPRITE_MCP_DUMP_LUA=1` 落盘回放；补齐 `annotations`（核心只读/破坏工具）。
6. `live.e2e.test.ts` 与 `lua-syntax.test.ts` 改用隔离 `ASEPRITE_USER_FOLDER`（GUI 测试用 `seedScriptAccess` 预写临时 profile 信任项）。

**P1（1–2 周内，少量新工具或脚本扩展）**
- 补齐 core 工具与常用隐藏域参数 `.describe()`，把剩余 **252** 个缺描述参数（446 中占 56.5%）清零；静态门禁随之切为 100% 硬检查（去掉白名单）。
- 引入 Luacheck（`std="lua54"` + 宿主字段表）与 `scripts/dump-lua-snippets.mjs` 对 `PRELUDE`、`WORKER_SCRIPT`、`main.lua` 做 CI 检查；维护最小 `aseprite.d.lua`。
- 补 `fast-check` 四条高价值不变量测试（往返等价、映射幂等、NUL 字节往返、worker 帧模型）。
- 为纯函数模块建立 `noUncheckedIndexedAccess` 子配置试点（先把 `pixelmap.ts`、`result.ts` 的索引访问收敛干净）。

**P2（1–2 月 / CI 基建完善时）**
- ESLint `recommendedTypeChecked` 精选 4 条规则（`no-floating-promises` 等）接入 pre-push。
- CodeQL 自定义 Lua-sink QL pack + C/C++ 自研文件 clang-tidy/ASan 定期跑。
- Stryker 对 `src/core/` 局部小范围跑通并设合理初始阈值；MCP `annotations` 从当前核心工具扩展到全部 87 个内建工具并评估 `outputSchema`/`structuredContent`。

**可量化验收指标：**
- 工具参数描述覆盖率：当前 **40.1%（175/436）** → P0 新增参数 100% 不回退 → P1 **100%**。
- `tsc` 覆盖测试目录后的 TS 错误数：**6（TS1487）→ 0**；测试裸起子进程未隔离 profile 数：**2 → 0**。
- 并行单测反馈时间：保持 **≤ 12s**（原 30.76s）。
- Lua 运行时错误可定位率：生成 body 内抛错 **100%** 返回 body 行号与出错源码行，不再裸报 `main.lua:NNN` 或删掉行号。
- B56 跨进程改盘读旧内存复现率：**100% 修复（新 e2e 必现旧 bug 场景下通过）**。
- `npm run check` 一次通过即可代表“类型 + 领域静态规则 + 全量真机测试”三重门禁全绿。

---

## 9. 外部参考来源（检索核实）

- typescript-eslint 类型感知 lint（`recommendedTypeChecked`、`no-misused-promises`、`no-floating-promises` 配置与 `parserOptions.project` 成本说明）：https://typescript-eslint.io/rules/no-misused-promises ，https://typescript.eslint.org.cn/getting-started/typed-linting
- CodeQL 查询与自定义 sink/source 扩展（`js/code-injection`、`js/command-line-injection`、`CodeInjectionCustomizations.qll` 模块）：https://codeql.github.com/codeql-query-help/javascript/js-command-line-injection ，https://codeql.github.com/codeql-standard-libraries/javascript/semmle/javascript/security/dataflow/CodeInjectionCustomizations.qll/module.CodeInjectionCustomizations$CodeInjection.html
- Luacheck 配置（`std`/`read_globals`/`fields`/`other_fields` 自定义标准全局表）：https://luacheck.readthedocs.io/en/0.19.1/config.html
- 本仓库 C++ 源码（一手准绳）：`third_party/lua/lua.h`（Lua 5.4.6）、`src/app/script/security.cpp`（`ask_access`/`get_script_filename`/`get_key` 权限哈希）、`src/app/script/sprite_class.cpp`（`isModified`、`transparentColor`、`close`、`saveAs`）、`src/app/script/engine.cpp`（`ColorMode`/`AniDir`/`BlendMode` 全局注册）、`src/app/resource_finder.cpp`（`ASEPRITE_USER_FOLDER` 优先级）、`.clang-tidy` 与 `.github/workflows/clang_tidy.yml`。

> 注：StrykerJS 与 Vitest 特定版本组合、LuaLS CLI 参数在落地前均须在本仓库实测一次再写入硬阈值；本文档 P0 部分的实现与验证结果同步记录在 `aseprite-docs/bugs.md` 和本文件末尾补充节。

---

## 10. P0 落地实录与最终实测结果（2026-12-28）

本节为 P0 执行完毕后的回填结果；缺陷根因与验证细节另见 `aseprite-docs/bugs.md`（B56–B59、U21–U24）。

### 10.1 实际落地清单

| 项目 | 落地物 | 状态 |
|---|---|---|
| B56 worker 磁盘缓存防覆盖 | `luaOpen` + `HELPERS` 引入 `file_fingerprint`（size + 4×4KB 采样）与 `_G.__mcp_disk_fp`；仅 batch 自动关闭重开；`save()` 后刷新指纹 | 已落地，反向补丁验证通过 |
| B57 Lua 报错定位 | `wrapScript`/`WORKER_SCRIPT` 改 `xpcall`+`traceback`；`INNER_BODY_START_LINE`/`PROCESS_BODY_START_LINE`；`result.ts mapLuaError`；`live.ts` 的 `catch` 与 `parseResult` 双路径映射；桥 `main.lua` `_eval` `xpcall` 预映射，版本升至 `0.2.1` | 已落地，worker/process/live 真机 e2e 全过 |
| B58 导出覆盖校验 | `export_image` 禁 `output===file`、导出前删旧文件、导出后查存在且非空 | 已落地 |
| U21–U24 易用性 | `durationMs` + `add_frames`（core 工具 +1）；`pixel_map` `rowsFile`/`jsonFile`/`frames`/`createFrames`、单事务单保存、共享色表压缩、`erased`/`matrixRows`/`writtenFrames`；`read_pixels` `keyNote`；可读枚举名 + `*Id`；`snappedColors`/`paletteWarning`；`set_palette transparentIndex` 与透明槽告警；critique 小图自动缩放紧凑化 | 已落地 |
| MCP 契约与排错可见性 | `ToolDef.annotations` 并在 `tools/list` 透传；`live_status` 返回 `runtime` 构建指纹；`ASEPRITE_MCP_DUMP_LUA=1` 失败落盘 `.lua` | 已落地（核心工具先标，全量 87 个留 P2） |
| TypeScript 严格化与测试纳入 typecheck | `tsconfig.json` 加 5 个严格开关；新增 `tsconfig.typecheck.json` 覆盖 `src`+`test`；修清约 25 处隐藏 TS 错误（含 6 处 TS1487 八进制非法转义）；`BackendRouter` 改依赖 `Backend` 接口、新增 `SpawnLike` | `npm run typecheck` **0 错误** |
| 测试 profile 隔离与分层并行 | `live.e2e` 隔离 `ASEPRITE_USER_FOLDER` + `seedScriptAccess` 预写信任；`lua-syntax.test.ts` 注入临时 profile；`vitest.config.ts` 改 `projects`（unit 并行 4 workers / e2e 串行） | 已落地，GUI 测试不弹权限框不碰真实 ini |
| 零依赖静态与运维脚本 | `scripts/static-check.mjs` + `scripts/static-baseline.json`、`.oxlintrc.json`、`scripts/mcp-call.mjs`、`scripts/verify-live-bridge-021.mjs` | 已落地 |

### 10.2 执行过程中的关键实证教训（文档初稿之外的新发现）

1. **Lua 反斜杠在 TS 模板字符串里要转义两层**：`gsub("\\", "/")` 写进 TS 反引号字符串会变成 Lua `gsub("\"...")` 未闭合字符串。第一次跑 `lua-syntax.test.ts` 63 个工具全部报 `line 104 unfinished string` 被当场拦下——再次证明“只跑 mock 单测绝不改 Lua 模板”必须成为纪律。
2. **静态规则要做 Lua 语义上下文过滤，别扫所有模板字符串**：初版字符串插值规则把 `return fail(\`Unknown preset '${args.preset}'\`)` 这类纯 JS 报错文案也当成 Lua 报错。改为按所属模板整组文本含 `local/spr/app./cel/function/Image/Color` 过滤后，误报清零。真正发现的 1 处 Lua 插值（`fx.ts` `outline` 的 `place`/`matrix`）虽是枚举值，也已补 `luaEscape` 纵深防御。
3. **真机 e2e 抓到了 mock 单测抓不到的控制流断点**：给 `live.ts` 加了 `mapLuaError` 后，mock 测试全绿，但真机 `bridge-main` e2e 断言源码摘录行失败——因为 live 桥的 Lua 异常是 RPC reject，走 `catch` 分支提前 return，根本到不了正常路径末尾的映射函数。修完 `catch` 分支后才真正三链路闭环。
4. **测试自己的期望也会暴露工具语义**：新测试一度断言 `read_pixels` 读回行里的键名仍是 `k`，结果收到 `a`——这正是键名按频率重排本身的行为；断言应按 hex 值比对。

### 10.3 最终量化指标对照

- `npm run check`（typecheck + static-check 8 组规则 + oxlint + 全量真机测试）：**一次全绿，35/35 测试文件、269/269 用例通过，总耗时 63.18s**。
- 单测并行反馈：`vitest run --project unit` **26 文件 166 用例约 10.4s**（改造前串行 30.76s，提速约 2.95×）。
- 参数描述：86 工具 / 436 参数 / 缺 261（40.1% 覆盖）→ **87 工具 / 446 参数 / 缺 252（43.5% 覆盖）**，棘轮基线已锁死只减不增。
- 默认 core `tools/list`：batch **27** 个工具、**25,908B** JSON（预算 35,000B）。
- 反向补丁抽查：禁用 B56 指纹重开后跨进程测试必失败于“读到旧红色”；禁用 B57 `mapLuaError` 后映射测试 3 条断言全红；恢复后全绿。
- 正在运行的编辑器桥：已通过热重载无重启升级到 `0.2.1`，`doctor` 便携目录校验 `bridgeFilesInSync:true`、`prefTokenMatches:true`、`iniScriptAccessGranted:true`。
- ~~唯一遗留环境动作：`aseprite-mcp.exe` 被锁定待重编~~ **已于 2026-12-29 00:08 由用户执行 `npm run compile` 完成**（00:10:02 新进程 PID 4944 已从新 exe 启动，带便携 `ASEPRITE_PATH` 跑 `doctor --json` 返回 `ok:true`、`bridgeFilesInSync:true`、`prefTokenMatches:true`、`iniScriptAccessGranted:true`）。

---

## 11. P1/P2 落地实录、Lua API 单一真源与剩余边界（2026-12-28）

本节只记录**已写代码并实测通过**的事项。未做的项目在第 11.5 节单独列明，不与已完成项混淆。

### 11.1 工具契约清零：参数描述与 `annotations`

| 指标 | P0 基线 | 本轮落地后 | 门禁方式 |
| --- | --- | --- | --- |
| 参数 `.describe()` 覆盖（含 opt-in `run_lua`） | 446 参数缺 252（43.5%），只减不增棘轮 | **449 参数缺 0（100%）** | `static-check` 规则 2 硬门禁（上限 0，`static-baseline.json` `maxUndescribedParams: 0`） |
| `annotations` 显式覆盖 | 核心工具先标，其余留空 | **87 默认工具 + opt-in `run_lua` 全部显式给出 4 项 boolean** | `static-check` 规则 9 + `test/unit/tool-contracts.test.ts`（含互斥校验、分类语义与 `InMemoryTransport` `listTools` 透传检查） |

### 11.2 Aseprite Lua API 单一真源（`aseprite-docs/lua-api/`）

构建方法：**运行时元表快照决定“有什么字段/方法”（零漏字段）** + **人工核对 C++ `src/app/script/*.cpp` 的签名与坑点（`api-curated.mjs`）** + **生成器双向 0 缺失/0 陈旧校验**。

| 产物 | 内容与验证 |
| --- | --- |
| `aseprite.d.lua` | `---@meta` LuaCATS：55 主类 + `PixelColorLib`/`JsonModule`/`FxdModule` 3 辅助类 + `ColorSpec`、19 枚举、17 全局构造器（154 方法、280 属性）。LuaLS 3.15 `--check` **0 problems，不关闭任何诊断**（`scripts/check-luals.mjs`） |
| `luacheck-globals.lua` | Luacheck `read_globals` 字段表；严格子表 `other_fields=false`、属性按 C++ setter 标 `read_only`，`app` 方法（`open`/`transaction` 等）单独列入 |
| `reference.md` / `README.md` | 全量中文表格 + 上手/配置指南与高频坑点（`json:encode` 冒号静默输出 `"[]"`、`app.useTool` 必须 `points` 不支持 `from/to`、`Color` 实例无 `.r`、`Tag.frames` 是帧数等，全部经真机/C++ 实证） |
| 生成确定性与真机可执行 | `build-lua-api.mjs` 连跑两次 SHA256 一致；`test/usage-spec.lua` 在真机 `aseprite -b` 执行退出码 0；用 `build-cli` 重导 `api-runtime.json` 语义完全一致（便携 `build-ui` 会把已装扩展残留的 `init`/`exit` 全局带进 `_G`） |

### 11.3 Luacheck 接入（`npm run check:lua`，已并入 `npm run check`）

- **零环境依赖引导**：`scripts/run-luacheck.mjs` 自动下载官方独立 `luacheck.exe` v1.2.0（内嵌 Lua 5.4）到 `.tools/`（gitignored），强校验 Scoop 官方固定 SHA256 `0f1c69c4...3197b`；也支持 `LUACHECK_BIN` 环境变量或 PATH。
- **测真实 TS 源码而非过期 dist，且用共享变体矩阵扩分支（2026-12-29 升级）**：`scripts/dump-lua-snippets.mjs` 用 `tsx` 直接 import `src/server.ts` 与 `src/lua/snippets.ts`，用 mock backend 调各工具 handler 收集生成的 Lua body，经 `innerScript` 原样包裹后落 `.cache/lua-lint/`。初版单变体（只填 required、enum 取首项）只覆盖 63/88 工具、**70 个 Lua 文件**；审查发现 `z.record`（如 `pixel_map.palette`）被采样成 `{}`、可选 `file`/`layer` 缺失、非 enum 白名单参数（如 `matrix="test"`）被提前 `fail` 拦截等盲区后，抽出了共享探针 `test/helpers/lua-probe.ts`（必填基线 + 含可选字段 + record 双键样例 + 领域合法样例 + 每个顶层 enum 最多前 12 值展开，去重上限 36 变体/工具）。升级后 Luacheck 覆盖 **185 个 Lua 文件（181 段去重 body，来自 74/88 工具）**，`lua-syntax.test.ts` 同步引入该矩阵并在真机 `aseprite -b` `load()` 下全部编译通过。
- **精确分层忽略**：全局/字段（1xx）与变量重定义（4xx）在所有文件全开；只对 `.cache/lua-lint/*.lua` 关闭未用局部/参数/循环变量（211/212/213）、`if nil then` 生成死分支（511）与空白行（611）；对 `extension/main.lua` 仅放行入口全局 `init/exit` 与桥有意重定向的 `print`。
- **防假绿负向自测**：每次跑完把 5 个典型 AI 幻觉错误（`app.os.getenv`、`app.openn`、`ColorMode.RGBA`、`fxd.unknownOp`、未声明全局）写入临时文件，要求 Luacheck 非 0 退出且 5 个目标告警码全部命中。
- **首次接入即抓到 3 处真问题并修清**：`PSET` 守卫后仍裸调 `pixel_value`（改 `_G.pixel_value`）、`export.ts` BTA dump 重复 `local pc`、桥 `main.lua` 未用参数与 `err` 遮蔽。变体扩面后又抓到 `layers.ts` `add_layer` 的 `local parent = nil` 死赋值（W311，改为裸 `local parent`）。现 **185 文件 0 warnings / 0 errors**，负向自测 **5/5**。
- **剩余 14 个探针 0 body 工具的精确口径**：`aseprite_version`、`export_image`、`export_spritesheet`、`export_godot`、`export_ldtk` 走 `backend.cli`（纯 CLI 参数生成，无 Lua body）；`list_convolution_matrices`、`list_palette_presets`、`list_text_fonts`、`measure_text` 是纯 TS/常量计算；`changes`、`backups`、`live_status`、`reload_bridge` 走 live RPC/状态；唯一含 `backend.exec` 分支的是 `lospec_import`，但必须先经真实外网请求 `fetchLospec` 成功才执行，且其 Lua 由 `applyPaletteLua` 生成——同一模板生成器已被 `set_palette`/`color_ramp` 等覆盖进 Luacheck。因此 **Lua 模板生成器口径已基本全覆盖**，残余边界只是极冷门参数值组合的动态分支变化。
- **oxlint 锁死 warning 零容忍**：`lint:fast` 已加 `--deny-warnings`（当前 `src`+`test` 实测 0 warning），基线 `@ts-ignore`/`@ts-expect-error` 数量为 **0**。

### 11.4 `fast-check` 4 条核心不变量与渐进 `noUncheckedIndexedAccess`

| 不变量 | 测试文件 | 断言核心 |
| --- | --- | --- |
| ① `pixel_map` ↔ `read_pixels` 真机往返 | `test/e2e/lua-pixel-properties.e2e.test.ts` | 按 hex 值而非局部频率键名比对；读回后再写到全新 sprite 二次回放仍逐像素 hex 相等 |
| ② INDEXED `pixel_value`/`parse_color` | 同上（真机 Lua 批量验证上万次映射） | alpha>0 索引在 `[0,#pal)` 且非 `transparentColor`；alpha=0 映射透明槽；`v1→c1→v2` RGB hex 不变；`v3 == v2`（第 2 步起不动点，允许第 1 步因重复色跳到更小同 RGB 索引） |
| ③ `luaEscape` 字节级往返 | 同上 | 覆盖 `\u0000` 紧邻数字、原始控制字节、`0xD7FF/0xE000/0xFFFE/0xFFFF/0x10FFFF` 等边界码点与 emoji；内联字面量与 Lua `load()` 两条路径均按 UTF-8 字节 hex 精确相等 |
| ④ Worker 帧解析与生命周期模型 | `test/unit/property-invariants.test.ts` | 随机分包、伪造固定 `RESULT_MARKER`/`RESULT_DONE`、其它 nonce 的 marker/done、陈旧 worker 管道噪声、worker 中途崩溃、随机 `close()` 下：结果永不串台/伪造、同一 job 在 stdin 至多下发一次、所有 promise 不悬挂 |

渐进 `noUncheckedIndexedAccess`：
- 新增 `tsconfig.strict-core.json`（`noUncheckedIndexedAccess: true`），`npm run typecheck:strict` 已并入 `npm run typecheck`（进而进入 `npm run check`）。
- 首批试点文件：`src/core/pixelmap.ts`、`src/core/result.ts` 及被其引入的 `src/core/color.ts`。**未使用任何 `!` 非空断言**消错，同时修出 B60（`parseResult` 非对象 JSON 强转缺陷）。
- 后续扩面只需在 `tsconfig.strict-core.json` 的 `include` 数组中逐个加入 `src/core/*.ts` 文件并修清类型。

### 11.5 明确未做与边界全量清单（截至 2026-12-29 复核，不吹成已完成）

#### A. 用户点名的 5 项（均未实施）

1. **ESLint 类型感知规则**（`no-floating-promises`、`no-misused-promises`、`switch-exhaustiveness-check` 等）未引入。当前快速 lint 为 `oxlint --deny-warnings`（已锁 0 warning）。`eslint`/`typescript-eslint` 未装进 `devDependencies`。
2. **CodeQL 自定义 pack 未编写** —— 且原叫法“CodeQL Lua-sink pack”**技术上必须修正**：CodeQL 官方**不支持 Lua**（无 Lua 提取器；支持 `c-cpp/csharp/go/java-kotlin/javascript-typescript/python/ruby/rust/swift/actions`）。可行形态是 **CodeQL JavaScript/TypeScript 查询包**（依赖 `codeql/javascript-queries`），把污点源定在工具 handler `args`、汇定在生成 Lua 并送入 `backend.exec` 的字符串，建模 `luaEscape`/`luaPath`/`luaColor` 为 sanitizer；`.lua` 文件本身继续由 Luacheck/LuaLS 覆盖。本机 `codeql` CLI 未安装。TS→Lua 插值检查目前由 `static-check.mjs` 规则 5/6 承担。
3. **Stryker 变异测试**未接入（`@stryker-mutator/core`、`@stryker-mutator/vitest-runner` 均未安装）。目前只有 §6.2 人工反向补丁抽查。Vitest `4.1.12` 与 Stryker runner 的兼容性**尚未在本仓库实测**。
4. **`outputSchema` / `structuredContent`** 输出契约化未实施：工具只返回 `{ content: [...], isError? }`（`ToolDef` 无 `outputSchema` 字段，`server.ts` 用低层 `new Server` + `setRequestHandler`）。
5. **`noUncheckedIndexedAccess` 未全量推广**：目前仅 `core/pixelmap.ts`、`core/result.ts`、`core/color.ts` 3 个文件。2026-12-29 实测对 `src/**/*.ts` 全开 `noUncheckedIndexedAccess: true` 共 **207 个 TS 错误，集中在 11 个文件**：
   - `src/core/raster.ts` **99**、`src/core/font.ts` **49**（像素缓冲/字形点阵索引算术，占总量 71%）
   - `src/cli-setup.ts` **17**、`src/core/bta.ts` **13**、`src/core/analysis.ts` **11**
   - `src/core/godot.ts` **5**、`src/core/palettes.ts` **4**、`src/server.ts` **4**
   - `src/tools/drawing.ts` **2**、`src/tools/export.ts` **2**、`src/backend/live.ts` **1**

#### B. 台账/方案文档中其余已登记但未落地的项（补齐防漏项）

6. **`exactOptionalPropertyTypes` 暂缓**（§5/L1，zod `.optional()` 默认允许显式 `undefined` 导致 `{ x: undefined }` 与 `{}` 冲突）；`isolatedModules` 仅在未来换 SWC/构建器时才需要，目前未开。
7. **MCP 无 CI 工作流**：`.github/workflows/` 下没有任何跑 `aseprite-mcp-unified` 门禁的 GitHub Actions workflow；`npm run check` 目前靠开发者/AI 本机执行，PR/nightly 自动门禁（含原 Gate 5 CodeQL/C++ clang-tidy 定期跑）未配置。且 e2e 强依赖 Windows 真机 `aseprite.exe`，上 GitHub hosted runner 需自托管或仅跑 unit+static 分层。
8. **fuzz 覆盖单一**：`npm run test:fuzz` / Jazzer 目前只 fuzz `src/core/bta.ts` 的 `parseBta`（`scripts/fuzz/bta-target.mjs`）。其它处理外部/磁盘输入的纯函数未建 fuzz target：`src/core/raster.ts` 的 `decodePng(buf)`（`font.ts` 加载位图字体 PNG 等路径使用）与 `parseHexGrid`、`src/core/palettes.ts` 的 `parseLospec`。
9. **结构化持久日志 `ASEPRITE_MCP_LOG_FILE` 未落地**（§8 运维项）：`src/server.ts` 的 `CallToolRequestSchema` 外层尚无统一“工具名/耗时 ms/backend kind/ok/error 首行”计时封装，也无 JSONL 追加日志环境变量；目前只有 `logDebug`（`DEBUG` 环境变量开关）与工具内自报的 `durationMs` 字段。
10. **A8 残余设计权衡项（非未修 bug，属已接受边界或低优先增强）**：
    - 纯 live 内存的 `spritesheet`/`tag` 打包导出仍走磁盘 CLI（`export_spritesheet`/`export_tag`/`export_godot`），已在返回值与描述标 `source`；支持直接从 live 内存渲染打包是增强项而非缺陷。
    - 多 server 进程共享一个 GUI 的单例 WS 网关转发架构**明确不做**（`bugs.md` A8 核对记录：用端点注册表 + 临时端口回退 + `live_status({claim:true})` + 工具返回 `backend` 字段替代，收益低于维护成本）。A8 子项 3（私有重复 `BatchBackend`）与子项 4（自动备份漏备/退出丢备份）已修（D2/D3）。
11. **`aseprite-mcp.exe` 已重编（不再是遗留项）**：用户已于 2026-12-29 00:08:12 执行 `npm run compile`，PID 4944 于 00:10:02 从新 exe 启动并正常挂载 9123。注：本轮随后对 `src/tools/layers.ts` 做了一处非功能性 Lua 写法清理（`local parent = nil` -> `local parent`）并已更新 `dist/`；exe 内嵌的 Lua 模板仍是等价旧写法，下次方便重连连接器时可顺手 `npm run compile` 对齐，不强制立即重编。

### 11.6 最终组合门禁实测结果（2026-12-28）

`npm run check`（`typecheck` 含 `test/` + `typecheck:strict` + `check:static` 9 组规则 + `check:lua` + `lint:fast` + `test:all`）**一次全绿，退出码 0**：

- `typecheck` 与 `typecheck:strict`：0 错误（`noUncheckedIndexedAccess` 试点文件无任何 `!` 强断）。
- `check:static`：449 参数 `.describe()` 0 缺失（硬门禁 100%）；core `tools/list` batch/live-ish 均 27 工具 **32,867B**（预算 35,000B）；87 默认 + 1 opt-in 工具 `annotations` 全显式合规。
- `check:lua`：初轮 70 个 Lua 文件通过；2026-12-29 探针变体扩面后为 **185 个 Lua 文件（74/88 工具，181 段去重 body）0 warnings / 0 errors**，负向自测 **5/5** 拦截。
- `lint:fast`：oxlint 加 `--deny-warnings` 后 0 warning（2026-12-29 实测）。
- `test:all`：**38/38 测试文件、280/280 用例通过**（2026-12-29 复跑 Vitest 耗时 82.70s，含扩面后的真机 `load()` 语法测试与 3 条真机属性用例）。
- 另跑 LuaLS 验证：`node aseprite-docs/lua-api/scripts/check-luals.mjs` 输出 `PASS (0 problems in aseprite.d.lua + usage-spec.lua)`。

---

### 11.7 交接给其他 AI 的执行规格（2026-12-29 托付清单）

把本节连同仓库路径直接交给接手的 AI 即可开工。所有验收都必须有真实命令输出，禁止“写了配置就算完成”。

#### 0. 全员通用纪律（违反任何一条都视为交付失败）

1. **目录与命令**：TS/MCP 改动都在 `aseprite-mcp-unified/`；Lua API 定义改动在 `aseprite-docs/lua-api/`（改 `scripts/api-curated.mjs` 后跑 `node scripts/build-lua-api.mjs`，再跑 `node scripts/check-luals.mjs`，禁止手改生成产物 `aseprite.d.lua`/`reference.md`/`luacheck-globals.lua`）。提交后直连推送：`git -c http.proxy= -c https.proxy= push origin game-fx`（本机代理 `127.0.0.1:6857` TLS 握手失败，GitHub 直连可用）。下载 CodeQL/依赖同理：不设代理或 `curl --noproxy '*'`。
2. **文件与脚本纪律**：MCP 绘画产物与临时验证脚本只放根目录 `try/`（gitignored）；**绝不提交**个人未跟踪文件 `my-winter-home.html`、`src/fork/autotile_dbg.cpp`、`aseprite-docs/scripts/autotile-dbg.bat`；不提交 `.tools/`、`.cache/`。禁止 bash heredoc 写长中文/含复杂引号脚本，统一用 `Write`/`Edit` 工具或独立 `.mjs` 文件。Python 一律 `uv run`。
3. **exe 锁定纪律**：运行中的 `aseprite-mcp.exe` 会被客户端进程占用（EPERM）。`dist/` 用 `npm run build` 随时可重编；**不要强杀**占用 exe 的 MCP 进程，也不要搞 `-v2.exe` 分叉——需要更新 exe 时明确请用户重连 `aseprite` 连接器后跑 `npm run compile`。
4. **测试与门禁**：改任何 Lua 生成模板后必须跑 `npm run test:all`（不能只跑 `npm test`，后者只跑 unit）。提交前 `npm run check` 必须全绿；参数 `.describe()` 0 缺失、`annotations` 4 布尔显式、core `tools/list` ≤ 35KB、Luacheck 0 警告、oxlint 0 警告均为现行硬门禁，不得靠放宽阈值或加白名单过关。
5. **发现新缺陷**：按 `bugs.md` 既有格式登记编号（接着最大 B 号递增）、严重度、状态、复现/根因/修复，并写清验证命令。

#### 1. 任务 A：ESLint 类型感知规则（小工作量，建议最先做）

- **目标**：补 oxlint 非类型感知做不到的 4 类检查，与 oxlint 并存（oxlint 管速度、ESLint 只管这 4 条）。
- **步骤**：在 `aseprite-mcp-unified/` 安装 devDeps（版本先 `npm view typescript-eslint version` 查当前稳定版，要求与本仓库 TypeScript `^5.9.3` 兼容；ESLint 9 flat config `eslint.config.mjs`）。
  - 用 `tseslint.configs.base`（**不要**直接套 `recommendedTypeChecked` 全集，噪音极大）+ `parserOptions.projectService: true`（或 `project: ["./tsconfig.typecheck.json"]`，因为 `tsconfig.json` 本身 `include` 不含 `test/`）。
  - 只开：`@typescript-eslint/no-floating-promises`（可加 `allowForKnownSafePromises` 但先不加）、`@typescript-eslint/no-misused-promises`（`checksVoidReturn: { arguments: false }` 先评估 `EventEmitter.on("data", async ...)` 是否真实需要捕获——本项目要求宁可显式 `void` 或 `.catch` 包装）、`@typescript-eslint/switch-exhaustiveness-check`、`no-restricted-syntax` 禁 `TSTypeIgnore`（`@ts-ignore`；当前基线 0）。
  - `package.json` 加 `"lint:types": "eslint src test"`，**并入 `npm run check`**（放在 `lint:fast` 后）。
- **避坑**：本仓库工具 handler 普遍是 async；`src/tools/*.ts` 回调里若有火后即忘 Promise 报错，优先补 `await` 或 `void xxx.catch(...)`，**不得用批量 eslint-disable 糊过去**。
- **验收**：植入 1 处未 await 的 Promise 和 1 处 `@ts-ignore` 负向测试能稳定报错；正常 `npm run check` 全绿且耗时增量可接受（预期 +5~20s）。

#### 2. 任务 B：CodeQL JavaScript/TypeScript 污点包（原“Lua-sink pack”的正确定位）

- **前提认知**：CodeQL **没有 Lua 提取器**，不要浪费时间去找 Lua QL 库或对 `.lua` 建数据库。要打的是 **TS 源码里从工具参数流向 Lua 代码拼接点、绕过 `luaEscape` 的数据流**。
- **步骤**：
  1. 下载固定版本 CodeQL CLI（GitHub `github/codeql-cli-binaries` releases，直连，解压到 gitignored `.tools/` 或仓库外 `try/tools/`，不入库）。拉取或 `codeql pack download codeql/javascript-queries`。
  2. 建本地 pack（如 `aseprite-mcp-unified/codeql/` 或根 `tools/codeql-lua-sinks/`，放仓库内入库 QL 源码但忽略数据库 `.qls/db` 产物）：`qlpack.yml` 声明 `library: false`、`dependencies: { "codeql/javascript-queries": "<兼容版本>" }`。
  3. 写 `.ql`（QL `javascript` 语言 + `semmle.javascript.security.dataflow.CodeInjectionCustomizations` 或自定义 `DataFlow::ConfigSig` / `TaintTracking::Configuration` 模块，按下载到的 `codeql/javascript-queries` 版本里的模块签名写，先用 `.qll` 源码 `rg` 核实 API，不要凭旧版印象）：
     - **Source**：`ToolDef.handler` 第 1 个参数（`args`）及其属性读取，或 `parsed.data`（`toolValidator(def)` 返回值）。
     - **Sink**：`backend.exec(body, ...)` / `runBody` / `bodyResult` 的第 1 个 Lua 代码字符串实参（以及 `innerScript(...)` 参数），精确到**字符串模板插值子节点**而非整段常量模板。
     - **Sanitizer**：`luaEscape`、`luaPath`、`luaColor`、`JSON.stringify`（包在字符串字面量里）以及参数经 `encodeURIComponent` 等已转义的节点；白名单枚举值（zod `.enum()` 且 handler 直接用）可作为 sanitizer guard。
  4. 用 `codeql database create <db> --language=javascript-typescript --source-root=aseprite-mcp-unified --build-mode=none` 建库（JS/TS 非编译扫描，不跑 `npm run build`），`codeql database analyze ... --format=sarif-latest` 出 SARIF。
- **验收**：拿已知安全的 100% 通过基线确认 0 高置信误报（若少量误报逐条用 `barrier` 精确消，不许关整个查询）；植入一个把 `${args.layer}` 不经 `luaEscape` 直接拼进 ``runBody(ctx, `...`)`` 的负向样本，CodeQL 必须报出该告警；查询写进 npm script（如 `check:codeql`，默认不进秒级 `npm run check`，单独跑或配定期 CI）。

#### 3. 任务 C：Stryker 变异测试（严格限定纯模块小范围）

- **步骤**：
  1. 装与 Vitest `4.1.12` 实测兼容的 `@stryker-mutator/core` 与 `@stryker-mutator/vitest-runner`（先看 `npm view @stryker-mutator/vitest-runner peerDependencies` 确认支持 Vitest 4，不支持就换版本或报告阻塞，不硬上）。
  2. `stryker.config.mjs`：`testRunner: "vitest"`，`vitest: { configFile: "vitest.stryker.config.ts" }`（**新建专用配置只跑 `test/unit/**/*.test.ts` 且不带 projects 嵌套**，因为根 `vitest.config.ts` 是 projects 拆分且 e2e 会拉起真 Aseprite——绝不能对 e2e 跑变异，否则几千个变异体会拉起几千次 `aseprite.exe`）。关掉 dashboard（`dashboard: { enabled: false }` 或不配 dashboardApiKey）、`concurrency` 先用 4。
  3. 首轮 `mutate` 只限定 3~5 个纯函数文件：`src/core/bta.ts`、`src/core/pixelmap.ts`、`src/core/result.ts`、`src/core/security.ts`（可选 `src/core/palettes.ts` 的 `parseLospec`）。excluded 无关 mutator 先用默认，跑完看报告。
- **验收**：报告真实变异分数、存活 mutants 数、运行耗时；对高价值存活 mutant（例如 `bta.ts` 边界判断 `<` 改 `<=` 存活）补针对性单测把分数推高，设初始 `thresholds: { break: <实测下限-5>, high: ..., low: ... }` 防倒退，挂 `test:mutation` 脚本（不进每次 `npm run check`，避免拖慢日常开发，定位 nightly/手动门禁）。若实测出现“插桩后测试不失效的假存活”，如实记录 Vitest 兼容问题再决定降级 runner 或只做季度抽查。

#### 4. 任务 D：`outputSchema` / `structuredContent` 契约化（中工作量，坑最多）

- **源码事实**：`src/server.ts` 用的是**低层 `Server`**（`new Server(...)` + `server.setRequestHandler(CallToolRequestSchema, ...)`），SDK 已装版本 `1.32.3`。已读 `node_modules/@modelcontextprotocol/sdk/dist/esm/server/index.js` 与 `mcp.js` 核实：**低层 `Server` 不会自动透传/校验 `outputSchema` 或生成 `structuredContent`**——自动校验只在高阶 `McpServer`（`mcp.js` 第 240–255 行）里做。当前 `asContent(r)` 只产出 `{ content, ...(isError ? { isError: true } : {}) }`。
- **设计硬约束**：
  1. `ToolDef` 新增可选 `outputSchema?: z.ZodType<Record<string, unknown>>`（或 `z.ZodRawShape` 对象 shape），`ListToolsRequestSchema` 映射里补 `...(t.outputSchema ? { outputSchema: z.toJSONSchema(...) } : {})`，注意用 `io: "output"` 语义（若 zod 版本对 output transform 有差异按 `z.toJSONSchema(schema, { io: "output" })` 实测）。
  2. `asContent` / `CallToolRequestSchema`：仅当 `!result.isError && def.outputSchema` 时产出 `structuredContent`，并**自己用 zod `safeParse` 校验**（不满足时返回 `isError: true` 的内部契约错误，绝不能带病返回）。`isError: true` 的错误路径**不要**带 `structuredContent`（除非 schema 专门定义了错误分支且已验证）。
  3. **MCP 规范要求**：返回 `structuredContent` 时**仍要保留** `content: [{ type: "text", text: JSON.stringify(structuredContent) }]` 兼容不读 `structuredContent` 的旧客户端——但注意现有 `json(o)` 用 `JSON.stringify(o, null, 2)` 格式化，很多客户端或测试快照可能对紧凑 JSON 与缩进 JSON 不敏感，测试里断言解析后深比较即可，别只比字符串。
  4. **`structuredContent` 必须是 JSON 对象（Record），不能是数组或原始值**：如 `list_palette_presets` 当前 `json([...])` 在 text 里是裸数组，`structuredContent` 必须包一层 `{ items: [...] }`（text content 仍保留原裸数组字符串以免破坏现有调用方）。返回 PNG 图像块 `image(png, note)` 的工具（`view` 类等）content 是 `image` block，不要硬塞无关 `structuredContent`，或单独定义含尺寸/元信息的对象 schema。
  5. **首批范围（别一口气给 88 个工具全写）**：先做 10~15 个返回结构稳定的核心工具（`live_status`、`pixel_map`/`read_pixels`、`list_palette_presets` 包 `{items}` 等），对字段多但可选的参数用 `.optional()` 或 `.loose()` 对象避免把工具实际返回的额外统计字段判为非法；先在 `test/unit/tool-contracts.test.ts` 加测试断言：**每个声明了 `outputSchema` 的工具，在真实 mock 调用成功与失败两条路径下，成功结果都带合法 `structuredContent` 且 zod 校验通过，失败结果 `isError === true`**；再用 `InMemoryTransport` 跑 `client.callTool` 确认 SDK 客户端侧透传/校验通过（若客户端 SDK 对 `structuredContent` 有额外 schema 缓存校验，也一并测）。
  6. 评估对 token 体积的影响：给 `tools/list` 加 `outputSchema` 会增大 JSON 体积！现有 `static-check.mjs` 的 core `tools/list` **35,000B 预算硬门禁**目前 batch/live 已 **32,867B**——直接加一批 schema 很可能顶破 35KB。必须同步优化 schema 紧凑度（精简字段描述或只标核心返回字段）或论证后合理调整预算，**绝不能静默放宽预算也不压 schema 尺寸**。
- **验收**：`npm run check` 全绿，含上述新增契约测试；`core tools/list` 字节数与前后对比写进提交说明和 `bugs.md`。

#### 5. 任务 E：`noUncheckedIndexedAccess` 渐进扩面（纯体力+细致活，明确数据已测好）

- **基线**：`tsconfig.strict-core.json` 已覆盖 `pixelmap.ts`/`result.ts`/`color.ts`，且强制**禁用 `!` 非空断言**消错（也尽量不用 `as` 强转）。
- **实测分布（对 `src/**/*.ts` 全开共 207 错 / 11 文件）**：见 §11.5 A.5 的逐文件清单。
- **推荐顺序**：
  - 第一批（低风险高收益，约 42 错）：`src/core/bta.ts`(13)、`src/core/analysis.ts`(11)、`src/core/godot.ts`(5)、`src/core/palettes.ts`(4)、`src/server.ts`(4)、`src/tools/drawing.ts`(2)、`src/tools/export.ts`(2)、`src/backend/live.ts`(1)。直接加进 `tsconfig.strict-core.json` 的 `include`（注意 `tsconfig.strict-core.json` 的 `rootDir`/imports 一致性）。
  - 第二批：`src/cli-setup.ts`(17)。
  - 第三批（大头 148 错）：`src/core/raster.ts`(99)、`src/core/font.ts`(49)。像素缓冲 `buf[y * w + x]` 访问用局部辅助函数或带默认兜底的写法消错（如 `buf[idx] ?? 0`），RGBA 四元组解构用显式默认值（参照已改的 `rgbaToHex` `[r, g, b, a = 255]` 模式）。若确有必要表达数学上已保证非空的循环不变量，优先重构循环（如 `for (const [x,y] of coords)`）而非写 `!`。
- **验收**：每批加进 `tsconfig.strict-core.json` 后跑 `npm run typecheck`（内含 `typecheck:strict`）与 `npm run test:all`（`bta.ts`/`raster.ts` 改动必须跑 BTA golden 测试确保 hash `d7eed14a...` 不变、PNG 像素输出逐字节不变）。

#### 6. 补充包（B 组未做项，按余力挑做）

- **CI 工作流**：加 `.github/workflows/mcp-unified.yml`，PR 跑分层门禁（`npm ci` 后跑 `typecheck` + `check:static` + `check:lua` + `lint:fast` + `vitest run --project unit`；注意 `lua-syntax.test.ts` 在 unit 里但找不到本机 `ASEPRITE` 时会 `skipIf` 跳过，需在 CI 说明这一行为）；真机 e2e 留 Windows self-hosted runner 或手动触发 workflow_dispatch。
- **fuzz 扩面**：仿 `scripts/fuzz/bta-target.mjs` 给 `decodePng`（`src/core/raster.ts`，可找现有 PNG 样本做种子并维护 seed corpus）和 `parseLospec` 写零依赖 inspector fuzz target；`decodePng` 若内部走 `zlib.inflateSync` 要加输入字节与解压后像素数预算，防解压炸弹卡死 fuzzer，发现崩溃按 `bugs.md` 登记。
- **结构化耗时日志**：在 `src/server.ts` `CallToolRequestSchema` 外层统一包一层 `const t0 = performance.now()`，结束时把 `{ ts, tool, durationMs, backend: backend.kind, ok, errorFirstLine? }` 通过现有 `logDebug` 输出；仅当设置 `process.env.ASEPRITE_MCP_LOG_FILE` 时用 `fs.appendFileSync`（同步小追加防多异步交错，Windows 下单进程内安全）写单行 JSON，文件句柄异常绝不导致工具调用失败（`try/catch` 包裹）。补单测用临时目录验证 JSONL 行格式。
- **A8 纯 live 内存导出增强**（可选）：仅在用户明确要求“导出当前未保存画布为 spritesheet/tag 且不落盘中间文件”时再做，复用现有 live 内存渲染 Lua 路径，先评估复杂度和撤销栈影响，不列为必做。
