"""정적 배포본 만들기 — GitHub Pages 등에 그대로 올릴 수 있는 docs/ 폴더를 만듭니다.

    python server/tools/build_static.py            # 프로젝트 폴더에서 실행

결과 (docs/):
    index.html, css/, js/          ← app 폴더 복사본 (config.js의 dataMode만 'static'으로 바꿈)
    data/catalog.json, voices.json, courses/<과목>/course.json, units/<유닛>.json
    data/audio/<배역>/<16자리>.mp3  ← 음성 파일
    data/audio/manifest.json       ← 데이터 서버의 /audio/manifest 와 같은 내용
    data/health.json               ← 만든 시각 등
    .nojekyll                      ← GitHub Pages가 파일을 가공하지 않게 함

비밀 정보(음성키 등)는 절대 복사하지 않습니다. 복사 대상은 앱 파일과 server/data 의
JSON·음성 파일뿐이며, 마지막에 결과물을 한 번 더 검사합니다.
"""
import datetime
import json
import os
import re
import shutil
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
APP = os.path.join(ROOT, 'app')
DATA = os.path.join(ROOT, 'server', 'data')
LINES = os.path.join(ROOT, 'server', 'voice', '대사목록.json')   # 지금 과정에서 쓰는 대사 목록
OUT = os.path.join(ROOT, 'docs')

AUDIO_EXT = ('.mp3', '.wav', '.ogg', '.m4a')
CLIP_RE = re.compile(r'^[0-9a-f]{16}$')
VOICE_RE = re.compile(r'^[a-z0-9_]+$')
FORBIDDEN = re.compile(r'(음성키|\.env$|secret|apikey|api_key|\.key$|\.pem$)', re.I)
SIZE_WARN = 900 * 1024 * 1024   # GitHub Pages 사이트 한도 1GB


def copy_app():
    for dirpath, _, files in os.walk(APP):
        rel = os.path.relpath(dirpath, APP)
        dst = os.path.join(OUT, rel) if rel != '.' else OUT
        os.makedirs(dst, exist_ok=True)
        for f in files:
            if f.lower().endswith(('.ps1', '.bat', '.cmd')) or (rel == '.' and f.lower().endswith('.py')):
                continue   # 로컬 실행용 스크립트는 제외 (js/py_harness.py는 브라우저 파이썬이 읽으므로 포함)
            shutil.copy2(os.path.join(dirpath, f), os.path.join(dst, f))
    cfg = os.path.join(OUT, 'js', 'config.js')
    s = open(cfg, encoding='utf-8').read()
    s2, n = re.subn(r"dataMode:\s*'[a-z]+'", "dataMode: 'static'", s, count=1)
    if n != 1:
        sys.exit('config.js에서 dataMode 설정을 찾지 못했어요.')
    open(cfg, 'w', encoding='utf-8').write(s2)


def copy_json():
    dst = os.path.join(OUT, 'data')
    os.makedirs(dst, exist_ok=True)
    for name in ('catalog.json', 'voices.json'):
        shutil.copy2(os.path.join(DATA, name), os.path.join(dst, name))
    shutil.copytree(os.path.join(DATA, 'courses'), os.path.join(dst, 'courses'),
                    ignore=shutil.ignore_patterns('*.db', '*.tmp'))


def copy_audio():
    src = os.path.join(DATA, 'audio')
    dst = os.path.join(OUT, 'data', 'audio')
    os.makedirs(dst, exist_ok=True)
    clips = {}
    used = None   # 대사 목록이 있으면 지금 쓰는 음성만 올림 (예전 대사의 남은 파일 제외)
    if os.path.exists(LINES):
        used = {l['clip'] for l in json.load(open(LINES, encoding='utf-8'))['lines']}
    if os.path.isdir(src):
        for voice in sorted(os.listdir(src)):
            vdir = os.path.join(src, voice)
            if not (os.path.isdir(vdir) and VOICE_RE.match(voice)):
                continue
            for name in sorted(os.listdir(vdir)):
                stem, ext = os.path.splitext(name)
                if ext.lower() in AUDIO_EXT and CLIP_RE.match(stem) and (used is None or stem in used):
                    os.makedirs(os.path.join(dst, voice), exist_ok=True)
                    shutil.copy2(os.path.join(vdir, name), os.path.join(dst, voice, name))
                    clips[stem] = f'{voice}/{name}'
    manifest = {'count': len(clips), 'clips': clips}
    with open(os.path.join(dst, 'manifest.json'), 'w', encoding='utf-8') as f:
        json.dump(manifest, f, ensure_ascii=False, separators=(',', ':'))
    if used is not None and len(clips) < len(used):
        print(f'참고: 음성 파일이 없는 대사 {len(used) - len(clips)}개 (앱에서는 브라우저 음성으로 읽어요)')
    return clips


