@echo off
chcp 65001 >nul
cd /d %~dp0
where node >nul 2>nul
if errorlevel 1 (
  echo [错误] 未检测到 Node.js，请先到 nodejs.org 安装 Node 18 以上版本（免费）。
  pause
  exit /b 1
)
node tools\run-gates.js %*
echo.
pause
