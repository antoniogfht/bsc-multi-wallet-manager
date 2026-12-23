@echo off
chcp 65001 >nul
title EVM Multi-Wallet Manager - STOP
cd /d "%~dp0"
set "PATH=%ProgramFiles%\nodejs;%LOCALAPPDATA%\Programs\nodejs;%PATH%"
where node >nul 2>nul
if errorlevel 1 (
  type "scripts\node-required.txt"
  if not "%NO_PAUSE%"=="1" pause
  exit /b 1
)
node "scripts\stop.mjs"
if errorlevel 1 (
  if not "%NO_PAUSE%"=="1" pause
  exit /b 1
)
if not "%NO_PAUSE%"=="1" timeout /t 6 >nul
exit /b 0
