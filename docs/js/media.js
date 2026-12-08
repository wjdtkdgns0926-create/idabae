/* =========================================================
 * 쉬어 가는 레슨 플레이어 (MediaPlayer)
 *   lecture : 🎬 토막 강의 — 슬라이드 넘겨 보기 (+ 음성으로 읽어 주기)
 *   story   : 💬 이야기 — 등장인물 대화를 한 줄씩, 가끔 내 대답 고르기
 *   radio   : 📻 라디오 — 진행자 음성 방송 듣기 (대본 보기 가능)
 * 하트는 줄지 않습니다. 끝나면 onDone()을 불러 확인 문제(있으면)와 완료 화면으로 넘어갑니다.
 * ========================================================= */

/* =========================================================
 * 음성 (Voice)
 *   1순위: 데이터 서버의 음성 파일  server/data/audio/<배역>/<clip>.mp3  (사람처럼 자연스러운 음성)
 *   2순위: 브라우저 내장 음성 합성 — 파일이 없는 대사만 배역별 높낮이·속도를 바꿔 대신 읽음
 * 대사마다 배역(role)과 파일 이름(clip)이 데이터에 들어 있어요. (build 단계에서 자동으로 붙임)
 * ========================================================= */
const Voice = (() => {
  const ttsOk = typeof window !== 'undefined' && 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;
  // 브라우저 음성 중 이름으로 성별을 알 수 있는 것 (Edge·Windows·Chrome·macOS)
  const FEMALE = /sunhi|heami|jimin|seohyeon|soonbok|yujin|yuna|sora|google/i;
  const MALE = /injoon|hyunsu|bongjin|gookmin|minsu/i;
  const NATURAL = /natural|online|neural|premium|enhanced/i;
  let ko = [];
  function load() {
    try {
      ko = speechSynthesis.getVoices().filter((v) => (v.lang || '').toLowerCase().startsWith('ko'))
        .sort((x, y) => (NATURAL.test(y.name) ? 1 : 0) - (NATURAL.test(x.name) ? 1 : 0));   // 자연스러운 음성 먼저
    } catch (e) { ko = []; }
  }
  if (ttsOk) { load(); speechSynthesis.onvoiceschanged = load; }
  const plain = (t) => String(t).replace(/\*\*|`/g, '').replace(/\n/g, ' ');

  const info = () => Api.voiceInfo || { voices: {}, clips: {} };
  const roles = () => Object.keys(info().voices);
  const roleOf = (role) => info().voices[role] || {};
  const clipPath = (clip) => (clip && info().clips[clip]) || null;

  /** 배역에 맞는 브라우저 음성: 같은 성별 음성 중에서 배역마다 다르게 돌려 씀 */
  function ttsVoiceFor(role) {
    if (!ko.length) return null;
    const g = roleOf(role).gender;
    const same = ko.filter((v) => (g === '남' ? MALE : FEMALE).test(v.name));
    const pool = same.length ? same : ko;
    const sameRoles = roles().filter((r) => roleOf(r).gender === g);
    const k = Math.max(0, sameRoles.indexOf(role));
    return pool[k % pool.length];
  }

  let audio = null, seq = 0;

  /**
   * 한 줄 읽기. onend는 (멈추지 않은 경우) 반드시 한 번 불림.
   * @param {string} text
   * @param {{role?:string, clip?:string, onend?:Function}} opt
   * @returns {'file'|'tts'|'none'}
   */
  function speak(text, { role, clip, onend } = {}) {
    stop();
    const my = ++seq;
    let done = false, guard = null;
    const end = () => { if (done || my !== seq) return; done = true; clearTimeout(guard); if (onend) onend(); };
    const len = plain(text).length;
    if (!Store.setting('voice')) { guard = setTimeout(end, 400 + len * 60); return 'none'; }

    const path = clipPath(clip);
    if (path) {
      const a = new Audio(Api.audioUrl(path));
      audio = a;
      let fell = false;
      const fallback = () => { if (fell || my !== seq) return; fell = true; audio = null; tts(); };
      a.onended = end;
      a.onerror = fallback;
      a.onloadedmetadata = () => { clearTimeout(guard); guard = setTimeout(end, (a.duration || len * 0.2) * 1000 + 3000); };
      guard = setTimeout(end, 8000 + len * 250);
      const p = a.play();
      if (p && p.catch) p.catch(fallback);
      return 'file';
    }
    tts();
    return ttsOk ? 'tts' : 'none';

    function tts() {
      clearTimeout(guard);
      guard = setTimeout(end, 1500 + len * 180);           // 음성 이벤트가 안 오는 환경 대비
      if (!ttsOk) { clearTimeout(guard); guard = setTimeout(end, 400 + len * 60); return; }
      try {
        speechSynthesis.cancel();
        const b = roleOf(role).browser || {};
        const u = new SpeechSynthesisUtterance(plain(text));
        u.lang = 'ko-KR'; u.rate = b.rate || 1.05; u.pitch = b.pitch || 1;
        const v = ttsVoiceFor(role);
        if (v) u.voice = v;
        u.onend = end; u.onerror = end;
        speechSynthesis.speak(u);
      } catch (e) { end(); }
    }
  }
  function stop() {
    seq++;
    if (audio) { try { audio.pause(); audio.removeAttribute('src'); } catch (e) { /* ignore */ } audio = null; }
    if (ttsOk) try { speechSynthesis.cancel(); } catch (e) { /* ignore */ }
  }
  /** 이 레슨의 대사 중 음성 파일이 준비된 수 */
  function coverage(clips) {
    const have = clips.filter((c) => clipPath(c)).length;
    return { have, total: clips.length };
  }
  return { ok: ttsOk, speak, stop, coverage, hasFile: (clip) => !!clipPath(clip), hasKorean: () => ko.length > 0 };
})();

const MediaPlayer = (() => {
  const esc = Fmt.esc;
  const LABEL = { lecture: '토막 강의', story: '이야기', radio: '라디오' };
  const initial = (name) => esc(String(name || '?').trim().charAt(0));

  function frame(root, kind, title) {
    root.innerHTML = `
      <div class="lesson media media-${kind}">
        <header class="lesson-top">
          <button class="icon-btn js-quit" aria-label="그만두기">${Icon('close', 22)}</button>
          <div class="progress"><div class="progress-bar"></div></div>
          <button class="icon-btn voice-btn js-voice" title="음성으로 읽기 켜기/끄기">${Icon(Store.setting('voice') ? 'volume' : 'volume-off', 22)}</button>
        </header>
        <main class="lesson-body">
          <div class="media-kicker">${Icon(kind, 14)}<span>${LABEL[kind]} · 쉬어 가는 레슨</span> <span class="voice-badge"></span></div>
          <h2 class="media-title">${esc(title)}</h2>
          <div class="media-stage"></div>
        </main>
        <footer class="lesson-foot"><div class="foot-inner media-foot"></div></footer>
      </div>`;
    return {
      stage: root.querySelector('.media-stage'),
      foot: root.querySelector('.media-foot'),
      body: root.querySelector('.lesson-body'),
      bar: root.querySelector('.progress-bar'),
      voiceBtn: root.querySelector('.js-voice'),
      quitBtn: root.querySelector('.js-quit'),
    };
  }

  function start(root, lesson, { onDone, onQuit }) {
    const ui = frame(root, lesson.kind, lesson.title);
    const lines = lesson.kind === 'lecture' ? lesson.slides : lesson.kind === 'story' ? lesson.lines : lesson.script;
    const cov = Voice.coverage(lines.filter((l) => l.clip).map((l) => l.clip));
    root.querySelector('.voice-badge').innerHTML = cov.have
      ? `<span class="vb vb-file" title="사람처럼 자연스러운 음성 파일">${Icon('headphones', 12)}음성 파일${cov.have < cov.total ? ` ${cov.have}/${cov.total}` : ''}</span>`
      : '<span class="vb vb-tts" title="음성 파일이 없어 브라우저 음성으로 읽어요">' + Icon('cpu', 12) + '브라우저 음성</span>';
    let finished = false, keyHandler = () => false;
    const setProgress = (r) => { ui.bar.style.width = `${Math.min(100, r * 100)}%`; };

    ui.voiceBtn.addEventListener('click', () => {
      const on = !Store.setting('voice');
      Store.setting('voice', on);
      ui.voiceBtn.innerHTML = Icon(on ? 'volume' : 'volume-off', 22);
      if (!on) Voice.stop();
    });
    const finish = () => { if (finished) return; finished = true; cleanup(); onDone(); };
    ui.quitBtn.addEventListener('click', () => {
      Modal.open({
        icon: 'door', title: '그만둘까요?', body: '쉬어 가는 레슨이라 하트는 줄지 않아요. 다음에 이어서 볼 수 있어요.',
        actions: [{ label: '계속 보기', cls: 'btn-primary' },
          { label: '그만두기', cls: 'btn-ghost danger', onClick: () => { cleanup(); onQuit(); } }],
      });
    });

    if (lesson.kind === 'lecture') keyHandler = playLecture(lesson, ui, setProgress, finish);
    else if (lesson.kind === 'story') keyHandler = playStory(lesson, ui, setProgress, finish);
    else keyHandler = playRadio(lesson, ui, setProgress, finish);

    function onKey(e) {
      if (Modal.isOpen()) return;
      if (e.key === 'Escape') { ui.quitBtn.click(); return; }
      if (keyHandler(e)) e.preventDefault();
    }
    document.addEventListener('keydown', onKey);
    function cleanup() { Voice.stop(); document.removeEventListener('keydown', onKey); }
    return cleanup;
  }

  // ── 🎬 토막 강의 ─────────────────────────────
  function playLecture(lesson, ui, setProgress, finish) {
    const slides = lesson.slides;
    let i = 0;
    ui.foot.innerHTML = `
      <div class="lecture-nav">
        <button class="btn btn-light js-prev">${Icon('back', 18)} 이전</button>
        <button class="btn btn-primary js-next">다음 ${Icon('forward', 18)}</button>
      </div>`;
    const prev = ui.foot.querySelector('.js-prev'), next = ui.foot.querySelector('.js-next');
    function show() {
      const s = slides[i];
      ui.stage.innerHTML = `
        <div class="slide">
          <div class="slide-art emoji-tile lg">${s.icon}</div>
          <div class="slide-count">${i + 1} / ${slides.length}</div>
          <h3 class="slide-title">${esc(s.title)}</h3>
          <div class="slide-body">${Fmt.md(s.body)}</div>
          ${s.code ? Fmt.block(s.code) : ''}
        </div>
        <div class="dots">${slides.map((_, k) => `<i class="${k === i ? 'on' : k < i ? 'seen' : ''}"></i>`).join('')}</div>`;
      prev.disabled = i === 0;
      next.innerHTML = i === slides.length - 1 ? '강의 끝' : `다음 ${Icon('forward', 18)}`;
      setProgress((i + 1) / slides.length);
      Voice.speak(`${s.title}. ${s.body}`, { role: s.voice || lesson.voice, clip: s.clip });
      ui.body.scrollTop = 0;
    }
    prev.addEventListener('click', () => { if (i > 0) { i--; Sound.play('tap'); show(); } });
    next.addEventListener('click', () => {
      if (i < slides.length - 1) { i++; Sound.play('tap'); show(); } else finish();
    });
    show();
    return (e) => {
      if (e.key === 'Enter' || e.key === 'ArrowRight') { next.click(); return true; }
      if (e.key === 'ArrowLeft') { prev.click(); return true; }
      return false;
    };
  }

  // ── 💬 이야기 ───────────────────────────────
  function playStory(lesson, ui, setProgress, finish) {
    const cast = lesson.cast, lines = lesson.lines;
    const av = (who) => `c${Math.max(0, Object.keys(cast).indexOf(who)) % 4}`;   // 인물마다 다른 색
    let i = -1, waitingChoice = false;
    ui.stage.innerHTML = `
      <div class="cast">${Object.entries(cast).map(([k, c]) => `<div class="cast-item"><span class="avatar ${av(k)}">${initial(c.name)}</span><b>${esc(c.name)}</b><small>${esc(c.role || '')}</small></div>`).join('')}</div>
      <div class="chat"></div>`;
    const chat = ui.stage.querySelector('.chat');
    ui.foot.innerHTML = `<div class="choice-area"></div><button class="btn btn-primary js-cont">계속</button>`;
    const area = ui.foot.querySelector('.choice-area'), cont = ui.foot.querySelector('.js-cont');

    function bubble(who, html, extra = '') {
      const c = cast[who];
      const el = document.createElement('div');
      el.className = `bubble-row ${who === 'narr' ? 'narr' : who === 'me' ? 'me' : 'other'} ${extra}`;
      el.innerHTML = who === 'narr' ? `<div class="narr-text">${html}</div>`
        : who === 'me' ? `<div class="bubble">${html}</div><div class="avatar me">나</div>`
          : `<div class="avatar ${av(who)}">${initial(c.name)}</div><div class="bubble"><b>${esc(c.name)}</b>${html}</div>`;
      chat.append(el);
      el.scrollIntoView({ block: 'end', behavior: 'smooth' });
    }
    function step() {
      if (waitingChoice) return;
      i++;
      if (i >= lines.length) return finish();
      setProgress(i / lines.length);
      const ln = lines[i];
      if (ln.who === 'me') return ask(ln);
      bubble(ln.who, Fmt.md(ln.text));
      Sound.play('tap');
      Voice.speak(ln.text, { role: ln.voice || (ln.who === 'narr' ? 'narrator' : (cast[ln.who] || {}).voice), clip: ln.clip });
      cont.textContent = i === lines.length - 1 ? '이야기 끝' : '계속';
    }
    function ask(ln) {
      waitingChoice = true;
      cont.style.display = 'none';
      bubble('narr', Fmt.md(ln.prompt), 'ask');
      // 보기 순서를 섞어서 보여 줌 (정답이 늘 첫 번째에 있지 않게). data-k는 원래 번호, data-pos는 화면 순서
      const order = ln.choices.map((_, k) => k).sort(() => Math.random() - 0.5);
      area.innerHTML = order.map((k, pos) => `<button class="btn btn-light story-choice" data-k="${k}" data-pos="${pos}"><span class="choice-key">${pos + 1}</span>${esc(ln.choices[k])}</button>`).join('');
      area.querySelectorAll('.story-choice').forEach((b) => b.addEventListener('click', () => answer(ln, +b.dataset.k)));
    }
    function answer(ln, k) {
      const ok = k === ln.answer;
      area.innerHTML = '';
      bubble('me', esc(ln.choices[k]));
      bubble('narr', Fmt.md(ok ? ln.right : ln.wrong), ok ? 'good' : 'hint');
      Sound.play(ok ? 'correct' : 'wrong');
      waitingChoice = false;
      cont.style.display = '';
      cont.textContent = i === lines.length - 1 ? '이야기 끝' : '계속';
    }
    cont.addEventListener('click', step);
    step();
    return (e) => {
      if (waitingChoice) {
        const n = parseInt(e.key, 10);
        const b = area.querySelector(`.story-choice[data-pos="${n - 1}"]`);
        if (b) { b.click(); return true; }
        return false;
      }
      if (e.key === 'Enter' || e.key === ' ') { cont.click(); return true; }
      return false;
    };
  }

  // ── 📻 라디오 ───────────────────────────────
  function playRadio(lesson, ui, setProgress, finish) {
    const hosts = lesson.hosts, script = lesson.script;
    let i = 0, playing = false, ended = false, token = 0;
    ui.stage.innerHTML = `
      <div class="radio-card">
        <div class="radio-top"><span class="radio-icon">${Icon('radio', 26)}</span><div><b>${esc(String(lesson.program || '라디오').replace(/^\p{Extended_Pictographic}\uFE0F?\s*/u, ''))}</b>
          <small>${Object.values(hosts).map((h) => `${esc(h.name)}(${esc(h.role || '')})`).join(' · ')}</small></div></div>
        <div class="eq"><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div>
        <div class="now-line"><span class="now-who"></span><span class="now-text">재생 버튼을 눌러 방송을 들어 보세요.</span></div>
        <div class="radio-controls">
          <button class="play-btn js-play" aria-label="재생">${Icon('play', 24)}</button>
          <span class="radio-pos js-pos">0 / ${script.length}</span>
        </div>
        ${Voice.ok ? '' : '<div class="radio-note">이 브라우저는 음성 읽기를 지원하지 않아요. 대본으로 읽어 주세요.</div>'}
      </div>
      <button class="btn btn-ghost js-script">${Icon('file', 18)} 대본 보기</button>
      <ol class="transcript" hidden>${script.map((l, k) => `<li data-k="${k}"><b>${esc(hosts[l.who].name)}</b> ${Fmt.md(l.text)}</li>`).join('')}</ol>`;
    ui.foot.innerHTML = `<button class="btn btn-primary js-done" disabled>다 들었어요</button>`;
    const card = ui.stage.querySelector('.radio-card'), playBtn = ui.stage.querySelector('.js-play');
    const pos = ui.stage.querySelector('.js-pos'), who = ui.stage.querySelector('.now-who'), text = ui.stage.querySelector('.now-text');
    const tr = ui.stage.querySelector('.transcript'), done = ui.foot.querySelector('.js-done');

    function render() {
      pos.textContent = `${Math.min(i + (playing ? 1 : 0), script.length)} / ${script.length}`;
      tr.querySelectorAll('li').forEach((li) => li.classList.toggle('on', +li.dataset.k === i && playing));
      setProgress((ended ? script.length : i) / script.length);
    }
    function playLine() {
      if (!playing) return;
      if (i >= script.length) { stopPlay(); ended = true; done.disabled = false; text.textContent = '방송이 끝났어요.'; who.textContent = ''; render(); return; }
      const l = script[i], h = hosts[l.who];
      who.textContent = h.name;
      text.innerHTML = Fmt.md(l.text);
      render();
      const my = ++token;
      Voice.speak(l.text, { role: l.voice || h.voice, clip: l.clip, onend: () => {
        if (my !== token || !playing) return;
        i++;
        setTimeout(playLine, 350);
      } });
    }
    function startPlay() { if (ended) { i = 0; ended = false; } playing = true; card.classList.add('on'); playBtn.innerHTML = Icon('pause', 24); playLine(); }
    function stopPlay() { playing = false; token++; Voice.stop(); card.classList.remove('on'); playBtn.innerHTML = Icon('play', 24); render(); }
    playBtn.addEventListener('click', () => (playing ? stopPlay() : startPlay()));
    ui.stage.querySelector('.js-script').addEventListener('click', (e) => {
      tr.hidden = !tr.hidden;
      e.currentTarget.innerHTML = `${Icon('file', 18)} ${tr.hidden ? '대본 보기' : '대본 접기'}`;
      if (!tr.hidden) done.disabled = false;   // 대본으로 읽어도 완료 가능
    });
    done.addEventListener('click', () => { stopPlay(); finish(); });
    render();
    return (e) => {
      if (e.key === ' ') { playBtn.click(); return true; }
      if (e.key === 'Enter' && !done.disabled) { done.click(); return true; }
      return false;
    };
  }

  return { start, LABEL };
})();