def check():
    """목차가 가리키는 유닛 파일이 모두 있는지, 비밀 파일이 섞이지 않았는지 확인"""
    data = os.path.join(OUT, 'data')
    cat = json.load(open(os.path.join(data, 'catalog.json'), encoding='utf-8'))
    problems, units = [], 0
    for cid, info in cat['courses'].items():
        if info.get('status') != 'available':
            continue
        cpath = os.path.join(data, 'courses', cid, 'course.json')
        if not os.path.exists(cpath):
            problems.append(f'목차 없음: {cid}')
            continue
        course = json.load(open(cpath, encoding='utf-8'))
        for u in course['units']:
            units += 1
            if not os.path.exists(os.path.join(data, 'courses', cid, 'units', f"{u['id']}.json")):
                problems.append(f"유닛 없음: {cid}/{u['id']}")
    total, files = 0, 0
    for dirpath, _, fs in os.walk(OUT):
        for f in fs:
            p = os.path.join(dirpath, f)
            total += os.path.getsize(p)
            files += 1
            if FORBIDDEN.search(f):
                problems.append(f'비밀 정보로 보이는 파일: {os.path.relpath(p, OUT)}')
    return problems, units, files, total


def main():
    # 안전장치: 이 PC에 음성 원본(server/data/audio)이 없으면 예전 docs의 음성까지 지워지므로 멈춤
    old_manifest = os.path.join(OUT, 'data', 'audio', 'manifest.json')
    old_count = json.load(open(old_manifest, encoding='utf-8')).get('count', 0) if os.path.exists(old_manifest) else 0
    src_audio = os.path.join(DATA, 'audio')
    have = sum(len(fs) for _, _, fs in os.walk(src_audio)) if os.path.isdir(src_audio) else 0
    if old_count and have < old_count and '--allow-fewer-audio' not in sys.argv:
        sys.exit(f'멈춤: server/data/audio의 음성 파일({have}개)이 지금 배포본({old_count}개)보다 적어요. '
                 '음성 원본을 먼저 넣거나, 일부러 줄이는 거라면 --allow-fewer-audio를 붙여 주세요.')
    if os.path.isdir(OUT):
        shutil.rmtree(OUT)
    os.makedirs(OUT)
    copy_app()
    copy_json()
    clips = copy_audio()
    built = datetime.datetime.now(datetime.timezone.utc).isoformat(timespec='seconds')
    cat = json.load(open(os.path.join(DATA, 'catalog.json'), encoding='utf-8'))
    with open(os.path.join(OUT, 'data', 'health.json'), 'w', encoding='utf-8') as f:
        json.dump({'ok': True, 'server': 'StaticData (GitHub Pages)', 'built': built,
                   'catalogVersion': cat.get('version')}, f, ensure_ascii=False)
    open(os.path.join(OUT, '.nojekyll'), 'w').close()
    problems, units, files, total = check()
    print(f'docs/ 완성: 파일 {files}개 · {total / 1024 / 1024:.1f} MB · 유닛 {units}개 · 음성 {len(clips)}개')
    if total > SIZE_WARN:
        print('주의: GitHub Pages 한도(1GB)에 가까워요.')
    if problems:
        print('문제 발견:')
        for p in problems:
            print('  -', p)
        sys.exit(1)


if __name__ == '__main__':
    main()
