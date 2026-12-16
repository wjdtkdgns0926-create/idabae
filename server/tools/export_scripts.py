"""과목별 음성 대본(md) 만들기

과목 하나가 끝날 때마다 그 과목의 이야기 · 라디오 · 토막 강의 대사를
장면 순서대로 모아 `대본/<과목 이름>_대본.md`로 저장해요.
다른 음성 생성 AI로 대사를 새로 만들 때, 파일 이름을 그대로 써서 바꿔 끼우기 위한 자료예요.

    python server/tools/export_scripts.py net-basics sec-intro
    python server/tools/export_scripts.py          # 정식 원고가 있는 과목 전부

build_db.py를 먼저 돌려 server/data/courses/ 가 최신이어야 해요.
"""
import json, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
SERVER = os.path.dirname(HERE)
ROOT = os.path.dirname(SERVER)
sys.path.insert(0, HERE)
from studydb import VOICES, plain  # noqa: E402

DATA = os.path.join(SERVER, "data")
AUDIO = os.path.join(DATA, "audio")
OUT = os.path.join(ROOT, "대본")
KIND_LABEL = {"story": "이야기", "radio": "라디오", "lecture": "토막 강의"}


def load(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def azure_settings():
    p = os.path.join(SERVER, "voice", "음성설정.json")
    try:
        return load(p)
    except (OSError, ValueError):
        return {}


def has_audio(voice, clip):
    return os.path.exists(os.path.join(AUDIO, voice, f"{clip}.mp3"))


def lesson_lines(les):
    """(화자 이름, 배역, 말할 글, 파일 id) 또는 ('me', ...) 를 장면 순서대로"""
    k = les["kind"]
    if k == "lecture":
        name = les.get("teacher") or VOICES[les.get("voice", "narrator")]["label"]
        for s in les["slides"]:
            yield ("say", name, s["voice"], plain(f"{s['title']}. {s['body']}"), s["clip"])
    elif k == "story":
        cast = les.get("cast", {})
        for ln in les["lines"]:
            if ln["who"] == "me":
                yield ("me", ln)
                continue
            name = "내레이션" if ln["who"] == "narr" else cast[ln["who"]]["name"]
            yield ("say", name, ln["voice"], plain(ln["text"]), ln["clip"])
    elif k == "radio":
        hosts = les.get("hosts", {})
        for ln in les["script"]:
            yield ("say", hosts[ln["who"]]["name"], ln["voice"], plain(ln["text"]), ln["clip"])


def people(les):
    if les["kind"] == "lecture":
        v = les.get("voice", "narrator")
        return [(les.get("teacher") or VOICES[v]["label"], "강사", v)]
    group = les.get("cast") or les.get("hosts") or {}
    out = [(p["name"], p.get("role", ""), p["voice"]) for p in group.values()]
    if les["kind"] == "story" and any(ln["who"] == "narr" for ln in les["lines"]):
        out.insert(0, ("내레이션", "장면 설명", "narrator"))
    return out


def export(course_id):
    cdir = os.path.join(DATA, "courses", course_id)
    course = load(os.path.join(cdir, "course.json"))
    title = course.get("title", course_id)
    units = []
    for u in course.get("units", []):
        uid = u.get("id") or u.get("unit")
        path = os.path.join(cdir, "units", f"{uid}.json")
        if os.path.exists(path):
            units.append((u, load(path)))

    scenes, seen = [], {}
    roster = {}            # 이름 → (역할, 배역)
    for u, ud in units:
        num = u.get("number") or ud.get("unitId", "").lstrip("u")
        for les in ud["lessons"]:
            if les.get("kind") not in KIND_LABEL:
                continue
            for name, role, v in people(les):
                roster.setdefault(name, (role, v))
            scenes.append((num, ud.get("title", ""), les))

    az = azure_settings().get("roles", {})
    lines_total = clips = missing = 0
    per_voice = {}
    body = []
    for num, utitle, les in scenes:
        label = KIND_LABEL[les["kind"]]
        body.append(f"\n### 유닛 {int(num)} · {utitle} — {label} 「{les.get('title', '')}」\n")
        if les.get("program"):
            body.append(f"- 프로그램: {les['program']}")
        body.append("- 등장: " + " · ".join(f"**{n}**({r}, `{v}`)" if r else f"**{n}**(`{v}`)" for n, r, v in people(les)))
        objs = les.get("objectives") or []
        if objs:
            body.append(f"- 장면의 목적: {objs[0]}")
        body.append("")
        n = 0
        for row in lesson_lines(les):
            if row[0] == "me":
                ln = row[1]
                ans = ln["choices"][ln["answer"]] if ln.get("choices") else ""
                body.append(f"\n> 🎯 *(학습자 선택 — 음성 없음)* {ln['prompt']} → 정답: {ans}\n")
                continue
            _, name, v, text, clip = row
            n += 1
            lines_total += 1
            fname = f"{v}/{clip}.mp3"
            mark = "" if has_audio(v, clip) else " ⚪ 아직 음성 없음"
            again = ""
            if clip in seen:
                again = f" ↩︎ 앞({seen[clip]})과 같은 대사 · 같은 파일"
            else:
                seen[clip] = f"유닛 {int(num)} 「{les.get('title', '')}」"
                clips += 1
                per_voice[v] = per_voice.get(v, 0) + 1
                if mark:
                    missing += 1
            body.append(f"{n}. **{name}** — {text}  \n   `{fname}`{mark}{again}")
        body.append("")

    head = [
        f"# 「{title}」 음성 대본",
        "",
        f"> 과목 id `{course_id}` · 장면 {len(scenes)}개 · 대사 {lines_total}줄 · 음성 파일 {clips}개"
        + (f" (그중 {missing}개는 아직 음성 없음)" if missing else ""),
        "> 이 파일은 `server/tools/export_scripts.py`가 원고에서 자동으로 만들어요. 직접 고치지 말고 원고(YAML)를 고친 뒤 다시 만드세요.",
        "",
        "## 바꿔 끼우는 방법",
        "",
        "1. 대사 아래 적힌 **파일 이름**(`배역/아이디.mp3`) 그대로 mp3를 만들어 `server/data/audio/배역/` 폴더에 덮어쓰면 앱이 그 소리를 써요.",
        "2. 권장 형식: **mp3 · 모노 · 24 kHz**(지금 쓰는 Azure 설정과 같음). 대사 하나가 파일 하나예요. 장면 전체를 한 번에 만들었다면 대사 단위로 잘라 주세요.",
        "3. **대사 글자를 바꾸면 파일 이름도 바뀌어요**(대사 내용으로 이름을 정해요). 글을 고치고 싶으면 원고를 고치고 다시 빌드한 뒤, 이 대본을 다시 만들어 새 이름을 확인하세요.",
        "4. 같은 배역·같은 대사는 파일 하나를 함께 써요(↩︎ 표시). 한 번만 만들면 돼요.",
        "5. 🎯 줄은 학습자가 고르는 순간이라 음성이 없어요. 대화 흐름을 이해하라고 넣어 둔 거예요.",
        "6. 토막 강의는 슬라이드 제목과 본문을 이어서 한 파일로 읽어요(대본에 적힌 그대로).",
        "7. 명령어 · IP 주소 · 영문 약어(예: `ss -tlnp`, `127.0.0.1`, TCP)는 음성 AI가 엉뚱하게 읽기 쉬워요. 만들기 전에 읽는 법(예: '에스에스 티엘엔피', '일이칠 점 영 점 영 점 일')을 따로 적어 넣고 들어 보며 확인하세요. 화면 글자는 원고 그대로 나오니 소리만 바꾸면 돼요.",
        "",
        "## 배역(목소리) 정리",
        "",
        "| 배역 id | 목소리 설명 | 지금 쓰는 Azure 음성 | 이 과목의 파일 수 | 이 배역을 쓰는 인물 |",
        "|---|---|---|---|---|",
    ]
    for v, meta in VOICES.items():
        if v not in per_voice:
            continue
        who = sorted({n for n, (r, vv) in roster.items() if vv == v})
        azv = az.get(v, {})
        azs = f"{azv.get('voice', '')} (속도 {azv.get('rate', '')}, 높이 {azv.get('pitch', '')})" if azv else ""
        head.append(f"| `{v}` | {meta['gender']} · {meta['age']} · {meta['desc']} | {azs} | {per_voice[v]} | {', '.join(who)} |")
    head += ["", "## 등장인물", "", "| 이름 | 역할 | 배역 id |", "|---|---|---|"]
    for name, (role, v) in roster.items():
        head.append(f"| {name} | {role} | `{v}` |")
    head += ["", "## 장면별 대본"]

    os.makedirs(OUT, exist_ok=True)
    path = os.path.join(OUT, f"{title.replace(' ', '')}_대본.md")
    with open(path, "w", encoding="utf-8") as f:
        f.write("\n".join(head + body).rstrip() + "\n")
    print(f"{path}  · 장면 {len(scenes)} · 대사 {lines_total} · 파일 {clips} · 음성 없음 {missing}")
    return path


def formal_courses():
    cat = load(os.path.join(DATA, "catalog.json"))
    ids = []
    courses = cat.get("courses", {})
    for c in (courses.values() if isinstance(courses, dict) else courses):
        cid = c.get("id")
        if cid and os.path.isdir(os.path.join(SERVER, "content", cid)):
            ids.append(cid)
    return ids


if __name__ == "__main__":
    for cid in (sys.argv[1:] or formal_courses()):
        export(cid)
