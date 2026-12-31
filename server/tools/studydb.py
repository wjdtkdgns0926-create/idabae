# -*- coding: utf-8 -*-
"""학습 데이터베이스 (SQLite) — 원고(YAML) 읽기 · 검증 · DB 저장 · 앱용 JSON 조립

흐름
  server/content/<과목>/course.yaml + units/uXX.yaml   ← 사람이 쓰고 고치는 원고 (정식 과목)
  server/legacy_samples/                               ← 샘플 단계 과목 (그대로 옮겨 옴)
        │  build_db.py
        ▼
  server/data/study.db   ← 데이터 서버가 읽는 단 하나의 원본
        │  (같은 모양의 JSON으로도 내보냄 → PowerShell 서버·비상용)
        ▼
  server/data/catalog.json, courses/<과목>/course.json, units/uXX.json

앱이 받는 JSON 모양은 v0.2와 같고, 다음 필드가 더해집니다.
  lesson.level      'basic' | 'grad'        (grad = 대학원 수준 심화)
  lesson.objectives [문장, ...]             학습 목표
  lesson.refs       [{key, text, url}, ...] 근거 문헌
  lesson.exam       [출제기준 항목, ...]
  mcq.whyWrong      {"보기 번호": "그 보기를 골랐을 때 설명"}
  output            실행 결과 맞히기 (mcq와 같은 필드 + code 필수)
  code              직접 쓰고 실행하기 (브라우저 안 파이썬)
                    mode: write | fix | run · q · starter · solution · stdin · hints · explain
                    tests: [{label, assert}] 또는 [{label, stdin, stdout}] (hidden: true면 숨은 테스트)
                    project: {key, title, step, append} — 앞 단계에서 통과한 내 코드에 이어 씀
  course.planned    [{number, title, goal}]  아직 제작 중인 유닛 (경로에 회색으로 표시)
"""
import hashlib, json, os, re, sqlite3

SCHEMA = 2           # 앱이 읽는 JSON 형식 버전
DB_SCHEMA = 1        # DB 테이블 버전

# ── 음성 배역 (v0.2.3과 같음) ──────────────────────────────
VOICES = {
    "narrator": {"label": "내레이터", "gender": "여", "age": "30대", "desc": "차분하고 또렷한 해설. 이야기의 장면 설명", "browser": {"pitch": 0.95, "rate": 1.0}},
    "host_f":   {"label": "여성 진행자", "gender": "여", "age": "20~30대", "desc": "밝고 경쾌한 라디오 진행자", "browser": {"pitch": 1.15, "rate": 1.08}},
    "host_m":   {"label": "남성 진행자", "gender": "남", "age": "30대", "desc": "부드럽고 안정적인 진행자·강사", "browser": {"pitch": 1.0, "rate": 1.02}},
    "expert_m": {"label": "중년 남성 전문가", "gender": "남", "age": "40~50대", "desc": "신뢰감 있는 연구원·기자·선배", "browser": {"pitch": 0.8, "rate": 0.98}},
    "expert_f": {"label": "여성 전문가", "gender": "여", "age": "30~40대", "desc": "똑 부러지는 선배·강사", "browser": {"pitch": 1.05, "rate": 1.05}},
    "young_m":  {"label": "20대 남성", "gender": "남", "age": "20대", "desc": "활기찬 신입·학생·청취자", "browser": {"pitch": 1.12, "rate": 1.1}},
    "young_f":  {"label": "20대 여성", "gender": "여", "age": "20대", "desc": "밝은 신입·학생", "browser": {"pitch": 1.28, "rate": 1.1}},
    "child":    {"label": "어린이", "gender": "여", "age": "10대 초반", "desc": "귀여운 초등·중학생", "browser": {"pitch": 1.5, "rate": 1.08}},
}
NARR = "narrator"
KINDS = {"lesson", "quiz", "lecture", "story", "radio"}
LEVELS = {"basic", "grad"}
PALETTE = ["#58CC02", "#1CB0F6", "#CE82FF", "#FF9600", "#FF4B4B", "#00CD9C", "#2B70C9",
           "#FFC800", "#A570FF", "#FF86D0", "#3FB500", "#14D4F4", "#E5A259", "#8E8E8E"]


def plain(text):
    t = re.sub(r"\*\*|`", "", str(text)).replace("\n", " ")
    return re.sub(r"\s+", " ", t).strip()


