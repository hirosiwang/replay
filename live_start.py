"""Manual launcher. No login item, no auto-trading setup."""
import os
import subprocess
import sys
import webbrowser
from http.client import HTTPConnection
from pathlib import Path

from live_server import HOST, PORT, ROOT, URL, serve

PREFIX = Path.home() / "Library/Application Support/net.metaquotes.wine.metatrader4"
WINE = Path("/Applications/MetaTrader 4.app/Contents/SharedSupport/wine/bin/wine64")


def locate():
    if os.getenv("ZHUKE_MQL4"):
        return Path(os.environ["ZHUKE_MQL4"]).expanduser()
    for base in ("Program Files (x86)", "Program Files"):
        folder = PREFIX/"drive_c"/base/"MetaTrader 4"/"MQL4"
        if folder.is_dir():
            return folder
    return None


def setup(folder):
    if not folder or not folder.is_dir():
        print("未找到 MT4，详见 docs/live.md")
        return None
    experts = folder/"Experts"/"Zhuke"
    bridge = folder/"Files"/"Zhuke"
    source = ROOT/"mt4"/"ZhukeBridge.mq4"
    target = experts/source.name
    binary = target.with_suffix(".ex4")
    experts.mkdir(exist_ok=True, parents=True)
    if not target.exists() or target.read_bytes()!=source.read_bytes():
        target.write_bytes(source.read_bytes())
    if binary.exists() and binary.stat().st_mtime >= target.stat().st_mtime:
        return bridge
    editor = folder.parent/"metaeditor.exe"
    if WINE.exists() and editor.exists() and target.is_relative_to(PREFIX/"drive_c"):
        path = "C:\\" + str(target.relative_to(PREFIX/"drive_c")).replace("/", "\\")
        print("正在编译逐刻 EA…", flush=True)
        try:
            subprocess.run([WINE, editor, "/compile:"+path, "/log"], cwd=editor.parent,
                           env={**os.environ, "WINEPREFIX": str(PREFIX)}, timeout=30,
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        except (OSError, subprocess.TimeoutExpired) as error:
            print(error)
    if not binary.exists() or binary.stat().st_mtime < target.stat().st_mtime:
        print(f"请用 MetaEditor 打开 {target} 并按 F7 编译。")
    return bridge


def reuse():
    conn = HTTPConnection(HOST, PORT, timeout=1)
    try:
        conn.request("GET", "/health")
        response = conn.getresponse()
        if response.status==200 and response.read(32)==b"zhuke-trade-3":
            webbrowser.open(URL)
            return True
        if response.status==200:
            sys.exit("请先在旧版逐刻终端按 Control+C 停止服务，然后重新启动。")
        sys.exit(f"本机端口 {PORT} 已被其他程序占用")
    except ConnectionRefusedError:
        return False
    finally:
        conn.close()


if __name__=="__main__":
    if not reuse():
        try:
            folder = setup(locate())
        except OSError as error:
            print(f"MT4 安装目录不可用 {error}")
            folder = None
        serve(folder)
