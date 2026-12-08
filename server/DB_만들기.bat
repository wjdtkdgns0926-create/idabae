@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Build study.db

rem Rebuild data\study.db and data\*.json from content\*.yaml manuscripts.
rem Needs Python 3 and PyYAML:  py -m pip install pyyaml
rem (The app already ships a built DB. Run this only after editing content\.)

py -3 -c "import yaml" >/dev/null 2>nul
if not errorlevel 1 (
  py -3 tools\build_db.py %*
  goto end
)
python -c "import yaml" >/dev/null 2>nul
if not errorlevel 1 (
  python tools\build_db.py %*
  goto end
)
echo.
echo [!] Python 3 + PyYAML not found.
echo     1) Install Python 3 from https://www.python.org  (check "Add to PATH")
echo     2) Run:  py -m pip install pyyaml
echo     3) Run this file again.

:end
pause