def clip_id(voice, text):
    return hashlib.sha1(f"{voice}|{plain(text)}".encode("utf-8")).hexdigest()[:16]


def short_hash(obj, n=10):
    return hashlib.sha1(json.dumps(obj, ensure_ascii=False, sort_keys=True).encode("utf-8")).hexdigest()[:n]


class ContentError(Exception):
    pass


# =========================================================
# 1) 원고(YAML) → 앱 형식 dict  (검증 포함)
# =========================================================
class Checker:
    def __init__(self):
        self.errors = []

    def need(self, cond, where, msg):
        if not cond:
            self.errors.append(f"{where}: {msg}")
        return cond


def _code(v):
    """코드·화면 출력: 줄바꿈을 그대로 둠"""
    return v.strip("\n") if isinstance(v, str) else v


_LIST = re.compile(r"^(- |\* |\d+\. |\||#)")
_SENT_END = re.compile(r"[.:?!)」』]$")


def _text(v):
    """설명 글: 원고에서 보기 좋게 끊어 쓴 줄을 한 문단으로 이어 붙임.
    빈 줄(문단 구분), '- ' 목록, '1. ' 번호 목록, '**'로 시작하는 줄은 새 줄로 유지"""
    if not isinstance(v, str):
        return v
    out = []
    for line in v.strip("\n").split("\n"):
        t = line.strip()
        prev = out[-1] if out else ""
        if not t:
            out.append("")
        elif not out or prev == "":
            out.append(t)
        elif _LIST.match(t):                                   # 새 목록 항목
            out.append(t)
        elif _LIST.match(prev):                                # 목록 다음 줄: 들여쓰면 이어 쓰기, 아니면 새 줄
            if line[:1] in (" ", "\t"):
                out[-1] += " " + t
            else:
                out.append(t)
        elif t.startswith("**") and _SENT_END.search(prev):    # 문장이 끝난 뒤 굵은 글씨로 시작하는 줄
            out.append(t)
        else:
            out[-1] += " " + t
    while out and out[-1] == "":
        out.pop()
    return re.sub(r"\n{3,}", "\n\n", "\n".join(out))


