@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Data Server

rem Run only the data server (use this on the future server PC).
rem Options (Python only): --lan  --port 9000

py -3 -c "import sys" >nul 2>nul
if not errorlevel 1 (
  py -3 data_server.py %*
  goto end
)
python -c "import sys" >nul 2>nul
if not errorlevel 1 (
  python data_server.py %*
  goto end
)
powershell -NoProfile -ExecutionPolicy Bypass -File data_server.ps1

:end
pause
