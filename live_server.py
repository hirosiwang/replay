"""Single-terminal MT4 bridge with opt-in trading."""
import json
from trade import Execution
import secrets
import threading
import time
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

ROOT = Path(__file__).resolve().parent
HOST, PORT = "127.0.0.1", 18764
URL = f"http://{HOST}:{PORT}"


def records(path):
    lines = path.read_text(encoding="utf-8-sig").splitlines()
    if not lines or lines.pop() != "end":
        raise ValueError("incomplete snapshot")
    result = {}
    for line in lines:
        tag, *fields = line.split("\t")
        result.setdefault(tag, []).append(fields)
    return result


class Bridge:
    def __init__(self, folder):
        self.folder = folder
        self.lock = threading.RLock()
        self.token = secrets.token_hex(32)
        self.execution = Execution(folder)
        self.session = secrets.token_hex(12)
        self.symbol = ""
        self.last = 0
        self.symbols = []
        self.nonces = []

    def trade(self, op, body):
        with self.lock:
            data = self.poll()
            return self.execution.handle(op, body, data, self.nonces[0] if self.nonces else None)

    def poll(self, wanted=None):
        with self.lock:
            if not self.folder or not self.folder.parent.is_dir():
                return {"status": "未找到 MT4 数据目录"}
            try:
                self.folder.mkdir(exist_ok=True, mode=0o700)
                if wanted and wanted in self.symbols and wanted != self.symbol:
                    self.symbol = wanted
                    self.last = 0
                    self.nonces.clear()
                now = time.monotonic()
                if not self.last or now-self.last >= 1.5:
                    nonce = self.session + "-" + secrets.token_hex(4)
                    temp = self.folder / "watch.tmp"
                    temp.write_bytes((nonce+"\r\n"+self.symbol+"\r\n").encode())
                    temp.replace(self.folder / "watch.txt")
                    self.nonces = [nonce] + self.nonces[:2]
                    self.last = now
                state = self.folder / "state.tsv"
                if not state.exists() or time.time()-state.stat().st_mtime > 4:
                    return {"status": "等待 MT4 桥接 · 未收到心跳"}
                data = records(state)
                if data["watch"][0][0] not in self.nonces:
                    return {"status": "正在同步 MT4"}
                if "offline" in data:
                    return {"status": "MT4 已断线或未登录"}
                if "empty" in data:
                    return {"status": "请在 MT4 市场报价中添加品种"}
                self.symbols = [s[0] for s in data["symbol"]]
                history = self.folder / "series.tsv"
                if history.exists():
                    series = records(history)
                    if series.get("key") == data["key"]:
                        data["bar"] = series.get("bar", []) + data.get("bar", [])
                closed = self.folder / "history.tsv"
                if closed.exists():
                    orders = records(closed)
                    if orders.get("key") == data["key"]:
                        data["past"] = orders.get("past", [])
                data.pop("watch")
                data["receipt"] = self.execution.status()
                return data
            except (OSError, ValueError, IndexError, KeyError):
                return {"status": "桥接文件不可用，正在重试"}


def live_page(token=""):
    src = ROOT / "src"
    def read(name):
        return (src / name).read_text(encoding="utf-8")
    base = read("index.html")
    head = base.split("</style>")[0].replace("逐刻 · 交易复盘", "逐刻 · MT4 行情与交易")
    charts = base[base.index('<main id="workspace">'):base.index('<div id="dock">')]
    return (head + read("live/style.css") + "</style>" +
            read("live/page.html").replace("<!--charts-->", charts) +
            f'<script>const bridgeToken="{token}";\n' + "\n".join(read(f) for f in ("engine.js", "chart.js", "live/ticket.js", "live/view.js")) +
            "</script></html>").encode()


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        host = f"{HOST}:{self.server.server_port}"
        bridge = self.server.bridge
        if (self.path not in ("/preview", "/confirm", "/ack") or
                self.headers.get("Host") != host or self.headers.get("Origin") != "http://"+host or
                self.headers.get("Sec-Fetch-Site", "same-origin") != "same-origin" or
                self.headers.get("Content-Type") != "application/json" or
                self.headers.get("X-Zhuke") != bridge.token):
            return self.send_error(403)
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0<size<=4096:
                return self.send_error(400)
            payload = json.loads(self.rfile.read(size))
            if not isinstance(payload, dict):
                return self.send_error(400)
            result = bridge.trade(self.path[1:], payload)
        except ValueError as exc:
            result = {"error": str(exc)}
        except (KeyError, IndexError, TypeError, ArithmeticError, OSError):
            result = {"error": "请求异常，请先到 MT4 核对执行状态"}
        self.respond(json.dumps(result).encode(), "application/json")

    def do_GET(self):
        host = f"{HOST}:{self.server.server_port}"
        if (self.headers.get("Host") != host or
                self.headers.get("Origin", "http://"+host) != "http://"+host or
                self.headers.get("Sec-Fetch-Site", "none") not in ("none", "same-origin")):
            return self.send_error(403)
        url = urlsplit(self.path)
        mime = "text/html; charset=utf-8"
        if url.path == "/":
            body = live_page(self.server.bridge.token)
        elif url.path == "/logo.svg":
            body = (ROOT/"src/logo.svg").read_bytes()
            mime = "image/svg+xml"
        elif url.path == "/replay":
            body = (ROOT/"replay.html").read_bytes().replace(
                b"</strong><button id=\"new\"", '</strong><button onclick="window.open(\'/\',\'_blank\',\'noopener\')">实时行情 ↗</button><button id="new"'.encode(), 1)
        elif url.path == "/health":
            body, mime = b"zhuke-trade-3", "text/plain"
        elif url.path == "/snapshot" and self.headers.get("X-Zhuke") == "view":
            symbol = parse_qs(url.query).get("symbol", [None])[0]
            body = json.dumps(self.server.bridge.poll(symbol), ensure_ascii=False).encode()
            mime = "application/json"
        else:
            return self.send_error(404)
        self.respond(body, mime)

    def respond(self, body, mime):
        self.send_response(200)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy", "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'")
        self.end_headers()
        self.wfile.write(body)


def serve(folder):
    with ThreadingHTTPServer((HOST, PORT), Handler) as server:
        server.bridge = Bridge(folder)
        print(f"逐刻 MT4 {URL}   按 Ctrl+C 停止服务", flush=True)
        webbrowser.open(URL)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