def convert_item(raw, where, ck):
    """원고의 문제 한 개 → 앱 형식. 원고는 {종류: {필드}} 모양"""
    if not ck.need(isinstance(raw, dict) and len(raw) == 1, where, "문제는 '- 종류: {...}' 모양이어야 해요"):
        return None
    kind, f = next(iter(raw.items()))
    f = f or {}
    q = _text(f.get("q", f.get("prompt", "")))
    explain = _text(f.get("explain", ""))
    if kind in ("concept", "card", "column", "trivia"):
        ck.need(f.get("title") and f.get("body"), where, "개념 카드에는 title·body가 필요해요")
        d = {"type": "concept", "title": f.get("title", ""), "body": _text(f.get("body", ""))}
        variant = {"column": "column", "trivia": "trivia"}.get(kind, f.get("variant"))
        if variant:
            d["variant"] = variant
        if f.get("code"):
            d["code"] = _code(f["code"])
        return d
    if kind in ("mcq", "output"):      # output = 실행 결과 맞히기 (코드 필수)
        ch = f.get("choices") or []
        ck.need(q, where, "객관식에 질문(q)이 없어요")
        if kind == "output":
            ck.need(f.get("code"), where, "실행 결과 맞히기에는 code가 필요해요")
        ck.need(len(ch) >= 2, where, "보기가 2개 이상이어야 해요")
        ck.need(all(not isinstance(x, (dict, list)) for x in ch), where,
                "보기 중에 ': '가 들어 있어 표로 읽힌 것이 있어요. 그 보기를 따옴표로 감싸 주세요")
        ck.need(len(set(map(str, ch))) == len(ch), where, "같은 보기가 두 번 있어요")
        # "1,840개"가 "1"과 "840개"로 갈라진 경우를 잡아요. IP 주소(192.168…)나 범위("224 ~ 239")는 제외해요.
        split = [i for i in range(1, len(ch)) if re.match(r"^\d{3}[^\d.\s,]", str(ch[i])) and re.search(r"\d$", str(ch[i - 1]))]
        ck.need(not split, where, "숫자의 쉼표(1,840) 때문에 보기가 둘로 나뉜 것 같아요. 보기를 따옴표로 감싸 주세요")
        a = f.get("answer")
        ck.need(isinstance(a, int) and 0 <= a < len(ch), where, f"answer({a})가 보기 범위를 벗어나요")
        ck.need(explain, where, "객관식에 해설(explain)이 없어요")
        d = {"type": kind, "prompt": q, "choices": [str(c) for c in ch], "answer": a, "explain": explain}
        ww = f.get("why_wrong") or {}
        if ww:
            fixed = {}
            for k, v in ww.items():
                ok = ck.need(isinstance(k, int) and 0 <= k < len(ch) and k != a, where, f"why_wrong의 {k}번은 틀린 보기 번호여야 해요")
                if ok:
                    fixed[str(k)] = _text(v)
            d["whyWrong"] = fixed
        if f.get("code"):
            d["code"] = _code(f["code"])
        return d
    if kind == "ox":
        ck.need(q and isinstance(f.get("answer"), bool), where, "O/X에는 q와 answer(true/false)가 필요해요")
        ck.need(explain, where, "O/X에 해설(explain)이 없어요")
        return {"type": "ox", "prompt": q, "answer": bool(f.get("answer")), "explain": explain}
    if kind == "order":
        lines = [str(x) for x in (f.get("lines") or [])]
        ck.need(q and len(lines) >= 2, where, "순서 맞추기에는 q와 줄 2개 이상이 필요해요")
        ck.need(explain, where, "순서 맞추기에 해설이 없어요")
        return {"type": "order", "prompt": q, "lines": lines, "mono": bool(f.get("mono", False)), "explain": explain}
    if kind == "spot":
        lines = [str(x) for x in (f.get("lines") or [])]
        ans = sorted(f.get("answer") or [])
        ck.need(lines and ans and all(isinstance(x, int) and 0 <= x < len(lines) for x in ans), where, "줄 찾기 answer가 줄 범위를 벗어나요")
        return {"type": "spot", "prompt": q, "variant": f.get("variant", "code"), "lines": lines, "answer": ans, "explain": explain}
    if kind == "fill":
        ck.need(q and f.get("code") and f.get("tiles") and f.get("answer"), where, "빈칸 채우기에는 q·code·tiles·answer가 필요해요")
        return {"type": "fill", "prompt": q, "code": _code(f.get("code", "")), "tiles": f.get("tiles", []), "answer": f.get("answer", []), "explain": explain}
    if kind == "terminal":
        ch = f.get("choices") or []
        a = f.get("answer")
        ck.need(isinstance(a, int) and 0 <= a < len(ch), where, "터미널 answer가 보기 범위를 벗어나요")
        d = {"type": "terminal", "prompt": q, "screen": f.get("screen", []), "choices": ch, "answer": a,
             "result": _code(f.get("result", "")), "explain": explain}
        if f.get("shell"):
            d["shell"] = f["shell"]
        return d
    if kind == "code":
        mode = f.get("mode", "write")
        ck.need(mode in ("write", "fix", "run"), where, "code의 mode는 write · fix · run 중 하나")
        ck.need(q, where, "코드 문제에 질문(q)이 없어요")
        tests = f.get("tests") or []
        if mode != "run":
            ck.need(tests, where, "write · fix 문제에는 tests가 필요해요")
            ck.need(f.get("solution"), where, "write · fix 문제에는 solution(정답 코드)이 필요해요")
        for t in tests:
            ck.need(isinstance(t, dict) and t.get("label") and ("assert" in t or "stdout" in t),
                    where, "테스트는 {label, assert} 또는 {label, stdin, stdout} 모양이어야 해요")
        d = {"type": "code", "mode": mode, "prompt": q, "starter": _code(f.get("starter", "")) + ("\n" if f.get("starter") else ""),
             "tests": [{k: (str(v) if k in ("stdin", "stdout", "assert", "show") else v) for k, v in t.items()} for t in tests],
             "explain": explain}
        for k in ("solution", "stdin"):
            if f.get(k) is not None:
                d[k] = _code(str(f[k]))
        if f.get("hints"):
            d["hints"] = [_text(h) for h in f["hints"]]
        pj = f.get("project")
        if pj:
            ck.need(pj.get("key") and isinstance(pj.get("step"), int), where, "project에는 key와 step(정수)이 필요해요")
            d["project"] = {"key": pj["key"], "title": pj.get("title", ""), "step": pj["step"],
                            "append": _code(pj.get("append", ""))}
        return d
    ck.need(False, where, f"모르는 문제 종류 '{kind}'")
    return None


