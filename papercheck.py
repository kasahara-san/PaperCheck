#!/usr/bin/env python3
"""PaperCheck: 査読用PDFエディタ。標準ライブラリだけで動くローカルサーバー。

使い方: python3 papercheck.py [PDFを置くフォルダ]
"""
import argparse
import json
import locale
import os
import re
import sys
import tempfile
import threading
import urllib.request
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit

import ai

ROOT = Path(__file__).resolve().parent
STATIC = ROOT / "static"
PORT = 8765
DEFAULT_FOLDER = Path.home() / "PaperCheck"
# Windowsでは「:」なども使えない（別の保存領域を指してしまう）
INVALID_NAME = re.compile(r'[/\\:*?"<>|\x00-\x1f]' if os.name == "nt" else r"[/\\\x00-\x1f]")
MAX_BODY = 300 * 1024 * 1024
TYPES = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".wasm": "application/wasm",
    ".gif": "image/gif",
    ".pdf": "application/pdf",
}
# connect-src 'self' により、画面側から外部へ原稿を送れないことをブラウザに強制させる
CSP = (
    "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; "
    "connect-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data: blob:; "
    "img-src 'self' data: blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
)


class ApiError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


def write_atomic(path, data):
    """書き込み途中で落ちても、元のファイルが壊れないように置き換える。"""
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=".papercheck-")
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(data)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, path)
    except BaseException:
        os.unlink(tmp)
        raise


class Library:
    """PDFと、その隣に置く <名前>.review.json を扱う。PDF自体は変更しない。"""

    def __init__(self, folder):
        self.folder = folder
        self.lock = threading.Lock()

    def pdf(self, name, must_exist=True):
        if name.startswith(".") or INVALID_NAME.search(name) or not name.lower().endswith(".pdf"):
            raise ApiError(400, "PDFのファイル名が正しくありません")
        path = self.folder / name
        if must_exist and not path.is_file():
            raise ApiError(404, "PDFが見つかりません")
        return path

    @staticmethod
    def review_path(pdf):
        return pdf.with_name(pdf.name[:-4] + ".review.json")

    def read_review(self, pdf):
        path = self.review_path(pdf)
        if not path.exists():
            return {"rev": 0, "comments": []}
        try:
            review = json.loads(path.read_text("utf-8"))
            if not isinstance(review["rev"], int) or not isinstance(review["comments"], list):
                raise TypeError
            return review
        except (ValueError, KeyError, TypeError):
            # 空の内容で上書きしないよう、読めないときは止める
            raise ApiError(500, f"{path.name} を読み込めません")

    def save_review(self, pdf, review):
        if (
            not isinstance(review, dict)
            or not isinstance(review.get("rev"), int)
            or not isinstance(review.get("comments"), list)
        ):
            raise ApiError(400, "保存内容の形式が正しくありません")
        with self.lock:
            if self.read_review(pdf)["rev"] != review["rev"]:
                raise ApiError(409, "別のタブで変更されています")
            review["rev"] += 1
            data = json.dumps(review, ensure_ascii=False, indent=2).encode("utf-8")
            write_atomic(self.review_path(pdf), data)
        return {"rev": review["rev"]}

    def add(self, name, data):
        if b"%PDF-" not in data[:1024]:
            raise ApiError(400, "PDFファイルではありません")
        path = self.pdf(name, must_exist=False)
        with self.lock:
            n = 2
            while path.exists() and path.read_bytes() != data:
                path = self.folder / f"{name[:-4]} ({n}).pdf"
                n += 1
            if not path.exists():
                write_atomic(path, data)
        return {"name": path.name}

    def list(self):
        papers = []
        for path in self.folder.iterdir():
            if path.suffix.lower() != ".pdf" or path.name.startswith(".") or not path.is_file():
                continue
            try:
                count = sum(not c.get("suggested") for c in self.read_review(path)["comments"])
            except ApiError:
                count = None
            review = self.review_path(path)
            used = max(p.stat().st_mtime for p in (path, review) if p.exists())
            papers.append({"name": path.name, "comments": count, "used": used})
        return sorted(papers, key=lambda p: -p["used"])


