@echo off
setlocal EnableExtensions DisableDelayedExpansion
chcp 65001 >nul
set "CPU=%PROCESSOR_ARCHITECTURE%"
if defined PROCESSOR_ARCHITEW6432 set "CPU=%PROCESSOR_ARCHITEW6432%"
set "ARCH="
if /i "%CPU%"=="AMD64" set "ARCH=amd64"
if /i "%CPU%"=="ARM64" set "ARCH=arm64"
if not defined ARCH (
    echo This package requires 64-bit Windows on x64 or ARM64.
    pause
    exit /b 1
)
if "%~2"=="" goto run
if /i "%~2"=="--stop" goto stop
echo Usage: Start-Docker.cmd [--stop]
pause
exit /b 1

:run
"%~dp0fund-desk-%ARCH%.exe" "%~1" "%~dp0.."
set "RESULT=%errorlevel%"
goto finish
:stop
"%~dp0fund-desk-%ARCH%.exe" "%~1" "%~dp0.." --stop
set "RESULT=%errorlevel%"
:finish
if not "%RESULT%"=="0" pause
exit /b %RESULT%
