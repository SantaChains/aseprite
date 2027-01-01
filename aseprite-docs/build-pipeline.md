aseprite 编译管线笔记(game-fx 定制版)
成文: 2026-12-20
背景: 用户问"aseprite build 社区项目对编译流程设计有没有帮助"。
结论: 官方仓库自带的 CI 配方(.github/workflows/build.yml + laf/misc/skia-url.sh)
已经覆盖社区 aseprite-builder 类项目的核心价值(Skia 版本配对/参数矩阵),
社区项目只剩缓存细节值得借鉴。我们不需要分发构建,只要本地增量编译快且稳。

========================================================================
1 官方配方的关键事实(全部来自本仓库源码, 最权威)
========================================================================

- Skia 版本配对: laf/misc/skia-tag.txt 记住 aseprite 版本对应的 Skia tag
  (v1.3.18.7 = m124-08a5439a6b); laf/misc/skia-url.sh 拼出下载 URL:
  https://github.com/aseprite/skia/releases/download/<tag>/Skia-Windows-Release-x64.zip
  => 永远不要手猜 Skia 版本, 换 aseprite 版本时重跑 skia-url.sh 即可。
- 官方 Windows GUI 参数(Ninja):
  cmake -S . -B build -G Ninja -DCMAKE_BUILD_TYPE=RelWithDebInfo
    -DENABLE_TESTS=ON -DLAF_BACKEND=skia
    -DSKIA_DIR=<skia> -DSKIA_LIBRARY_DIR=<skia>/out/Release-x64
  (1.3.18 不需要显式 -DSKIA_LIBRARY, 从 LIBRARY_DIR 推导)
- CLI(无 UI)矩阵项: -DLAF_BACKEND=none(等价我们用的 ENABLE_UI=OFF 路线)
- 缓存: 官方有原生 -DENABLE_CCACHE=on(laf 集成), 但 Windows 官方明确
  enable_ccache=off(MSVC 不走 ccache); Windows 想要编译缓存 => sccache
  (cl + Ninja 兼容, 经 CMAKE_C(XX)_COMPILER_LAUNCHER 挂载)。
  实测修正(2027-01-01, 见 2.2): ccache 4.13 对 MSVC 的 cl 是可用的, 前提是
  调试信息用 /Z7 而不是 /Zi; 本仓库 PATH 中的 ccache 已在用, 不需要 sccache。
- 官方下载 Skia 用 curl --ssl-revoke-best-effort => Windows schannel 的
  证书吊销检查失败是常见坑, 我们的下载脚本一律带上这个参数。
- 官方测试命令: ninja + ctest(ENABLE_TESTS=ON 时), 我们定制版暂关。

========================================================================
2 我们的脚本(aseprite-docs/scripts/)
========================================================================

2027-01-01 整理后只剩 3 个批处理(此前 try/autotile-dbg/ 的 6 个散装 bat 已删):

build-ui.bat       [target] [ninja args...] / --reconfigure [target]
                   GUI: -DLAF_BACKEND=skia + SKIA_DIR/LIBRARY_DIR 指向
                   deps/skia; 强制 cl; JOBS 默认 12(env 可覆盖)。
                   缺省 target=aseprite(ninja phony 别名 -> bin\aseprite.exe)。
                   常用快目标: app-lib, bin\aseprite.exe,
                     src\app\CMakeFiles\app-lib.dir\__\fork\fx_lua.cpp.obj
build-headless.bat [target] [ninja args...] / --reconfigure [target]
                   CLI-only: -DENABLE_UI=OFF -DENABLE_TESTS=OFF
                   + GAMEFX: 强制 -DCMAKE_C(XX)_COMPILER=cl
                   (PATH 里 VS 组件/MinGW 的 clang 会抢在 cl 前, 导致
                    libjpeg BuildPackages 的 INST_ID 判空而 configure 崩)
                   JOBS 默认 4。
test-fx-op.bat     独立 cl 编译 fx_op.cpp + fx_op_test.cpp 并跑契约测试
                   (ENABLE_TESTS=OFF 时不经 ctest; 产物 build-cli\fx-op-tests.exe)

脚本约定: 仓库根 = %~dp0..\..(不再写死盘符路径); vcvars 默认
D:\IDEA\vs26\...\vcvars64.bat(env VSDEVCMD 覆盖); 配了缓存后**不再**每次跑
`cmake -B .`——ninja 的 build.ninja regen 规则会在 CMake 列表变化时自己重跑
cmake; 配置失败/构建失败都 exit /b 非零, 不再把错误码吞掉。
Skia 解压位置: deps/skia(zip 内顶层就是 out/Release-x64/...)

配置里固定传: -DCMAKE_C(XX)_FLAGS 默认值(/DWIN32 /D_WINDOWS [/EHsc]，显式
写死是因为曾把 CMAKE_CXX_FLAGS 覆盖成 "/FS" 把默认宏全冲掉) +
-DCMAKE_C(XX)_FLAGS_RELWITHDEBINFO="/MT /Z7 /O2 /Ob1 /D NDEBUG"(用 /Z7 不用
/Zi, 理由见 2.2)。/FS 不必传给 cl: CMake 的 Ninja MSVC rule 自带 /FS。

