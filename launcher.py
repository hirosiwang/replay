"""Prepare a local environment and launch the offline replay builder."""
import os
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parent
ENV = ROOT / ".venv"
PYTHON = ENV / ("Scripts/python.exe" if os.name == "nt" else "bin/python")


def main():
    if sys.version_info < (3, 11):
        sys.exit("请安装 Python 3.11 或更高版本，然后重新启动。")
    live = "--live" in sys.argv
    if live:
        from live_start import reuse
        if reuse():
            return
    if not live and not any(p.suffix.lower() == ".csv" for p in (ROOT / "data").glob("*/*/*")):
        sys.exit("未找到行情。请按 README.md 将四个周期的 CSV 放入 data/交易商/交易品种/ 后重新启动。")
    if not PYTHON.is_file():
        print("正在创建项目虚拟环境 .venv…", flush=True)
        subprocess.run([sys.executable, "-m", "venv", ENV], check=True)

    # Check the installed versions against requirements without contacting PyPI.
    pip = [PYTHON, "-m", "pip", "--disable-pip-version-check", "install", "-r", "requirements.txt"]
    local = subprocess.run(pip + ["--no-index"], cwd=ROOT, capture_output=True)
    if local.returncode:
        print("正在安装项目依赖，请保持网络连接…", flush=True)
        subprocess.run(pip, cwd=ROOT, check=True)

    if live:
        if not (ROOT / "replay.html").exists():
            subprocess.run([PYTHON, ROOT / "replay.py", "--build-only"], cwd=ROOT, check=True)
        subprocess.run([PYTHON, ROOT / "live_start.py"], cwd=ROOT, check=True)
        return

    print("正在检查行情并生成复盘页面…", flush=True)
    subprocess.run([PYTHON, "replay.py", *sys.argv[1:]], cwd=ROOT, check=True)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
    except (OSError, subprocess.CalledProcessError) as error:
        sys.exit(f"启动失败，请检查上方提示和 README.md。\n{error}")
