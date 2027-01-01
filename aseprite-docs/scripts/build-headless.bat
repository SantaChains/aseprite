@echo off
setlocal
rem Headless (CLI-only) build of aseprite game-fx, VS2026 toolchain (MSVC cl.exe).
rem
rem Usage:  build-headless.bat [target] [ninja args...]
rem   target defaults to "aseprite" (phony alias -> bin\aseprite.exe).
rem   Useful fast targets: app-lib,
rem     src\app\CMakeFiles\app-lib.dir\__\fork\fx_lua.cpp.obj
rem   build-headless.bat --reconfigure [target]   force a cmake configure pass first
rem Env: VSDEVCMD (default D:\IDEA\vs26\...\vcvars64.bat), JOBS (default 4)
rem
rem Configure is skipped on warm builds; ninja re-runs cmake itself when CMake
rem lists change. Forced cl keeps PATH hiccups (clang before cl) from breaking
rem libjpeg's BuildPackages INST_ID probe.
rem /Z7 debug info (see build-ui.bat): ccache rejects /Zi, so compiling with /Zi
rem leaves 95% of calls uncacheable. /Z7 lifts the cacheable rate to ~97%
rem (measured 2515/2601 across build-cli + build-ui). Cross-dir hits are still
rem 0: same targets get different -I lists / build dirs in the two trees.

pushd "%~dp0..\.." || exit /b 1
set "ROOT=%CD%"
if not defined VSDEVCMD set "VSDEVCMD=D:\IDEA\vs26\VC\Auxiliary\Build\vcvars64.bat"
if not exist "%VSDEVCMD%" (
  echo [build-headless] vcvars64.bat not found: %VSDEVCMD% 1>&2
  exit /b 1
)
call "%VSDEVCMD%" >nul
if not defined JOBS set "JOBS=4"

set "RECONFIG="
if /i "%~1"=="--reconfigure" (
  set "RECONFIG=1"
  shift
)
if not exist "build-cli\CMakeCache.txt" set "RECONFIG=1"
if not defined RECONFIG goto :skip_configure
cmake -B build-cli -G Ninja -DCMAKE_BUILD_TYPE=RelWithDebInfo -DENABLE_UI=OFF -DENABLE_TESTS=OFF ^
  -DCMAKE_C_COMPILER=cl -DCMAKE_CXX_COMPILER=cl ^
  -DCMAKE_C_FLAGS="/DWIN32 /D_WINDOWS" -DCMAKE_CXX_FLAGS="/DWIN32 /D_WINDOWS /EHsc" ^
  -DCMAKE_C_FLAGS_RELWITHDEBINFO="/MT /Z7 /O2 /Ob1 /D NDEBUG" ^
  -DCMAKE_CXX_FLAGS_RELWITHDEBINFO="/MT /Z7 /O2 /Ob1 /D NDEBUG" ^
  . || exit /b 1
:skip_configure

set "TARGET=aseprite"
if not "%~1"=="" (
  set "TARGET=%~1"
  shift
)
set "EXTRA="
:collect
if "%~1"=="" goto :build
set "EXTRA=%EXTRA% %1"
shift
goto :collect

:build
ninja -C build-cli -j %JOBS% %TARGET% %EXTRA%
set "RC=%ERRORLEVEL%"
popd
exit /b %RC%
