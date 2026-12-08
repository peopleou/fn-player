#!/usr/bin/env python3
"""fnmusic-media-relay

只为解决一个浏览器限制：<audio>/<img> 无法携带 Authorization 请求头。
本服务把 ?t=<token> 还原成 Authorization 头，其余（路径、Range、分片）原样
透传给飞牛音乐服务，从而让浏览器可以正常播放/显示需要鉴权的媒体。

用法：
  启动：FN_UPSTREAM=http://127.0.0.1:30900 PORT=18086 python relay.py
  取流：http://<nas>:18086/music/api/v1/track/stream?guid=xxx&t=<token>
  封面：http://<nas>:18086/music/api/v1/static/cover?coverId=xxx&size=200&t=<token>
  健康：http://<nas>:18086/health
"""

import os
import sys
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

UPSTREAM = os.environ.get("FN_UPSTREAM", "http://127.0.0.1:30900").rstrip("/")
PORT = int(os.environ.get("PORT", "18086"))
TIMEOUT = float(os.environ.get("FN_TIMEOUT", "30"))
CHUNK = 64 * 1024

PASS_REQ = ("range", "if-none-match", "if-modified-since", "accept")
PASS_RES = (
    "content-type",
    "content-length",
    "content-range",
    "accept-ranges",
    "etag",
    "last-modified",
    "cache-control",
)


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):  # 安静些，避免刷日志
        sys.stderr.write("[relay] " + (fmt % args) + "\n")

    # ---------- CORS ----------
    def _cors(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Range, Authorization, Content-Type")
        self.send_header("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS")
        self.send_header(
            "Access-Control-Expose-Headers",
            "Accept-Ranges, Content-Range, Content-Length, ETag, Last-Modified",
        )

    def _json(self, code, text):
        body = text.encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self._cors()
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_HEAD(self):
        self._proxy(head_only=True)

    def do_GET(self):
        self._proxy(head_only=False)

    def _proxy(self, head_only):
        parsed = urllib.parse.urlsplit(self.path)
        if parsed.path == "/health":
            self._json(200, '{"ok":true,"upstream":"%s"}' % UPSTREAM)
            return
        if parsed.path == "/":
            self._json(200, '{"ok":true,"hint":"/music/api/v1/...  +  &t=<token>"}')
            return

        q = urllib.parse.parse_qsl(parsed.query, keep_blank_values=True)
        token = ""
        rest = []
        for k, v in q:
            if k in ("t", "token", "_t"):
                token = v
            else:
                rest.append((k, v))
        if not token:
            self._json(401, '{"ok":false,"msg":"missing t=<token>"}')
            return

        url = UPSTREAM + parsed.path
        if rest:
            url += "?" + urllib.parse.urlencode(rest)

        req = urllib.request.Request(url, method="HEAD" if head_only else "GET")
        req.add_header("Authorization", token)
        req.add_header("Accept-Encoding", "identity")
        for name in PASS_REQ:
            val = self.headers.get(name)
            if val:
                req.add_header(name, val)

        try:
            resp = urllib.request.urlopen(req, timeout=TIMEOUT)
        except urllib.error.HTTPError as e:
            # 把上游的 401/404 原样回给浏览器，便于前端区分"未授权"和"取不到"
            body = b""
            try:
                body = e.read()
            except Exception:
                pass
            self.send_response(e.code)
            self.send_header(
                "Content-Type", e.headers.get("Content-Type", "application/json; charset=utf-8")
            )
            self.send_header("Content-Length", str(len(body)))
            self._cors()
            self.end_headers()
            if not head_only:
                self.wfile.write(body)
            return
        except Exception as e:  # 上游连不上
            self._json(502, '{"ok":false,"msg":"upstream unreachable: %s"}' % str(e)[:120])
            return

        status = resp.status  # 200 或 206
        self.send_response(status)
        for name in PASS_RES:
            val = resp.headers.get(name)
            if val:
                self.send_header(name, val)
        # 上游 206 常常只给 Content-Range 而不给 Content-Length（自身用 chunked）。
        # 此时必须回 chunked，否则浏览器会一直读到连接关闭，把整首歌都拖下来。
        chunked = not resp.headers.get("Content-Length")
        if chunked:
            self.send_header("Transfer-Encoding", "chunked")
            self.send_header("Connection", "keep-alive")
        self._cors()
        self.end_headers()

        if head_only:
            resp.close()
            return

        try:
            while True:
                buf = resp.read(CHUNK)
                if not buf:
                    break
                if chunked:
                    self.wfile.write(b"%X\r\n" % len(buf) + buf + b"\r\n")
                else:
                    self.wfile.write(buf)
            if chunked:
                self.wfile.write(b"0\r\n\r\n")
        except (BrokenPipeError, ConnectionResetError):
            pass  # 用户切歌/拖动进度条时的正常中断
        finally:
            resp.close()


def main():
    srv = ThreadingHTTPServer(("0.0.0.0", PORT), Handler)
    srv.daemon_threads = True
    print(f"[relay] listening :{PORT} -> {UPSTREAM}", flush=True)
    srv.serve_forever()


if __name__ == "__main__":
    main()
