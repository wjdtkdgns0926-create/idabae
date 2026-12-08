# -*- coding: utf-8 -*-
"""학습 DB 만들기:  python tools/build_db.py   (server 폴더에서 실행, 또는 DB_만들기.bat)

1. server/content/<과목>/  의 원고(YAML)를 읽어 검증  → 틀린 곳이 있으면 줄 위치와 함께 알려 주고 멈춤
2. 샘플 단계 과목은 server/legacy_samples/ 에서 그대로 가져옴 (같은 id의 정식 원고가 있으면 정식이 우선)
3. server/data/study.db (SQLite) 생성
4. 같은 내용을 server/data/*.json 으로도 내보냄 (PowerShell 데이터 서버·비상용)
5. 음성 대사 목록 server/voice/대사목록.json·csv 갱신
"""
import csv, datetime, json, os, shutil, sys

HERE = os.path.dirname(os.path.abspath(__file__))
SERVER = os.path.dirname(HERE)
sys.path.insert(0, HERE)
import studydb  # noqa: E402

CONTENT = os.path.join(SERVER, "content")
LEGACY = os.path.join(SERVER, "legacy_samples")
DATA = os.path.join(SERVER, "data")
VOICE = os.path.join(SERVER, "voice")


def load_legacy():
    with open(os.path.join(LEGACY, "catalog.json"), encoding="utf-8") as f:
        cat = json.load(f)
    courses = []
    for g in cat["categories"]:
        for cid in g["courses"]:
            meta = dict(cat["courses"][cid])
            c = {k: meta.get(k) for k in ("id", "title", "icon", "category", "level", "description", "prerequisites", "status", "color", "tempNote")}
            c["units"] = []
            if meta.get("status") == "available":
                with open(os.path.join(LEGACY, "courses", cid, "course.json"), encoding="utf-8") as f:
                    cj = json.load(f)
                for um in cj["units"]:
                    with open(os.path.join(LEGACY, "courses", cid, "units", f"{um['id']}.json"), encoding="utf-8") as f:
                        uj = json.load(f)
                    unit = {k: um.get(k) for k in ("id", "number", "title", "bonus", "goal", "summary", "color")}
                    unit["lessons"] = uj["lessons"]
                    c["units"].append(unit)
            courses.append(c)
    cats = [{k: g[k] for k in ("id", "title", "icon", "description")} for g in cat["categories"]]
    return cats, courses


def check_graph(courses):
    ids = {c["id"] for c in courses}
    errs = [f"{c['id']}: 선수 과목 '{p}'가 없어요" for c in courses for p in c.get("prerequisites", []) if p not in ids]
    pre = {c["id"]: c.get("prerequisites", []) for c in courses}
    state = {}

    def visit(x, path):
        if state.get(x) == 1:
            errs.append("선수 과목이 빙빙 돌아요: " + " → ".join(path + [x]))
            return
        if state.get(x) == 2:
            return
        state[x] = 1
        for p in pre.get(x, []):
            visit(p, path + [x])
        state[x] = 2
    for c in ids:
        visit(c, [])
    return errs


def export_json(db_path):
    r = studydb.open_reader(db_path)
    cdir = os.path.join(DATA, "courses")
    if os.path.isdir(cdir):
        shutil.rmtree(cdir)

    def dump(path, obj):
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w", encoding="utf-8") as f:
            json.dump(obj, f, ensure_ascii=False, separators=(",", ":"))
    dump(os.path.join(DATA, "catalog.json"), r.catalog())
    n = 0
    for cid in r.course_ids():
        dump(os.path.join(cdir, cid, "course.json"), r.course(cid))
        for uid in r.unit_ids(cid):
            dump(os.path.join(cdir, cid, "units", f"{uid}.json"), r.unit(cid, uid))
            n += 1
    with open(os.path.join(DATA, "voices.json"), "w", encoding="utf-8") as f:
        json.dump(r.voices(), f, ensure_ascii=False, indent=2)
    lines = r.voice_lines()
    os.makedirs(VOICE, exist_ok=True)
    with open(os.path.join(VOICE, "대사목록.json"), "w", encoding="utf-8") as f:
        json.dump({"schemaVersion": 1, "count": len(lines), "lines": lines}, f, ensure_ascii=False, indent=2)
    with open(os.path.join(VOICE, "대사목록.csv"), "w", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f)
        w.writerow(["파일 이름", "배역", "배역 설명", "대사", "들어가는 곳"])
        for s in lines:
            vv = studydb.VOICES[s["voice"]]
            w.writerow([f"{s['voice']}/{s['clip']}.mp3", vv["label"], f"{vv['gender']}·{vv['age']}·{vv['desc']}", s["text"], s["where"]])
    for v in studydb.VOICES:
        os.makedirs(os.path.join(DATA, "audio", v), exist_ok=True)
    return n, len(lines)


def main():
    cats, courses = load_legacy()
    formal = {}
    if os.path.isdir(CONTENT):
        for name in sorted(os.listdir(CONTENT)):
            d = os.path.join(CONTENT, name)
            if os.path.isfile(os.path.join(d, "course.yaml")):
                try:
                    formal[name] = studydb.load_course_yaml(d)
                except studydb.ContentError as e:
                    print(f"\n[원고 오류] {name}\n{e}\n")
                    sys.exit(1)
    for i, c in enumerate(courses):
        if c["id"] in formal:
            f = formal.pop(c["id"])
            f["status"] = "available"
            f["color"] = f.get("color") or c.get("color")
            courses[i] = f
    for f in formal.values():           # 새로 생긴 정식 과목
        f["status"] = "available"
        courses.append(f)
    errs = check_graph(courses)
    if errs:
        print("\n".join(errs))
        sys.exit(1)

    script = studydb.assign_voices(courses)
    built = datetime.datetime.now().isoformat(timespec="seconds")
    db_path = os.path.join(DATA, "study.db")
    os.makedirs(DATA, exist_ok=True)
    studydb.write_db(db_path, cats, courses, script, built)
    n_units, n_lines = export_json(db_path)

    n_f = sum(1 for c in courses if c.get("formal"))
    n_les = sum(len(u["lessons"]) for c in courses for u in c.get("units", []))
    n_ex = sum(len(L.get("exercises", [])) for c in courses for u in c.get("units", []) for L in u["lessons"])
    n_grad = sum(1 for c in courses for u in c.get("units", []) for L in u["lessons"] if L.get("level") == "grad")
    print(f"study.db 완성 ({os.path.getsize(db_path) // 1024} KB, {built})")
    print(f"  과목 {sum(1 for c in courses if c.get('status') == 'available')}개 (정식 {n_f}) · 유닛 {n_units} · 레슨 {n_les} (대학원 심화 {n_grad}) · 문제·카드 {n_ex} · 대사 {n_lines}")


if __name__ == "__main__":
    main()
