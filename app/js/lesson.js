/* =========================================================
 * 레슨 진행 엔진 (LessonPlayer)
 * - 문제를 하나씩 보여 주고 [확인] → 정답/오답 피드백 → [계속]
 * - 틀린 문제는 레슨 끝에 다시 나옴(맞혀야 끝남) + 오답 노트에 저장
 * - 레슨/단원 평가에서는 틀리면 하트 -1, 하트가 0이면 중단
 *
 * session = { mode: 'lesson'|'quiz'|'review'|'practice', courseId, lessonId, title, summary,
 *             items: [{ ex, courseId, unitId, lessonId }],
 *             afterComplete?: () => '완료 화면에 덧붙일 HTML' }
 * ========================================================= */

const LessonPlayer = (() => {
  const PRAISE = ['정답이에요!', '훌륭해요!', '완벽해요!', '좋아요!', '잘했어요!'];
  const pick = (a) => a[Math.floor(Math.random() * a.length)];
  let active = null;   // 지금 화면의 문제 (자동 테스트·디버깅용)

  function start(root, session, { onExit }) {
    const usesHearts = session.mode === 'lesson' || session.mode === 'quiz';
    const isMedia = session.mode === 'media';   // 쉬어 가는 레슨 뒤의 확인 문제
    const queue = session.items.map((it) => ({ ...it, retry: false }));
    const total = queue.length;
    const questionCount = queue.filter((it) => it.ex.type !== 'concept').length;
    const wrongIds = new Set();
    const startedAt = Date.now();
    let passed = 0, firstTryCorrect = 0, mistakes = 0;
    let cur = null, view = null, phase = 'answer', finished = false;

    root.innerHTML = `
      <div class="lesson">
        <header class="lesson-top">
          <button class="icon-btn js-quit" aria-label="그만두기">${Icon('close', 22)}</button>
          <div class="progress"><div class="progress-bar"></div></div>
          <div class="lesson-hearts${usesHearts ? '' : ' is-free'}" title="${usesHearts ? '틀리면 하트 -1' : '연습 중에는 하트가 줄지 않아요'}">
            ${Icon('heart', 20)}<b class="js-hearts"></b>
          </div>
        </header>
        <main class="lesson-body"></main>
        <footer class="lesson-foot">
          <div class="foot-inner">
            <div class="feedback"></div>
            <button class="btn btn-primary js-main" disabled>확인</button>
          </div>
        </footer>
      </div>`;

    const $ = (sel) => root.querySelector(sel);
    const $body = $('.lesson-body'), $foot = $('.lesson-foot'), $feedback = $('.feedback');
    const $btn = $('.js-main'), $bar = $('.progress-bar'), $hearts = $('.js-hearts');

    function updateTop() {
      $bar.style.width = `${total ? (passed / total) * 100 : 100}%`;
      $hearts.textContent = Store.hearts();
    }

    function setFoot(state) {
      $foot.classList.remove('is-correct', 'is-wrong');
      if (state) $foot.classList.add(state);
      $btn.classList.toggle('btn-danger', state === 'is-wrong');
      $btn.classList.toggle('btn-primary', state !== 'is-wrong');
    }

    function next() {
      if (!queue.length) return finish();
      cur = queue.shift();
      active = cur.ex;
      view = null;
      view = Exercises.create(cur.ex, onChange);
      $body.innerHTML = '';
      if (cur.retry) {
        const tag = document.createElement('div');
        tag.className = 'retry-tag';
        tag.textContent = '다시 나온 문제 · 앞에서 틀렸어요';
        $body.append(tag);
      }
      $body.append(view.el);
      $body.scrollTop = 0;
      phase = 'answer';
      setFoot(null);
      $feedback.innerHTML = '';
      $btn.textContent = view.isConcept ? '계속' : '확인';
      $btn.disabled = !view.ready();
      updateTop();
    }

    function onChange() {
      // 문제 화면이 만들어지는 도중에도 불릴 수 있어 view가 아직 없으면 건너뜀
      if (phase === 'answer' && view) $btn.disabled = !view.ready();
    }

    function check() {
      if (view.isConcept) { passed++; next(); return; }
      const r = view.check();
      view.lock(r);
      const ex = cur.ex;
      if (r.correct) {
        passed++;
        if (!wrongIds.has(ex.id)) firstTryCorrect++;
        if (session.mode === 'review') Store.removeMistake(cur.courseId, ex.id);
        Sound.play('correct');
        setFoot('is-correct');
        $feedback.innerHTML = `
          <div class="fb-title">${Icon('check-circle', 24)}<span>${pick(PRAISE)}</span></div>
          ${cur.retry ? '' : `<div class="fb-explain">${Fmt.md(ex.explain || '')}</div>`}`;
      } else {
        mistakes++;
        wrongIds.add(ex.id);
        Store.addMistake({ courseId: cur.courseId, exId: ex.id, unitId: cur.unitId, lessonId: cur.lessonId });
        if (usesHearts) Store.loseHeart();
        queue.push({ ...cur, retry: true });
        Sound.play('wrong');
        setFoot('is-wrong');
        $feedback.innerHTML = `
          <div class="fb-title">${Icon('x-circle', 24)}<span>아쉬워요</span></div>
          <div class="fb-answer"><span>정답</span>${r.code ? `<pre class="code small">${Fmt.highlight(r.answerText)}</pre>` : `<b>${Fmt.esc(r.answerText)}</b>`}</div>
          ${r.whyWrong ? `<div class="fb-why">${Icon('alert', 16)}<div>${Fmt.md(r.whyWrong)}</div></div>` : ''}
          <div class="fb-explain">${Fmt.md(ex.explain || '')}</div>`;
      }
      phase = 'feedback';
      $btn.textContent = '계속';
      $btn.disabled = false;
      updateTop();
      $foot.scrollIntoView({ block: 'end' });
    }

    function proceed() {
      if (usesHearts && Store.hearts() <= 0) return outOfHearts();
      next();
    }

    function onMain() {
      if (finished) return;
      if (phase === 'answer') { if (view.ready()) check(); }
      else proceed();
    }
    $btn.addEventListener('click', onMain);

    function outOfHearts() {
      finished = true;
      const mins = Math.ceil(Store.nextHeartMs() / 60000);
      $body.innerHTML = `
        <div class="center-msg">
          <div class="big-icon tone-bad">${Icon('heart-off', 32)}</div>
          <h2>하트를 모두 잃었어요</h2>
          <p>${mins}분 뒤에 하트가 1개 차요.<br>복습이나 연습을 끝내면 하트를 바로 받을 수 있어요.</p>
        </div>`;
      setFoot(null);
      $feedback.innerHTML = '';
      $btn.textContent = '복습하고 하트 받기';
      $btn.disabled = false;
      $btn.replaceWith($btn.cloneNode(true));
      root.querySelector('.js-main').addEventListener('click', () => { location.hash = '#/review'; });
    }

    function finish() {
      finished = true;
      const perfect = mistakes === 0 && questionCount > 0;
      let xp;
      if (session.mode === 'lesson') xp = RULES.xpLesson + (perfect ? RULES.xpPerfectBonus : 0);
      else if (session.mode === 'quiz') xp = RULES.xpQuiz + (perfect ? RULES.xpPerfectBonus : 0);
      else if (isMedia) xp = RULES.xpMedia;
      else xp = RULES.xpPractice;

      if (session.lessonId && (usesHearts || isMedia)) Store.completeLesson(session.courseId, session.lessonId, mistakes);
      const heartReward = !usesHearts && !isMedia;   // 복습·연습만 하트 +1
      if (heartReward) Store.addHearts(1);
      const { streakUp, streak } = Store.addXp(xp);
      const accuracy = questionCount ? Math.round((firstTryCorrect / questionCount) * 100) : 100;
      Sound.play('complete');

      const titles = { lesson: '레슨 완료!', quiz: `${session.title} 통과!`, review: '오답 복습 완료!', practice: '연습 완료!', media: session.doneTitle || '완료!' };
      const extra = session.afterComplete ? session.afterComplete() : '';
      $bar.style.width = '100%';
      $body.innerHTML = `
        <div class="complete">
          <div class="big-icon ${!isMedia && perfect ? 'tone-gold' : 'tone-acc'} bounce">${Icon(isMedia ? (session.doneIcon || 'sparkle') : perfect ? 'trophy' : 'check-circle', 34)}</div>
          <h1>${titles[session.mode]}</h1>
          ${perfect && !isMedia ? '<p class="perfect">한 번도 틀리지 않았어요! 보너스 XP +' + RULES.xpPerfectBonus + '</p>' : ''}
          <div class="stat-row">
            <div class="stat stat-gold"><div class="stat-label">획득 XP</div><div class="stat-val"><span class="js-count">0</span></div></div>
            <div class="stat stat-green"><div class="stat-label">정확도</div><div class="stat-val">${questionCount ? accuracy + '%' : '—'}</div></div>
            <div class="stat stat-blue"><div class="stat-label">학습 시간</div><div class="stat-val">${Fmt.duration(Date.now() - startedAt)}</div></div>
          </div>
          ${heartReward ? `<div class="reward-line">${Icon('heart', 16)} 하트 +1</div>` : ''}
          ${extra || ''}
          ${streakUp ? `<div class="streak-banner">${Icon('flame', 18)}<span><b>${streak}일</b> 연속 학습 중</span></div>` : ''}
          ${session.summary ? `<div class="summary-card"><div class="summary-label">핵심 한 줄</div><div>${Fmt.esc(session.summary)}</div></div>` : ''}
        </div>`;
      // XP 숫자 올라가는 연출
      const $count = $body.querySelector('.js-count');
      let n = 0;
      const timer = setInterval(() => { n++; $count.textContent = n; if (n >= xp) clearInterval(timer); }, 40);

      setFoot(null);
      $feedback.innerHTML = '';
      $btn.textContent = '계속';
      $btn.disabled = false;
      $btn.replaceWith($btn.cloneNode(true));
      root.querySelector('.js-main').addEventListener('click', () => onExit({ completed: true }));
    }

    // 그만두기
    root.querySelector('.js-quit').addEventListener('click', () => {
      if (finished) return onExit({ completed: false });
      Modal.open({
        icon: 'heart-off',
        title: '정말 그만둘까요?',
        body: '지금 그만두면 이번 레슨의 진행 상황이 사라져요.',
        actions: [
          { label: '계속 학습하기', cls: 'btn-primary' },
          { label: '그만두기', cls: 'btn-ghost danger', onClick: () => onExit({ completed: false }) },
        ],
      });
    });

    // 키보드: Enter = 확인/계속, 숫자 = 보기 선택, Backspace = 되돌리기
    function onKey(e) {
      if (Modal.isOpen()) return;
      const tg = e.target;
      if (tg && (tg.tagName === 'TEXTAREA' || tg.tagName === 'INPUT' || tg.isContentEditable)) return;   // 코드 편집 중에는 단축키를 쓰지 않음
      if (e.key === 'Enter') {
        e.preventDefault();
        const b = root.querySelector('.js-main');
        if (b && !b.disabled) b.click();
        return;
      }
      if (e.key === 'Escape') { root.querySelector('.js-quit').click(); return; }
      if (!finished && phase === 'answer' && view && view.key(e)) e.preventDefault();
    }
    document.addEventListener('keydown', onKey);

    next();
    return () => document.removeEventListener('keydown', onKey);   // 정리 함수
  }

  return { start, current: () => active };
})();
