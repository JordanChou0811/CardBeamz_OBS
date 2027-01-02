# Local overlay server for the CardBeamz break screen.
# OBS loads http://127.0.0.1:8765/overlay.html
# The control desk is http://127.0.0.1:8765/control.html

import json
import urllib.parse
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent
STATE = ROOT / "data" / "state.json"
PHOTO_CONFIG = ROOT / "data" / "photos.json"
DEFAULT_FOLDER = ROOT / "photos"
HOST = "127.0.0.1"
PORT = 8765
PHOTO_LIMIT = 800

IMAGE_TYPES = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
    ".gif": "image/gif",
    ".bmp": "image/bmp",
}


class PhotoError(Exception):
    pass


def read_photo_folder():
    raw = ""
    if PHOTO_CONFIG.exists():
        try:
            loaded = json.loads(PHOTO_CONFIG.read_text(encoding="utf-8"))
            if isinstance(loaded, dict):
                raw = str(loaded.get("folder") or "").strip().strip('"')
        except (OSError, json.JSONDecodeError):
            raw = ""
    if not raw:
        return DEFAULT_FOLDER
    path = Path(raw).expanduser()
    if not path.is_absolute():
        path = ROOT / path
    return path


def write_photo_folder(path):
    PHOTO_CONFIG.parent.mkdir(exist_ok=True)
    tmp = PHOTO_CONFIG.with_suffix(".json.tmp")
    tmp.write_text(json.dumps({"folder": str(path)}, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(PHOTO_CONFIG)


def open_photo_folder():
    folder = read_photo_folder()
    try:
        resolved = folder.resolve()
    except OSError as exc:
        raise PhotoError("這個資料夾讀不到。") from exc
    default = DEFAULT_FOLDER.resolve()
    if resolved == default:
        resolved.mkdir(parents=True, exist_ok=True)
    if not resolved.exists() or not resolved.is_dir():
        raise PhotoError("找不到這個資料夾。")
    return resolved


def safe_image(folder, name):
    if not name or "/" in name or "\\" in name or name in (".", ".."):
        return None
    file = (folder / name).resolve()
    try:
        file.relative_to(folder)
    except ValueError:
        return None
    if not file.is_file() or file.suffix.lower() not in IMAGE_TYPES:
        return None
    return file


def photos_payload():
    try:
        folder = open_photo_folder()
    except PhotoError as exc:
        return {
            "ok": False,
            "missing": True,
            "folder": str(read_photo_folder()),
            "count": 0,
            "images": [],
            "message": str(exc),
        }
    files = []
    try:
        entries = list(folder.iterdir())
    except OSError:
        return {
            "ok": False,
            "missing": True,
            "folder": str(folder),
            "count": 0,
            "images": [],
            "message": "這個資料夾讀不到。",
        }
    for file in entries:
        if not file.is_file() or file.suffix.lower() not in IMAGE_TYPES:
            continue
        try:
            mtime = file.stat().st_mtime_ns
        except OSError:
            continue
        files.append((file.name, mtime))
    files.sort(key=lambda item: item[0].casefold())
    truncated = len(files) > PHOTO_LIMIT
    files = files[:PHOTO_LIMIT]
    images = [
        "/api/photo?name=" + urllib.parse.quote(name) + "&v=" + str(mtime)
        for name, mtime in files
    ]
    if not images:
        message = "這個資料夾裡還沒有照片。放入 jpg 或 png 後，就會顯示在直播畫面左側。"
    else:
        message = f"已載入 {len(images)} 張照片"
        if truncated:
            message += f"，先顯示前 {PHOTO_LIMIT} 張"
        message += "。"
    return {
        "ok": True,
        "missing": False,
        "folder": str(folder),
        "count": len(images),
        "images": images,
        "message": message,
    }


def save_photo_folder(incoming):
    if not isinstance(incoming, dict):
        raise PhotoError("資料夾路徑格式不正確。")
    raw = str(incoming.get("folder") or "").strip().strip('"')
    if len(raw) > 1000:
        raise PhotoError("路徑太長了。")
    if not raw:
        path = DEFAULT_FOLDER
    else:
        path = Path(raw).expanduser()
        if not path.is_absolute():
            path = ROOT / path
    try:
        resolved = path.resolve()
    except OSError as exc:
        raise PhotoError("這個資料夾讀不到。") from exc
    if resolved == DEFAULT_FOLDER.resolve():
        resolved.mkdir(parents=True, exist_ok=True)
    if not resolved.exists() or not resolved.is_dir():
        raise PhotoError("找不到這個資料夾。")
    write_photo_folder(resolved)
    return photos_payload()


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def end_headers(self):
        if not getattr(self, "cache_ok", False):
            self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def send_json(self, code, payload):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def read_json(self):
        length = int(self.headers.get("Content-Length", "0") or 0)
        if length > 20000:
            return None
        raw = self.rfile.read(length)
        try:
            return json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            return None

    def serve_photo(self):
        try:
            folder = open_photo_folder()
        except PhotoError:
            self.send_error(404)
            return
        query = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
        name = (query.get("name") or [""])[0]
        file = safe_image(folder, name)
        if file is None:
            self.send_error(404)
            return
        try:
            data = file.read_bytes()
        except OSError:
            self.send_error(404)
            return
        self.cache_ok = True
        self.send_response(200)
        self.send_header("Content-Type", IMAGE_TYPES[file.suffix.lower()])
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "public, max-age=86400")
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        path = self.path.split("?", 1)[0]
        if path == "/":
            self.send_response(302)
            self.send_header("Location", "/control.html")
            self.end_headers()
            return
        if path == "/api/state":
            body = STATE.read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if path == "/api/photos":
            self.send_json(200, photos_payload())
            return
        if path == "/api/photo":
            self.serve_photo()
            return
        return super().do_GET()

    def do_POST(self):
        path = self.path.split("?", 1)[0]
        data = self.read_json()
        if data is None:
            self.send_error(400, "invalid json")
            return
        if path == "/api/photos":
            try:
                payload = save_photo_folder(data)
            except PhotoError as exc:
                self.send_json(400, {"ok": False, "missing": True, "message": str(exc)})
                return
            self.send_json(200, payload)
            return
        if path != "/api/state":
            self.send_error(404)
            return
        if not isinstance(data, dict):
            self.send_error(400, "expected object")
            return
        STATE.parent.mkdir(exist_ok=True)
        tmp = STATE.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
        tmp.replace(STATE)
        self.send_response(204)
        self.end_headers()

    def log_message(self, fmt, *args):
        line = str(args[0]) if args else ""
        if line.startswith(("GET /api/state", "GET /api/photos", "GET /api/photo")):
            return
        super().log_message(fmt, *args)


if __name__ == "__main__":
    try:
        server = ThreadingHTTPServer((HOST, PORT), Handler)
    except OSError as exc:
        raise SystemExit(
            f"連接埠 {PORT} 已被占用。關掉另一個 CardBeamz 視窗後再開一次。\n{exc}"
        )
    print(f"團拆畫面  http://{HOST}:{PORT}/overlay.html")
    print(f"控制台    http://{HOST}:{PORT}/control.html")
    print(f"照片資料夾  {DEFAULT_FOLDER}")
    print("這個視窗要保持開著，關掉就沒有畫面。")
    server.serve_forever()