def _item_id(lesson_id, d, given=None):
    """문제 id: 원고에 id가 있으면 그것, 없으면 내용으로 만든 고정 해시 (순서를 바꿔도 오답 노트가 안 깨짐)"""
    if given:
        return f"{lesson_id}-{given}"
    key = {k: d.get(k) for k in ("type", "title", "prompt", "body") if d.get(k)}
    if d.get("type") == "output":          # 「실행 결과는?」처럼 질문이 같아도 코드가 다르면 다른 문제
        key["code"] = d.get("code")
    return f"{lesson_id}-{short_hash(key, 8)}"


def convert_lines(raw_lines, cast, where, ck, allow_me=True):
    """대사 원고: '- 인물id: 대사' / '- narr: 해설' / '- me: {prompt, choices, answer, right, wrong}'"""
    out = []
    for i, ln in enumerate(raw_lines or []):
        w = f"{where} 대사 {i + 1}"
        if not ck.need(isinstance(ln, dict) and len(ln) == 1, w, "'- 인물: 대사' 모양이어야 해요"):
            continue
        who, val = next(iter(ln.items()))
        if who == "me" and allow_me:
            ch = val.get("choices") or []
            a = val.get("answer")
            ck.need(isinstance(a, int) and 0 <= a < len(ch), w, "내 대답의 answer가 보기 범위를 벗어나요")
            out.append({"who": "me", "prompt": _text(val.get("prompt", "")), "choices": ch, "answer": a,
                        "right": _text(val.get("right", "")), "wrong": _text(val.get("wrong", ""))})
            continue
        ck.need(who == "narr" or who in cast, w, f"등장인물 '{who}'가 cast/hosts에 없어요")
        out.append({"who": who, "text": _text(str(val))})
    return out


