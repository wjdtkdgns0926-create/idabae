/* =========================================================
 * 파이썬 실행 워커 (모듈 워커)
 * - 화면이 멈추지 않도록 Pyodide(브라우저용 CPython)를 별도 스레드에서 돌림
 * - 무한 반복 같은 경우는 화면 쪽(pyrun.js)이 시간 제한으로 이 워커를 끝내고 새로 만듦
 * 메시지: {type:'init', indexURL, harnessURL} → {type:'ready', version}
 *         {type:'run', id, job}               → {type:'result', id, result}
 * ========================================================= */
let py = null;
let runJob = null;

async function init(indexURL, harnessURL) {
  const { loadPyodide } = await import(indexURL + 'pyodide.mjs');
  py = await loadPyodide({ indexURL });
  const harness = await (await fetch(harnessURL)).text();
  py.FS.writeFile('/home/pyodide/idabae_harness.py', harness);
  py.runPython('import sys; sys.path.insert(0, "/home/pyodide"); import idabae_harness');
  runJob = py.globals.get('idabae_harness').run_job;
  return py.runPython('import sys; sys.version.split()[0]');
}

self.onmessage = async (e) => {
  const m = e.data;
  try {
    if (m.type === 'init') {
      const version = await init(m.indexURL, m.harnessURL);
      self.postMessage({ type: 'ready', version });
    } else if (m.type === 'run') {
      const out = runJob(JSON.stringify(m.job));
      self.postMessage({ type: 'result', id: m.id, result: JSON.parse(out) });
    }
  } catch (err) {
    self.postMessage({ type: m.type === 'init' ? 'init-error' : 'result', id: m.id,
      error: String(err && err.message || err),
      result: { stdout: '', error: { type: 'InternalError', message: String(err && err.message || err), line: null, hint: '실행기에서 문제가 생겼어요. 다시 시도해 보세요.' }, tests: [], passed: false } });
  }
};
