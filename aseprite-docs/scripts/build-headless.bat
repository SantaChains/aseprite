@echo off
rem Headless (CLI-only) build of aseprite game-fx, VS2026 toolchain (MSVC cl.exe)
call "D:\IDEA\vs26\VC\Auxiliary\Build\vcvars64.bat" >nul
cd /d D:\LocalSend\Files\pro\aseprite
if not exist build-cli\CMakeCache.txt (
  cmake -B build-cli -G Ninja -DCMAKE_BUILD_TYPE=RelWithDebInfo -DENABLE_UI=OFF -DENABLE_TESTS=OFF -DCMAKE_C_COMPILER=cl -DCMAKE_CXX_COMPILER=cl .
) else (
  cmake -B build-cli .
)
ninja -C build-cli aseprite
