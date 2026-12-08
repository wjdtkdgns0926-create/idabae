/* =========================================================
 * 표시용 도우미: HTML 이스케이프, 간단한 굵은 글씨(**…**), 파이썬 코드 색칠
 * ========================================================= */

const Fmt = (() => {
  const KEYWORDS = new Set(('False None True and as break class continue def del elif else except finally for from ' +
    'global if import in is lambda not or pass return try while with yield').split(' '));
  const BUILTINS = new Set(('print input int str float bool len range list dict set sum max min any all abs ' +
    'enumerate sorted open super self').split(' '));

  function esc(s) {
    return String(s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  /** 설명 문장: **굵게**, `코드` 지원 */
  function md(text) {
    let t = esc(text).replace(/\\\*/g, '\u0001');
    t = t.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
    t = t.replace(/`([^`]+)`/g, '<code>$1</code>');
    t = t.replace(/\u0001/g, '*');
    // '- ' 로 시작하는 줄이 이어지면 글머리표 목록으로
    const lines = t.split('\n'), out = [];
    let list = null;
    for (const ln of lines) {
      const m = /^\s*- (.*)$/.exec(ln);
      if (m) { (list = list || []).push(`<li>${m[1]}</li>`); continue; }
      if (list) { out.push(`<ul class="md-ul">${list.join('')}</ul>`); list = null; }
      out.push(ln);
    }
    if (list) out.push(`<ul class="md-ul">${list.join('')}</ul>`);
    return out.join('\n').replace(/\n?(<ul class="md-ul">)/g, '$1').replace(/(<\/ul>)\n/g, '$1').replace(/\n/g, '<br>');
  }

  /** 파이썬 코드 한 덩어리를 색칠된 HTML로 */
  function highlight(src) {
    const re = /(#[^\n]*)|([fF]?"(?:[^"\\\n]|\\.)*"|[fF]?'(?:[^'\\\n]|\\.)*')|(\b\d+(?:\.\d+)?\b)|([A-Za-z_][A-Za-z0-9_]*)|(>>>)/g;
    let out = '', last = 0, m;
    while ((m = re.exec(src))) {
      out += esc(src.slice(last, m.index));
      if (m[1]) out += `<span class="tk-com">${esc(m[1])}</span>`;
      else if (m[2]) out += `<span class="tk-str">${esc(m[2])}</span>`;
      else if (m[3]) out += `<span class="tk-num">${esc(m[3])}</span>`;
      else if (m[4]) {
        const w = m[4];
        if (KEYWORDS.has(w)) out += `<span class="tk-kw">${w}</span>`;
        else if (BUILTINS.has(w)) out += `<span class="tk-bi">${w}</span>`;
        else if (src[re.lastIndex] === '(') out += `<span class="tk-fn">${w}</span>`;
        else out += esc(w);
      } else if (m[5]) out += `<span class="tk-prompt">&gt;&gt;&gt;</span>`;
      last = re.lastIndex;
    }
    return out + esc(src.slice(last));
  }

  /** 코드 블록 HTML */
  function block(src) {
    return `<pre class="code">${highlight(src)}</pre>`;
  }

  /** ___ 자리를 빈칸 요소로 바꾼 코드 HTML */
  function codeWithBlanks(src) {
    return src.split('___').map(highlight).join('<span class="blank" role="button" tabindex="-1"></span>');
  }

  function duration(ms) {
    const sec = Math.max(1, Math.round(ms / 1000));
    return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
  }

  return { esc, md, highlight, block, codeWithBlanks, duration };
})();

/* 효과음 (Web Audio로 직접 합성 — 음원 파일 불필요) */
const Sound = (() => {
  let ctx = null;
  function ac() {
    if (!ctx) {
      const C = window.AudioContext || window.webkitAudioContext;
      if (!C) return null;
      ctx = new C();
    }
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  }
  function tone(c, freq, start, dur, type = 'sine', vol = 0.12) {
    const o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, start);
    g.gain.exponentialRampToValueAtTime(vol, start + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
    o.connect(g).connect(c.destination);
    o.start(start); o.stop(start + dur + 0.02);
  }
  function play(name) {
    if (!Store.setting('sound')) return;
    const c = ac();
    if (!c) return;
    const t = c.currentTime;
    if (name === 'correct') { tone(c, 659, t, 0.12); tone(c, 988, t + 0.09, 0.22); }
    else if (name === 'wrong') { tone(c, 196, t, 0.28, 'square', 0.05); }
    else if (name === 'complete') { [523, 659, 784, 1047].forEach((f, i) => tone(c, f, t + i * 0.11, 0.25)); }
    else if (name === 'tap') { tone(c, 520, t, 0.05, 'sine', 0.04); }
  }
  return { play };
})();
