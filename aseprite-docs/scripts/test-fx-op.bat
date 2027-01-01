@echo off
setlocal
rem Standalone contract tests for the fork kernels (src/fork/fx_op_test.cpp,
rem src/fork/fxd_test.cpp). Compiles only the kernel + its test main with cl,
rem so it runs without -DENABLE_TESTS=ON in the main build dirs.
rem
rem Usage: test-fx-op.bat
rem Env: VSDEVCMD (default D:\IDEA\vs26\...\vcvars64.bat)

pushd "%~dp0..\.." || exit /b 1
if not defined VSDEVCMD set "VSDEVCMD=D:\IDEA\vs26\VC\Auxiliary\Build\vcvars64.bat"
if not exist "%VSDEVCMD%" (
  echo [test-fx-op] vcvars64.bat not found: %VSDEVCMD% 1>&2
  exit /b 1
)
call "%VSDEVCMD%" >nul

if not exist "build-cli" mkdir "build-cli"
cl /nologo /EHsc /std:c++17 /O2 /I src ^
  /Fe:build-cli\fx-op-tests.exe ^
  src\fork\fx_op.cpp src\fork\fx_op_test.cpp ^
  /Fo:build-cli\
if errorlevel 1 exit /b 1

build-cli\fx-op-tests.exe
set "RC=%ERRORLEVEL%"
popd
exit /b %RC%
