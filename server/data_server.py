# -*- coding: utf-8 -*-
"""학습 데이터 서버 (Python 버전)

앱과 분리된 '데이터 전용' 서버입니다. 나중에 서버용 PC에는 이 server 폴더만 옮기면 됩니다.

API
  GET /api/v1/health                          서버 상태
  GET /api/v1/catalog                         과목 목록 (분야·선수 과목 포함)
  GET /api/v1/courses/<과목id>                 과목 목차
  GET /api/v1/courses/<과목id>/units/<유닛id>   유닛(장) 문제
  GET /api/v1/courses/<과목id>/refs            과목의 참고 문헌 목록 (DB 모드)
  GET /api/v1/search?q=검색어                  레슨·개념 검색 (DB 모드)
  GET /api/v1/voices                          음성 배역 목록
  GET /api/v1/audio/manifest                  준비된 음성 파일 목록 (data/audio 폴더를 그때그때 확인)
  GET /api/v1/audio/<배역>/<파일>              음성 파일 (mp3 · wav · ogg · m4a)

데이터 원본
  data/study.db 가 있으면 DB에서 바로 읽어 줌 (정식 모드). 없으면 data/*.json 파일을 읽음.
  DB는 tools/build_db.py 로 원고(content/)에서 만듦. 서버를 켠 채로 DB를 다시 만들어도 자동으로 새 DB를 읽음.

실행
  python data_server.py                 (이 PC에서만 접속: 127.0.0.1:8100)
  python data_server.py --lan           (같은 네트워크의 다른 기기도 접속 허용)
  python data_server.py --port 9000
"""
import json
import os
import re
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import unquote, parse_qs, urlsplit

