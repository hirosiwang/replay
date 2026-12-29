#!/bin/bash
cd "$(dirname "$0")" || exit 1
export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin"
for python in .venv/bin/python python3.11 python3; do
    if "$python" -c 'import sys; sys.exit(sys.version_info < (3, 11))' 2>/dev/null; then
        "$python" launcher.py --live "$@" && exit 0
        read -r -p "按回车键关闭…"
        exit 1
    fi
done
echo "未找到 Python 3.11 或更高版本，请从 https://www.python.org/downloads/ 安装。"
read -r -p "按回车键关闭…"
exit 1