### 2.1 ninja 目标核实(2027-01-01, 澄清此前的误记)

- `aseprite` 目标**存在**, 是 phony 别名: `build aseprite: phony bin\aseprite.exe`
  (build-ui 与 build-cli 的 build.ninja 均有; `ninja -t query aseprite` 可证;
  `ninja -C build-ui -n aseprite` 正常返回)。`bin\aseprite.exe`、`app-lib` 也
  都是合法目标。此前"目标不存在"的实测, 实际是**在仓库根目录**直接 `ninja aseprite`
  触发 `loading 'build.ninja': The system cannot find the file specified`——
  ninja 必须在 `-C <builddir>` 里跑。
- `aseprite2-ui-mods.patch` 已入库(dbe763c), 脚本不再有 patch 步骤; 文件仅存档。

### 2.2 编译缓存: ccache 已生效, /Z7 是关键(2027-01-01 实测)

- 根 CMakeLists `ENABLE_CCACHE=ON` 已自动找到 PATH 里的 ccache 4.13.6
  (D:/langcode/gcc/mingw64/bin/ccache.exe) 并设 RULE_LAUNCH_COMPILE/LINK ——
  build.ninja 的命令本来就是 `ccache.exe cl.exe ...`。**所以 sccache 0 请求
  不是没挂缓存, 是 ccache 抢在前面把活干了**; sccache 一直没被用到。
- 之前 ccache 形同虚设的真因: RelWithDebInfo 用 `/Zi`, ccache 直接判
  `Compiler option /Zi is unsupported` -> unsupported_compiler_option。
  改前统计: Cacheable 409/8374 = 4.88%, 命中 106。
- 修复: RelWithDebInfo 的 C/CXX 旗标换成 `/MT /Z7 /O2 /Ob1 /D NDEBUG`。
  `/Z7` 把调试信息嵌进 .obj, 链接器照样产出 bin\aseprite.pdb(实测 CLI 386MB/
  UI 147MB 正常生成, 两个 exe `--version` 正常)。ccache 容量从默认 5GiB
  提到 8GiB(`ccache -M 8G`; 填满 2515 个对象后实际只占 0.7GB,zstd 压缩)。
- 实测(/Zi -> /Z7 后的两个全量重建):
  - 改前 Cacheable 4.88% -> 改后 2515/2601 = 96.69% (Uncacheable 86 是 lib.exe
    等链接调用, 本就不该进编译缓存)。
  - build-cli 全量(j4): 1410 cacheable / 0 hit / 1410 miss, 13m15s(冷缓存填充)。
  - build-ui 全量(j12): 新增 1105 cacheable, **0 hit**(跨目录没共享), 6m21s。
  - 热验证: `touch src/fork/fx_op.cpp` 后 build-headless app-lib -> 1/1
    direct cache hit, 总耗时 19s(含 libjpeg 外部工程检查与重链 app-lib.lib)。
  - 无改动跑 build-ui.bat app-lib: `ninja: no work to do`, 8s(vcvars 开销)。
- 跨目录(build-cli <-> build-ui)为什么不命中: 两边同一目标的编译命令并不相同
  ——例如 tinyxml2, CLI 多一个 `-I third_party/curl/include`, 且 -I 指向各自的
  build-cli / build-ui 生成目录; ccache 的命令行哈希(及预处理输出里的绝对路径)
  不同 -> miss。设 base_dir 也只能归一化路径, 补不了 -I 集合差异, 还会让现有
  缓存整体失效, 暂不做。结论: 缓存收益主要在同目录增量重建与重复全量重建。
- 顺带发现并修复: 旧脚本给 CMAKE_C(XX)_FLAGS 传 "/FS" 覆盖掉了 CMake 默认的
  /DWIN32 /D_WINDOWS [/EHsc](build-ui cache 里只剩 /FS); 现显式传回默认值,
  /FS 交给 CMake 的 Ninja MSVC rule 自带。


========================================================================
3 已踩坑全录(按出现顺序, 都已解掉)
========================================================================

1) codeload.github.com(源码 zip)断网/超时 => 一切源码获取走 git clone;
   libjpeg-turbo 的 FetchContent URL 改 GIT_REPOSITORY(GAMEFX MOD,
   cmake/FindJpegTurbo.cmake, 唯一需要远端源码包的依赖)
2) VS2026 vcvars 后 PATH 里的 Clang(GNU-like)抢在 cl 前被 CMake 选中 =>
   libjpeg BuildPackages.cmake 的 INST_ID 判空 => 引用不存在的
   win/projectTargets-release.cmake.in => configure 崩
   => 显式 -DCMAKE_C_COMPILER=cl -DCMAKE_CXX_COMPILER=cl
