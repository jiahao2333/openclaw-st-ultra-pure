@echo off
chcp 65001 >nul
title OpenClaw x SillyTavern (Google AI Ultra) - One-Click Setup
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\bootstrap.ps1" %*
set "EXIT_CODE=%ERRORLEVEL%"
if "%EXIT_CODE%"=="0" exit /b 0
if defined CI exit /b %EXIT_CODE%
if defined OPENCLAW_NO_PAUSE exit /b %EXIT_CODE%
echo.
pause
exit /b %EXIT_CODE%
