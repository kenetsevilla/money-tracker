"""Local server for Money Tracker: serves the page and writes the database files."""
import json, os, re
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import unquote

FOLDER = os.path.dirname(os.path.abspath(__file__))
PORT = 80
PAGES = {"index.html": "text/html", "style.css": "text/css", "script.js": "text/javascript"}
DB_NAME = re.compile(r"^[A-Za-z0-9_\- ]{1,60}\.json$")
PREFS = "preferences.json"  # display choices (theme, accent, date format), kept here so any browser sees them
THEMES = os.path.join(FOLDER, "themes")  # one .json file per colour theme
THEME_NAME = re.compile(r"^[A-Za-z0-9_\-]{1,40}\.json$")


class Handler(BaseHTTPRequestHandler):
    def reply(self, status, body=b"", kind="application/json"):
        self.send_response(status)
        self.send_header("Content-Type", kind + "; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def local(self):
        # Only answer requests addressed to this computer
        # Browsers leave the port out of Host when it is 80
        suffix = "" if PORT == 80 else f":{PORT}"
        return self.headers.get("Host") in ("localhost" + suffix, "127.0.0.1" + suffix)

    def do_GET(self):
        if not self.local():
            return self.reply(403)
        name = unquote(self.path.split("?")[0]).lstrip("/") or "index.html"
        if name == "api/databases":
            names = sorted((n for n in os.listdir(FOLDER) if DB_NAME.match(n) and n != PREFS), key=str.lower)
            return self.reply(200, json.dumps(names).encode())
        if name == "api/preferences":
            try:
                with open(os.path.join(FOLDER, PREFS), "rb") as f:
                    return self.reply(200, f.read())
            except FileNotFoundError:
                return self.reply(200, b"{}")
        if name == "api/themes":
            try:
                names = sorted(n for n in os.listdir(THEMES) if THEME_NAME.match(n))
            except FileNotFoundError:
                names = []
            return self.reply(200, json.dumps(names).encode())
        if name in PAGES or (DB_NAME.match(name) and name != PREFS):
            path = os.path.join(FOLDER, name)
        elif name.startswith("themes/") and THEME_NAME.match(name[len("themes/"):]):
            path = os.path.join(THEMES, name[len("themes/"):])
        else:
            return self.reply(404)
        try:
            with open(path, "rb") as f:
                self.reply(200, f.read(), PAGES.get(name, "application/json"))
        except FileNotFoundError:
            self.reply(404)

    def do_PUT(self):
        name = unquote(self.path).lstrip("/")
        # The content type check stops other websites from writing here
        if not self.local() or self.headers.get("Content-Type") != "application/json":
            return self.reply(403)
        if name == "api/preferences":
            name = PREFS
        elif not DB_NAME.match(name) or name == PREFS:
            return self.reply(400)
        path = os.path.join(FOLDER, name)
        if self.headers.get("If-None-Match") == "*" and os.path.exists(path):
            return self.reply(409)  # never overwrite when creating
        body = self.rfile.read(int(self.headers.get("Content-Length", 0)))
        try:
            json.loads(body)
        except ValueError:
            return self.reply(400)
        # Write a temporary file first so a crash cannot leave half a database
        with open(path + ".tmp", "wb") as f:
            f.write(body)
        os.replace(path + ".tmp", path)
        self.reply(204)


if __name__ == "__main__":
    server = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    url = "http://localhost" if PORT == 80 else f"http://localhost:{PORT}"
    print(f"Money Tracker is running at {url}\nKeep this window open. Press Ctrl+C to stop.")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
