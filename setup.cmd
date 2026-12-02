@echo off
chcp 65001 >nul
title OpenClaw x SillyTavern (Google AI Ultra) - One-Click Setup
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\bootstrap.ps1" %*
if %ERRORLEVEL% NEQ 0 (
  echo.
  pause
)
