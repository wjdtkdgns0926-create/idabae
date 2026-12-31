/* =========================================================
 * 앱 본체: 화면 전환(라우터) + 화면들
 *   #/home                 내 강의실 (수강 중인 과목과 수강 순서)
 *   #/catalog              수강 신청 (분야별 과목 목록)
 *   #/course/{과목}         과목 학습 경로
 *   #/lesson/{과목}/{레슨}   레슨 진행
 *   #/practice/mistakes    오답 복습   ·  #/practice/random  랜덤 연습
 *   #/review  #/profile
 * ========================================================= */

/* ── 바텀 시트 모달 ───────────────────────── */
const Modal = (() => {
  const host = () => document.getElementById('modal-root');
  let open = false;
  function close() { host().innerHTML = ''; open = false; }
  function show({ icon = '', title = '', body = '', html = '', actions = [{ label: '확인', cls: 'btn-primary' }] }) {
    host().innerHTML = `
      <div class="modal-backdrop">
        <div class="sheet" role="dialog" aria-modal="true">
          ${icon ? `<div class="sheet-icon">${Icon.has(icon) ? Icon(icon, 26) : icon}</div>` : ''}
          ${title ? `<h3 class="sheet-title">${Fmt.esc(title)}</h3>` : ''}
          ${body ? `<p class="sheet-body">${Fmt.md(body)}</p>` : ''}
          ${html}
          <div class="sheet-actions">
            ${actions.map((a, i) => `<button class="btn ${a.cls || 'btn-primary'}" data-i="${i}">${Fmt.esc(a.label)}</button>`).join('')}
          </div>
        </div>
      </div>`;
    open = true;
    const backdrop = host().querySelector('.modal-backdrop');
    backdrop.addEventListener('click', (e) => { if (e.target === backdrop) close(); });
    host().querySelectorAll('.sheet-actions .btn').forEach((b) => b.addEventListener('click', () => {
      const a = actions[+b.dataset.i];
      close();
      if (a.onClick) a.onClick();
    }));
  }
  document.addEventListener('keydown', (e) => { if (open && e.key === 'Escape') close(); });
  return { open: show, close, isOpen: () => open };
})();

