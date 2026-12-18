@echo off
setlocal
chcp 65001 >nul
pushd "%~dp0" || exit /b 1
if exist ".venv\Scripts\python.exe" (
    ".venv\Scripts\python.exe" launcher.py %*
    goto done
)
py -3 -c "import sys; sys.exit(sys.version_info < (3, 11))" >nul 2>&1
if not errorlevel 1 (
    py -3 launcher.py %*
    goto done
)
python -c "import sys; sys.exit(sys.version_info < (3, 11))" >nul 2>&1
if not errorlevel 1 (
    python launcher.py %*
    goto done
)
echo 未找到 Python 3.11 或更高版本，请从 https://www.python.org/downloads/ 安装并加入 PATH。
goto failed
:done
if errorlevel 1 goto failed
popd
exit /b 0
:failed
popd
pause
exit /b 1