class Server(ThreadingHTTPServer):
    daemon_threads = True
    # Windowsでは、これが有効だと使用中のポートにも重ねて起動できてしまう
    allow_reuse_address = os.name != "nt"


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    library = None

    def do_GET(self):
        self.handle_request(self.route_get)

    def do_PUT(self):
        self.handle_request(self.route_put)

    def do_POST(self):
        self.handle_request(self.route_post)

    def handle_request(self, route):
        try:
            # 他のWebサイトから、このサーバー経由で原稿を読み書きされるのを防ぐ
            port = self.server.server_port
            hosts = {f"127.0.0.1:{port}", f"localhost:{port}"}
            origin = self.headers.get("Origin")
            if self.headers.get("Host") not in hosts or (
                origin is not None and origin not in {f"http://{h}" for h in hosts}
            ):
                raise ApiError(403, "許可されていない接続です")
            route(unquote(urlsplit(self.path).path))
        except ApiError as e:
            self.close_connection = True
            self.send_json({"error": str(e)}, e.status)
        except ai.AIError as e:
            self.close_connection = True
            self.send_json({"error": str(e)}, 502)
        except (BrokenPipeError, ConnectionResetError):
            self.close_connection = True
        except OSError as e:
            self.close_connection = True
            self.send_json({"error": f"ファイル操作に失敗しました: {e.strerror}"}, 500)

    def route_get(self, path):
        if path == "/":
            self.send_file(STATIC / "index.html")
        elif path == "/api/papers":
            self.send_json(self.library.list())
        elif path == "/api/app":
            self.send_json({"app": "PaperCheck", "folder": str(self.library.folder)})
        elif path.startswith("/api/papers/"):
            self.send_file(self.library.pdf(path[len("/api/papers/"):]))
        elif path.startswith("/api/reviews/"):
            self.send_json(self.library.read_review(self.library.pdf(path[len("/api/reviews/"):])))
        elif path == "/api/ai":
            self.send_json(ai.status())
        elif path.startswith("/static/"):
            target = (ROOT / path[1:]).resolve()
            if STATIC not in target.parents or not target.is_file():
                raise ApiError(404, "見つかりません")
            self.send_file(target)
        else:
            raise ApiError(404, "見つかりません")

    def route_put(self, path):
        if path.startswith("/api/papers/"):
            self.send_json(self.library.add(path[len("/api/papers/"):], self.body()))
        elif path.startswith("/api/reviews/"):
            pdf = self.library.pdf(path[len("/api/reviews/"):])
            self.send_json(self.library.save_review(pdf, self.json_body()))
        else:
            raise ApiError(404, "見つかりません")

    def route_post(self, path):
        body = self.json_body()
        if not isinstance(body, dict):
            raise ApiError(400, "内容の形式が正しくありません")
        if path == "/api/ai/chatgpt/login":
            ai.PROVIDERS["chatgpt"].login(new=body.get("new") is True)
        elif path == "/api/ai/claude/key":
            ai.PROVIDERS["claude"].connect(str(body.get("key", "")))
        elif path in ("/api/ai/chatgpt/disconnect", "/api/ai/claude/disconnect"):
            ai.PROVIDERS[path.split("/")[3]].disconnect()
        elif path == "/api/ai/check":
            provider, pages = body.get("provider"), body.get("pages")
            if provider not in ai.PROVIDERS or not isinstance(pages, list) or not all(isinstance(p, str) for p in pages):
                raise ApiError(400, "内容の形式が正しくありません")
            ai.job.start(provider, self.library.pdf(str(body.get("paper"))).name, pages)
        elif path == "/api/ai/clear":
            ai.job.clear()
        else:
            raise ApiError(404, "見つかりません")
        self.send_json(ai.status())

    def json_body(self):
        try:
            return json.loads(self.body())
        except ValueError:
            raise ApiError(400, "内容の形式が正しくありません")

    def body(self):
        try:
            length = int(self.headers.get("Content-Length", ""))
        except ValueError:
            raise ApiError(411, "サイズが不明です")
        if not 0 <= length <= MAX_BODY:
            raise ApiError(413, "ファイルが大きすぎます")
        return self.rfile.read(length)

    def send_json(self, value, status=200):
        self.send_bytes(json.dumps(value, ensure_ascii=False).encode("utf-8"), TYPES[".json"], status)

    def send_file(self, path):
        self.send_bytes(path.read_bytes(), TYPES.get(path.suffix.lower(), "application/octet-stream"))

    def send_bytes(self, data, content_type, status=200):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Security-Policy", CSP)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        if self.close_connection:
            self.send_header("Connection", "close")
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *args):
        pass


def running_url(port, folder):
    """同じフォルダを開いているPaperCheckがすでにあれば、そのURLを返す。"""
    url = f"http://127.0.0.1:{port}/"
    try:
        with urllib.request.urlopen(url + "api/app", timeout=1) as response:
            info = json.load(response)
        if info == {"app": "PaperCheck", "folder": str(folder)}:
            return url
    except (OSError, ValueError):
        pass
    return None


def exit_with_parent():
    """アプリ本体が終了すると標準入力が閉じるので、サーバーも一緒に終える。"""
    sys.stdin.buffer.read()
    os._exit(0)


def say(ja, en):
    """端末に出す文。画面の文はstatic/en.jsonで訳す。"""
    return ja if (locale.getlocale()[0] or "").lower().startswith("ja") else en


def main():
    if sys.stdout:  # 日本語を表示できない端末でも止まらないように
        sys.stdout.reconfigure(errors="replace")
    parser = argparse.ArgumentParser(description=say("査読用PDFエディタ", "PDF editor for peer review"))
    parser.add_argument("folder", nargs="?", type=Path, default=DEFAULT_FOLDER, help=say("PDFを置くフォルダ", "folder that holds the PDFs"))
    parser.add_argument("--port", type=int, default=PORT)
    parser.add_argument("--no-browser", action="store_true", help=say("ブラウザを自動で開かない", "do not open the browser"))
    parser.add_argument("--child", action="store_true", help=argparse.SUPPRESS)
    args = parser.parse_args()

    folder = args.folder.expanduser().resolve()
    if folder == DEFAULT_FOLDER.resolve():
        folder.mkdir(exist_ok=True)
    if not folder.is_dir():
        parser.error(say(f"フォルダがありません: {folder}", f"no such folder: {folder}"))

    Handler.library = Library(folder)
    try:
        server = Server(("127.0.0.1", args.port), Handler)
    except OSError:
        url = running_url(args.port, folder)
        if url:
            print(say(f"すでに起動しています: {url}", f"Already running: {url}"))
            if not args.no_browser:
                webbrowser.open(url)
            return
        server = Server(("127.0.0.1", 0), Handler)  # 使用中なら空いている番号
    url = f"http://127.0.0.1:{server.server_port}/"
    print(say(f"PaperCheck: {url}\nフォルダ: {folder}\n終了: Ctrl+C", f"PaperCheck: {url}\nFolder: {folder}\nQuit: Ctrl+C"), flush=True)
    if args.child:
        threading.Thread(target=exit_with_parent, daemon=True).start()
    elif not args.no_browser:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
