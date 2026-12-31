/* =========================================================
 * 학습 기록 (Store) — 콘텐츠와 분리된 '사용자 데이터'
 * 지금은 브라우저에 저장하고, 로그인이 생기면 사용자 서버로 옮깁니다.
 * ========================================================= */

const Store = (() => {
  const KEY = 'studyapp.progress.v2';

  function defaults() {
    return {
      xp: 0,
      hearts: RULES.maxHearts,
      heartsUpdatedAt: Date.now(),
      streak: 0,
      lastStudyDate: null,     // 'YYYY-MM-DD'
      xpByDate: {},            // { 'YYYY-MM-DD': xp }
      enrolled: [],            // 수강 신청한 과목 id (신청 순서)
      completed: {},           // { '과목id/레슨id': { times, best, lastAt } }
      mistakes: [],            // [{ courseId, unitId, lessonId, exId, at }]
      lastCourse: null,
      settings: { sound: true, voice: true, unlockAll: false },
      projects: {},            // { 프로젝트키: { step, code, at } } — 이어지는 실습 프로젝트의 내 코드
      drafts: {},              // { 문제id: 쓰던 코드 } — 코드 문제를 쓰다 나가도 남게
    };
  }

  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const saved = JSON.parse(raw);
        const d = defaults();
        return { ...d, ...saved, settings: { ...d.settings, ...(saved.settings || {}) } };
      }
    } catch (e) { /* ignore */ }
    return defaults();
  }

  let s = load();
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) { /* ignore */ } };

  // ── 날짜 ──
  function today(d = new Date()) {
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }
  function dayDiff(a, b) {
    const [y1, m1, d1] = a.split('-').map(Number);
    const [y2, m2, d2] = b.split('-').map(Number);
    return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000);
  }

  // ── 하트 ──
  const refillMs = () => RULES.heartRefillMinutes * 60000;
  function regen() {
    if (s.hearts >= RULES.maxHearts) { s.heartsUpdatedAt = Date.now(); return; }
    const n = Math.floor((Date.now() - s.heartsUpdatedAt) / refillMs());
    if (n > 0) {
      s.hearts = Math.min(RULES.maxHearts, s.hearts + n);
      s.heartsUpdatedAt += n * refillMs();
      if (s.hearts >= RULES.maxHearts) s.heartsUpdatedAt = Date.now();
      save();
    }
  }
  function hearts() { regen(); return s.hearts; }
  function nextHeartMs() {
    regen();
    if (s.hearts >= RULES.maxHearts) return 0;
    return Math.max(0, refillMs() - (Date.now() - s.heartsUpdatedAt));
  }
  function loseHeart() {
    regen();
    if (s.hearts >= RULES.maxHearts) s.heartsUpdatedAt = Date.now();
    s.hearts = Math.max(0, s.hearts - 1);
    save();
    return s.hearts;
  }
  // 복습·연습 등으로 하트를 더 얻음: 시간 재충전 상한(5)을 넘어 최대 heartCap(15)까지 쌓임.
  // 이렇게 쌓인 하트는 시간이 지나도 줄지 않고(그대로 유지) 소진될 때까지 남아 있음.
  function addHearts(n) {
    regen();
    const cap = n > 0 ? RULES.heartCap : RULES.maxHearts;   // 얻을 땐 15까지, 줄일(테스트) 땐 5 기준
    s.hearts = Math.max(0, Math.min(cap, s.hearts + n));
    if (s.hearts >= RULES.maxHearts) s.heartsUpdatedAt = Date.now();
    save();
  }
  // 정확한 값으로 설정 (개발자 도구용)
  function setHearts(v) {
    s.hearts = Math.max(0, Math.min(RULES.heartCap, v));
    s.heartsUpdatedAt = Date.now();
    save();
  }

  // ── XP · 연속 학습 ──
  function streakInfo() {
    if (!s.lastStudyDate) return { count: 0, today: false };
    const diff = dayDiff(s.lastStudyDate, today());
    if (diff === 0) return { count: s.streak, today: true };
    if (diff === 1) return { count: s.streak, today: false };
    return { count: 0, today: false };
  }
  function addXp(n) {
    const t = today();
    let streakUp = false;
    if (s.lastStudyDate !== t) {
      const diff = s.lastStudyDate ? dayDiff(s.lastStudyDate, t) : null;
      s.streak = diff === 1 ? s.streak + 1 : 1;
      s.lastStudyDate = t;
      streakUp = true;
    }
    s.xp += n;
    s.xpByDate[t] = (s.xpByDate[t] || 0) + n;
    save();
    return { streakUp, streak: s.streak };
  }
  const xpToday = () => s.xpByDate[today()] || 0;
  function xpLastDays(n) {
    const out = [];
    for (let i = n - 1; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const key = today(d);
      out.push({ date: key, day: '일월화수목금토'[d.getDay()], xp: s.xpByDate[key] || 0, isToday: i === 0 });
    }
    return out;
  }

  // ── 수강 신청 ──
  const isEnrolled = (cid) => s.enrolled.includes(cid);
  function enroll(ids) {
    ids.forEach((id) => { if (!s.enrolled.includes(id)) s.enrolled.push(id); });
    save();
  }
  function drop(cid) {
    s.enrolled = s.enrolled.filter((x) => x !== cid);
    if (s.lastCourse === cid) s.lastCourse = null;
    save();
  }
  const enrolled = () => s.enrolled.slice();
  function setLastCourse(cid) { s.lastCourse = cid; save(); }

  // ── 레슨 완료 (과목별) ──
  const key = (cid, lid) => `${cid}/${lid}`;
  function completeLesson(cid, lid, mistakes) {
    const prev = s.completed[key(cid, lid)];
    s.completed[key(cid, lid)] = {
      times: (prev ? prev.times : 0) + 1,
      best: Math.min(prev ? prev.best : 99, mistakes),
      lastAt: Date.now(),
    };
    save();
  }
  const isCompleted = (cid, lid) => !!s.completed[key(cid, lid)];
  const completedIds = (cid) => Object.keys(s.completed)
    .filter((k) => k.startsWith(cid + '/')).map((k) => k.slice(cid.length + 1));
  const completedCount = (cid) => completedIds(cid).length;
  const allCompleted = () => Object.keys(s.completed).map((k) => {
    const i = k.indexOf('/');
    return { courseId: k.slice(0, i), lessonId: k.slice(i + 1) };
  });

  // ── 오답 노트 ──
  function addMistake(m) {
    if (!s.mistakes.some((x) => x.courseId === m.courseId && x.exId === m.exId)) {
      s.mistakes.push({ courseId: m.courseId, unitId: m.unitId, lessonId: m.lessonId, exId: m.exId, at: Date.now() });
      save();
    }
  }
  function removeMistake(cid, exId) {
    const before = s.mistakes.length;
    s.mistakes = s.mistakes.filter((x) => !(x.courseId === cid && x.exId === exId));
    if (s.mistakes.length !== before) save();
  }
  const mistakes = () => s.mistakes.slice();

  /** 과목이 개편돼 없어진 레슨의 완료 기록·오답을 정리 (정식 과정 전환 대비) */
  function pruneCourse(cid, lessonIds) {
    const valid = new Set(lessonIds);
    let changed = false;
    for (const k of Object.keys(s.completed)) {
      if (k.startsWith(cid + '/') && !valid.has(k.slice(cid.length + 1))) { delete s.completed[k]; changed = true; }
    }
    const before = s.mistakes.length;
    s.mistakes = s.mistakes.filter((m) => m.courseId !== cid || valid.has(m.lessonId));
    if (changed || s.mistakes.length !== before) save();
    return changed || s.mistakes.length !== before;
  }

  // ── 설정 ──
  function setting(k, value) {
    if (value === undefined) return s.settings[k];
    s.settings[k] = value;
    save();
    return value;
  }

  // ── 코드 실습 ──
  function projectCode(key) { return (s.projects || {})[key] || null; }
  function saveProject(key, step, code) {
    s.projects = s.projects || {};
    s.projects[key] = { step, code, at: Date.now() };
    save();
  }
  function draft(id, code) {
    s.drafts = s.drafts || {};
    if (code === undefined) return s.drafts[id] || null;
    if (code === null) delete s.drafts[id]; else s.drafts[id] = code;
    const keys = Object.keys(s.drafts);
    if (keys.length > 60) delete s.drafts[keys[0]];     // 너무 쌓이지 않게
    save();
    return code;
  }

  function reset() {
    const keep = { sound: s.settings.sound, unlockAll: false };
    s = defaults();
    s.settings = keep;
    save();
  }

  return {
    hearts, nextHeartMs, loseHeart, addHearts, setHearts,
    streakInfo, addXp, xpToday, xpLastDays,
    isEnrolled, enroll, drop, enrolled, setLastCourse,
    completeLesson, isCompleted, completedIds, completedCount, allCompleted,
    addMistake, removeMistake, mistakes, pruneCourse,
    setting, reset, today,
    projectCode, saveProject, draft,
    get xp() { return s.xp; },
    get lastCourse() { return s.lastCourse; },
  };
})();
