"""Prometheus UI on port 9090, opened on the live L12 series.

The Prometheus process listens on 127.0.0.1:9091. Its own page starts with an
empty expression, which looks like there are no metrics. This process owns
127.0.0.1:9090, forwards the API and the UI, and sends a bare visit to the
graphs and tables for the series we scrape.
"""

from __future__ import annotations

import urllib.error
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

UPSTREAM = "http://127.0.0.1:9091"
# tab 0 is the graph, tab 1 is the table. Sensor names are counted so the
# table stays a catalog instead of one row per sample.
PANELS = (
    ("l12_cluster_temp_celsius", "0"),
    ("l12_cluster_psu_watts", "0"),
    ("l12_cluster_used_kw", "0"),
    ("l12_node_temp_celsius", "0"),
    ("l12_gpu_watts", "1"),
    ("count by (sensor) (l12_sensor_reading)", "1"),
)


def landing() -> str:
    parts: list[str] = []
    for index, (expr, tab) in enumerate(PANELS):
        parts.append(f"g{index}.expr={urllib.parse.quote(expr, safe='')}")
        parts.append(f"g{index}.tab={tab}")
        parts.append(f"g{index}.range_input=1h")
    return "/graph?" + "&".join(parts)


class Handler(BaseHTTPRequestHandler):
    def do_GET(self) -> None:
        self._serve()

    def do_POST(self) -> None:
        self._serve()

    def do_HEAD(self) -> None:
        self._serve()

    def _serve(self) -> None:
        split = urllib.parse.urlsplit(self.path)
        if self.command == "GET" and split.path in {"/", "/graph", "/query"} and "expr=" not in split.query:
            target = landing()
            self.send_response(302)
            self.send_header("Location", target)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        length = int(self.headers.get("Content-Length") or 0)
        body = self.rfile.read(length) if length else None
        headers = {"Accept": self.headers.get("Accept") or "*/*"}
        content_type = self.headers.get("Content-Type")
        if content_type:
            headers["Content-Type"] = content_type
        request = urllib.request.Request(UPSTREAM + self.path, data=body, headers=headers, method=self.command)
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                payload = response.read()
                status = response.status
                upstream_headers = list(response.headers.items())
        except urllib.error.HTTPError as exc:
            payload = exc.read()
            status = exc.code
            upstream_headers = list(exc.headers.items())
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            payload = f"Prometheus is not ready ({exc})".encode()
            self.send_response(502)
            self.send_header("Content-Type", "text/plain; charset=utf-8")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(payload)
            return
        self.send_response(status)
        for key, value in upstream_headers:
            if key.lower() in {"transfer-encoding", "connection", "content-length", "content-encoding"}:
                continue
            self.send_header(key, value)
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(payload)

    def log_message(self, fmt: str, *args) -> None:
        return


def main() -> None:
    server = ThreadingHTTPServer(("127.0.0.1", 9090), Handler)
    server.serve_forever()


if __name__ == "__main__":
    main()