const App = (() => {
  const root = document.getElementById('app');
  // 화면 색: 과목·유닛 색(데이터의 color)을 --c 로 넘기면 CSS가 진한 글자색·연한 바탕색을 자동으로 만듦
  const setTheme = (c) => (c ? root.style.setProperty('--c', c) : root.style.removeProperty('--c'));
  const TONE = { mistakes: '#FF4B4B', practice: '#1CB0F6', review: '#FF9600' };
  let cleanup = null;
  const esc = Fmt.esc;
  const info = (cid) => Api.catalog.courses[cid];
  const go = (hash) => { location.hash = hash; };

  // ══ 과목 상태 계산 ═══════════════════════════════
  function courseDone(cid) {
    const c = info(cid);
    // 지금 나와 있는 레슨을 모두 끝냄 → 다음 과목(선수 과목 조건)은 열림
    return !!c && c.status === 'available' && c.lessonCount > 0 && Store.completedCount(cid) >= c.lessonCount;
  }
  const missingPrereqs = (cid) => info(cid).prerequisites.filter((p) => !courseDone(p));
  const prereqsMet = (cid) => Store.setting('unlockAll') || missingPrereqs(cid).length === 0;
  /** 'soon' 준비 중 | 'done' 이수 | 'none' 미신청 | 'open' 수강 가능 | 'waiting' 선수 과목 대기 */
  function courseStatus(cid) {
    const c = info(cid);
    if (!c || c.status !== 'available') return 'soon';
    // 제작 중인 유닛이 남아 있으면(정식 과정 연재 중) '이수'로 표시하지 않음
    if (courseDone(cid) && !c.plannedUnits) return 'done';
    if (courseDone(cid)) return Store.isEnrolled(cid) ? 'open' : 'none';
    if (!Store.isEnrolled(cid)) return 'none';
    return prereqsMet(cid) ? 'open' : 'waiting';
  }
  const STATUS_LABEL = { soon: '준비 중', done: '이수', none: '미신청', open: '수강 중', waiting: '대기' };
  /** 이 과목의 레슨을 풀 수 있는가 (개발자 도구 '모두 열기'면 미신청 과목도 허용) */
  function canStudy(cid) {
    const st = courseStatus(cid);
    return st === 'open' || st === 'done' || (st !== 'soon' && Store.setting('unlockAll'));
  }

  /** 선수 과목까지 포함한 수강 순서 (선수 과목이 앞) */
  function chainOf(cid, seen = new Set(), out = []) {
    if (seen.has(cid) || !info(cid)) return out;
    seen.add(cid);
    info(cid).prerequisites.forEach((p) => chainOf(p, seen, out));
    out.push(cid);
    return out;
  }
  /** 내가 신청한 과목을 수강 순서대로 */
  function roadmap() {
    const seen = new Set(), out = [];
    Store.enrolled().forEach((cid) => chainOf(cid, seen, out));
    return out.filter((cid) => Store.isEnrolled(cid) || courseDone(cid));
  }
  const progress = (cid) => {
    const c = info(cid);
    return c && c.lessonCount ? Math.min(1, Store.completedCount(cid) / c.lessonCount) : 0;
  };
  const levelChip = (c) => `<span class="level-chip lv-${{ 기초: 'basic', 중급: 'mid', 심화: 'adv' }[c.level] || 'basic'}">${esc(c.level)}</span>`;
  const titleOf = (cid) => (info(cid) ? info(cid).title : cid);

  // ══ 공통 껍데기 (상단 상태바 + 하단 탭) ═════════════
  function shell(tab, render, { back = null, courseId = null } = {}) {
    const streak = Store.streakInfo();
    const mistakes = Store.mistakes().length;
    const c = courseId && info(courseId);
    const left = back
      ? `<button class="back-btn js-back" aria-label="뒤로">${Icon('back', 22)}</button>
         <div class="course-chip"><span class="emoji-tile sm">${c.icon}</span><b>${esc(c.title)}</b></div>`
      : `<div class="brand"><span class="brand-mark">${Icon('lesson', 18)}</span><b>이다배</b><small>이걸 다 배우네</small></div>`;
    const tabs = [
      ['home', 'home', '강의실'], ['catalog', 'catalog', '수강신청'], ['review', 'review', '복습'], ['profile', 'profile', '프로필'],
    ];
    root.innerHTML = `
      <div class="screen">
        <header class="topbar">
          <div class="top-left">${left}</div>
          <div class="top-stats">
            <button class="stat-pill ${streak.today ? 'streak-on' : 'streak-off'} js-streak" title="연속 학습">${Icon('flame', 18)}<b>${streak.count}</b></button>
            <button class="stat-pill xp js-xp" title="총 XP">${Icon('bolt', 18)}<b>${Store.xp}</b></button>
            <button class="stat-pill hearts js-hearts" title="하트">${Icon('heart', 18)}<b>${Store.hearts()}</b></button>
          </div>
        </header>
        <main class="content"></main>
        <nav class="tabbar">
          ${tabs.map(([id, icon, label]) => `
            <a href="#/${id}" class="tab tab-${id} ${tab === id ? 'active' : ''}">
              <span class="tab-icon"><span class="ti">${Icon(icon, 22)}</span>${id === 'review' && mistakes ? `<i class="badge">${mistakes}</i>` : ''}</span>
              <span>${label}</span>
            </a>`).join('')}
        </nav>
      </div>`;
    if (back) root.querySelector('.js-back').addEventListener('click', () => go(back));
    root.querySelector('.js-hearts').addEventListener('click', showHeartsInfo);
    root.querySelector('.js-streak').addEventListener('click', () => {
      const s = Store.streakInfo();
      Modal.open({ icon: 'flame', title: `${s.count}일 연속 학습`,
        body: s.today ? '오늘도 학습했어요! 내일도 이어 가요.' : '오늘 레슨을 하나 끝내면 연속 기록이 이어져요.' });
    });
    root.querySelector('.js-xp').addEventListener('click', () => {
      Modal.open({ icon: 'bolt', title: `총 ${Store.xp} XP`, body: `오늘 ${Store.xpToday()} / ${RULES.dailyGoalXp} XP (하루 목표)` });
    });
    const main = root.querySelector('.content');
    const r = render(main);
    if (r && r.catch) r.catch(renderError);
  }

  function showHeartsInfo() {
    const h = Store.hearts();
    const ms = Store.nextHeartMs();
    const overBase = h > RULES.maxHearts;
    const timeMsg = h >= RULES.maxHearts
      ? `시간이 지나면 **${RULES.maxHearts}개**까지 자동으로 채워져요.`
      : `다음 하트까지 **${Math.ceil(ms / 60000)}분** (시간으로는 ${RULES.maxHearts}개까지 채워져요).`;
    Modal.open({
      icon: 'heart', title: `하트 ${h} / ${RULES.heartCap}`,
      body: `${timeMsg}\n복습·연습을 끝내면 하트를 바로 1개 받고, 이렇게 모으면 **최대 ${RULES.heartCap}개**까지 쌓여요. ${overBase ? `지금처럼 ${RULES.maxHearts}개가 넘는 하트는 시간이 지나도 줄지 않고 그대로 남아 있어요.` : ''}`,
      actions: h >= RULES.maxHearts
        ? [{ label: '확인', cls: 'btn-primary' }]
        : [{ label: '복습하고 하트 받기', cls: 'btn-primary', onClick: () => go('#/review') }, { label: '닫기', cls: 'btn-ghost' }],
    });
  }

  // ══ 내 강의실 ════════════════════════════════════
  function renderHome(main) {
    const list = roadmap();
    if (!list.length) {
      main.innerHTML = `
        <div class="page">
          <div class="welcome">
            <div class="big-icon">${Icon('catalog', 32)}</div>
            <p class="welcome-brand"><b>이다배</b> · 이걸 다 배우네</p>
            <h1>어떤 과목을 들어 볼까요?</h1>
            <p>대학 수강 신청처럼 듣고 싶은 과목을 고르면,<br>먼저 들어야 할 <b>선수 과목</b>도 함께 신청되고<br>순서대로 하나씩 열려요.</p>
            <button class="btn btn-primary js-to-catalog">수강 신청하러 가기</button>
          </div>
        </div>`;
      main.querySelector('.js-to-catalog').addEventListener('click', () => go('#/catalog'));
      return;
    }
    const opens = list.filter((cid) => courseStatus(cid) === 'open');
    const cont = opens.includes(Store.lastCourse) ? Store.lastCourse : opens[0];
    const today = Store.xpToday();

    main.innerHTML = `
      <div class="page">
        <h1 class="page-title">내 강의실</h1>
        <div class="goal-mini">
          <span>오늘의 목표</span>
          <div class="goal-bar"><div style="width:${Math.min(100, (today / RULES.dailyGoalXp) * 100)}%"></div></div>
          <b>${today}/${RULES.dailyGoalXp} XP</b>
        </div>
        ${cont ? `
        <button class="continue-card" style="--c:${info(cont).color}" data-cid="${cont}">
          <span class="cc-icon emoji-tile">${info(cont).icon}</span>
          <span class="cc-text"><small>이어서 학습</small><b>${esc(info(cont).title)}</b>
            <span class="pbar"><i style="width:${progress(cont) * 100}%"></i></span></span>
          <span class="cc-go">${Icon('forward', 22)}</span>
        </button>` : `<div class="card muted-card">지금 들을 수 있는 과목이 없어요. 대기 중인 과목의 선수 과목을 확인해 보세요.</div>`}
        <h3 class="section-title">수강 순서</h3>
        <ol class="roadmap">
          ${list.map((cid, i) => {
            const c = info(cid), st = courseStatus(cid);
            const miss = st === 'waiting' ? missingPrereqs(cid) : [];
            return `
            <li class="rm-item st-${st}" style="--c:${c.color}">
              <div class="rm-dot">${st === 'done' ? Icon('check', 16) : st === 'waiting' ? Icon('lock', 15) : String(i + 1).padStart(2, '0')}</div>
              <button class="rm-card" data-cid="${cid}">
                <span class="rm-icon emoji-tile">${c.icon}</span>
                <span class="rm-body">
                  <span class="rm-title">${esc(c.title)} ${levelChip(c)}</span>
                  ${st === 'waiting'
                    ? `<span class="rm-note">먼저 이수: ${miss.map(titleOf).map(esc).join(', ')}</span>`
                    : `<span class="pbar"><i style="width:${progress(cid) * 100}%"></i></span>
                       <span class="rm-note">${Store.completedCount(cid)} / ${c.lessonCount} 레슨</span>`}
                </span>
                <span class="status-pill sp-${st}">${STATUS_LABEL[st]}</span>
              </button>
            </li>`;
          }).join('')}
        </ol>
        <button class="btn btn-light js-add">${Icon('plus', 18)} 과목 더 신청하기</button>
      </div>`;
    const cc = main.querySelector('.continue-card');
    if (cc) cc.addEventListener('click', () => go(`#/course/${cc.dataset.cid}`));
    main.querySelectorAll('.rm-card').forEach((b) => b.addEventListener('click', () => {
      const cid = b.dataset.cid;
      if (['open', 'done'].includes(courseStatus(cid))) go(`#/course/${cid}`);
      else showCourseDetail(cid);
    }));
    main.querySelector('.js-add').addEventListener('click', () => go('#/catalog'));
  }

  // ══ 수강 신청 ════════════════════════════════════
  function renderCatalog(main) {
    const cat = Api.catalog;
    main.innerHTML = `
      <div class="page">
        <h1 class="page-title">수강 신청</h1>
        <p class="page-sub">듣고 싶은 과목을 고르면 먼저 들어야 할 선수 과목도 함께 신청돼요.</p>
        ${cat.categories.map((g) => `
          <section class="cat-group" style="--c:${(info(g.courses[0]) || {}).color || '#1CB0F6'}">
            <div class="cat-head"><span class="emoji-tile">${g.icon}</span><div><h2>${esc(g.title)}</h2><p>${esc(g.description)}</p></div></div>
            <div class="course-list">
              ${g.courses.map((cid) => {
                const c = info(cid), st = courseStatus(cid);
                return `
                <button class="course-row st-${st}" data-cid="${cid}" style="--c:${c.color}">
                  <span class="cr-icon emoji-tile">${c.icon}</span>
                  <span class="cr-body">
                    <span class="cr-title">${esc(c.title)} ${levelChip(c)}</span>
                    <span class="cr-pre">${c.prerequisites.length ? '선수: ' + c.prerequisites.map(titleOf).map(esc).join(', ') : '선수 과목 없음'}</span>
                  </span>
                  <span class="status-pill sp-${st}">${st === 'none' ? '신청' : STATUS_LABEL[st]}</span>
                </button>`;
              }).join('')}
            </div>
          </section>`).join('')}
      </div>`;
    main.querySelectorAll('.course-row').forEach((b) => b.addEventListener('click', () => showCourseDetail(b.dataset.cid)));
  }

  async function showCourseDetail(cid) {
    const c = info(cid), st = courseStatus(cid);
    let units = [], planned = [];
    if (c.status === 'available') {
      try { const full = await Api.getCourse(cid); units = full.units; planned = full.planned || []; } catch (e) { /* 목차 없이 표시 */ }
    }
    const chain = chainOf(cid);
    const toEnroll = chain.filter((x) => info(x).status === 'available' && !Store.isEnrolled(x) && !courseDone(x));
    const chainHtml = chain.length > 1 ? `
      <div class="detail-block">
        <b>수강 순서</b>
        <ol class="chain">${chain.map((x) => {
          const s = courseStatus(x);
          return `<li class="${x === cid ? 'me' : ''}"><span>${info(x).icon} ${esc(info(x).title)}</span><span class="status-pill sp-${s}">${STATUS_LABEL[s]}</span></li>`;
        }).join('')}</ol>
      </div>` : '';
    const html = `
      <div class="detail">
        <div class="detail-meta">${levelChip(c)} ${c.status === 'available' ? `유닛 ${c.unitCount}개 · 레슨 ${c.lessonCount}개` : '콘텐츠 준비 중'}</div>
        <p class="detail-desc">${esc(c.description)}</p>
        ${c.tempData ? `<div class="temp-note">${Icon('alert', 16)}<span>${esc(c.tempNote)}</span></div>` : ''}
        ${chainHtml}
        ${c.formal ? `<div class="detail-block"><b>수준</b><span class="level-range">${Icon('grad', 14)} ${esc(c.levelRange || c.level)}</span></div>` : ''}
        ${units.length ? `<div class="detail-block"><b>목차</b><ol class="unit-list">${units.map((u) => `<li>${esc(u.title)}</li>`).join('')}${planned.map((p) => `<li class="is-planned">${esc(p.title)} <small>제작 중</small></li>`).join('')}</ol></div>` : ''}
        ${st === 'waiting' ? `<div class="wait-note">${Icon('lock', 16)}<span>선수 과목(${missingPrereqs(cid).map(titleOf).map(esc).join(', ')})을 이수하면 열려요.</span></div>` : ''}
      </div>`;

    let actions;
    if (st === 'soon') actions = [{ label: '닫기', cls: 'btn-light' }];
    else if (st === 'none') actions = [
      { label: toEnroll.length > 1 ? `수강 신청 (선수 과목 ${toEnroll.length - 1}개 포함)` : '수강 신청', cls: 'btn-primary', onClick: () => enroll(cid, toEnroll) },
      { label: '닫기', cls: 'btn-ghost' }];
    else if (st === 'open') actions = [
      { label: '학습하기', cls: 'btn-primary', onClick: () => go(`#/course/${cid}`) },
      { label: '수강 취소', cls: 'btn-ghost danger', onClick: () => confirmDrop(cid) }];
    else if (st === 'waiting') actions = [
      { label: '닫기', cls: 'btn-light' },
      { label: '수강 취소', cls: 'btn-ghost danger', onClick: () => confirmDrop(cid) }];
    else actions = [{ label: '다시 보기', cls: 'btn-primary', onClick: () => go(`#/course/${cid}`) }, { label: '닫기', cls: 'btn-ghost' }];

    Modal.open({ icon: c.icon, title: c.title, html, actions });
  }

  function enroll(cid, ids) {
    Store.enroll(ids);
    if (location.hash.startsWith('#/catalog')) route();   // 목록의 상태 표시 갱신 (모달보다 먼저)
    const first = ids.find((x) => prereqsMet(x)) || ids[0];
    Modal.open({
      icon: 'check-circle', title: '수강 신청 완료!',
      html: `<div class="detail"><p class="detail-desc">${ids.length > 1
        ? `선수 과목을 포함해 <b>${ids.length}개 과목</b>이 신청됐어요. 아래 순서대로 열려요.`
        : '바로 학습을 시작할 수 있어요.'}</p>
        ${ids.length > 1 ? `<ol class="chain">${ids.map((x) => `<li><span>${info(x).icon} ${esc(info(x).title)}</span></li>`).join('')}</ol>` : ''}</div>`,
      actions: [
        { label: `'${info(first).title}' 시작하기`, cls: 'btn-primary', onClick: () => go(`#/course/${first}`) },
        { label: '강의실로', cls: 'btn-ghost', onClick: () => go('#/home') }],
    });
  }

  function confirmDrop(cid) {
    const dependents = Store.enrolled().filter((x) => info(x) && info(x).prerequisites.includes(cid));
    Modal.open({
      icon: 'trash', title: `'${info(cid).title}' 수강을 취소할까요?`,
      body: `학습 기록은 남아 있어서 다시 신청하면 이어서 할 수 있어요.${dependents.length ? `\n이 과목이 선수 과목인 **${dependents.map(titleOf).join(', ')}** 은(는) 계속 대기 상태로 남아요.` : ''}`,
      actions: [
        { label: '수강 취소', cls: 'btn-danger', onClick: () => { Store.drop(cid); go('#/home'); route(); } },
        { label: '돌아가기', cls: 'btn-ghost' }],
    });
  }

  // ══ 과목 학습 경로 ════════════════════════════════
  // 쉬어 가는 레슨 종류
  const MEDIA = {
    lecture: { icon: 'lecture', label: '토막 강의', unit: '슬라이드', done: '토막 강의 완료!' },
    story: { icon: 'story', label: '이야기', unit: '대화', done: '이야기 끝!' },
    radio: { icon: 'radio', label: '라디오', unit: '방송 문장', done: '방송 청취 완료!' },
  };
  const kindIcon = (l) => (MEDIA[l.kind] ? MEDIA[l.kind].icon : l.kind === 'quiz' ? 'quiz' : 'lesson');

  function currentLessonId(cid, course) {
    for (const u of course.units) for (const l of u.lessons) if (!Store.isCompleted(cid, l.id)) return l.id;
    return null;
  }
  function lessonState(cid, lid, currentId, courseOpen) {
    if (Store.isCompleted(cid, lid)) return 'done';
    if (!courseOpen) return 'locked';
    if (lid === currentId) return 'current';
    return Store.setting('unlockAll') ? 'open' : 'locked';
  }

  async function renderCourse(main, cid) {
    main.innerHTML = '<div class="loading inline"><div class="spinner"></div><p>목차 불러오는 중…</p></div>';
    const course = await Api.getCourse(cid);
    setTheme(info(cid).color);
    const st = courseStatus(cid);
    const courseOpen = canStudy(cid);
    if (st === 'open' || st === 'done') Store.setLastCourse(cid);
    const currentId = currentLessonId(cid, course);
    const c = info(cid);

    let banner = '';
    if (st === 'none') banner = `<div class="course-banner"><b>아직 수강 신청하지 않은 과목이에요.</b>${courseOpen ? '<span>(개발자 도구로 열어 둔 상태)</span>' : ''}<button class="btn btn-primary js-enroll">수강 신청</button></div>`;
    else if (st === 'waiting') banner = `<div class="course-banner wait"><b>${Icon('lock', 16)} 선수 과목을 먼저 이수해야 해요</b><span>${missingPrereqs(cid).map(titleOf).map(esc).join(', ')}</span></div>`;
    else if (c.plannedUnits && !currentId && courseOpen) banner = `<div class="course-banner done"><b>${Icon('check-circle', 16)} 지금 열린 유닛을 모두 끝냈어요</b><span>다음 유닛 ${c.plannedUnits}개는 제작 중이에요. 이수는 모든 유닛이 나온 뒤에 돼요.</span></div>`;
    else if (st === 'done') banner = `<div class="course-banner done"><b>${Icon('grad', 16)} 이수한 과목이에요</b><span>레슨을 다시 풀며 복습할 수 있어요.</span></div>`;

    main.innerHTML = `
      ${c.tempData ? `<div class="temp-strip">${Icon('alert', 14)} 임시 데이터 과목</div>` : ''}
      ${c.formal ? `<div class="formal-strip">${Icon('grad', 14)}<span>정식 과정 · ${esc(c.levelRange || c.level)}</span><span class="formal-count">유닛 ${course.units.length}${c.plannedUnits ? ` / ${course.units.length + c.plannedUnits}` : ''}</span></div>` : ''}
      ${banner}
      ${course.units.map((u) => {
        const done = u.lessons.filter((l) => Store.isCompleted(cid, l.id)).length;
        return `
        <section class="unit" style="--c:${u.color}">
          <div class="unit-banner">
            <div class="unit-text">
              <div class="unit-kicker"><span>${u.bonus ? 'BONUS' : `UNIT ${String(u.number).padStart(2, '0')}`}</span><span class="unit-count">${done} / ${u.lessons.length}</span></div>
              <h2>${esc(u.title)}</h2>
              <p>${esc(u.goal)}</p>
            </div>
            <button class="guide-btn" data-unit="${u.id}" title="가이드">${ICON.book}<span>가이드</span></button>
            <div class="unit-progress"><i style="width:${Math.round((done / u.lessons.length) * 100)}%"></i></div>
          </div>
          <div class="chapters">
            ${u.lessons.map((l, i) => chapterRow(cid, u, l, i, lessonState(cid, l.id, currentId, courseOpen))).join('')}
          </div>
        </section>`;
      }).join('')}
      ${plannedHtml(course)}
      <div class="path-end">${courseOpen && !currentId ? (course.planned && course.planned.length ? '지금 열린 레슨을 모두 끝냈어요. 다음 유닛은 제작 중이에요' : '이 과목의 모든 레슨을 끝냈어요') : ''}</div>`;

    const en = main.querySelector('.js-enroll');
    if (en) en.addEventListener('click', () => showCourseDetail(cid));
    main.querySelectorAll('.ch-row').forEach((row) => {
      const toggle = (e) => {
        if (e.target.closest('.ch-detail button')) return;
        e.stopPropagation();
        toggleChapter(row, cid, currentId, courseOpen);
      };
      row.querySelector('.ch-icon').addEventListener('click', toggle);
      row.querySelector('.ch-head').addEventListener('click', toggle);
      row.querySelector('.ch-desc').addEventListener('click', (e) => e.stopPropagation());
    });
    main.querySelectorAll('.guide-btn').forEach((b) => b.addEventListener('click', () => showGuide(cid, course.units.find((u) => u.id === b.dataset.unit))));
    main.addEventListener('click', () => closeChapters());
    const cur = currentId && main.querySelector(`.ch-row[data-lesson="${currentId}"]`);
    if (cur && courseOpen) cur.scrollIntoView({ block: 'center' });
  }

  /** 아직 만들고 있는 유닛 (회색으로 미리 보여 줌) */
  function plannedHtml(course) {
    const ps = course.planned || [];
    if (!ps.length) return '';
    let part = null;
    return `<section class="planned">
      <div class="planned-head">${Icon('lock', 14)}<span>제작 중인 유닛 ${ps.length}개</span></div>
      ${ps.map((p) => {
        const head = p.part && p.part !== part ? `<div class="planned-part">${esc(p.part)}</div>` : '';
        part = p.part || part;
        return `${head}<div class="planned-unit"><span class="pu-no">UNIT ${String(p.number).padStart(2, '0')}</span><b>${esc(p.title)}</b><span class="pu-goal">${esc(p.goal || '')}</span></div>`;
      }).join('')}
    </section>`;
  }

  // ── 챕터 줄: [아이콘] [챕터 설명] — 누르면 오른쪽으로 밀리며 설명이 펼쳐짐 ──
  function chapterSub(u, l) {
    const media = MEDIA[l.kind];
    if (media) return `${media.unit} ${l.mediaSize || 0}개 · 확인 문제 ${l.exerciseCount}개`;
    if (l.kind === 'quiz') return `문제 ${l.exerciseCount}개`;
    const n = u.lessons.filter((x) => x.kind === 'lesson').findIndex((x) => x.id === l.id) + 1;
    return `카드 ${l.exerciseCount}장`;
  }
  // 선 아이콘은 icons.js의 Icon()을 사용
  const ICON = {
    lesson: Icon('lesson'), quiz: Icon('quiz'), lecture: Icon('lecture'), story: Icon('story'), radio: Icon('radio'),
    done: Icon('check'), locked: Icon('lock'), book: Icon('book', 20),
  };
  const STATE_LABEL = { done: '완료', current: '진행할 차례', locked: '잠김', open: '' };

  function chapterRow(cid, u, l, i, s) {
    const icon = s === 'done' ? ICON.done : s === 'locked' ? ICON.locked : (ICON[l.kind] || ICON.lesson);
    const kind = MEDIA[l.kind] ? MEDIA[l.kind].label : l.kind === 'quiz' ? '단원 평가' : '레슨';
    const grad = l.level === 'grad';
    return `
      <div class="ch-row state-${s} kind-${l.kind}${MEDIA[l.kind] ? ' is-media' : ''}${grad ? ' is-grad' : ''}" data-lesson="${l.id}">
        <button class="ch-icon" aria-label="${esc(l.title)}">${icon}</button>
        <div class="ch-desc">
          <button class="ch-head" aria-expanded="false">
            <span class="ch-meta"><span class="ch-no">${String(i + 1).padStart(2, '0')}</span><span class="ch-kind">${kind}</span>${grad ? `<span class="ch-level">${Icon('grad', 12)}심화</span>` : ''}${STATE_LABEL[s] ? `<span class="ch-state">${STATE_LABEL[s]}</span>` : ''}</span>
            <span class="ch-title">${esc(grad ? l.title.replace(/^심화\s*[:：]\s*/, '') : l.title)}</span>
            <span class="ch-sub">${chapterSub(u, l)}</span>
          </button>
          <div class="ch-more"><div class="ch-detail"></div></div>
        </div>
      </div>`;
  }

  function closeChapters(except) {
    document.querySelectorAll('.ch-row.is-open').forEach((r) => {
      if (r === except) return;
      r.classList.remove('is-open');
      r.querySelector('.ch-head').setAttribute('aria-expanded', 'false');
    });
  }

  async function toggleChapter(row, cid, currentId, courseOpen) {
    const opening = !row.classList.contains('is-open');
    closeChapters(row);
    row.classList.toggle('is-open', opening);
    row.querySelector('.ch-head').setAttribute('aria-expanded', String(opening));
    if (!opening) return;
    Sound.play && Sound.play('tap');

    const lid = row.dataset.lesson;
    const { unit, lesson } = Api.lessonMeta(cid, lid);
    const st = lessonState(cid, lid, currentId, courseOpen);
    const media = MEDIA[lesson.kind];
    const xp = media ? RULES.xpMedia : lesson.kind === 'quiz' ? RULES.xpQuiz : RULES.xpLesson;
    const box = row.querySelector('.ch-detail');

    let about;
    if (media) about = `<p><b>${media.label}</b> — 문제 대신 ${lesson.kind === 'lecture' ? '짧은 슬라이드 강의를 보고' : lesson.kind === 'story' ? '등장인물의 대화를 따라가고' : '라디오 방송을 듣고'}, 마지막에 확인 문제 ${lesson.exerciseCount}개를 풀어요.</p><p class="ch-note">하트가 줄지 않아요 · 음성으로 읽어 줘요</p>`;
    else if (lesson.kind === 'quiz') about = `<p><b>${esc(unit.title)}</b> 유닛에서 배운 내용을 문제 ${lesson.exerciseCount}개로 확인해요.</p><p class="ch-note">틀리면 하트가 1개 줄어요</p>`;
    else about = `<p class="ch-loading">배울 내용 불러오는 중…</p>`;

    let action;
    if (st === 'locked') action = `<div class="ch-lock">${courseOpen ? '앞의 챕터를 모두 끝내면 열려요' : '이 과목은 아직 열리지 않았어요'}</div>`;
    else if (Store.hearts() <= 0 && !media) action = '<div class="ch-lock">하트가 없어요</div><button class="btn btn-light js-go-review">복습하고 하트 받기</button>';
    else action = `<button class="btn btn-light js-start"><span>${st === 'done' ? '다시 하기' : '시작하기'}</span><span class="ch-xp">+${xp} XP</span></button>`;

    box.innerHTML = `<div class="ch-about">${about}</div>${action}`;
    const s = box.querySelector('.js-start');
    if (s) s.addEventListener('click', () => go(`#/lesson/${cid}/${lid}`));
    const r = box.querySelector('.js-go-review');
    if (r) r.addEventListener('click', () => go('#/review'));
    setTimeout(() => row.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 220);

    // 일반 레슨: 이 챕터에서 다루는 개념 카드 제목을 보여 줌
    if (!media && lesson.kind !== 'quiz') {
      const slot = box.querySelector('.ch-about');
      try {
        const { lesson: full } = await Api.getLesson(cid, lid);
        const topics = full.exercises.filter((e) => e.type === 'concept' && e.variant !== 'trivia').map((e) => e.title).filter(Boolean);
        const trivia = full.exercises.some((e) => e.variant === 'trivia');
        const goals = full.objectives && full.objectives.length ? full.objectives : null;
        slot.innerHTML = `
          ${full.level === 'grad' ? `<p class="ch-grad-note">${Icon('grad', 14)}<span>대학원 수업에서 읽는 논문·표준을 바탕으로 한 심화 레슨이에요. 시험 범위를 넘어서요.</span></p>` : ''}
          ${goals ? `<div class="ch-label">학습 목표</div><ul class="ch-topics">${goals.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>`
            : topics.length ? `<div class="ch-label">이 챕터에서 배우는 것</div><ul class="ch-topics">${topics.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}
          ${refList(full.refs)}
          <p class="ch-note">개념 카드 ${full.exercises.filter((e) => e.type === 'concept').length}장 · 문제 ${full.exercises.filter((e) => e.type !== 'concept').length}개${trivia ? ' · 토막 상식 포함' : ''}</p>`;
      } catch (e) {
        slot.innerHTML = `<p class="ch-note">${chapterSub(unit, lesson)}</p>`;
      }
    }
  }

  /** 근거 문헌 목록 (정식 과정의 레슨에만 있음) */
  function refList(refs, label = '근거 문헌') {
    if (!refs || !refs.length) return '';
    return `<div class="ch-label">${label}</div><ol class="ref-list">${refs.map((r) => `
      <li>${r.url ? `<a href="${esc(r.url)}" target="_blank" rel="noopener">${esc(r.text)}</a>` : esc(r.text)}${r.note ? `<span class="ref-note">${esc(r.note)}</span>` : ''}</li>`).join('')}</ol>`;
  }

  function showGuide(cid, u) {
    Modal.open({
      icon: 'book', title: `UNIT ${u.number} — ${u.title}`,
      html: `
        <div class="guide">
          <div class="guide-goal"><b>이 유닛의 목표</b><br>${esc(u.goal)}</div>
          <div class="summary-card"><div class="summary-label">핵심 한 줄</div><div>${esc(u.summary)}</div></div>
          <ol class="guide-list">${u.lessons.map((l) =>
            `<li class="${Store.isCompleted(cid, l.id) ? 'done' : ''}">${l.kind !== 'lesson' ? Icon(kindIcon(l), 15) + ' ' : ''}${esc(l.level === 'grad' ? l.title.replace(/^심화\s*[:：]\s*/, '') : l.title)}${l.level === 'grad' ? ` <span class="ch-level">${Icon('grad', 12)}심화</span>` : ''}</li>`).join('')}</ol>
        </div>`,
      actions: [{ label: '닫기', cls: 'btn-primary' }],
    });
  }

  // ══ 복습 ════════════════════════════════════════
  function renderReview(main) {
    const ms = Store.mistakes().filter((m) => info(m.courseId));
    const doneCount = Store.allCompleted().length;
    const byCourse = {};
    ms.forEach((m) => {
      byCourse[m.courseId] = byCourse[m.courseId] || {};
      const meta = Api.lessonMeta(m.courseId, m.lessonId);
      const name = meta ? meta.lesson.title : m.lessonId;
      byCourse[m.courseId][name] = (byCourse[m.courseId][name] || 0) + 1;
    });
    main.innerHTML = `
      <div class="page">
        <h1 class="page-title">복습</h1>
        <div class="card action-card" style="--c:${TONE.mistakes}">
          <div class="card-icon">${Icon('notebook', 24)}</div>
          <div class="card-text"><h3>오답 노트</h3>
            <p>${ms.length ? `틀린 문제 <b>${ms.length}개</b>가 모여 있어요. 맞히면 노트에서 빠져요.` : '틀린 문제가 생기면 여기에 모여요.'}</p></div>
          <button class="btn btn-primary js-mistakes" ${ms.length ? '' : 'disabled'}>오답 복습 시작</button>
        </div>
        <div class="card action-card" style="--c:${TONE.practice}">
          <div class="card-icon">${Icon('shuffle', 24)}</div>
          <div class="card-text"><h3>랜덤 연습</h3>
            <p>${doneCount ? `끝낸 레슨들에서 ${RULES.practiceSize}문제를 무작위로 풀어요.` : '레슨을 하나 끝내면 열려요.'}</p></div>
          <button class="btn btn-primary js-random" ${doneCount ? '' : 'disabled'}>연습 시작</button>
        </div>
        <p class="hint">복습·연습을 끝내면 ${RULES.xpPractice} XP와 하트 1개를 받아요. 연습 중에는 하트가 줄지 않아요.</p>
        ${ms.length ? `<h3 class="section-title">과목별 오답</h3>
        <div class="mistake-list">${Object.entries(byCourse).map(([cid, lessons]) => `
          <div class="mistake-group" style="--c:${info(cid).color}">
            <div class="mg-head">${info(cid).icon} ${esc(info(cid).title)}</div>
            ${Object.entries(lessons).map(([t, n]) => `<div class="mg-row"><span>${esc(t)}</span><b>${n}</b></div>`).join('')}
          </div>`).join('')}</div>` : ''}
      </div>`;
    const a = main.querySelector('.js-mistakes');
    if (a) a.addEventListener('click', () => go('#/practice/mistakes'));
    const b = main.querySelector('.js-random');
    if (b) b.addEventListener('click', () => go('#/practice/random'));
  }

  // ══ 프로필 (+ 개발자 도구) ═══════════════════════
  function renderProfile(main) {
    const days = Store.xpLastDays(7);
    const maxXp = Math.max(RULES.dailyGoalXp, ...days.map((d) => d.xp));
    const today = Store.xpToday();
    const cache = Api.cacheInfo();
    const passed = Object.keys(Api.catalog.courses).filter(courseDone).length;
    const mine = roadmap();
    main.innerHTML = `
      <div class="page">
        <h1 class="page-title">프로필</h1>
        <div class="stat-grid">
          <div class="mini-stat"><span>${Icon('flame', 20)}</span><b>${Store.streakInfo().count}</b><small>연속 학습일</small></div>
          <div class="mini-stat"><span>${Icon('bolt', 20)}</span><b>${Store.xp}</b><small>총 XP</small></div>
          <div class="mini-stat"><span>${Icon('grad', 20)}</span><b>${passed}</b><small>이수한 과목</small></div>
          <div class="mini-stat"><span>${Icon('notebook', 20)}</span><b>${Store.mistakes().length}</b><small>오답 노트</small></div>
        </div>
        <div class="card">
          <h3>오늘의 목표</h3>
          <div class="goal-bar"><div style="width:${Math.min(100, (today / RULES.dailyGoalXp) * 100)}%"></div></div>
          <p class="muted">${today} / ${RULES.dailyGoalXp} XP ${today >= RULES.dailyGoalXp ? '— 목표 달성' : ''}</p>
        </div>
        <div class="card">
          <h3>최근 7일 XP</h3>
          <div class="week-chart">${days.map((d) => `
            <div class="wc-col${d.isToday ? ' today' : ''}">
              <div class="wc-val">${d.xp || ''}</div>
              <div class="wc-bar"><div style="height:${(d.xp / maxXp) * 100}%"></div></div>
              <div class="wc-day">${d.day}</div>
            </div>`).join('')}</div>
        </div>
        ${mine.length ? `<div class="card"><h3>과목별 진도</h3>${mine.map((cid) => `
          <div class="prog-row"><span>${info(cid).icon} ${esc(info(cid).title)}</span>
            <span class="pbar" style="--c:${info(cid).color}"><i style="width:${progress(cid) * 100}%"></i></span>
            <b>${Math.round(progress(cid) * 100)}%</b></div>`).join('')}</div>` : ''}
        <div class="card">
          <h3>설정</h3>
          <label class="switch-row"><span>효과음</span><input type="checkbox" class="js-sound" ${Store.setting('sound') ? 'checked' : ''}><i class="switch"></i></label>
          <label class="switch-row"><span>음성으로 읽어 주기 (토막 강의·이야기·라디오)</span><input type="checkbox" class="js-voice" ${Store.setting('voice') ? 'checked' : ''}><i class="switch"></i></label>
          <p class="muted voice-status js-voice-status">음성 파일 확인 중…</p>
        </div>
        <div class="card dev">
          <h3>${Icon('code', 18)} 개발자 도구 <small>프로토타입 전용</small></h3>
          <label class="switch-row"><span>선수 과목·레슨 순서 무시 (모두 열기)</span><input type="checkbox" class="js-unlock" ${Store.setting('unlockAll') ? 'checked' : ''}><i class="switch"></i></label>
          <div class="dev-buttons">
            <button class="btn btn-light js-fill">하트 5개</button>
            <button class="btn btn-light js-fillmax">하트 ${RULES.heartCap}개</button>
            <button class="btn btn-light js-empty">하트 0으로</button>
            <button class="btn btn-light js-health">${Api.isStatic ? '데이터 연결 확인' : '서버 연결 확인'}</button>
            <button class="btn btn-light js-clear-cache">데이터 캐시 비우기</button>
            <button class="btn btn-light danger js-reset">학습 기록 초기화</button>
          </div>
          <dl class="data-info">
            <dt>${Api.isStatic ? '데이터 위치 (정적)' : '데이터 서버'}</dt><dd>${esc(Api.base())}</dd>
            <dt>${Api.isStatic ? '데이터 상태' : '서버 상태'}</dt><dd class="js-health-out">—</dd>
            <dt>과목 목록 버전</dt><dd>${Api.catalog.version}</dd>
            <dt>기기에 저장된 데이터</dt><dd>${cache.count}개 · ${(cache.bytes / 1024).toFixed(1)} KB</dd>
          </dl>
        </div>
      </div>`;
    main.querySelector('.js-sound').addEventListener('change', (e) => Store.setting('sound', e.target.checked));
    main.querySelector('.js-voice').addEventListener('change', (e) => Store.setting('voice', e.target.checked));
    Api.loadVoices({ force: true }).then((v) => {
      const el = main.querySelector('.js-voice-status');
      if (!el) return;
      const total = v.total || 0, have = Math.min(v.count, total || v.count);
      el.innerHTML = have > 0
        ? `${Icon('headphones', 15)} 사람 목소리 음성 파일 <b>${have} / ${total}</b>개 준비됨 · 배역 ${Object.keys(v.voices).length}명${have < total ? ' (없는 대사는 브라우저 음성으로 읽어요)' : ''}`
        : Api.isStatic
          ? `${Icon('cpu', 15)} 음성 파일이 없어서 브라우저 음성으로 읽어요.`
          : `${Icon('cpu', 15)} 아직 음성 파일이 없어서 브라우저 음성으로 읽어요. <code>server\\voice\\음성파일_만들기.bat</code>로 만들 수 있어요.`;
    }).catch(() => {});
    main.querySelector('.js-unlock').addEventListener('change', (e) => Store.setting('unlockAll', e.target.checked));
    main.querySelector('.js-fill').addEventListener('click', () => { Store.setHearts(RULES.maxHearts); route(); });
    main.querySelector('.js-fillmax').addEventListener('click', () => { Store.setHearts(RULES.heartCap); route(); });
    main.querySelector('.js-empty').addEventListener('click', () => { Store.setHearts(0); route(); });
    main.querySelector('.js-clear-cache').addEventListener('click', () => { Api.clearCache(); route(); });
    main.querySelector('.js-health').addEventListener('click', async () => {
      const out = main.querySelector('.js-health-out');
      out.textContent = '확인 중…';
      try { const h = await Api.health(); out.textContent = `연결됨 · ${h.ms}ms · ${h.server}`; }
      catch (e) { out.textContent = '연결 실패'; }
    });
    main.querySelector('.js-reset').addEventListener('click', () => Modal.open({
      icon: 'alert', title: '학습 기록을 초기화할까요?',
      body: 'XP, 연속 학습, 수강 신청, 완료한 레슨, 오답 노트가 모두 지워져요. 되돌릴 수 없어요.',
      actions: [
        { label: '초기화', cls: 'btn-danger', onClick: () => { Store.reset(); go('#/home'); route(); } },
        { label: '취소', cls: 'btn-ghost' }],
    }));
  }

  // ══ 레슨 / 연습 시작 ═══════════════════════════════
  function showLoading(text) {
    root.innerHTML = `<div class="loading"><div class="spinner"></div><p class="js-loading-text">${esc(text)}</p></div>`;
  }

  async function startLesson(cid, lid) {
    if (!info(cid)) return go('#/home');
    await Api.getCourse(cid);
    const meta = Api.lessonMeta(cid, lid);
    if (!meta) return go(`#/course/${cid}`);
    const open = canStudy(cid);
    const cur = currentLessonId(cid, meta.course);
    const ls = lessonState(cid, lid, cur, open);
    const isMedia = !!MEDIA[meta.lesson.kind];
    setTheme(meta.unit.color || info(cid).color);
    if (ls === 'locked' || (Store.hearts() <= 0 && !isMedia)) return go(`#/course/${cid}`);

    if (!Api.unitReady(cid, meta.unit.id)) showLoading('레슨 불러오는 중…');
    const { unit, lesson } = await Api.getLesson(cid, lid);
    const items = lesson.exercises.map((ex) => ({ ex, courseId: cid, unitId: unit.unitId, lessonId: lesson.id }));
    if (lesson.mixFromUnit) {
      const pool = [];
      unit.lessons.filter((l) => l.kind !== 'quiz').forEach((l) =>
        l.exercises.filter((ex) => ex.type !== 'concept' && ex.type !== 'code').forEach((ex) => pool.push({ ex, courseId: cid, unitId: unit.unitId, lessonId: l.id })));
      items.push(...Exercises.shuffle(pool).slice(0, lesson.mixFromUnit));
    }

    // 이 레슨으로 과목을 이수하게 되는지 확인하기 위한 '이전 상태'
    const wasDone = courseDone(cid);
    const waitingBefore = Store.enrolled().filter((x) => courseStatus(x) === 'waiting');

    const session = {
      mode: lesson.kind === 'quiz' ? 'quiz' : 'lesson',
      courseId: cid,
      lessonId: lesson.id,
      title: lesson.title,
      summary: meta.unit.summary,
      items: lesson.kind === 'quiz' ? Exercises.shuffle(items) : items,
      afterComplete: () => {
        if (wasDone || !courseDone(cid)) return '';
        Store.addXp(RULES.xpCourseComplete);
        const unlocked = waitingBefore.filter((x) => courseStatus(x) === 'open');
        return `<div class="course-done-banner">
          <div class="cdb-title">${Icon('grad', 18)} '${esc(info(cid).title)}' 과목 이수</div>
          <div>보너스 +${RULES.xpCourseComplete} XP</div>
          ${unlocked.length ? `<div class="cdb-unlock">새로 열린 과목: <b>${unlocked.map(titleOf).map(esc).join(', ')}</b></div>` : ''}
        </div>`;
      },
    };
    const exit = () => go(`#/course/${cid}`);
    if (isMedia) {
      // 쉬어 가는 레슨: 먼저 강의·이야기·라디오를 보고 → 확인 문제(있으면) → 완료 화면
      const m = MEDIA[lesson.kind];
      Object.assign(session, { mode: 'media', doneTitle: m.done, doneIcon: m.icon });
      try { await Api.loadVoices(); } catch (e) { /* 음성 파일 목록을 못 받아도 브라우저 음성으로 계속 */ }
      cleanup = MediaPlayer.start(root, lesson, {
        onQuit: exit,
        onDone: () => { cleanup = null; runSession(session, exit); },
      });
      return;
    }
    runSession(session, exit);
  }

  async function startPractice(kind) {
    setTheme(kind === 'mistakes' ? TONE.mistakes : TONE.practice);
    showLoading('문제를 모으는 중…');
    let items = [];
    if (kind === 'mistakes') {
      const ms = Store.mistakes().filter((m) => info(m.courseId) && info(m.courseId).status === 'available')
        .slice(-RULES.reviewSize).reverse();
      for (const m of ms) {
        try {
          const unit = await Api.getUnit(m.courseId, m.unitId);
          const lesson = unit.lessons.find((l) => l.id === m.lessonId);
          const ex = lesson && lesson.exercises.find((x) => x.id === m.exId);
          if (ex) items.push({ ex, courseId: m.courseId, unitId: m.unitId, lessonId: m.lessonId });
          else Store.removeMistake(m.courseId, m.exId);
        } catch (e) {
          if (e.kind === 'notfound') Store.removeMistake(m.courseId, m.exId); else throw e;
        }
      }
    } else {
      const pool = [];
      for (const { courseId, lessonId } of Store.allCompleted()) {
        if (!info(courseId) || info(courseId).status !== 'available') continue;
        await Api.getCourse(courseId);
        const meta = Api.lessonMeta(courseId, lessonId);
        if (!meta) continue;
        const unit = await Api.getUnit(courseId, meta.unit.id);
        const lesson = unit.lessons.find((l) => l.id === lessonId);
        lesson.exercises.filter((ex) => ex.type !== 'concept' && ex.type !== 'code')   // 랜덤 연습은 가볍게 (코드 실습 제외)
          .forEach((ex) => pool.push({ ex, courseId, unitId: unit.unitId, lessonId }));
      }
      items = Exercises.shuffle(pool).slice(0, RULES.practiceSize);
    }
    if (!items.length) return go('#/review');
    runSession({ mode: kind === 'mistakes' ? 'review' : 'practice', title: '복습', items }, () => go('#/review'));
  }

  function runSession(session, exit) {
    cleanup = LessonPlayer.start(root, session, { onExit: exit });
  }

  // ══ 오류 화면 ════════════════════════════════════
  function renderError(err) {
    const isFile = location.protocol === 'file:';
    const network = err && err.kind === 'network';
    if (Api.isStatic && !isFile) {
      root.innerHTML = `
        <div class="error-screen">
          <div class="big-icon">${Icon('server', 32)}</div>
          <h2>${network ? '인터넷 연결을 확인해 주세요' : '데이터를 불러오지 못했어요'}</h2>
          <p>${network
            ? '학습 데이터를 웹에서 받아 오지 못했어요. 인터넷 연결을 확인한 뒤 다시 시도해 주세요.'
            : '데이터 파일을 찾지 못했어요. 사이트가 막 올라갔다면 몇 분 뒤 다시 시도해 주세요.'}<br>
            <small>${esc(err && err.url ? err.url : String(err))}</small></p>
          <button class="btn btn-primary js-retry">다시 시도</button>
        </div>`;
      root.querySelector('.js-retry').addEventListener('click', () => boot());
      return;
    }
    root.innerHTML = `
      <div class="error-screen">
        <div class="big-icon">${Icon(isFile ? 'folder' : 'server', 32)}</div>
        <h2>${isFile ? '실행.bat으로 열어 주세요' : network ? '데이터 서버에 연결할 수 없어요' : '데이터를 불러오지 못했어요'}</h2>
        <p>${isFile
          ? 'HTML 파일을 직접 열면 데이터 서버에 연결할 수 없어요.<br>폴더의 <b>실행.bat</b>을 더블클릭해 주세요.'
          : network
            ? `앱은 켜졌지만 학습 데이터를 주는 <b>데이터 서버</b>가 응답하지 않아요.<br><br>
               · 작업 표시줄에 <b>Data Server</b> 창이 켜져 있는지 확인해 주세요.<br>
               · 꺼져 있다면 <b>실행.bat</b>을 다시 실행하거나 <b>server\\데이터서버_실행.bat</b>을 실행하세요.<br>
               <small>${esc(Api.base())}</small>`
            : `<small>${esc(err && err.url ? err.url : String(err))}</small>`}</p>
        ${isFile ? '' : '<button class="btn btn-primary js-retry">다시 연결</button>'}
      </div>`;
    const r = root.querySelector('.js-retry');
    if (r) r.addEventListener('click', () => boot());
  }

  // ══ 라우터 ══════════════════════════════════════
  function route() {
    setTheme(null);
    if (cleanup) { cleanup(); cleanup = null; }
    Modal.close();
    const [page, a, b] = (location.hash.replace(/^#\/?/, '') || 'home').split('/');
    const guard = (p) => { if (p && p.catch) p.catch(renderError); };
    switch (page) {
      case 'lesson': return guard(startLesson(a, b));
      case 'practice': return guard(startPractice(a));
      case 'course':
        if (!info(a)) return go('#/catalog');
        return shell('home', (main) => renderCourse(main, a), { back: '#/home', courseId: a });
      case 'catalog': return shell('catalog', renderCatalog);
      case 'review': return shell('review', renderReview);
      case 'profile': return shell('profile', renderProfile);
      default: return shell('home', renderHome);
    }
  }

  async function boot() {
    showLoading(Api.isStatic ? '학습 데이터를 불러오는 중…' : '데이터 서버에 연결하는 중…');
    try {
      await Api.getCatalog({
        retries: Api.isStatic ? 3 : API_CONFIG.connectRetries,
        onRetry: (n) => {
          const t = root.querySelector('.js-loading-text');
          if (t) t.textContent = Api.isStatic ? `다시 시도하는 중… (${n})` : `데이터 서버가 켜지기를 기다리는 중… (${n})`;
        },
      });
      // 오답 노트·진도 표시에 필요한 목차를 미리 받아 둠 (가벼운 파일)
      const need = new Set([...Store.enrolled(), ...Store.mistakes().map((m) => m.courseId),
        ...Store.allCompleted().map((x) => x.courseId)]);
      await Promise.all([...need].filter((cid) => info(cid) && info(cid).status === 'available')
        .map((cid) => Api.getCourse(cid).then((c) => {
          Store.pruneCourse(cid, c.units.flatMap((u) => u.lessons.map((l) => l.id)));
        }).catch(() => null)));
    } catch (e) {
      return renderError(e);
    }
    route();
  }

  window.addEventListener('hashchange', route);
  return { boot, route };
})();

App.boot();
