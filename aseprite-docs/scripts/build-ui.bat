@echo off
rem UI (GUI) build of aseprite game-fx, Skia backend, VS2026 toolchain (MSVC cl).
rem Flags mirror aseprite/.github/workflows/build.yml (official Windows GUI job):
rem   -G Ninja -DLAF_BACKEND=skia -DSKIA_DIR=... -DSKIA_LIBRARY_DIR=...\out\Release-x64
rem plus our GAMEFX additions: forced cl (PATH clang hijack guard), ui patch note:
rem   apply aseprite2-ui-mods.patch BEFORE the first configure so ninja picks it up.
call "D:\IDEA\vs26\VC\Auxiliary\Build\vcvars64.bat" >nul
cd /d D:\LocalSend\Files\pro\aseprite
if not exist build-ui\CMakeCache.txt (
  cmake -B build-ui -G Ninja -DCMAKE_BUILD_TYPE=RelWithDebInfo -DENABLE_TESTS=OFF ^
    -DCMAKE_C_COMPILER=cl -DCMAKE_CXX_COMPILER=cl ^
    -DCMAKE_C_FLAGS="/FS" -DCMAKE_CXX_FLAGS="/FS" ^
    -DLAF_BACKEND=skia ^
    -DSKIA_DIR=D:\LocalSend\Files\pro\aseprite\deps\skia ^
    -DSKIA_LIBRARY_DIR=D:\LocalSend\Files\pro\aseprite\deps\skia\out\Release-x64 ^
    .
) else (
  cmake -B build-ui .
)
ninja -C build-ui -j 4 aseprite