def load_course_yaml(cdir):
    import yaml  # 원고를 다룰 때만 필요 (pip install pyyaml)
    ck = Checker()
    with open(os.path.join(cdir, "course.yaml"), encoding="utf-8") as fp:
        c = yaml.safe_load(fp)
    cid = c["id"]
    refs = c.get("references") or {}
    course = {
        "id": cid, "title": c["title"], "icon": c.get("icon", "📘"), "category": c["category"],
        "level": c.get("level", "기초"), "description": _text(c.get("description", "")),
        "prerequisites": c.get("prerequisites", []), "color": c.get("color"), "formal": True,
        "levelRange": c.get("level_range"), "planned": c.get("planned", []),
        "units": [], "references": {},
    }
    for key, r in refs.items():
        ck.need(r.get("authors") and r.get("title") and r.get("year"), f"참고문헌 {key}", "authors·title·year가 필요해요")
        course["references"][key] = r

    udir = os.path.join(cdir, "units")
    files = sorted(f for f in os.listdir(udir) if f.endswith((".yaml", ".yml")))
    seen_lessons = set()
    for fn in files:
        with open(os.path.join(udir, fn), encoding="utf-8") as fp:
            u = yaml.safe_load(fp)
        n = int(u["unit"])
        uid = f"u{n:02d}"
        uw = f"{cid}/{fn}"
        unit = {"id": uid, "number": n, "title": u["title"], "goal": _text(u.get("goal", "")),
                "summary": _text(u.get("summary", "")), "bonus": bool(u.get("bonus", False)),
                "color": u.get("color") or PALETTE[(n - 1) % len(PALETTE)], "exam": u.get("exam", []),
                "lessons": []}
        ck.need(unit["goal"], uw, "유닛 목표(goal)가 없어요")
        for li, L in enumerate(u.get("lessons") or [], start=1):
            local = L.get("id") or f"l{li}"
            lid = f"{uid}-{local}"
            lw = f"{uw} › {local} '{L.get('title', '')}'"
            ck.need(lid not in seen_lessons, lw, "레슨 id가 겹쳐요")
            seen_lessons.add(lid)
            kind = L.get("kind", "lesson")
            level = L.get("level", "basic")
            ck.need(kind in KINDS, lw, f"kind는 {sorted(KINDS)} 중 하나")
            ck.need(level in LEVELS, lw, "level은 basic 또는 grad")
            les = {"id": lid, "title": L["title"], "kind": kind, "level": level,
                   "objectives": L.get("objectives", []), "exam": L.get("exam", [])}
            if kind == "lesson":
                ck.need(les["objectives"], lw, "학습 목표(objectives)가 없어요")
            for rk in L.get("refs", []):
                ck.need(rk in refs, lw, f"참고문헌 '{rk}'가 course.yaml에 없어요")
            les["refKeys"] = list(L.get("refs", []))
            # 문제
            items = []
            for ii, raw in enumerate(L.get("items") or L.get("checks") or [], start=1):
                d = convert_item(raw, f"{lw} 문제 {ii}", ck)
                if d:
                    given = raw[next(iter(raw))].get("id") if isinstance(raw[next(iter(raw))], dict) else None
                    d["id"] = _item_id(lid, d, given)
                    items.append(d)
            ids = [x["id"] for x in items]
            ck.need(len(ids) == len(set(ids)), lw, "같은 내용의 문제가 두 번 있어요 (id 충돌)")
            les["exercises"] = items
            if kind == "lesson":
                ck.need(len(items) >= 4, lw, "레슨에는 카드·문제가 4개 이상 필요해요")
                ck.need(any(x["type"] != "concept" for x in items), lw, "확인 문제가 하나도 없어요")
            if kind == "quiz":
                if L.get("mix"):
                    les["mixFromUnit"] = int(L["mix"])
                les["source"] = ["단원 종합"]
                ck.need(items or les.get("mixFromUnit"), lw, "단원 평가에 문제가 없어요")
            if kind == "lecture":
                les["voice"] = L.get("voice", NARR)
                if L.get("teacher"):
                    les["teacher"] = L["teacher"]
                les["slides"] = [{"icon": s.get("icon", "📌"), "title": s["title"], "body": _text(s["body"]),
                                  **({"code": _code(s["code"])} if s.get("code") else {})} for s in L.get("slides", [])]
                ck.need(len(les["slides"]) >= 2, lw, "토막 강의에는 슬라이드가 2장 이상 필요해요")
            if kind == "story":
                les["cast"] = L.get("cast", {})
                les["lines"] = convert_lines(L.get("lines"), les["cast"], lw, ck)
            if kind == "radio":
                les["program"] = L.get("program", "")
                les["hosts"] = L.get("hosts", {})
                les["script"] = convert_lines(L.get("script"), les["hosts"], lw, ck, allow_me=False)
            for who, person in (les.get("cast") or les.get("hosts") or {}).items():
                ck.need(person.get("voice") in VOICES, lw, f"'{who}'의 voice는 {sorted(VOICES)} 중 하나")
            if kind in ("story", "radio", "lecture"):
                ck.need(items, lw, "쉬어 가는 레슨에도 확인 문제(checks)가 1개 이상 필요해요")
            unit["lessons"].append(les)
        course["units"].append(unit)
    # 원고가 생긴 유닛은 '제작 중' 목록에서 자동으로 빠짐
    made = {u["number"] for u in course["units"]}
    course["planned"] = [p for p in course["planned"] if int(p["number"]) not in made]
    if ck.errors:
        raise ContentError("\n".join(ck.errors))
    return course


def format_ref(r):
    """참고문헌 한 줄 (저자, 연도, 제목, 실린 곳)"""
    authors = r["authors"] if isinstance(r["authors"], str) else ", ".join(r["authors"])
    venue = f" {r['venue']}." if r.get("venue") else ""
    return f"{authors} ({r['year']}). {r['title']}.{venue}"


# =========================================================
# 2) 음성: 대사마다 배역·파일 이름 붙이기
# =========================================================
def assign_voices(courses):
    script = []
    seen = set()

    def add(voice, text, where):
        cid = clip_id(voice, text)
        if cid not in seen:
            seen.add(cid)
            script.append({"clip": cid, "voice": voice, "text": plain(text), "where": where})
        return cid

    for c in courses:
        for unit in c["units"]:
            for les in unit["lessons"]:
                where = f"{c['title']} · {les.get('title', '')}"
                k = les.get("kind")
                if k == "lecture":
                    v = les.get("voice", NARR)
                    for s in les["slides"]:
                        s["voice"] = v
                        s["clip"] = add(v, f"{s['title']}. {s['body']}", where)
                elif k == "story":
                    for ln in les["lines"]:
                        if ln["who"] == "me":
                            continue
                        v = NARR if ln["who"] == "narr" else les["cast"][ln["who"]]["voice"]
                        ln["voice"] = v
                        ln["clip"] = add(v, ln["text"], where)
                elif k == "radio":
                    for ln in les["script"]:
                        v = les["hosts"][ln["who"]]["voice"]
                        ln["voice"] = v
                        ln["clip"] = add(v, ln["text"], where)
    return script