3) 会话/后台任务的工作目录钉住目录树 => rm 报 Device or resource busy
   => 临时验证用的 cd 当场 cd 回根; 占目录的后台任务先停再删
4) bun compile 产物被仍在运行的进程锁住 => EPERM
   => 重建前 taskkill //F //IM gamefx-mcp.exe
5) cmd 重定向日志是 GBK(中文控制台) => grep 前先 iconv -f GBK;
   且中文错误信息会被转成乱码(锟斤拷), 用错误码 grep(如 C1041)而非文本
6) MSVC 并行编译共享 PDB => fatal error C1041 "无法打开程序数据库"
   (RelWithDebInfo 的 /Zi + Ninja 多 cl 实例并发写同一 .pdb)
   => CMAKE_C(XX)_FLAGS 加 /FS(强制同步 PDB 写入)
   教训: 这个错以乱码形态藏在日志里, 让前三轮 UI 构建被误判为
   "静默死亡"——先怀疑错误码, 别相信肉眼扫日志
7) sccache v0.9.1 首启疑似挂起(缓存目录从未建立, 编译步零完成)
   => 已回退, 待裸编稳定后单独立项(先手动 sccache --start-server
   并验证 echo 测试, 再挂 launcher)

========================================================================
4 编译优化清单(按性价比排序, 未做=待办)
========================================================================

[x] Ninja 单配置生成器(官方同款)
[x] 第三方库全部源码随仓库(submodule), 无网络拉取 except libjpeg
[x] libjpeg GIT 化(见坑 1)
[ ] sccache: scoop install sccache; cmake 加
    -DCMAKE_C_COMPILER_LAUNCHER=sccache -DCMAKE_CXX_COMPILER_LAUNCHER=sccache
    我们反复全量重建(改 UI 补丁/加 GAMEFX MOD)收益最大, 预计二次全量
    重建从 ~20-40min 降到 ~5-10min(第三方库占 1700+ 目标中的大头)
[ ] ENABLE_TESTS=OFF 已关(省 gtest); scripting 按需
[ ] 定向重建: ninja -C build-ui aseprite 只编主程序; 改 src/app 下的文件
    不要全量 clean, ninja 增量即可
[ ] UI 补丁以"源码已含补丁 + 增量 ninja"的方式维护, 避免反复 clean
[ ] (可选)zstd 压缩的 sccache 后端/共享缓存目录, 多仓库共享第三方编译

========================================================================
5 社区 aseprite-builder 项目评估(用户问点)
========================================================================

- theguywhoslate/aseprite-builder, BilKoChal/Aseprite-Builder,
  emmaexe/aseprite-builder, akalp/aseprite-builder 等: 核心价值 = CI 里
  自动配对 Skia 版本 + 缓存。前一点我们仓库里有官方更权威的实现
  (skia-url.sh), 后一点 sccache 清单已列。结论: 不克隆不引入,
  需要时回看它们的 workflow 文件即可。
- 它们普遍犯的错(引以为鉴): pin 旧 aseprite 版本导致 Skia 不匹配
  (a1393323447 的 issue 就是例子); 我们以 skia-tag.txt 为唯一真源。

========================================================================
6 下一步(UI 版流水线, 依赖无头版验收完成后)
========================================================================

1. deps/Skia zip 解压到 deps/skia
2. git apply aseprite2-ui-mods.patch(预期 tabs.cpp/skin_theme.cpp 有
   小冲突, 逐个解; 补丁基线 1.3.18.6-dev vs 我们 1.3.18.7)
3. data/extensions/ 安装 aseprite-modern-theme
4. scripts/build-ui.bat(首次全量 ~30-60min; sccache 建议先装再编)
5. 产物 build-ui/bin/aseprite.exe: 装扩展 zip, 配对 token, MCP 端到端

== sccache 验证立项（2026-12-20，v0.4 阶段）==
结论：可用。scoop install sccache → 0.22.0（mozilla 官方 release，哈希校验过）。
sccache --start-server 成功，监听 127.0.0.1:4226；--show-stats 全零基线正常。
挂接 launcher（下次 C++ 全量/增量重建时启用，无需改源码）：
  cmake 配置追加：-DCMAKE_C_COMPILER_LAUNCHER=sccache -DCMAKE_CXX_COMPILER_LAUNCHER=sccache
  或环境变量：CMAKE_C_COMPILER_LAUNCHER / CMAKE_CXX_COMPILER_LAUNCHER = sccache.exe 全路径
注意：sccache 不支持 /Zi 以外的部分调试信息格式与 PDB 并发写之外的 MSVC 特性组合；
本 fork 已用 /FS 解决 PDB 并发，与 sccache 兼容。验证命中率需一次真实重建：
重建后 sccache --show-stats 看 Cache hits rate；二次重建应显著命中。
本轮不重建（v0.4 为 TS/Lua 改动，不触发 C++ 编译），挂接留待下次 C++ 重建顺带验证。
