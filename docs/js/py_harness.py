# -*- coding: utf-8 -*-
"""이다배 파이썬 실행기 (브라우저 안의 Pyodide와 원고 검사 도구가 함께 씀)

run_job(job_json) -> result_json
  job = {
    "code":  학습자 코드,
    "stdin": 실행 버튼용 입력 (줄바꿈으로 구분),
    "tests": [ {"label": "...", "assert": "파이썬 식"}            # 코드를 실행한 뒤 같은 이름공간에서 확인
             | {"label": "...", "stdin": "...", "stdout": "..."}  # 새로 실행해 출력 전체를 비교
             ],
    "grade": true면 tests를 채점, false면 실행만
  }
  result = {"stdout", "error": null | {type, message, line, hint}, "tests": [{label, ok, detail}], "passed"}
"""
import builtins
import contextlib
import io
import json
import sys
import traceback

FILENAME = "<내 코드>"
MAX_OUT = 20000          # 출력이 너무 길면 멈춤 (끝없이 print하는 반복 대비)

HINTS = {
    "SyntaxError": "문법이 맞지 않아요. 괄호 · 따옴표 짝, 줄 끝의 콜론(:)을 확인해 보세요.",
    "IndentationError": "들여쓰기가 맞지 않아요. if · for · def 다음 줄은 빈칸 4개만큼 들여써요.",
    "TabError": "탭과 빈칸이 섞였어요. 들여쓰기는 빈칸 4개로 통일해요.",
    "NameError": "없는 이름을 썼어요. 오타가 없는지, 쓰기 전에 만들었는지(대입 · 정의) 확인해 보세요.",
    "TypeError": "자료형이 맞지 않는 연산이에요. 문자열과 수를 섞지 않았는지, 함수에 넘긴 값의 개수가 맞는지 보세요.",
    "ValueError": "자료형은 맞는데 값이 안 돼요. 예를 들어 int(\"다섯\")처럼 바꿀 수 없는 글자를 바꾸려 했는지 보세요.",
    "IndexError": "목록의 없는 위치를 찾았어요. 번호는 0부터, 마지막은 len()-1이에요.",
    "KeyError": "딕셔너리에 없는 키예요. get()으로 기본값을 주거나 in으로 먼저 확인해 보세요.",
    "ZeroDivisionError": "0으로 나눴어요. 나누기 전에 나누는 값이 0인 경우를 따로 처리해 보세요.",
    "AttributeError": "그 값에는 그런 메서드 · 속성이 없어요. 자료형(문자열 · 리스트 · 딕셔너리)을 확인해 보세요.",
    "EOFError": "input()으로 받을 값이 더 없어요. 이 문제에서 주는 입력 줄 수를 확인해 보세요.",
    "RecursionError": "함수가 자기 자신을 끝없이 불렀어요. 멈추는 조건을 확인해 보세요.",
    "OutputTooLong": "출력이 너무 많아요. 반복이 끝나지 않는지 확인해 보세요.",
    "AssertionError": "assert 조건이 거짓이에요.",
}


class OutputTooLong(Exception):
    pass


class LimitedOut(io.StringIO):
    def write(self, s):
        if self.tell() + len(s) > MAX_OUT:
            super().write(s[: max(0, MAX_OUT - self.tell())])
            raise OutputTooLong("출력이 너무 길어요")
        return super().write(s)


def _err(exc):
    tb = traceback.extract_tb(exc.__traceback__)
    line = None
    for fr in tb:
        if fr.filename == FILENAME:
            line = fr.lineno
    if isinstance(exc, SyntaxError) and exc.filename == FILENAME:
        line = exc.lineno
    name = type(exc).__name__
    msg = str(exc) if not isinstance(exc, SyntaxError) else (exc.msg or "")
    return {"type": name, "message": msg, "line": line, "hint": HINTS.get(name, "")}


def _execute(code, stdin_text, ns=None, echo=True):
    """코드를 실행하고 (출력, 오류, 이름공간)을 돌려줌. echo=True면 터미널처럼 입력값도 출력에 보여 줌"""
    out = LimitedOut()
    ns = ns if ns is not None else {"__name__": "__main__"}
    lines = stdin_text.split("\n") if stdin_text else []

    def fake_input(prompt=""):
        out.write(str(prompt))
        if not lines:
            raise EOFError("입력할 값이 더 없어요")
        v = lines.pop(0)
        if echo:
            out.write(v + "\n")
        return v

    ns.setdefault("__builtins__", builtins)
    ns["input"] = fake_input
    error = None
    try:
        compiled = compile(code, FILENAME, "exec")
        with contextlib.redirect_stdout(out):
            exec(compiled, ns)
    except SystemExit:
        pass
    except BaseException as e:      # 학습자 코드의 모든 오류를 결과로 돌려줌
        error = _err(e)
    return out.getvalue(), error, ns


def _norm(s):
    return "\n".join(ln.rstrip() for ln in s.rstrip("\n").split("\n"))


def run_job(job_json):
    job = json.loads(job_json)
    code = job.get("code", "")
    result = {"stdout": "", "error": None, "tests": [], "passed": False}
    stdout, error, ns = _execute(code, job.get("stdin", ""))
    result["stdout"], result["error"] = stdout, error
    if not job.get("grade"):
        result["passed"] = error is None
        return json.dumps(result, ensure_ascii=False)

    tests = job.get("tests") or []
    for t in tests:
        label = t.get("label", "")
        if "stdout" in t:
            got, err, _ = _execute(code, t.get("stdin", ""), echo=False)   # 채점은 프로그램이 출력한 것만 비교
            if err:
                result["tests"].append({"label": label, "ok": False, "detail": f"{err['type']}: {err['message']}"})
            elif _norm(got) == _norm(t["stdout"]):
                result["tests"].append({"label": label, "ok": True, "detail": ""})
            else:
                result["tests"].append({"label": label, "ok": False,
                                        "detail": f"기대한 출력: {_norm(t['stdout'])!r} · 실제 출력: {_norm(got)!r}"})
        elif "assert" in t:
            if error:
                result["tests"].append({"label": label, "ok": False, "detail": "코드를 실행하다 오류가 나서 확인하지 못했어요"})
                continue
            expr = t["assert"]
            try:
                with contextlib.redirect_stdout(LimitedOut()):
                    ok = bool(eval(compile(expr, "<테스트>", "eval"), ns))
                detail = ""
                if not ok and t.get("show"):
                    with contextlib.redirect_stdout(LimitedOut()):
                        detail = "실제 값: " + repr(eval(compile(t["show"], "<테스트>", "eval"), ns))
                result["tests"].append({"label": label, "ok": ok, "detail": detail})
            except BaseException as e:
                d = _err(e)
                result["tests"].append({"label": label, "ok": False, "detail": f"{d['type']}: {d['message']}"})
    result["passed"] = bool(tests) and all(t["ok"] for t in result["tests"])
    return json.dumps(result, ensure_ascii=False)