ROOT = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(ROOT, "data")
APP_TYPES = {".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
             ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon"}
DB_PATH = os.path.join(DATA, "study.db")
sys.path.insert(0, os.path.join(ROOT, "tools"))
API = "/api/v1"
ID = r"[a-z0-9-]+"

AUDIO = os.path.join(DATA, "audio")
AUDIO_TYPES = {".mp3": "audio/mpeg", ".wav": "audio/wav", ".ogg": "audio/ogg", ".m4a": "audio/mp4"}
AUDIO_FILE = re.compile(rf"^{API}/audio/([a-z0-9_]+)/([0-9a-f]{{16}}\.(?:mp3|wav|ogg|m4a))$")


def audio_manifest():
    """data/audio/<배역>/<clip>.<확장자> 를 훑어 {clip: '배역/파일'} 목록을 만든다."""
    clips = {}
    if os.path.isdir(AUDIO):
        for voice in sorted(os.listdir(AUDIO)):
            vdir = os.path.join(AUDIO, voice)
            if not os.path.isdir(vdir):
                continue
            for name in sorted(os.listdir(vdir)):
                stem, ext = os.path.splitext(name)
                if ext.lower() in AUDIO_TYPES and re.fullmatch(r"[0-9a-f]{16}", stem):
                    clips[stem] = f"{voice}/{name}"
    return {"count": len(clips), "clips": clips}


# ── DB 모드 ──────────────────────────────────────────
class DB:
    """study.db 를 읽음. 파일이 바뀌면(다시 빌드하면) 자동으로 다시 열고, 만든 JSON은 버전별로 기억해 둠."""
    lock = threading.Lock()
    reader, mtime, cache = None, None, {}

    @classmethod
    def get(cls):
        if not os.path.isfile(DB_PATH):
            return None
        m = os.path.getmtime(DB_PATH)
        with cls.lock:
            if cls.reader is None or m != cls.mtime:
                import studydb
                cls.reader, cls.mtime, cls.cache = studydb.open_reader(DB_PATH), m, {}
            return cls

    @classmethod
    def call(cls, key, fn):
        with cls.lock:
            if key not in cls.cache:
                cls.cache[key] = fn(cls.reader)
            return cls.cache[key]


def db_search(r, q, limit=30):
    """레슨 제목·학습 목표·개념 카드 제목/본문에서 찾기 (간단한 부분 일치)"""
    q = q.strip()
    if len(q) < 1:
        return {"query": q, "results": []}
    like = f"%{q}%"
    rows = r.con.execute(
        """SELECT l.course_id, l.unit_id, l.id, l.title, l.level, l.objectives, c.title AS course
           FROM lessons l JOIN courses c ON c.id = l.course_id
           WHERE l.title LIKE ? OR l.objectives LIKE ? ORDER BY c.ord, l.unit_id, l.ord LIMIT ?""", (like, like, limit)).fetchall()
    out = [{"type": "lesson", "courseId": x["course_id"], "unitId": x["unit_id"], "lessonId": x["id"],
            "title": x["title"], "course": x["course"], "level": x["level"]} for x in rows]
    rows = r.con.execute(
        """SELECT i.course_id, i.lesson_id, i.body, l.unit_id, l.title AS lesson, c.title AS course
           FROM items i JOIN lessons l ON l.course_id = i.course_id AND l.id = i.lesson_id
           JOIN courses c ON c.id = i.course_id
           WHERE i.type = 'concept' AND i.body LIKE ? ORDER BY c.ord, l.unit_id, l.ord, i.ord LIMIT ?""", (like, limit)).fetchall()
    for x in rows:
        b = json.loads(x["body"])
        out.append({"type": "concept", "courseId": x["course_id"], "unitId": x["unit_id"], "lessonId": x["lesson_id"],
                    "title": b.get("title", ""), "lesson": x["lesson"], "course": x["course"]})
    return {"query": q, "results": out[:limit]}


def db_route(path, query):
    """DB 모드 응답 (객체) — 해당 없으면 None"""
    db = DB.get()
    if not db:
        return None
    if path == f"{API}/catalog":
        return db.call("catalog", lambda r: r.catalog())
    if path == f"{API}/voices":
        return db.call("voices", lambda r: r.voices())
    if path == f"{API}/search":
        q = (parse_qs(query).get("q") or [""])[0][:60]
        with DB.lock:
            return db_search(DB.reader, q)
    m = re.match(rf"^{API}/courses/({ID})$", path)
    if m:
        return db.call(("course", m[1]), lambda r: r.course(m[1])) or {"error": "not_found"}
    m = re.match(rf"^{API}/courses/({ID})/refs$", path)
    if m:
        def refs(r):
            rows = r.con.execute("SELECT * FROM refs WHERE course_id=? ORDER BY year, key", (m[1],)).fetchall()
            import studydb
            return {"courseId": m[1], "refs": [{"key": x["key"], "text": studydb.format_ref(dict(x)), "url": x["url"] or None} for x in rows]}
        return db.call(("refs", m[1]), refs)
    m = re.match(rf"^{API}/courses/({ID})/units/({ID})$", path)
    if m:
        return db.call(("unit", m[1], m[2]), lambda r: r.unit(m[1], m[2])) or {"error": "not_found"}
    return None


ROUTES = [
    (re.compile(rf"^{API}/voices$"), lambda m: os.path.join(DATA, "voices.json")),
    (re.compile(rf"^{API}/catalog$"), lambda m: os.path.join(DATA, "catalog.json")),
    (re.compile(rf"^{API}/courses/({ID})$"), lambda m: os.path.join(DATA, "courses", m[1], "course.json")),
    (re.compile(rf"^{API}/courses/({ID})/units/({ID})$"), lambda m: os.path.join(DATA, "courses", m[1], "units", m[2] + ".json")),
]


class Handler(BaseHTTPRequestHandler):
    server_version = "StudyDataServer/0.3.0"

    def _send(self, status, body, ctype="application/json; charset=utf-8"):
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Access-Control-Allow-Origin", "*")      # 앱이 다른 주소(포트)에서 불러올 수 있게
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def _json(self, status, obj):
        self._send(status, json.dumps(obj, ensure_ascii=False).encode("utf-8"))

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()

    def do_GET(self):
        parts = urlsplit(self.path)
        path, query = parts.path.rstrip("/"), parts.query
        if path == "/app" or path.startswith("/app/"):    # 앱 미리보기 (http://localhost:8100/app/)
            app_dir = os.path.realpath(os.path.join(ROOT, "..", "app"))
            file = os.path.realpath(os.path.join(app_dir, unquote(path[4:].lstrip("/")) or "index.html"))
            ext = os.path.splitext(file)[1].lower()
            if file.startswith(app_dir + os.sep) and os.path.isfile(file) and ext in APP_TYPES:
                with open(file, "rb") as f:
                    return self._send(200, f.read(), APP_TYPES[ext])
            return self._json(404, {"error": "not_found", "path": path})
        if path == f"{API}/health":
            db = DB.get()
            return self._json(200, {"ok": True, "server": self.server_version, "source": "study.db" if db else "json",
                                    **({"builtAt": db.reader.built_at()} if db else {})})
        if path == f"{API}/audio/manifest":
            return self._json(200, audio_manifest())
        m = AUDIO_FILE.match(path)
        if m:
            file = os.path.join(AUDIO, m[1], m[2])
            if os.path.isfile(file):
                with open(file, "rb") as f:
                    return self._send(200, f.read(), AUDIO_TYPES[os.path.splitext(file)[1].lower()])
            return self._json(404, {"error": "not_found", "path": path})
        try:
            obj = db_route(path, query)
        except Exception as e:   # DB가 깨졌거나 빌드 중이면 JSON 파일로 대신
            sys.stderr.write(f"  [DB 오류 → JSON 파일 사용] {e}\n")
            obj = None
        if obj is not None:
            return self._json(404 if obj.get("error") == "not_found" else 200, obj)
        for pattern, resolve in ROUTES:
            m = pattern.match(path)
            if m:
                file = resolve(m)
                if os.path.isfile(file):
                    with open(file, "rb") as f:
                        return self._send(200, f.read())
                break
        self._json(404, {"error": "not_found", "path": path})

    do_HEAD = do_GET

    def log_message(self, fmt, *args):
        sys.stderr.write("  %s %s\n" % (self.command, self.path))


def main():
    args = sys.argv[1:]
    host = "0.0.0.0" if "--lan" in args else "127.0.0.1"
    port = int(args[args.index("--port") + 1]) if "--port" in args else 8100
    try:
        httpd = ThreadingHTTPServer((host, port), Handler)
    except OSError:
        print(f"[!] {port}번 포트를 쓸 수 없어요. 이미 데이터 서버가 켜져 있는지 확인하세요.")
        sys.exit(1)
    print("=" * 52)
    print("  학습 데이터 서버 실행 중 (Python)")
    print(f"  데이터 원본: {'study.db (정식 DB)' if os.path.isfile(DB_PATH) else 'JSON 파일'}")
    print(f"  API 주소: http://localhost:{port}{API}/catalog")
    print(f"  접속 범위: {'같은 네트워크 전체' if host == '0.0.0.0' else '이 PC만'}")
    print("  끝내려면 이 창을 닫으세요.")
    print("=" * 52)
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