# =========================================================
# 3) DB 저장
# =========================================================
DDL = """
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE categories (id TEXT PRIMARY KEY, ord INTEGER, title TEXT, icon TEXT, description TEXT);
CREATE TABLE courses (
  id TEXT PRIMARY KEY, category TEXT, ord INTEGER, title TEXT, icon TEXT, level TEXT, level_range TEXT,
  description TEXT, color TEXT, status TEXT, formal INTEGER, temp_note TEXT, version TEXT, extra TEXT);
CREATE TABLE course_prereq (course_id TEXT, prereq_id TEXT, ord INTEGER, PRIMARY KEY (course_id, prereq_id));
CREATE TABLE planned_units (course_id TEXT, number INTEGER, title TEXT, goal TEXT, part TEXT, PRIMARY KEY (course_id, number));
CREATE TABLE refs (course_id TEXT, key TEXT, authors TEXT, year TEXT, title TEXT, venue TEXT, url TEXT, note TEXT, PRIMARY KEY (course_id, key));
CREATE TABLE units (
  course_id TEXT, id TEXT, ord INTEGER, number INTEGER, title TEXT, goal TEXT, summary TEXT, color TEXT,
  bonus INTEGER, exam TEXT, version TEXT, PRIMARY KEY (course_id, id));
CREATE TABLE lessons (
  course_id TEXT, unit_id TEXT, id TEXT, ord INTEGER, title TEXT, kind TEXT, level TEXT,
  objectives TEXT, exam TEXT, ref_keys TEXT, extra TEXT, PRIMARY KEY (course_id, id));
CREATE TABLE items (course_id TEXT, lesson_id TEXT, ord INTEGER, id TEXT, type TEXT, body TEXT, PRIMARY KEY (course_id, id));
CREATE TABLE voices (role TEXT PRIMARY KEY, body TEXT);
CREATE TABLE voice_lines (clip TEXT PRIMARY KEY, voice TEXT, text TEXT, place TEXT);
CREATE INDEX idx_lessons_unit ON lessons(course_id, unit_id, ord);
CREATE INDEX idx_items_lesson ON items(course_id, lesson_id, ord);
"""
LESSON_EXTRA = ("mixFromUnit", "source", "voice", "teacher", "slides", "cast", "lines", "program", "hosts", "script")


def write_db(path, categories, courses, script, built_at):
    if os.path.exists(path):
        os.remove(path)
    con = sqlite3.connect(path)
    con.executescript(DDL)
    q = con.execute
    q("INSERT INTO meta VALUES ('db_schema', ?)", (str(DB_SCHEMA),))
    q("INSERT INTO meta VALUES ('built_at', ?)", (built_at,))
    for i, g in enumerate(categories):
        q("INSERT INTO categories VALUES (?,?,?,?,?)", (g["id"], i, g["title"], g["icon"], g.get("description", "")))
    for ci, c in enumerate(courses):
        extra = {k: c[k] for k in ("unitCountHint",) if k in c}
        q("INSERT INTO courses VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
          (c["id"], c["category"], ci, c["title"], c["icon"], c.get("level", ""), c.get("levelRange"),
           c.get("description", ""), c.get("color"), c.get("status", "available"), int(bool(c.get("formal"))),
           c.get("tempNote"), "", json.dumps(extra, ensure_ascii=False)))
        for pi, p in enumerate(c.get("prerequisites", [])):
            q("INSERT INTO course_prereq VALUES (?,?,?)", (c["id"], p, pi))
        for pu in c.get("planned", []):
            q("INSERT INTO planned_units VALUES (?,?,?,?,?)", (c["id"], pu["number"], pu["title"], pu.get("goal", ""), pu.get("part", "")))
        for key, r in (c.get("references") or {}).items():
            authors = r["authors"] if isinstance(r["authors"], str) else ", ".join(r["authors"])
            q("INSERT INTO refs VALUES (?,?,?,?,?,?,?,?)", (c["id"], key, authors, str(r["year"]), r["title"], r.get("venue", ""), r.get("url", ""), r.get("note", "")))
        for ui, u in enumerate(c.get("units", [])):
            q("INSERT INTO units VALUES (?,?,?,?,?,?,?,?,?,?,?)",
              (c["id"], u["id"], ui, u["number"], u["title"], u.get("goal", ""), u.get("summary", ""), u.get("color"),
               int(bool(u.get("bonus"))), json.dumps(u.get("exam", []), ensure_ascii=False), ""))
            for li, L in enumerate(u["lessons"]):
                extra = {k: L[k] for k in LESSON_EXTRA if k in L}
                q("INSERT INTO lessons VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                  (c["id"], u["id"], L["id"], li, L["title"], L.get("kind", "lesson"), L.get("level", "basic"),
                   json.dumps(L.get("objectives", []), ensure_ascii=False), json.dumps(L.get("exam", []), ensure_ascii=False),
                   json.dumps(L.get("refKeys", []), ensure_ascii=False), json.dumps(extra, ensure_ascii=False)))
                for ei, e in enumerate(L.get("exercises", [])):
                    body = {k: v for k, v in e.items() if k not in ("id", "type") and not k.startswith("_")}
                    q("INSERT INTO items VALUES (?,?,?,?,?,?)", (c["id"], L["id"], ei, e["id"], e["type"], json.dumps(body, ensure_ascii=False)))
    for role, v in VOICES.items():
        q("INSERT INTO voices VALUES (?,?)", (role, json.dumps(v, ensure_ascii=False)))
    for s in script:
        q("INSERT INTO voice_lines VALUES (?,?,?,?)", (s["clip"], s["voice"], s["text"], s["where"]))
    con.commit()
    # 버전 계산 (내용 해시) → 앱은 바뀐 것만 다시 받음
    reader = Reader(con)
    for c in courses:
        for u in c.get("units", []):
            v = short_hash(reader.unit_body(c["id"], u["id"]))
            q("UPDATE units SET version=? WHERE course_id=? AND id=?", (v, c["id"], u["id"]))
        con.commit()
        v = short_hash(reader.course(c["id"], with_version=False))
        q("UPDATE courses SET version=? WHERE id=?", (v, c["id"]))
    con.commit()
    con.execute("VACUUM")
    con.close()


