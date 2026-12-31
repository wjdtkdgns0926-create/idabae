/* =========================================================
 * 파이썬 실행기 (PyRun) — 화면 쪽 창구
 *   PyRun.warmup()                 미리 불러오기 (코드 문제가 보이면 호출)
 *   PyRun.run({code, stdin, tests, grade, timeoutMs}) → Promise<result>
 *   PyRun.status()                 'idle' | 'loading' | 'ready' | 'error'
 *   PyRun.onStatus(fn)             상태가 바뀔 때 알림
 * 처음 한 번 파이썬(약 13MB)을 내려받고, 그 뒤로는 브라우저가 기억해 빨라요.
 * 시간 제한을 넘기면(무한 반복 등) 워커를 끝내고 새로 만들어요.
 * ========================================================= */
const PyRun = (() => {
  let worker = null, state = 'idle', version = '', readyPromise = null;
  let seq = 0;
  const pending = new Map();
  const listeners = new Set();

  function setState(s) { state = s; listeners.forEach((fn) => { try { fn(s); } catch (e) { /* 무시 */ } }); }
  const abs = (u) => new URL(u, location.href).href;

  function boot() {
    if (readyPromise) return readyPromise;
    setState('loading');
    readyPromise = new Promise((resolve, reject) => {
      try {
        worker = new Worker(abs('js/py-worker.js'), { type: 'module' });
      } catch (e) { setState('error'); readyPromise = null; reject(e); return; }
      worker.onmessage = (e) => {
        const m = e.data;
        if (m.type === 'ready') { version = m.version; setState('ready'); resolve(); }
        else if (m.type === 'init-error') { setState('error'); readyPromise = null; reject(new Error(m.error)); }
        else if (m.type === 'result') {
          const p = pending.get(m.id);
          if (p) { pending.delete(m.id); clearTimeout(p.timer); p.resolve(m.result); }
        }
      };
      worker.onerror = (e) => { setState('error'); readyPromise = null; reject(new Error(e.message || '실행기를 불러오지 못했어요')); };
      let base = PY_CONFIG.indexURL;
      if (!base.endsWith('/')) base += '/';
      worker.postMessage({ type: 'init', indexURL: abs(base), harnessURL: abs('js/py_harness.py') });
    });
    return readyPromise;
  }

  function restart() {
    if (worker) worker.terminate();
    worker = null; readyPromise = null;
    pending.forEach((p) => clearTimeout(p.timer));
    pending.clear();
    setState('idle');
  }

  async function run(job) {
    await boot();
    const id = ++seq;
    const timeoutMs = job.timeoutMs || PY_CONFIG.timeoutMs;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        restart();                       // 멈춘 워커는 버리고 다음 실행 때 새로 만듦
        boot().catch(() => {});
        resolve({ stdout: '', tests: [], passed: false, timedOut: true,
          error: { type: 'Timeout', message: `${Math.round(timeoutMs / 1000)}초 안에 끝나지 않았어요`, line: null,
            hint: '반복이 끝나지 않는 것 같아요. while 조건에 쓴 값이 반복 안에서 바뀌는지 확인해 보세요.' } });
      }, timeoutMs);
      pending.set(id, { resolve, timer });
      worker.postMessage({ type: 'run', id, job: { code: job.code || '', stdin: job.stdin || '', tests: job.tests || [], grade: !!job.grade } });
    });
  }

  return {
    warmup: () => boot().catch(() => {}),
    run,
    status: () => state,
    version: () => version,
    onStatus: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
  };
})();
