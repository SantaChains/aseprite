@echo off
setlocal
rem UI (GUI) build of aseprite game-fx, Skia backend, VS2026 toolchain (MSVC cl).
rem Flags mirror aseprite/.github/workflows/build.yml (official Windows GUI job):
rem   -G Ninja -DLAF_BACKEND=skia -DSKIA_DIR=... -DSKIA_LIBRARY_DIR=...\out\Release-x64
rem plus our GAMEFX additions: forced cl (PATH clang hijack guard) and /Z7 debug
rem info so the PATH ccache (auto-wrapped by root CMakeLists ENABLE_CCACHE) can
rem actually cache compiles -- ccache rejects /Zi with "Compiler option /Zi is
rem unsupported" (95% uncacheable before this). /Z7 embeds debug info in .obj;
rem the linker still writes bin\aseprite.pdb. CMake's Ninja MSVC rule already
rem appends /FS, and CMAKE_C(XX)_FLAGS are pinned to CMake's defaults because
rem setting them to just "/FS" silently wipes /DWIN32 /D_WINDOWS /EHsc.
rem The aseprite2 UI mods are already committed in-tree (dbe763c); no patch step.
rem
rem Usage:  build-ui.bat [target] [ninja args...]
rem   target defaults to "aseprite" (phony alias -> bin\aseprite.exe).
rem   Useful fast targets: app-lib, bin\aseprite.exe,
rem     src\app\CMakeFiles\app-lib.dir\__\fork\fx_lua.cpp.obj
rem   build-ui.bat --reconfigure [target]   force a cmake configure pass first
rem Env: VSDEVCMD (default D:\IDEA\vs26\...\vcvars64.bat), JOBS (default 12)
rem
rem Configure is skipped on warm builds; ninja's build.ninja regen rule re-runs
rem cmake whenever CMake lists change, so the old unconditional "cmake -B ." was
rem pure overhead on every incremental build.

pushd "%~dp0..\.." || exit /b 1
set "ROOT=%CD%"
if not defined VSDEVCMD set "VSDEVCMD=D:\IDEA\vs26\VC\Auxiliary\Build\vcvars64.bat"
if not exist "%VSDEVCMD%" (
  echo [build-ui] vcvars64.bat not found: %VSDEVCMD% 1>&2
  exit /b 1
)
call "%VSDEVCMD%" >nul
if not defined JOBS set "JOBS=12"

set "RECONFIG="
if /i "%~1"=="--reconfigure" (
  set "RECONFIG=1"
  shift
)
if not exist "build-ui\CMakeCache.txt" set "RECONFIG=1"
if not defined RECONFIG goto :skip_configure
cmake -B build-ui -G Ninja -DCMAKE_BUILD_TYPE=RelWithDebInfo -DENABLE_TESTS=OFF ^
  -DCMAKE_C_COMPILER=cl -DCMAKE_CXX_COMPILER=cl ^
  -DCMAKE_C_FLAGS="/DWIN32 /D_WINDOWS" -DCMAKE_CXX_FLAGS="/DWIN32 /D_WINDOWS /EHsc" ^
  -DCMAKE_C_FLAGS_RELWITHDEBINFO="/MT /Z7 /O2 /Ob1 /D NDEBUG" ^
  -DCMAKE_CXX_FLAGS_RELWITHDEBINFO="/MT /Z7 /O2 /Ob1 /D NDEBUG" ^
  -DLAF_BACKEND=skia ^
  -DSKIA_DIR="%ROOT%\deps\skia" ^
  -DSKIA_LIBRARY_DIR="%ROOT%\deps\skia\out\Release-x64" ^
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
ninja -C build-ui -j %JOBS% %TARGET% %EXTRA%
set "RC=%ERRORLEVEL%"
popd
exit /b %RC%
