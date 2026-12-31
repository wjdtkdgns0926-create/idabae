/* =========================================================
 * 문제 유형별 화면 (Exercises)
 *   concept : 개념 카드 / 보충 노트
 *   mcq     : 객관식
 *   output  : 실행 결과 맞히기
 *   fill    : 코드 빈칸 채우기 (타일을 눌러 채움)
 *   order   : 코드 줄 순서 맞추기 (듀오링고 단어 타일 방식)
 *   ox      : O/X
 *   spot    : 코드·로그·설정에서 문제 있는 줄 찾기
 *   terminal: 모의 터미널 (다음에 입력할 명령 고르기)
 *   code    : 직접 쓰고 실행하기 (브라우저 안 파이썬 · 숨은 테스트로 채점)
 *             mode: write(직접 쓰기) · fix(고쳐서 통과) · run(실행해 보기)
 *             project: {key, step, append} 이면 앞 단계에서 내가 쓴 코드에 이어 써요
 *
 * 모든 유형은 같은 모양의 객체를 돌려줍니다:
 *   { el, isConcept, ready(), check() → {correct, answerText, code}, lock(result), key(event) }
 * ========================================================= */

const Exercises = (() => {
  const esc = Fmt.esc;
  const LABEL = {
    mcq: '알맞은 답을 고르세요',
    output: '실행 결과를 맞혀 보세요',
    fill: '빈칸을 채우세요',
    order: '순서대로 배열하세요',
    ox: '맞으면 O, 틀리면 X',
    spot: '문제가 있는 줄을 고르세요',
    terminal: '모의 실습 · 알맞은 명령을 고르세요',
    code: '코드를 직접 써 보세요',
  };
  const CODE_LABEL = { write: '직접 써 보기 · 테스트를 통과시키세요', fix: 'AI 코드 고치기 · 테스트를 통과시키세요', run: '실행해 보기 · 바꿔 가며 돌려 보세요' };

  function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }
  function shuffledNotSame(arr, isSame) {
    if (arr.length < 2) return arr.slice();
    let a, tries = 0;
    do { a = shuffle(arr); tries++; } while (isSame(a) && tries < 20);
    return a;
  }
  const looksLikeCode = (s) => !/[가-힣]/.test(s);
  const head = (ex) => `<div class="ex-kind">${LABEL[ex.type]}</div><h2 class="ex-prompt">${Fmt.md(ex.prompt)}</h2>`;
  const make = (cls, html) => {
    const el = document.createElement('div');
    el.className = `ex ${cls}`;
    el.innerHTML = html;
    return el;
  };

  // ── 개념 카드 ─────────────────────────────
  function concept(ex) {
    const isColumn = ex.variant === 'column', isTrivia = ex.variant === 'trivia';
    const el = make(`ex-concept${isColumn ? ' is-column' : ''}${isTrivia ? ' is-trivia' : ''}`,
      `<div class="concept-badge">${isTrivia ? Icon('info', 14) + '토막 상식' : isColumn ? Icon('note', 14) + '보충 노트' : Icon('bulb', 14) + '새 개념'}</div>
       <h2 class="concept-title">${esc(ex.title)}</h2>
       <div class="concept-body">${Fmt.md(ex.body)}</div>
       ${ex.code ? Fmt.block(ex.code) : ''}`);
    return { el, isConcept: true, ready: () => true, check: () => ({ correct: true }), lock() {}, key: () => false };
  }

  // ── 객관식 / 실행 결과 ─────────────────────
  function choice(ex, onChange) {
    const order = shuffle(ex.choices.map((_, i) => i));
    const grid = ex.type === 'output' && ex.choices.every((c) => c.length <= 14);
    const el = make(`ex-${ex.type}`,
      head(ex) + (ex.code ? Fmt.block(ex.code) : '') +
      `<div class="choices${grid ? ' grid' : ''}">` +
      order.map((ci, k) => `
        <button class="choice${looksLikeCode(ex.choices[ci]) ? ' mono' : ''}" data-ci="${ci}">
          <span class="choice-key">${k + 1}</span>
          <span class="choice-text">${esc(ex.choices[ci])}</span>
        </button>`).join('') +
      `</div>`);

    const btns = [...el.querySelectorAll('.choice')];
    let selected = null, locked = false;
    function pick(ci) {
      if (locked) return;
      selected = ci;
      btns.forEach((b) => b.classList.toggle('selected', +b.dataset.ci === ci));
      Sound.play('tap');
      onChange();
    }
    btns.forEach((b) => b.addEventListener('click', () => pick(+b.dataset.ci)));

    return {
      el,
      ready: () => selected !== null,
      check: () => ({
        correct: selected === ex.answer,
        answerText: ex.choices[ex.answer],
        whyWrong: ex.whyWrong && selected !== ex.answer ? ex.whyWrong[selected] || ex.whyWrong[String(selected)] || '' : '',
        code: looksLikeCode(ex.choices[ex.answer]),
      }),
      lock(r) {
        locked = true;
        btns.forEach((b) => {
          b.disabled = true;
          const ci = +b.dataset.ci;
          if (ci === selected) b.classList.add(r.correct ? 'is-correct' : 'is-wrong');
          else if (ci === ex.answer && !r.correct) b.classList.add('is-answer');
        });
      },
      key(e) {
        const n = parseInt(e.key, 10);
        if (n >= 1 && n <= order.length) { pick(order[n - 1]); return true; }
        return false;
      },
    };
  }

  // ── 빈칸 채우기 ───────────────────────────
  function fill(ex, onChange) {
    const tiles = shuffle(ex.tiles.map((t, i) => ({ t, i })));
    const slots = ex.answer.map(() => null);      // 각 빈칸에 들어간 타일 번호
    const el = make('ex-fill',
      head(ex) +
      `<pre class="code">${Fmt.codeWithBlanks(ex.code)}</pre>
       <div class="tile-bank">${tiles.map((x) =>
        `<button class="tile" data-ti="${x.i}">${esc(x.t)}</button>`).join('')}</div>`);

    const blankEls = [...el.querySelectorAll('.blank')];
    const tileEls = [...el.querySelectorAll('.tile')];
    let locked = false;

    function render() {
      const nextEmpty = slots.indexOf(null);
      blankEls.forEach((b, k) => {
        const ti = slots[k];
        b.textContent = ti === null ? '' : ex.tiles[ti];
        b.classList.toggle('filled', ti !== null);
        b.classList.toggle('next', k === nextEmpty);
      });
      tileEls.forEach((t) => t.classList.toggle('used', slots.includes(+t.dataset.ti)));
      onChange();
    }
    function put(ti) {
      if (locked || slots.includes(ti)) return;
      const k = slots.indexOf(null);
      if (k < 0) return;
      slots[k] = ti;
      Sound.play('tap');
      render();
    }
    function take(k) {
      if (locked || slots[k] === null) return;
      slots[k] = null;
      render();
    }
    tileEls.forEach((t) => t.addEventListener('click', () => put(+t.dataset.ti)));
    blankEls.forEach((b, k) => b.addEventListener('click', () => take(k)));
    render();

    const answerCode = () => { let i = 0; return ex.code.replace(/___/g, () => ex.answer[i++]); };

    return {
      el,
      ready: () => !slots.includes(null),
      check() {
        const vals = slots.map((ti) => ex.tiles[ti]);
        return { correct: vals.every((v, k) => v === ex.answer[k]), answerText: answerCode(), code: true };
      },
      lock() {
        locked = true;
        blankEls.forEach((b, k) => b.classList.add(ex.tiles[slots[k]] === ex.answer[k] ? 'is-correct' : 'is-wrong'));
        tileEls.forEach((t) => { t.disabled = true; });
      },
      key(e) {
        const n = parseInt(e.key, 10);
        if (n >= 1 && n <= tiles.length) { put(tiles[n - 1].i); return true; }
        if (e.key === 'Backspace') {
          for (let k = slots.length - 1; k >= 0; k--) if (slots[k] !== null) { take(k); break; }
          return true;
        }
        return false;
      },
    };
  }

  // ── 순서 맞추기 ───────────────────────────
  function order(ex, onChange) {
    const lines = ex.lines.map((t, i) => ({ t, i }));
    const bank = shuffledNotSame(lines, (a) => a.every((x, k) => x.t === ex.lines[k]));
    // 한 덩어리로 감싸야 줄 앞 들여쓰기(공백)가 사라지지 않음
    const show = (t) => `<span class="line-code">${ex.mono ? Fmt.highlight(t) : esc(t)}</span>`;
    const placed = [];                     // 놓은 줄 번호(lines의 i)
    const el = make(`ex-order${ex.mono ? ' is-mono' : ''}`,
      head(ex) +
      `<div class="order-answer"></div>
       <div class="order-bank">${bank.map((x) =>
        `<button class="line-tile" data-li="${x.i}">${show(x.t)}</button>`).join('')}</div>`);

    const $ans = el.querySelector('.order-answer');
    const bankEls = [...el.querySelectorAll('.order-bank .line-tile')];
    let locked = false;

    function render() {
      $ans.innerHTML =
        placed.map((li, k) => `<button class="line-tile placed" data-k="${k}"><span class="line-no">${k + 1}</span>${show(lines[li].t)}</button>`).join('') +
        Array(lines.length - placed.length).fill('<div class="line-slot"></div>').join('');
      $ans.querySelectorAll('.placed').forEach((b) => b.addEventListener('click', () => {
        if (locked) return;
        placed.splice(+b.dataset.k, 1);
        render();
      }));
      bankEls.forEach((b) => b.classList.toggle('used', placed.includes(+b.dataset.li)));
      onChange();
    }
    function put(li) {
      if (locked || placed.includes(li)) return;
      placed.push(li);
      Sound.play('tap');
      render();
    }
    bankEls.forEach((b) => b.addEventListener('click', () => put(+b.dataset.li)));
    render();

    return {
      el,
      ready: () => placed.length === lines.length,
      check: () => ({
        correct: placed.every((li, k) => lines[li].t === ex.lines[k]),
        answerText: ex.lines.join(ex.mono ? '\n' : ' → '),
        code: ex.mono,
      }),
      lock() {
        locked = true;
        [...$ans.querySelectorAll('.placed')].forEach((b, k) =>
          b.classList.add(lines[placed[k]].t === ex.lines[k] ? 'is-correct' : 'is-wrong'));
        bankEls.forEach((b) => { b.disabled = true; });
        $ans.querySelectorAll('button').forEach((b) => { b.disabled = true; });
      },
      key(e) {
        const n = parseInt(e.key, 10);
        if (n >= 1 && n <= bank.length) { put(bank[n - 1].i); return true; }
        if (e.key === 'Backspace' && placed.length) { placed.pop(); render(); return true; }
        return false;
      },
    };
  }

  // ── O/X ───────────────────────────────────
  function ox(ex, onChange) {
    const el = make('ex-ox', head(ex) + `
      <div class="ox-choices">
        <button class="ox-btn ox-o" data-v="1"><span class="ox-mark">O</span><span>맞아요</span></button>
        <button class="ox-btn ox-x" data-v="0"><span class="ox-mark">X</span><span>아니에요</span></button>
      </div>`);
    const btns = [...el.querySelectorAll('.ox-btn')];
    let sel = null, locked = false;
    function pick(v) {
      if (locked) return;
      sel = v;
      btns.forEach((b) => b.classList.toggle('selected', (b.dataset.v === '1') === v));
      Sound.play('tap');
      onChange();
    }
    btns.forEach((b) => b.addEventListener('click', () => pick(b.dataset.v === '1')));
    return {
      el,
      ready: () => sel !== null,
      check: () => ({ correct: sel === ex.answer, answerText: ex.answer ? 'O (맞아요)' : 'X (아니에요)' }),
      lock(r) {
        locked = true;
        btns.forEach((b) => {
          b.disabled = true;
          if ((b.dataset.v === '1') === sel) b.classList.add(r.correct ? 'is-correct' : 'is-wrong');
        });
      },
      key(e) {
        const k = e.key.toLowerCase();
        if (k === '1' || k === 'o') { pick(true); return true; }
        if (k === '2' || k === 'x') { pick(false); return true; }
        return false;
      },
    };
  }

  // ── 줄 찾기 (코드·로그·설정) ──────────────────
  function spot(ex, onChange) {
    const multi = ex.answer.length > 1;
    const show = (t) => (ex.variant === 'code' ? Fmt.highlight(t) : esc(t));
    const el = make(`ex-spot is-${ex.variant}`, head(ex) +
      (multi ? `<div class="spot-hint">해당하는 줄을 모두 고르세요 (${ex.answer.length}개)</div>` : '') +
      `<div class="spot-box">${ex.lines.map((t, i) =>
        `<button class="spot-line" data-i="${i}"><span class="spot-no">${i + 1}</span><span class="spot-text">${show(t)}</span></button>`).join('')}</div>`);
    const rows = [...el.querySelectorAll('.spot-line')];
    const sel = new Set();
    let locked = false;
    function toggle(i) {
      if (locked) return;
      if (multi) { sel.has(i) ? sel.delete(i) : sel.add(i); }
      else { sel.clear(); sel.add(i); }
      rows.forEach((r) => r.classList.toggle('selected', sel.has(+r.dataset.i)));
      Sound.play('tap');
      onChange();
    }
    rows.forEach((r) => r.addEventListener('click', () => toggle(+r.dataset.i)));
    const same = () => sel.size === ex.answer.length && ex.answer.every((a) => sel.has(a));
    return {
      el,
      ready: () => sel.size > 0,
      check: () => ({
        correct: same(),
        answerText: ex.answer.map((a) => `${a + 1}번 줄: ${ex.lines[a].trim()}`).join('\n'),
        code: true,
      }),
      lock() {
        locked = true;
        rows.forEach((r) => {
          const i = +r.dataset.i;
          r.disabled = true;
          if (sel.has(i)) r.classList.add(ex.answer.includes(i) ? 'is-correct' : 'is-wrong');
          else if (ex.answer.includes(i)) r.classList.add('is-answer');
        });
      },
      key(e) {
        const n = parseInt(e.key, 10);
        if (n >= 1 && n <= rows.length) { toggle(n - 1); return true; }
        return false;
      },
    };
  }

  // ── 모의 터미널 ────────────────────────────
  function terminal(ex, onChange) {
    const order = shuffle(ex.choices.map((_, i) => i));
    const screen = ex.screen.map((ln) => (ln.startsWith('$ ')
      ? `<div class="t-cmd"><span class="t-ps">$</span> ${esc(ln.slice(2))}</div>`
      : `<div class="t-out">${esc(ln)}</div>`)).join('');
    const el = make('ex-terminal', head(ex) + `
      <div class="term">
        <div class="term-bar"><i></i><i></i><i></i><span>student@lab-server</span></div>
        <div class="term-body">${screen}<div class="t-cmd t-now"><span class="t-ps">$</span> <span class="t-typed"></span><span class="t-cursor">▌</span></div></div>
      </div>
      <div class="cmd-choices">${order.map((ci, k) =>
        `<button class="cmd-choice" data-ci="${ci}"><span class="choice-key">${k + 1}</span><code>${esc(ex.choices[ci])}</code></button>`).join('')}</div>`);
    const btns = [...el.querySelectorAll('.cmd-choice')];
    const $typed = el.querySelector('.t-typed');
    const $body = el.querySelector('.term-body');
    let sel = null, locked = false;
    function pick(ci) {
      if (locked) return;
      sel = ci;
      btns.forEach((b) => b.classList.toggle('selected', +b.dataset.ci === ci));
      $typed.textContent = ex.choices[ci];
      Sound.play('tap');
      onChange();
    }
    btns.forEach((b) => b.addEventListener('click', () => pick(+b.dataset.ci)));
    return {
      el,
      ready: () => sel !== null,
      check: () => ({ correct: sel === ex.answer, answerText: '$ ' + ex.choices[ex.answer], code: true }),
      lock(r) {
        locked = true;
        el.querySelector('.t-cursor').remove();
        btns.forEach((b) => {
          b.disabled = true;
          const ci = +b.dataset.ci;
          if (ci === sel) b.classList.add(r.correct ? 'is-correct' : 'is-wrong');
        });
        const outDiv = document.createElement('div');
        outDiv.className = r.correct ? 't-result' : 't-result t-fail';
        outDiv.textContent = r.correct ? ex.result : '(이 명령으로는 원하는 결과를 얻을 수 없어요)';
        $body.append(outDiv);
      },
      key(e) {
        const n = parseInt(e.key, 10);
        if (n >= 1 && n <= order.length) { pick(order[n - 1]); return true; }
        return false;
      },
    };
  }


  // ── 직접 쓰고 실행하기 (브라우저 안 파이썬) ─────────────
  function code(ex, onChange) {
    const mode = ex.mode || 'write';
    const graded = mode !== 'run';
    const proj = ex.project || null;
    const tests = ex.tests || [];
    // 시작 코드: 프로젝트면 바로 앞 단계에서 내가 통과시킨 코드에 이어 쓰기
    let carried = false;
    function starterCode() {
      if (proj) {
        const saved = Store.projectCode(proj.key);
        if (saved && saved.step === proj.step - 1 && saved.code) {
          carried = true;
          return saved.code.replace(/\s+$/, '') + (proj.append ? '\n\n' + proj.append.replace(/\s+$/, '') : '') + '\n';
        }
      }
      return ex.starter || '';
    }
    const initial = starterCode();
    const draft = Store.draft(ex.id);
    const kindLabel = proj ? `프로젝트 · ${esc(proj.title || '')} ${proj.step}단계` : CODE_LABEL[mode];
    const visibleTests = tests.filter((t) => !t.hidden);
    const hiddenCount = tests.length - visibleTests.length;
    const el = make(`ex-code is-${mode}`, `
      <div class="ex-kind">${kindLabel}</div>
      <h2 class="ex-prompt">${Fmt.md(ex.prompt)}</h2>
      ${proj && carried ? `<div class="code-note">${Icon('check-circle', 14)} 앞 단계에서 내가 쓴 코드에 이어서 써요</div>` : ''}
      ${graded && tests.length ? `<div class="code-checks"><div class="cc-title">통과해야 할 테스트</div>
        <ul>${visibleTests.map((t, i) => `<li data-ti="${tests.indexOf(t)}"><span class="cc-mark"></span>${esc(t.label)}</li>`).join('')}
        ${hiddenCount ? `<li class="cc-hidden" data-hidden="1"><span class="cc-mark"></span>숨은 테스트 ${hiddenCount}개</li>` : ''}</ul></div>` : ''}
      <div class="editor">
        <div class="ed-bar"><span class="ed-file">main.py</span><span class="py-status"></span></div>
        <div class="ed-wrap"><pre class="ed-lines" aria-hidden="true"></pre>
          <textarea class="ed-text" spellcheck="false" autocapitalize="off" autocomplete="off" autocorrect="off" wrap="off" aria-label="코드 편집기"></textarea></div>
        <div class="ed-keys">${['⇥', ':', '(', ')', '[', ']', '"', "'", '=', '_', '#'].map((k) => `<button class="ed-key" data-k="${esc(k)}" tabindex="-1">${esc(k)}</button>`).join('')}</div>
      </div>
      ${ex.stdin ? `<div class="code-stdin">${Icon('info', 14)} 실행하면 input()에 차례로 들어가는 값: <code>${esc(ex.stdin.split('\n').join(' · '))}</code></div>` : ''}
      <div class="code-actions">
        <button class="btn btn-ghost js-run">${Icon('play', 16)} 실행</button>
        ${graded ? `<button class="btn btn-primary js-grade">${Icon('check', 16)} 채점</button>` : ''}
        <button class="btn btn-ghost js-reset" title="처음 코드로">${Icon('refresh', 16)}</button>
        ${(ex.hints || []).length ? `<button class="btn btn-ghost js-hint">${Icon('bulb', 16)} 힌트</button>` : ''}
      </div>
      <div class="code-hints"></div>
      <div class="console" hidden><div class="con-title">실행 결과</div><pre class="con-out"></pre><div class="con-err"></div></div>
      <div class="code-solution" hidden></div>`);

    const $ta = el.querySelector('.ed-text'), $ln = el.querySelector('.ed-lines');
    const $con = el.querySelector('.console'), $out = el.querySelector('.con-out'), $err = el.querySelector('.con-err');
    const $status = el.querySelector('.py-status'), $hints = el.querySelector('.code-hints'), $sol = el.querySelector('.code-solution');
    const btnRun = el.querySelector('.js-run'), btnGrade = el.querySelector('.js-grade');
    $ta.value = draft != null ? draft : initial;
    let ran = false, gradedOnce = false, lastPass = false, busy = false, locked = false, fails = 0, hintShown = 0;

    function lines() {
      const n = $ta.value.split('\n').length;
      $ln.textContent = Array.from({ length: n }, (_, i) => i + 1).join('\n');
    }
    function markErrLine(line) {
      const n = $ta.value.split('\n').length;
      $ln.innerHTML = Array.from({ length: n }, (_, i) => (i + 1 === line ? `<b class="err-line">${i + 1}</b>` : String(i + 1))).join('\n');
    }
    lines();
    $ta.addEventListener('input', () => { lines(); Store.draft(ex.id, $ta.value); if (graded) { lastPass = false; } });
    $ta.addEventListener('scroll', () => { $ln.scrollTop = $ta.scrollTop; });

    // 편집 도우미: Tab=빈칸 4개, Shift+Tab=내어쓰기, Enter=들여쓰기 유지(콜론 뒤면 4칸 더), Ctrl+Enter=실행
    function insert(text) {
      const a = $ta.selectionStart, b = $ta.selectionEnd;
      $ta.setRangeText(text, a, b, 'end');
      $ta.dispatchEvent(new Event('input'));
      $ta.focus();
    }
    $ta.addEventListener('keydown', (e) => {
      if (locked) return;
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); e.stopPropagation(); doRun(false); return; }
      if (e.key === 'Tab') {
        e.preventDefault();
        const a = $ta.selectionStart, v = $ta.value, ls = v.lastIndexOf('\n', a - 1) + 1;
        if (e.shiftKey) {
          const m = v.slice(ls).match(/^ {1,4}/);
          if (m) { $ta.setRangeText('', ls, ls + m[0].length, 'end'); $ta.dispatchEvent(new Event('input')); }
        } else insert('    ');
        return;
      }
      if (e.key === 'Enter' && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        const a = $ta.selectionStart, v = $ta.value, ls = v.lastIndexOf('\n', a - 1) + 1;
        const cur = v.slice(ls, a), ind = cur.match(/^ */)[0];
        insert('\n' + ind + (/:\s*(#.*)?$/.test(cur) ? '    ' : ''));
      }
    });
    el.querySelectorAll('.ed-key').forEach((b) => b.addEventListener('mousedown', (e) => {
      e.preventDefault();
      if (locked) return;
      insert(b.dataset.k === '⇥' ? '    ' : b.dataset.k);
    }));

    // 실행기 상태 표시
    const showStatus = (st) => {
      $status.textContent = { idle: '', loading: '파이썬 준비 중…', ready: '파이썬 준비됨', error: '파이썬을 불러오지 못했어요' }[st] || '';
      $status.className = `py-status is-${st}`;
    };
    showStatus(PyRun.status());
    const off = PyRun.onStatus(showStatus);
    PyRun.warmup();

    function render(r, grading) {
      $con.hidden = false;
      $out.textContent = r.stdout || (r.error ? '' : '(출력 없음)');
      $err.innerHTML = '';
      markErrLine(r.error && r.error.line);
      if (r.error) {
        $err.innerHTML = `<div class="err-head">${Icon('alert', 16)}<b>${esc(r.error.type)}</b>${r.error.line ? ` · ${r.error.line}번 줄` : ''}</div>
          ${r.error.message ? `<div class="err-msg">${esc(r.error.message)}</div>` : ''}
          ${r.error.hint ? `<div class="err-hint">${esc(r.error.hint)}</div>` : ''}`;
      }
      if (grading) {
        const items = el.querySelectorAll('.code-checks li[data-ti]');
        items.forEach((li) => {
          const t = r.tests[+li.dataset.ti];
          li.classList.toggle('ok', !!(t && t.ok));
          li.classList.toggle('bad', !!(t && !t.ok));
          const old = li.querySelector('.cc-detail'); if (old) old.remove();
          if (t && !t.ok && t.detail) li.insertAdjacentHTML('beforeend', `<div class="cc-detail">${esc(t.detail)}</div>`);
        });
        const hid = el.querySelector('.code-checks li[data-hidden]');
        if (hid) {
          const hs = tests.map((t, i) => (t.hidden ? r.tests[i] : null)).filter(Boolean);
          const allOk = hs.length && hs.every((t) => t.ok);
          hid.classList.toggle('ok', !!allOk); hid.classList.toggle('bad', !allOk);
        }
      }
    }

    async function doRun(grading) {
      if (busy || locked) return;
      busy = true;
      btnRun.disabled = true; if (btnGrade) btnGrade.disabled = true;
      const label = grading ? btnGrade : btnRun;
      const old = label.innerHTML;
      label.innerHTML = `<span class="spin"></span> ${PyRun.status() === 'ready' ? (grading ? '채점 중' : '실행 중') : '파이썬 준비 중'}`;
      let r;
      try {
        r = await PyRun.run({ code: $ta.value, stdin: ex.stdin || '', tests, grade: grading });
      } catch (e) {
        r = { stdout: '', tests: [], passed: false, error: { type: '실행기 오류', message: String(e.message || e), line: null, hint: '인터넷 연결이나 브라우저를 확인하고 다시 시도해 보세요.' } };
      }
      busy = false;
      label.innerHTML = old;
      btnRun.disabled = false; if (btnGrade) btnGrade.disabled = false;
      render(r, grading);
      ran = true;
      if (grading) {
        gradedOnce = true;
        lastPass = !!r.passed;
        if (lastPass) Sound.play('correct');
        else {
          fails++;
          if (fails >= 2 && ex.solution && $sol.hidden) {
            $sol.hidden = false;
            $sol.innerHTML = `<button class="btn btn-ghost js-sol">${Icon('eye', 16)} 정답 코드 보기</button>`;
            $sol.querySelector('.js-sol').addEventListener('click', () => {
              $sol.innerHTML = `<div class="con-title">정답 코드 예시</div>${Fmt.block(ex.solution)}<div class="sol-note">그대로 옮겨 쓰기보다, 내 코드와 어디가 다른지 비교해 보세요.</div>`;
            });
          }
        }
      }
      onChange();
    }
    btnRun.addEventListener('click', () => doRun(false));
    if (btnGrade) btnGrade.addEventListener('click', () => doRun(true));
    el.querySelector('.js-reset').addEventListener('click', () => {
      if (locked) return;
      $ta.value = initial; Store.draft(ex.id, null); lines(); lastPass = false; onChange();
    });
    const btnHint = el.querySelector('.js-hint');
    if (btnHint) btnHint.addEventListener('click', () => {
      if (hintShown >= ex.hints.length) return;
      $hints.insertAdjacentHTML('beforeend', `<div class="hint">${Icon('bulb', 14)}<div>${Fmt.md(ex.hints[hintShown])}</div></div>`);
      hintShown++;
      if (hintShown >= ex.hints.length) btnHint.disabled = true;
    });

    return {
      el,
      ready: () => !busy && (graded ? gradedOnce : ran),
      check() {
        const correct = graded ? lastPass : true;
        if (correct) {
          Store.draft(ex.id, null);
          if (proj) Store.saveProject(proj.key, proj.step, $ta.value);
        }
        return { correct, answerText: ex.solution || '', code: true };
      },
      lock() {
        locked = true;
        $ta.readOnly = true;
        el.querySelectorAll('.code-actions button, .ed-key').forEach((b) => { b.disabled = true; });
        off();
      },
      key: () => false,
    };
  }

  function create(ex, onChange) {
    switch (ex.type) {
      case 'concept': return concept(ex);
      case 'mcq':
      case 'output': return choice(ex, onChange);
      case 'fill': return fill(ex, onChange);
      case 'order': return order(ex, onChange);
      case 'ox': return ox(ex, onChange);
      case 'spot': return spot(ex, onChange);
      case 'terminal': return terminal(ex, onChange);
      case 'code': return code(ex, onChange);
      default: throw new Error(`알 수 없는 문제 유형: ${ex.type}`);
    }
  }

  return { create, shuffle };
})();
