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
  };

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
      default: throw new Error(`알 수 없는 문제 유형: ${ex.type}`);
    }
  }

  return { create, shuffle };
})();
