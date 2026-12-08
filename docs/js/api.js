/* =========================================================
 * 데이터 접근 계층 (Api) — 데이터 서버와 통신하는 유일한 곳
 *
 *   GET {apiBaseUrl}/catalog                        과목 목록(분야·선수 과목)
 *   GET {apiBaseUrl}/courses/{과목id}                과목 목차
 *   GET {apiBaseUrl}/courses/{과목id}/units/{유닛id}  유닛(장) 문제
 *   GET {apiBaseUrl}/voices                         음성 배역
 *   GET {apiBaseUrl}/audio/manifest                 준비된 음성 파일 목록
 *   GET {apiBaseUrl}/audio/{배역}/{파일}              음성 파일
 *
 * 받은 목차·유닛은 기기에 저장해 두고, catalog/목차의 version이 같으면 다시 받지 않습니다.
 *
 * 정적 모드(GitHub Pages 등)에서는 같은 요청을 파일 경로로 바꿔 읽습니다.
 *   catalog → data/catalog.json · courses/{c} → data/courses/{c}/course.json
 *   courses/{c}/units/{u} → data/courses/{c}/units/{u}.json · voices → data/voices.json
 *   audio/manifest → data/audio/manifest.json · audio/{배역}/{파일} → data/audio/{배역}/{파일}
 *   health → data/health.json
 * ========================================================= */

class ApiError extends Error {
  constructor(kind, url, detail) {
    super(`${kind} error: ${url}`);
    this.kind = kind;     // 'network' | 'http' | 'notfound'
    this.url = url;
    this.detail = detail;
  }
}

