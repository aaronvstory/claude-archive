@echo off
setlocal
chcp 65001 >nul
title Claude Archive
cd /d "%~dp0"

set "NODE="
if exist "%~dp0runtime\node.exe" set "NODE=%~dp0runtime\node.exe"
if not defined NODE (
  where node >nul 2>nul && set "NODE=node"
)
if not defined NODE (
  echo Node.js v22.5 or newer is required, or include runtime\node.exe next to this file.
  echo Download: https://nodejs.org
  pause
  exit /b 1
)

"%NODE%" --experimental-sqlite server.mjs --open
if errorlevel 1 pause
