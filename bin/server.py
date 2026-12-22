#!/usr/bin/env python3
"""Local server for the DS4 diagnostic.

Serves dist/ (built by scripts/build.mjs) on 127.0.0.1 and stores the controller registry, test history and a
plain-text summary in data/. Stdlib only, works offline.
"""
import json
import mimetypes
import sys
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8766
ROOT = Path(__file__).resolve().parent.parent
APP = ROOT / "dist"
DATA = ROOT / "data"
REGISTRY = DATA / "controllers.json"
HISTORY = DATA / "history.jsonl"
SUMMARY = DATA / "summary.md"
MAX_BODY = 5_000_000
ALLOWED_ORIGINS = {f"http://localhost:{PORT}", f"http://127.0.0.1:{PORT}"}
ALLOWED_HOSTS = {f"localhost:{PORT}", f"127.0.0.1:{PORT}"}  # blocks DNS-rebinding reads of /api
mimetypes.add_type("application/manifest+json", ".webmanifest")
mimetypes.add_type("text/javascript", ".js")


def write_atomic(path: Path, text: str) -> None:
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(text, encoding="utf-8")
    tmp.replace(path)


def read_history() -> list:
    if not HISTORY.exists():
        return []
    return [json.loads(line) for line in HISTORY.read_text(encoding="utf-8").splitlines() if line.strip()]


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(APP), **kwargs)

    def log_message(self, *args):
        pass

    def send_json(self, obj, code=200):
        body = json.dumps(obj, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path.startswith("/api/") and self.headers.get("Host") not in ALLOWED_HOSTS:
            return self.send_json({"error": "forbidden host"}, 403)
        if self.path == "/api/registry":
            return self.send_json(json.loads(REGISTRY.read_text(encoding="utf-8")) if REGISTRY.exists() else {})
        if self.path == "/api/history":
            return self.send_json(read_history())
        return super().do_GET()

    def do_POST(self):
        # Only same-origin JSON: other sites cannot send application/json cross-origin without a CORS preflight.
        origin = self.headers.get("Origin")
        if self.headers.get("Host") not in ALLOWED_HOSTS:
            return self.send_json({"error": "forbidden host"}, 403)
        if origin and origin not in ALLOWED_ORIGINS:
            return self.send_json({"error": "forbidden origin"}, 403)
        if not self.headers.get("Content-Type", "").startswith("application/json"):
            return self.send_json({"error": "json only"}, 415)
        length = int(self.headers.get("Content-Length") or 0)
        if length > MAX_BODY:
            return self.send_json({"error": "too large"}, 413)
        try:
            data = json.loads(self.rfile.read(length))
        except ValueError:
            return self.send_json({"error": "bad json"}, 400)

        DATA.mkdir(exist_ok=True)
        if self.path == "/api/registry" and isinstance(data, dict):
            write_atomic(REGISTRY, json.dumps(data, ensure_ascii=False, indent=2))
        elif self.path == "/api/log" and isinstance(data, dict):
            with HISTORY.open("a", encoding="utf-8") as f:
                f.write(json.dumps(data, ensure_ascii=False) + "\n")
        elif self.path == "/api/forget" and isinstance(data, dict) and (data.get("all") is True or data.get("mac") or data.get("date")):
            key = "date" if data.get("date") else "mac"
            keep = [] if data.get("all") is True else [r for r in read_history() if r.get(key) != data[key]]
            write_atomic(HISTORY, "".join(json.dumps(r, ensure_ascii=False) + "\n" for r in keep))
        elif self.path == "/api/summary" and isinstance(data, dict) and isinstance(data.get("markdown"), str):
            write_atomic(SUMMARY, data["markdown"])
        else:
            return self.send_json({"error": "not found"}, 404)
        return self.send_json({"ok": True})


if __name__ == "__main__":
    ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
