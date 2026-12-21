# game-fx 升级手册

上游单点维护，v1.3.x 稳定期内低频升级。本手册由 2026-12-21 首次 rebase 演练验证后写成。

## 升级窗口决策

1. 看上游 releases 页面是否有新 tag；tag 优先，main 仅在关键崩溃修复时提前跟进。
2. v1.3.x 稳定期内季度窗口足够；错过窗口无成本，fork 在旧基线上完全自洽。

## 升级流程

```sh
git -c http.proxy= -c https.proxy= fetch --depth=200 origin main
git -c http.proxy= -c https.proxy= fetch origin --tags
git switch -c rehearse/upgrade-<版本>
git rebase --onto <新基线> v1.3.18.7 rehearse/upgrade-<版本>
```

1. 冲突逐个解决，原位修改保留 `// game-fx:` 标记上下文。
2. `bash tools/fork-audit.sh <上游ref>` 核对改动面与冲突预算，脚本输出 fork 引擎足迹、上游同期改动、重叠冲突面及 5% 预算判定；不通过即先收敛再升级。
3. `git diff game-fx rehearse/upgrade-<版本> --stat` 核对改动面只含上游提交的文件。
3. 增量构建 + 冒烟 `aseprite.exe --version`。构建必须在 vcvars64 环境内执行，Git Bash 直接调 cl 缺标准头路径；`cmd /c "call vcvars64.bat && cmake --build build-ui --target aseprite"`。另 laf/examples 的 text_shape 示例目标无法过 MSVC 编码，构建只指 aseprite 目标，不要 build all。
4. 通过后 fast-forward game-fx 或重置到演练分支，删除演练分支。

## 冲突面预算

每次升级后统计：fork 提交触及的上游文件数 / 上游同期改动的文件数，预算 5% 以内，超标即重构收敛进 src/fork/。

## 首次演练记录，2026-12-21

- 基线 v1.3.18.7，上游 main 领先 5 个提交：3 个崩溃修复、1 个 lua 修复、1 个 CI。
- 35 个定制提交全部重放，零冲突。
- 上游同期改动 10 个文件，与定制零交集；冲突面 0%。
- 注意点一：laf 子模块指针随升级前进，rebase 后需 `git submodule update` 再构建。
- 注意点二：本机 git 全局代理指向 127.0.0.1:6857，代理未运行时 fetch 失败；升级流程统一用 `-c http.proxy= -c https.proxy=` 直连。
- 注意点三：上游直连偶发中途断流，用 `--depth=200` 浅层 fetch 规避，tag 按前缀批量拉。
