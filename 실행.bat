@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Study App v0.2

rem ============================================================
rem  1) Data server (server folder) in a separate window
rem  2) App server (app folder) in this window + open browser
rem  Python is used only if it is really installed;
rem  otherwise Windows PowerShell (built in) is used.
rem ============================================================

set "PY="
py -3 -c "import sys" >nul 2>nul
if not errorlevel 1 set "PY=py -3"
if not defined PY (
  python -c "import sys" >nul 2>nul
  if not errorlevel 1 set "PY=python"
)

if defined PY (
  start "Data Server" /min %PY% server\data_server.py
) else (
  start "Data Server" /min powershell -NoProfile -ExecutionPolicy Bypass -File server\data_server.ps1
)

if defined PY (
  %PY% app\app_server.py
) else (
  powershell -NoProfile -ExecutionPolicy Bypass -File app\app_server.ps1
)
pause