# =========================================================
# 4) DB → 앱이 받는 JSON (데이터 서버와 JSON 내보내기가 함께 씀)
# =========================================================
class Reader:
    def __init__(self, con):
        self.con = con
        con.row_factory = sqlite3.Row

    def _rows(self, sql, args=()):
        return self.con.execute(sql, args).fetchall()

    def built_at(self):
        r = self._rows("SELECT value FROM meta WHERE key='built_at'")
        return r[0][0] if r else ""

    def catalog(self):
        cats = []
        courses = {}
        for g in self._rows("SELECT * FROM categories ORDER BY ord"):
            ids = [r["id"] for r in self._rows("SELECT id FROM courses WHERE category=? ORDER BY ord", (g["id"],))]
            cats.append({"id": g["id"], "title": g["title"], "icon": g["icon"], "description": g["description"], "courses": ids})
        for c in self._rows("SELECT * FROM courses ORDER BY ord"):
            pre = [r["prereq_id"] for r in self._rows("SELECT prereq_id FROM course_prereq WHERE course_id=? ORDER BY ord", (c["id"],))]
            n_units = self._rows("SELECT COUNT(*) FROM units WHERE course_id=?", (c["id"],))[0][0]
            n_les = self._rows("SELECT COUNT(*) FROM lessons WHERE course_id=?", (c["id"],))[0][0]
            n_plan = self._rows("SELECT COUNT(*) FROM planned_units WHERE course_id=?", (c["id"],))[0][0]
            d = {"id": c["id"], "title": c["title"], "icon": c["icon"], "category": c["category"], "level": c["level"],
                 "description": c["description"], "prerequisites": pre, "status": c["status"], "color": c["color"]}
            if c["status"] == "available":
                d.update({"version": c["version"], "unitCount": n_units, "lessonCount": n_les})
            if c["formal"]:
                d["formal"] = True
            if c["level_range"]:
                d["levelRange"] = c["level_range"]
            if n_plan:
                d["plannedUnits"] = n_plan
            if c["temp_note"]:
                d["tempData"] = True
                d["tempNote"] = c["temp_note"]
            courses[c["id"]] = d
        body = {"categories": cats, "courses": courses}
        return {"schemaVersion": SCHEMA, "version": short_hash(body), **body}

    def course(self, cid, with_version=True):
        rows = self._rows("SELECT * FROM courses WHERE id=?", (cid,))
        if not rows:
            return None
        c = rows[0]
        units = []
        for u in self._rows("SELECT * FROM units WHERE course_id=? ORDER BY ord", (cid,)):
            lessons = []
            for L in self._rows("SELECT * FROM lessons WHERE course_id=? AND unit_id=? ORDER BY ord", (cid, u["id"])):
                extra = json.loads(L["extra"])
                n_ex = self._rows("SELECT COUNT(*) FROM items WHERE course_id=? AND lesson_id=?", (cid, L["id"]))[0][0]
                d = {"id": L["id"], "title": L["title"], "kind": L["kind"], "exerciseCount": n_ex}
                if L["level"] != "basic":
                    d["level"] = L["level"]
                media = extra.get("slides") or extra.get("lines") or extra.get("script")
                if media:
                    d["mediaSize"] = len(media)
                if extra.get("mixFromUnit"):
                    d["exerciseCount"] = n_ex + extra["mixFromUnit"]
                lessons.append(d)
            units.append({"id": u["id"], "number": u["number"], "title": u["title"], "bonus": bool(u["bonus"]),
                          "goal": u["goal"], "summary": u["summary"], "color": u["color"], "version": u["version"], "lessons": lessons})
        d = {"schemaVersion": SCHEMA, "courseId": cid, "title": c["title"], "icon": c["icon"], "units": units}
        if c["formal"]:
            d["formal"] = True
        if c["level_range"]:
            d["levelRange"] = c["level_range"]
        planned = [{"number": r["number"], "title": r["title"], "goal": r["goal"], "part": r["part"]}
                   for r in self._rows("SELECT * FROM planned_units WHERE course_id=? ORDER BY number", (cid,))]
        if planned:
            d["planned"] = planned
        if with_version:
            d = {"schemaVersion": SCHEMA, "courseId": cid, "version": c["version"], **{k: v for k, v in d.items() if k not in ("schemaVersion", "courseId")}}
        return d

    def _refs(self, cid):
        return {r["key"]: r for r in self._rows("SELECT * FROM refs WHERE course_id=?", (cid,))}

    def unit_body(self, cid, uid):
        u = self._rows("SELECT * FROM units WHERE course_id=? AND id=?", (cid, uid))
        if not u:
            return None
        u = u[0]
        refs = self._refs(cid)
        lessons = []
        for L in self._rows("SELECT * FROM lessons WHERE course_id=? AND unit_id=? ORDER BY ord", (cid, uid)):
            d = {"id": L["id"], "title": L["title"], "kind": L["kind"]}
            if L["level"] != "basic":
                d["level"] = L["level"]
            obj = json.loads(L["objectives"])
            if obj:
                d["objectives"] = obj
            exam = json.loads(L["exam"])
            if exam:
                d["exam"] = exam
            keys = json.loads(L["ref_keys"])
            if keys:
                d["refs"] = [{"key": k, "text": format_ref(dict(refs[k])), "url": refs[k]["url"] or None,
                              **({"note": refs[k]["note"]} if refs[k]["note"] else {})} for k in keys if k in refs]
            d.update(json.loads(L["extra"]))
            d["exercises"] = []
            for e in self._rows("SELECT * FROM items WHERE course_id=? AND lesson_id=? ORDER BY ord", (cid, L["id"])):
                d["exercises"].append({"type": e["type"], **json.loads(e["body"]), "id": e["id"]})
            lessons.append(d)
        return {"title": u["title"], "lessons": lessons}

    def unit(self, cid, uid):
        b = self.unit_body(cid, uid)
        if b is None:
            return None
        v = self._rows("SELECT version FROM units WHERE course_id=? AND id=?", (cid, uid))[0][0]
        return {"schemaVersion": SCHEMA, "courseId": cid, "unitId": uid, "version": v, **b}

    def voices(self):
        n = self._rows("SELECT COUNT(*) FROM voice_lines")[0][0]
        return {"schemaVersion": 1, "clipCount": n,
                "voices": {r["role"]: json.loads(r["body"]) for r in self._rows("SELECT * FROM voices")}}

    def voice_lines(self):
        return [{"clip": r["clip"], "voice": r["voice"], "text": r["text"], "where": r["place"]}
                for r in self._rows("SELECT * FROM voice_lines")]

    def course_ids(self):
        return [r["id"] for r in self._rows("SELECT id FROM courses WHERE status='available' ORDER BY ord")]

    def unit_ids(self, cid):
        return [r["id"] for r in self._rows("SELECT id FROM units WHERE course_id=? ORDER BY ord", (cid,))]


def open_reader(path):
    con = sqlite3.connect(f"file:{path}?mode=ro", uri=True, check_same_thread=False)
    return Reader(con)
