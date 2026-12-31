# -*- coding: utf-8 -*-
"""앱 화면 서버 (Python 버전) — 앱 파일(HTML/CSS/JS)만 내려줍니다.
학습 데이터는 따로 실행되는 데이터 서버(server 폴더)에서 받아 옵니다.
실행: python app_server.py [--no-browser]
"""
import functools
import http.server
import os
import sys
import threading
import webbrowser

ROOT = os.path.dirname(os.path.abspath(__file__))


class Handler(http.server.SimpleHTTPRequestHandler):
    # Windows 레지스트리 설정과 상관없이 올바른 형식으로 보내기
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        ".html": "text/html; charset=utf-8",
        ".js": "text/javascript; charset=utf-8",
        ".css": "text/css; charset=utf-8",
        ".json": "application/json; charset=utf-8",
        ".mjs": "text/javascript; charset=utf-8",      # 파이썬 실행기(Pyodide) 모듈
        ".wasm": "application/wasm",
        ".zip": "application/zip",
        ".py": "text/plain; charset=utf-8",
    }

    def end_headers(self):
        # 데이터를 고치면 새로고침만으로 바로 반영되도록 캐시 끄기
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, fmt, *args):
        if args and str(args[1])[0] in "45":          # 오류 응답만 표시
            sys.stderr.write("  [!] %s\n" % (fmt % args))


def main():
    open_browser = "--no-browser" not in sys.argv
    httpd = None
    for port in range(8000, 8020):
        try:
            httpd = http.server.ThreadingHTTPServer(
                ("127.0.0.1", port), functools.partial(Handler, directory=ROOT))
            break
        except OSError:
            continue
    if httpd is None:
        print("8000~8019 포트가 모두 사용 중이에요. 다른 프로그램을 닫고 다시 실행해 주세요.")
        sys.exit(1)

    url = "http://localhost:%d/index.html" % port
    print("=" * 52)
    print("  학습 앱 실행 중 (Python)")
    print("  주소: " + url)
    print("  끝내려면 이 창을 닫으세요. (데이터 서버 창도 함께 닫으세요)")
    print("=" * 52)
    if open_browser:
        threading.Timer(0.8, lambda: webbrowser.open(url)).start()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        httpd.server_close()


if __name__ == "__main__":
    main()
