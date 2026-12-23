@echo off
chcp 65001 >nul
cd /d "%~dp0"
title 填表侠 - 发布更新
echo ============================================
echo   填表侠 - 一键提交并推送到 GitHub
echo   直接回车：只推送代码
echo   输入 patch / minor / major 后回车：升级版本号并触发自动发布
echo ============================================
echo.
set /p BUMP=请输入（直接回车跳过版本升级）:
echo.
if "%BUMP%"=="" (
  node scripts\publish.js
) else (
  node scripts\publish.js %BUMP%
)
echo.
pause
