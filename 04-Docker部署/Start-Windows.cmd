@echo off
call "%~dp0..\app\bin\launcher.cmd" launch-docker "%~1"
exit /b %errorlevel%
