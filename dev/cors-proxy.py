#!/usr/bin/env python3
"""CORS proxy in front of a local gnodev RPC.

The Tendermint JSON-RPC answers without Access-Control-Allow-Origin, so a
browser page served from anywhere but the node itself cannot read it. This
forwards requests to 127.0.0.1:26657 and adds permissive CORS headers, which
is all an internal test node needs.

Usage: ./cors-proxy.py [--listen 127.0.0.1:26658] [--target 127.0.0.1:26657]
"""
import argparse
import http.server
import socketserver
import urllib.error
import urllib.request

HOP_BY_HOP = {
    "connection", "keep-alive", "proxy-authenticate", "proxy-authorization",
    "te", "trailers", "transfer-encoding", "upgrade", "content-length", "host",
}


class Handler(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    target = "http://127.0.0.1:26657"

    def log_message(self, format, *args):  # noqa: A002 - http.server signature
        if self.command != "OPTIONS":
            super().log_message(format, *args)

    def _cors(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Accept, Origin")
        self.send_header("Access-Control-Max-Age", "600")

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def _forward(self):
        length = int(self.headers.get("Content-Length") or 0)
        body = self.rfile.read(length) if length else None
        url = self.target + self.path
        request = urllib.request.Request(url, data=body, method=self.command)
        for key, value in self.headers.items():
            if key.lower() in HOP_BY_HOP:
                continue
            request.add_header(key, value)
        try:
            with urllib.request.urlopen(request, timeout=30) as upstream:
                payload = upstream.read()
                self.send_response(upstream.status)
                self._cors()
                for key, value in upstream.headers.items():
                    lowered = key.lower()
                    if lowered in HOP_BY_HOP or lowered.startswith("access-control-"):
                        continue
                    self.send_header(key, value)
                self.send_header("Content-Length", str(len(payload)))
                self.end_headers()
                self.wfile.write(payload)
        except urllib.error.HTTPError as error:
            payload = error.read()
            self.send_response(error.code)
            self._cors()
            self.send_header("Content-Type", "text/plain")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)
        except Exception as error:  # noqa: BLE001 - surface anything as 502
            payload = f"upstream unavailable: {error}".encode()
            self.send_response(502)
            self._cors()
            self.send_header("Content-Type", "text/plain")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)

    do_GET = _forward
    do_POST = _forward


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--listen", default="127.0.0.1:26658")
    parser.add_argument("--target", default="127.0.0.1:26657")
    args = parser.parse_args()
    host, _, port = args.listen.partition(":")
    Handler.target = "http://" + args.target
    with socketserver.ThreadingTCPServer((host, int(port)), Handler) as server:
        server.allow_reuse_address = True
        print(f"CORS proxy {host}:{port} -> {args.target}", flush=True)
        server.serve_forever()


if __name__ == "__main__":
    main()