const Api = (() => {
  const CACHE = 'studyapp.cache.';
  // 데이터 모드 결정: ?mode= > 설정값 > 자동(*.github.io 이면 정적)
  const mode = (() => {
    let q = null;
    try { q = new URLSearchParams(location.search).get('mode'); } catch (e) { /* ignore */ }
    if (q === 'static' || q === 'server') return q;
    const m = API_CONFIG.dataMode || 'auto';
    if (m === 'static' || m === 'server') return m;
    return /\.github\.io$/i.test(location.hostname) ? 'static' : 'server';
  })();
  const isStatic = mode === 'static';
  const base = () => (isStatic ? (API_CONFIG.staticBaseUrl || 'data') : API_CONFIG.apiBaseUrl).replace(/\/$/, '');
  /** API 경로('catalog', 'courses/x', …)를 실제 주소로 바꿈 */
  function ep(path) {
    if (!isStatic) return `${base()}/${path}`;
    const [p, q] = path.split('?');
    const seg = p.split('/');
    let f;
    if (seg[0] === 'courses' && seg.length === 2) f = `courses/${seg[1]}/course.json`;
    else if (seg[0] === 'courses' && seg[2] === 'units' && seg.length === 4) f = `courses/${seg[1]}/units/${seg[3]}.json`;
    else if (p === 'audio/manifest') f = 'audio/manifest.json';
    else if (seg[0] === 'audio') f = p;                      // 음성 파일은 경로 그대로
    else f = `${p}.json`;                                    // catalog, voices, health
    return `${base()}/${f}${q ? `?${q}` : ''}`;
  }
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let catalog = null;
  const mem = new Map();   // 'course:cid' | 'unit:cid/uid' → data

  // 한 번의 요청: 시간 제한(AbortController)을 걸어 멈춘 요청이 영원히 매달리지 않게 함
  async function fetchOnce(url) {
    if (API_CONFIG.simulateLatencyMs) await sleep(API_CONFIG.simulateLatencyMs);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), API_CONFIG.requestTimeoutMs || 8000);
    let res;
    try {
      res = await fetch(url, { cache: 'no-cache', signal: ctrl.signal });
    } catch (e) {
      throw new ApiError('network', url, e);   // 연결 실패·시간 초과(abort) 모두 네트워크 오류로 취급
    } finally {
      clearTimeout(timer);
    }
    if (!res.ok) throw new ApiError(res.status === 404 ? 'notfound' : 'http', url, res.status);
    return res.json();
  }

  // 일시적인 네트워크 실패는 스스로 몇 번 다시 시도 → 새로고침 없이도 대부분 복구됨.
  // (404/500 같은 응답은 다시 시도해도 같으므로 바로 던짐)
  async function getJson(url, { retries = API_CONFIG.requestRetries ?? 2 } = {}) {
    let last;
    for (let i = 0; i <= retries; i++) {
      try {
        return await fetchOnce(url);
      } catch (e) {
        last = e;
        if (e.kind !== 'network' || i === retries) throw e;
        await sleep((API_CONFIG.requestRetryDelayMs || 350) * (i + 1));   // 점점 길게 기다렸다 재시도
      }
    }
    throw last;
  }

  function cacheGet(key, version) {
    const m = mem.get(key);
    if (m && m.version === version) return m;
    if (!API_CONFIG.useCache) return null;
    try {
      const raw = localStorage.getItem(CACHE + key);
      if (raw) {
        const d = JSON.parse(raw);
        if (d.version === version) { mem.set(key, d); return d; }
      }
    } catch (e) { /* 캐시가 깨졌으면 새로 받음 */ }
    return null;
  }
  function cachePut(key, data) {
    mem.set(key, data);
    if (!API_CONFIG.useCache) return;
    try { localStorage.setItem(CACHE + key, JSON.stringify(data)); } catch (e) { /* 공간 부족 등 */ }
  }

  /** 과목 목록. 서버가 늦게 켜질 수 있어 더 길게(여러 번) 재시도하며 진행 상황을 알려 줌 */
  async function getCatalog({ retries = 0, onRetry } = {}) {
    for (let i = 0; ; i++) {
      try {
        catalog = await getJson(ep('catalog'), { retries: 0 });   // 재시도는 이 바깥 루프가 맡음
        return catalog;
      } catch (e) {
        if (i >= retries || e.kind !== 'network') throw e;
        if (onRetry) onRetry(i + 1);
        await sleep(API_CONFIG.connectRetryDelayMs);
      }
    }
  }

  const courseInfo = (cid) => catalog && catalog.courses[cid];

  /** 과목 목차 */
  async function getCourse(cid) {
    const info = courseInfo(cid);
    if (!info || info.status !== 'available') throw new ApiError('notfound', cid);
    const key = `course:${cid}`;
    const hit = cacheGet(key, info.version);
    if (hit) return hit;
    const data = await getJson(ep(`courses/${cid}`));
    cachePut(key, data);
    return data;
  }
  const courseLoaded = (cid) => {
    const info = courseInfo(cid);
    return !!(info && cacheGet(`course:${cid}`, info.version));
  };
  /** 이미 받은 목차(없으면 null) */
  const courseSync = (cid) => {
    const info = courseInfo(cid);
    return info ? cacheGet(`course:${cid}`, info.version) : null;
  };

  function lessonMeta(cid, lid) {
    const course = courseSync(cid);
    if (!course) return null;
    for (const unit of course.units) {
      const index = unit.lessons.findIndex((l) => l.id === lid);
      if (index >= 0) return { course, unit, lesson: unit.lessons[index], index };
    }
    return null;
  }

  /** 유닛(장) 문제 */
  async function getUnit(cid, uid) {
    const course = await getCourse(cid);
    const meta = course.units.find((u) => u.id === uid);
    if (!meta) throw new ApiError('notfound', `${cid}/${uid}`);
    const key = `unit:${cid}/${uid}`;
    const hit = cacheGet(key, meta.version);
    if (hit) return hit;
    const data = await getJson(ep(`courses/${cid}/units/${uid}?v=${meta.version}`));
    cachePut(key, data);
    return data;
  }
  function unitReady(cid, uid) {
    const course = courseSync(cid);
    const meta = course && course.units.find((u) => u.id === uid);
    return !!(meta && cacheGet(`unit:${cid}/${uid}`, meta.version));
  }

  async function getLesson(cid, lid) {
    await getCourse(cid);
    const meta = lessonMeta(cid, lid);
    if (!meta) throw new ApiError('notfound', `${cid}/${lid}`);
    const unit = await getUnit(cid, meta.unit.id);
    return { unit, lesson: unit.lessons.find((l) => l.id === lid), meta };
  }

  async function health() {
    const t = performance.now();
    const r = await getJson(ep('health'));
    return { ...r, ms: Math.round(performance.now() - t) };
  }

  // ── 음성: 배역 정보 + 준비된 음성 파일 목록 (실패해도 앱은 브라우저 음성으로 계속 동작) ──
  let voiceInfo = null;          // { voices, clips, count }
  let voiceLoading = null;
  let voiceLoadedAt = 0;
  function loadVoices({ force = false } = {}) {
    // 음성 파일은 나중에 추가될 수 있으므로 1분이 지나면 목록을 다시 확인
    if (!force && voiceInfo && Date.now() - voiceLoadedAt < 60000) return Promise.resolve(voiceInfo);
    if (voiceLoading) return voiceLoading;
    voiceLoading = (async () => {
      const [v, m] = await Promise.all([
        getJson(ep('voices'), { retries: 1 }).catch(() => null),
        getJson(ep('audio/manifest'), { retries: 1 }).catch(() => null),
      ]);
      voiceInfo = {
        voices: (v && v.voices) || (voiceInfo && voiceInfo.voices) || {},
        total: (v && v.clipCount) || (voiceInfo && voiceInfo.total) || 0,
        clips: (m && m.clips) || {},
        count: (m && m.count) || 0,
      };
      voiceLoadedAt = Date.now();
      return voiceInfo;
    })().finally(() => { voiceLoading = null; });
    return voiceLoading;
  }
  const audioUrl = (path) => ep(`audio/${path}`);

  function cacheInfo() {
    let count = 0, bytes = 0;
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith(CACHE)) { count++; bytes += (localStorage.getItem(k) || '').length * 2; }
      }
    } catch (e) { /* ignore */ }
    return { count, bytes };
  }
  function clearCache() {
    mem.clear();
    try {
      Object.keys(localStorage).filter((k) => k.startsWith(CACHE)).forEach((k) => localStorage.removeItem(k));
    } catch (e) { /* ignore */ }
  }

  return {
    getCatalog, getCourse, courseLoaded, courseSync, courseInfo, lessonMeta,
    getUnit, unitReady, getLesson, health, cacheInfo, clearCache, base, mode, isStatic,
    loadVoices, audioUrl,
    get catalog() { return catalog; },
    get voiceInfo() { return voiceInfo; },
  };
})();
