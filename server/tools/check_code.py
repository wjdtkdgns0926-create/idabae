# -*- coding: utf-8 -*-
"""원고의 코드 문항을 실제 파이썬으로 실행해 검사합니다.

  python server/tools/check_code.py python            # 과목 하나
  python server/tools/check_code.py python u17        # 유닛 하나

- output(실행 결과 맞히기): 코드를 실행한 출력(여러 줄은 ' / '로 이음)이 정답 보기와 같은지, 오답 보기와 겹치지 않는지
- fill / order: run 값이 있으면 채운(맞춘) 코드를 실행해 비교
- code(직접 쓰기): 앱의 브라우저 파이썬과 같은 실행기(app/js/py_harness.py)로
    · solution이 모든 테스트를 통과하는지
    · write · fix 문제의 starter는 테스트를 통과하지 않는지 (처음부터 정답이면 문제가 안 됨)
    · 프로젝트는 '앞 단계 solution + append'로 시작해도 이번 단계 solution으로 통과하는지
"""
import glob
import json
import os
import subprocess
import sys
import tempfile

import yaml

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.dont_write_bytecode = True          # app/js에 __pycache__를 만들지 않음
sys.path.insert(0, os.path.join(ROOT, "app", "js"))
import py_harness  # noqa: E402


def run_plain(code, stdin=""):
    with tempfile.NamedTemporaryFile("w", suffix=".py", delete=False, encoding="utf-8") as f:
        f.write(code)
        p = f.name
    r = subprocess.run([sys.executable, p], input=stdin, capture_output=True, text=True, timeout=15)
    os.unlink(p)
    pre = [x for x in r.stdout.rstrip("\n").split("\n") if r.stdout.strip()]
    if r.returncode != 0:
        last = (r.stderr.strip().splitlines() or ["?"])[-1]
        return " / ".join(pre + ["오류(" + last.split(":")[0].strip() + ")"])
    return " / ".join(pre)


def grade(code, item):
    return json.loads(py_harness.run_job(json.dumps({"code": code, "stdin": item.get("stdin", ""),
                                                     "tests": item.get("tests") or [], "grade": True})))


def main():
    cid = sys.argv[1] if len(sys.argv) > 1 else "python"
    only = sys.argv[2] if len(sys.argv) > 2 else None
    files = sorted(glob.glob(os.path.join(ROOT, "server", "content", cid, "units", "u*.yaml")))
    n = bad = 0
    prev_solution = {}          # (프로젝트 키, 단계) → 정답 코드 (유닛을 넘어 이어짐)
    for fn in files:
        if only and not os.path.basename(fn).startswith(only):
            continue
        d = yaml.safe_load(open(fn, encoding="utf-8"))
        for L in d["lessons"]:
            for it in (L.get("items") or []) + (L.get("checks") or []):
                k = list(it)[0]
                v = it[k]
                where = f"{os.path.basename(fn)} {L['id']}"
                if k == "output":
                    n += 1
                    got = run_plain(v["code"], v.get("stdin", ""))
                    want = str(v["choices"][v["answer"]])
                    if got != want:
                        bad += 1
                        print(f"[output] {where}: {v['q'][:30]} | 실제={got!r} 정답보기={want!r}")
                    if got in [str(c) for i, c in enumerate(v["choices"]) if i != v["answer"]]:
                        bad += 1
                        print(f"[output] {where}: 오답 보기와 실제 출력이 같아요")
                elif k in ("fill", "order") and v.get("run"):
                    n += 1
                    if k == "fill":
                        code = v["code"]
                        for a in v["answer"]:
                            code = code.replace("___", a, 1)
                    else:
                        code = "\n".join(v["lines"]) + "\n"
                    got = run_plain(code, v.get("stdin", ""))
                    if got != v["run"]:
                        bad += 1
                        print(f"[{k}] {where}: 실제={got!r} 기대={v['run']!r}")
                elif k == "code":
                    n += 1
                    mode = v.get("mode", "write")
                    if mode == "run":
                        r = json.loads(py_harness.run_job(json.dumps({"code": v.get("starter", ""), "stdin": v.get("stdin", ""), "grade": False})))
                        if r["error"]:
                            bad += 1
                            print(f"[code·run] {where}: 시작 코드가 오류를 내요 {r['error']}")
                        continue
                    r = grade(v["solution"], v)
                    if not r["passed"]:
                        bad += 1
                        print(f"[code] {where}: 정답 코드가 테스트를 통과하지 못해요 {r['error'] or [t for t in r['tests'] if not t['ok']]}")
                    s = grade(v.get("starter", ""), v)
                    if s["passed"]:
                        bad += 1
                        print(f"[code] {where}: 시작 코드가 이미 테스트를 통과해요")
                    pj = v.get("project")
                    if pj:
                        key, step = pj["key"], pj["step"]
                        if step > 1 and (key, step - 1) in prev_solution:
                            carried = prev_solution[(key, step - 1)].rstrip() + ("\n\n" + pj["append"].rstrip() if pj.get("append") else "") + "\n"
                            c = grade(carried, v)
                            if c["passed"]:
                                bad += 1
                                print(f"[project] {where}: 이어 쓴 시작 코드가 이미 통과해요 (append에 할 일이 없음)")
                            if c["error"] and c["error"]["type"] in ("SyntaxError", "IndentationError"):
                                bad += 1
                                print(f"[project] {where}: 이어 쓴 시작 코드에 문법 오류 {c['error']}")
                        prev_solution[(key, step)] = v["solution"]
    print(f"코드 문항 {n}개 검사 · 문제 {bad}개")
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main()
