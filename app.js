/* kenken run: presets, play, sparkles, stats. All state lives in the URL + localStorage. */
(function () {
  'use strict';

  const $ = (s, el = document) => el.querySelector(s);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  function h(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  const OPS = { '': '', '+': '+', '-': '−', '*': '×', '/': '÷' };
  const MOOD = ['breezy', 'breezy', 'easy', 'easy', 'steady', 'steady', 'tricky', 'tricky', 'fiendish', 'fiendish'];
  const SPARK_COLORS = ['#ff6f91', '#ffb347', '#ffe066', '#4fcfa8', '#6cb8ff', '#9b7dff', '#ffffff'];
  // quieter sparkles for a solve that used hints
  const CALM_COLORS = ['#c9c2dc', '#d8d0c4', '#bccbd8', '#e4def0'];
  // board size 3..9 → bar/chip color (no pinks; pink is reserved for the selected card)
  const SIZE_COLORS = ['#8fe3c9', '#ffe066', '#ffcf8a', '#9fd0ff', '#c3b0ff', '#7fd8e6', '#b8e68c'];
  const RM = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const K = { times: 'kenken:v1:times', prefs: 'kenken:v3:prefs', wip: 'kenken:v1:wip', run: 'kenken:v1:run:' };

  // ---------- storage (localStorage for history, sessionStorage for the current run) ----------
  function makeStore(kind) {
    let s = null;
    try { s = window[kind]; s.setItem('__t', '1'); s.removeItem('__t'); } catch (e) { s = null; }
    const mem = {};
    return {
      get(k, d) { try { const v = s ? s.getItem(k) : mem[k]; return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
      set(k, v) { const j = JSON.stringify(v); try { if (s) s.setItem(k, j); else mem[k] = j; } catch (e) { mem[k] = j; } },
      del(k) { try { if (s) s.removeItem(k); else delete mem[k]; } catch (e) { /* ignore */ } },
    };
  }
  const local = makeStore('localStorage'), session = makeStore('sessionStorage');

  function timesFor(n, d) { return (local.get(K.times, {}))[`${n}x${d}`] || []; }
  function addTime(n, d, ms, seed) {
    const all = local.get(K.times, {}), key = `${n}x${d}`;
    const arr = (all[key] || []).concat({ ms: Math.round(ms), at: Date.now(), seed });
    all[key] = arr.slice(-60);
    local.set(K.times, all);
    return all[key];
  }

  // ---------- presets ----------
  const PRESETS = {
    flat: { name: 'Flat', blurb: 'Same size, same level, again and again.', d: { size: [3, 3], level: [4, 4], len: 5 }, sizeRange: false, levelRange: false },
    ramp: { name: 'Ramp', blurb: 'A steady climb, boards growing gently.', d: { size: [3, 5], level: [1, 8], len: 6 }, sizeRange: true, levelRange: true },
    grow: { name: 'Grow', blurb: 'Bigger boards and trickier sets.', d: { size: [3, 7], level: [1, 8], len: 8 }, sizeRange: true, levelRange: true },
    saw: { name: 'Sawtooth', blurb: 'Climbing, with a breather every other board.', d: { size: [3, 6], level: [2, 9], len: 8 }, sizeRange: true, levelRange: true },
  };
  const ORDER = ['flat', 'ramp', 'grow', 'saw'];

  function buildSeq(p, cfg) {
    const [s1, s2] = cfg.size, [l1, l2] = cfg.level, len = cfg.len, out = [];
    for (let i = 0; i < len; i++) {
      const t = len === 1 ? 0 : i / (len - 1);
      let s = s1, l = l1;
      if (p === 'ramp' || p === 'saw' || p === 'grow') l = Math.round(l1 + (l2 - l1) * t);
      if (p !== 'flat') s = Math.round(s1 + (s2 - s1) * t);
      if (p === 'saw' && i % 2 === 1 && i !== len - 1) {
        l = Math.max(1, l - 2); // breather: easier level, and no bigger than the board before it
        s = Math.min(s, out[i - 1][0]);
      }
      out.push([s, clamp(l, 1, 10)]);
    }
    return out;
  }

  function loadPrefs() {
    const saved = local.get(K.prefs, {}), cfg = {};
    const pair = (a, d, lo, hi) => (Array.isArray(a) && a.length === 2 ? a.map((x) => clamp(+x || lo, lo, hi)) : d.slice());
    for (const k of ORDER) {
      const d = PRESETS[k].d, s = (saved.cfg || {})[k] || {};
      cfg[k] = { size: pair(s.size, d.size, 3, 9), level: pair(s.level, d.level, 1, 10), len: clamp(+s.len || d.len, 1, 20) };
      if (!PRESETS[k].sizeRange) cfg[k].size[1] = cfg[k].size[0];
      if (!PRESETS[k].levelRange) cfg[k].level[1] = cfg[k].level[0];
    }
    return { p: PRESETS[saved.p] ? saved.p : 'ramp', cfg };
  }
  let prefs = loadPrefs();
  const savePrefs = () => local.set(K.prefs, prefs);

  // ---------- URL ----------
  function newSeed() {
    const a = 'abcdefghjkmnpqrstuvwxyz23456789', b = crypto.getRandomValues(new Uint8Array(6));
    let s = '';
    for (const x of b) s += a[x % a.length];
    return s;
  }
  function readRoute() {
    const q = new URLSearchParams(location.search);
    const seq = (q.get('seq') || '').split('_').filter(Boolean)
      .map((x) => x.split('.').map((y) => parseInt(y, 10)))
      .filter(([s, l]) => s >= 3 && s <= 9 && l >= 1 && l <= 10);
    if (!seq.length) return null;
    const seed = (q.get('seed') || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24);
    const p = PRESETS[q.get('p')] ? q.get('p') : 'custom';
    return { p, seq, seed: seed || newSeed(), i: clamp(parseInt(q.get('i'), 10) || 0, 0, seq.length - 1), hadSeed: !!seed };
  }
  function runUrl(r) {
    return `${location.pathname}?p=${r.p}&seed=${r.seed}&i=${r.i}&seq=${r.seq.map(([s, l]) => s + '.' + l).join('_')}`;
  }
  function route() {
    if (new URLSearchParams(location.search).has('learn')) return startTutorial();
    const r = readRoute();
    if (!r) return showHome();
    if (!r.hadSeed) history.replaceState(null, '', runUrl(r));
    startGame(r);
  }
  function go(r) { history.pushState(null, '', runUrl(r)); startGame(r); }
  window.addEventListener('popstate', route);

  function show(id) {
    for (const s of document.querySelectorAll('.screen')) s.classList.toggle('active', s.id === id);
    window.scrollTo(0, 0);
  }

  // ---------- home ----------
  function showHome() {
    leaveGame();
    renderHome();
    show('home');
  }
  function renderHome() {
    const wrap = $('#presets');
    wrap.innerHTML = '';
    for (const k of ORDER) {
      const P = PRESETS[k], b = h('button', 'preset' + (prefs.p === k ? ' on' : ''));
      b.type = 'button';
      b.setAttribute('aria-pressed', prefs.p === k);
      b.append(h('div', 'pname', P.name), h('div', 'pblurb', P.blurb));
      b.insertAdjacentHTML('beforeend', sparkSvg(buildSeq(k, prefs.cfg[k])));
      b.onclick = () => { prefs.p = k; savePrefs(); renderHome(); };
      wrap.append(b);
    }
    renderSettings();
    const seq = buildSeq(prefs.p, prefs.cfg[prefs.p]);
    const pv = $('#seqPreview');
    pv.innerHTML = '';
    seq.forEach(([s, l]) => {
      const c = h('span', 'chip');
      c.innerHTML = `<b>${s}×${s}</b> L${l}`;
      c.style.background = SIZE_COLORS[s - 3] + '55';
      pv.append(c);
    });
    const wip = local.get(K.wip, null), rb = $('#resumeBtn');
    rb.hidden = !(wip && wip.url);
    if (wip && wip.url) {
      rb.textContent = `▶ Resume ${wip.label || 'puzzle'} · ${fmt(wip.ms)}`;
      rb.onclick = () => { history.pushState(null, '', wip.url); route(); };
    }
  }
  function sparkSvg(seq) {
    const W = 100, H = 34, n = seq.length, gap = n > 12 ? 1 : 2, bw = (W - gap * (n - 1)) / n;
    let r = '';
    seq.forEach(([s, l], i) => {
      const bh = 4 + (l / 10) * (H - 4);
      r += `<rect x="${(i * (bw + gap)).toFixed(2)}" y="${(H - bh).toFixed(2)}" width="${bw.toFixed(2)}" height="${bh.toFixed(2)}" rx="1.5" fill="${SIZE_COLORS[s - 3]}"/>`;
    });
    return `<svg class="spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">${r}</svg>`;
  }
  function stepper(get, set, lo, hi, fmtv = String) {
    const w = h('div', 'stepper');
    const minus = h('button', 'sbtn', '−'), plus = h('button', 'sbtn', '+'), out = h('output', 'sval', fmtv(get()));
    minus.disabled = get() <= lo;
    plus.disabled = get() >= hi;
    minus.setAttribute('aria-label', 'less');
    plus.setAttribute('aria-label', 'more');
    minus.onclick = () => { set(clamp(get() - 1, lo, hi)); savePrefs(); renderHome(); };
    plus.onclick = () => { set(clamp(get() + 1, lo, hi)); savePrefs(); renderHome(); };
    w.append(minus, out, plus);
    return w;
  }
  function srow(label, hint, controls) {
    const r = h('div', 'srow'), top = h('div', 'slabel'), ctl = h('div', controls.length > 1 ? 'sctl range' : 'sctl');
    top.append(h('span', '', label));
    if (hint) top.append(h('span', 'shint', hint));
    controls.forEach((c, i) => { if (i) ctl.append(h('span', 'arrow', '→')); ctl.append(c); });
    r.append(top, ctl);
    return r;
  }
  function renderSettings() {
    const P = PRESETS[prefs.p], c = prefs.cfg[prefs.p], el = $('#settings');
    const sz = (v) => `${v}×${v}`;
    el.innerHTML = '';
    el.append(srow('Board', null, P.sizeRange
      ? [stepper(() => c.size[0], (v) => (c.size[0] = v), 3, 9, sz), stepper(() => c.size[1], (v) => (c.size[1] = v), 3, 9, sz)]
      : [stepper(() => c.size[0], (v) => (c.size = [v, v]), 3, 9, sz)]));
    const hint = P.levelRange ? `${MOOD[c.level[0] - 1]} → ${MOOD[c.level[1] - 1]}` : MOOD[c.level[0] - 1];
    el.append(srow('Level', hint, P.levelRange
      ? [stepper(() => c.level[0], (v) => (c.level[0] = v), 1, 10), stepper(() => c.level[1], (v) => (c.level[1] = v), 1, 10)]
      : [stepper(() => c.level[0], (v) => (c.level = [v, v]), 1, 10)]));
    el.append(srow('Games', null, [stepper(() => c.len, (v) => (c.len = v), 1, 20)]));
  }
  $('#learnBtn').onclick = () => { history.pushState(null, '', location.pathname + '?learn'); route(); };
  $('#playBtn').onclick = () => {
    const k = prefs.p;
    go({ p: k, seq: buildSeq(k, prefs.cfg[k]), seed: newSeed(), i: 0 });
  };

  // ---------- tutorial ----------
  // A fixed 3×3 using only + and − with one solution (213 / 132 / 321), built so the first moves each teach one idea.
  const TUT_PUZ = {
    n: 3, d: 1, seed: 'learn', unique: true,
    solution: [2, 1, 3, 1, 3, 2, 3, 2, 1],
    cages: [
      { cells: [0, 3], op: '+', target: 3 }, { cells: [1, 4], op: '-', target: 2 },
      { cells: [2], op: '', target: 3 }, { cells: [5, 8], op: '+', target: 3 },
      { cells: [6, 7], op: '+', target: 5 },
    ],
  };
  const ROW0 = [0, 1, 2];
  const TUT_STEPS = [
    { cell: 2, value: 3, zone: [2], text: 'A set with a <b>single cell</b> is just its number. This one says 3, so <b>enter 3</b>.' },
    { cell: 1, value: 1, zone: [1, 4, ...ROW0], text: '<b>2−</b> means the two cells differ by 2. With 1 to 3 that can only be 3 and 1. This row already has its 3, so <b>enter 1</b>.' },
    { cell: 4, value: 3, zone: [1, 4], text: 'That leaves the 3 for the other cell of the 2− set. <b>Enter 3</b>.' },
    { cell: 0, value: 2, zone: ROW0, text: 'Every <b>row and column</b> holds each number exactly once. This row only lacks a 2. <b>Enter 2</b>.' },
    { cell: 3, value: 1, zone: [0, 3], text: '<b>3+</b> means the cells add up to 3. You have a 2, and 2 + 1 = 3, so <b>enter 1</b>.' },
  ];
  const TUT_RUN = { p: 'learn', seq: [[3, 1]], seed: 'learn', i: 0 };
  const guiding = () => !!(G && G.tut && G.tut.step < TUT_STEPS.length);
  const tutStep = () => (G && G.tut && G.tut.step >= 0 ? TUT_STEPS[G.tut.step] || null : null);

  function startTutorial() {
    leaveGame();
    show('game');
    $('#runLabel').textContent = 'Learn to play';
    $('#lvlLabel').textContent = '3×3 · Guided';
    $('#shareBtn').hidden = true;
    setupPuzzle(TUT_RUN, TUT_PUZ, true);
  }
  function renderCoach() {
    const el = $('#coach'), on = !!(G && G.tut);
    el.hidden = !on;
    document.body.classList.toggle('tut', on);
    if (!on) return;
    const st = G.tut.step;
    if (st < 0) {
      el.innerHTML = `<div class="ctag">How to play</div>
        <p>Fill the grid with <b>1 to 3</b> so no number repeats in any <b>row</b> or <b>column</b>.</p>
        <p>Bold outlines group cells into <b>sets</b>. The clue in a set's corner is a target: its numbers must make that total using the sign shown.</p>
        <button class="btn primary" id="coachGo">Let's go</button>`;
      $('#coachGo').onclick = () => { G.tut.step = 0; G.sel = TUT_STEPS[0].cell; renderCoach(); render(); };
    } else if (st < TUT_STEPS.length) {
      el.innerHTML = `<div class="ctag">Step ${st + 1} of ${TUT_STEPS.length}</div><p>${TUT_STEPS[st].text}</p>`;
    } else {
      el.innerHTML = `<div class="ctag">Your turn</div><p>Finish the board the same way: each row and column gets 1 to 3 once, and every set hits its target. Stuck? Tap <b>💡 Hint</b>.</p>`;
    }
  }
  function nudgeCoach(msg) {
    const el = $('#coach');
    el.classList.remove('nudge'); void el.offsetWidth; el.classList.add('nudge');
    if (msg) toast(msg);
  }
  function guidedInput(v) {
    const s = tutStep();
    if (!s) { nudgeCoach('Tap “Let’s go” to start'); return; }
    if (!v) return;
    if (G.sel !== s.cell) { G.sel = s.cell; render(); nudgeCoach('Start with the glowing cell'); return; }
    if (v !== s.value) { nudgeCoach(`Not ${v}. Read the tip above the board`); return; }
    snapshot();
    G.notesMode = false;
    place(s.cell, v);
    G.tut.step++;
    const next = tutStep();
    if (next) G.sel = next.cell;
    renderCoach();
    after();
  }

  // ---------- game ----------
  let G = null, genToken = 0;

  function startGame(r) {
    leaveGame();
    show('game');
    $('#shareBtn').hidden = false;
    const [n, d] = r.seq[r.i];
    const P = PRESETS[r.p];
    $('#runLabel').textContent = (P ? P.name : 'Custom') + (r.seq.length > 1 ? ` · ${r.i + 1} of ${r.seq.length}` : '') + ` · #${r.seed}`;
    $('#lvlLabel').innerHTML = `${n}×${n} · <span class="long">Level </span><span class="short">L</span>${d}`;
    $('#timer').textContent = '0:00';
    const board = $('#board');
    board.className = 'board loading';
    board.style.removeProperty('--n');
    board.innerHTML = '<div class="loading-msg">Shuffling cells…</div>';
    $('#pad').innerHTML = '';
    $('#pad').className = 'pad';
    const token = ++genToken;
    setTimeout(() => {
      if (token !== genToken) return;
      const puz = KenGen.generate(n, d, `${r.seed}-${r.i}`);
      if (token !== genToken) return;
      setupPuzzle(r, puz);
    }, 30);
  }

  function setupPuzzle(r, puz, tut) {
    const n = puz.n, N = n * n, key = `${r.seed}-${r.i}-${n}-${puz.d}`;
    G = {
      run: r, puz, n, key, vals: new Array(N).fill(0), notes: new Array(N).fill(0),
      sel: puz.cages[0].cells[0], notesMode: false, undo: [], elapsed: 0, running: false, done: false,
      hint: null, assisted: false, tut: tut ? { step: -1 } : null,
    };
    const wip = local.get(K.wip, null);
    if (wip && wip.key === key && wip.vals && wip.vals.length === N) {
      G.vals = wip.vals; G.notes = wip.notes; G.elapsed = wip.ms || 0; G.assisted = !!wip.hinted;
    }
    buildBoard();
    buildPad();
    renderCoach();
    render();
    startTimer();
  }

  function leaveGame() {
    genToken++;
    if (G && !G.done) { pauseTimer(); saveWip(); }
    if (G) clearInterval(G.tid);
    G = null;
    $('#coach').hidden = true;
    document.body.classList.remove('tut');
  }

  function colorCages(n, cages, owner) {
    const adj = cages.map(() => new Set());
    for (let i = 0; i < n * n; i++) {
      const r = (i / n) | 0, c = i % n;
      for (const j of [c < n - 1 ? i + 1 : -1, r < n - 1 ? i + n : -1]) {
        if (j >= 0 && owner[i] !== owner[j]) { adj[owner[i]].add(owner[j]); adj[owner[j]].add(owner[i]); }
      }
    }
    const col = new Array(cages.length).fill(-1), use = new Array(6).fill(0);
    cages.forEach((_, k) => {
      const taken = new Set([...adj[k]].map((j) => col[j]));
      let best = -1;
      for (let c = 0; c < 6; c++) if (!taken.has(c) && (best < 0 || use[c] < use[best])) best = c;
      if (best < 0) best = k % 6;
      col[k] = best; use[best]++;
    });
    return col;
  }

  function cageSvg(n, owner) {
    let thin = '', thick = '';
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
      const i = r * n + c;
      if (c < n - 1) { const s = `M${c + 1} ${r}V${r + 1}`; if (owner[i] !== owner[i + 1]) thick += s; else thin += s; }
      if (r < n - 1) { const s = `M${c} ${r + 1}H${c + 1}`; if (owner[i] !== owner[i + n]) thick += s; else thin += s; }
    }
    return `<svg class="cagelines" viewBox="0 0 ${n} ${n}" preserveAspectRatio="none" aria-hidden="true"><path class="thin" d="${thin}"/><path class="thick" d="${thick}"/></svg>`;
  }

  function buildBoard() {
    const { n, puz } = G, N = n * n, b = $('#board');
    b.innerHTML = '';
    b.className = 'board';
    b.style.setProperty('--n', n);
    const owner = new Array(N);
    puz.cages.forEach((cg, k) => cg.cells.forEach((c) => (owner[c] = k)));
    G.owner = owner;
    const colors = colorCages(n, puz.cages, owner);
    G.cells = [];
    for (let i = 0; i < N; i++) {
      const el = h('div', 'cell c' + colors[owner[i]]);
      el.dataset.i = i;
      const val = h('span', 'val'), notes = h('div', 'notes');
      if (n <= 4) notes.style.gridTemplateColumns = 'repeat(2, 1fr)';
      for (let v = 1; v <= n; v++) notes.append(h('span', '', v));
      el.append(val, notes);
      b.append(el);
      G.cells.push({ el, val, notes: [...notes.children], shown: 0 });
    }
    G.labs = puz.cages.map((cg) => {
      const lab = h('span', 'lab', cg.target + OPS[cg.op]);
      G.cells[cg.cells[0]].el.append(lab);
      return lab;
    });
    b.insertAdjacentHTML('beforeend', cageSvg(n, owner));
    b.onpointerdown = (e) => {
      const c = e.target.closest('.cell');
      if (!c || !G || G.done || (G.tut && G.tut.step < 0)) return;
      G.sel = +c.dataset.i;
      render();
    };
  }

  function buildPad() {
    const { n } = G, pad = $('#pad');
    pad.innerHTML = '';
    pad.className = 'pad';
    const nums = h('div', 'nums');
    nums.style.setProperty('--cols', n <= 6 ? n : Math.ceil(n / 2));
    G.keys = [];
    for (let v = 1; v <= n; v++) {
      const k = h('button', 'key', v);
      k.onclick = () => input(v);
      nums.append(k);
      G.keys.push(k);
    }
    const tools = h('div', 'tools');
    const tool = (icon, label, fn) => {
      const b = h('button', 'key tool');
      b.append(h('span', 'ic', icon), h('span', '', label));
      b.onclick = fn;
      tools.append(b);
      return b;
    };
    G.notesBtn = tool('✎', 'Notes', () => { G.notesMode = !G.notesMode; render(); });
    tool('⌫', 'Erase', () => input(0));
    tool('↶', 'Undo', undoMove);
    tool('💡', 'Hint', useHint);
    pad.append(nums, tools);
  }

  function snapshot() {
    G.undo.push({ v: G.vals.slice(), n: G.notes.slice(), s: G.sel });
    if (G.undo.length > 300) G.undo.shift();
  }
  function undoMove() {
    if (!G || G.done || !G.undo.length) return;
    if (guiding()) { nudgeCoach('Follow the steps first, then undo is all yours'); return; }
    const u = G.undo.pop();
    G.vals = u.v; G.notes = u.n; G.sel = u.s;
    after();
  }
  // wipes every value and note; undoable as a single step
  function resetBoard() {
    if (!G || G.done || !G.cells) return;
    if (guiding()) { nudgeCoach(); return; }
    if (!G.vals.some(Boolean) && !G.notes.some(Boolean)) { toast('Board is already empty'); return; }
    snapshot();
    G.vals = G.vals.map(() => 0);
    G.notes = G.notes.map(() => 0);
    after();
    toast('Board cleared · Undo to restore');
  }
  function input(v) {
    if (!G || G.done || G.sel < 0) return;
    if (guiding()) { guidedInput(v); return; }
    const i = G.sel, n = G.n;
    if (!v && !G.vals[i] && !G.notes[i]) return;
    snapshot();
    if (!v) { G.vals[i] = 0; G.notes[i] = 0; }
    else if (G.notesMode) { G.vals[i] = 0; G.notes[i] ^= 1 << v; }
    else if (G.vals[i] === v) G.vals[i] = 0;
    else place(i, v);
    after();
  }
  // enter a value and clear that value from the notes of its row and column
  function place(i, v) {
    const n = G.n, r = (i / n) | 0, c = i % n;
    G.vals[i] = v; G.notes[i] = 0;
    for (let x = 0; x < n; x++) { G.notes[r * n + x] &= ~(1 << v); G.notes[x * n + c] &= ~(1 << v); }
  }

  // ---------- hints ----------
  // tap 1 points at a cell that can be proven now, tap 2 says why, tap 3 fills it in.
  // A wrong entry is pointed out first (tap 2 clears it). Any board change starts a fresh hint.
  function useHint() {
    if (!G || G.done || !G.cells) return;
    if (guiding()) { nudgeCoach('The tip above the board is your hint'); return; }
    const sig = G.vals.join(',');
    let hn = G.hint;
    if (!hn || hn.sig !== sig) {
      const r = KenGen.hint(G.puz, G.vals, G.notes, G.sel);
      if (!r) return;
      hn = G.hint = { ...r, sig, stage: 0 };
      if (r.kind === 'wrong') { hn.cell = latestChange(r.cells); hn.zone = []; }
    }
    G.assisted = true;
    hn.stage++;
    G.sel = hn.cell;
    if (hn.kind === 'wrong') {
      if (hn.stage === 1) toast(`This ${G.vals[hn.cell]} doesn't belong here`);
      else {
        G.hint = null; snapshot(); G.vals[hn.cell] = 0; after();
        toast('Cleared it · Undo to bring it back');
        return;
      }
    } else if (hn.stage === 1) toast('This one can be worked out now');
    else if (hn.stage === 2) toast(hintText(hn), 4200);
    else { G.hint = null; snapshot(); place(hn.cell, hn.value); after(); return; }
    render();
    saveWip();
  }
  // of several wrong cells, the one the player touched most recently
  function latestChange(cells) {
    for (let u = G.undo.length - 1; u >= 0; u--) {
      const hit = cells.find((c) => G.undo[u].v[c] !== G.vals[c]);
      if (hit != null) return hit;
    }
    return cells[0];
  }
  function hintText(hn) {
    const w = hn.why, v = hn.value;
    const cage = (k) => { const cg = G.puz.cages[k]; return cg.target + OPS[cg.op]; };
    const line = (cap) => `${cap ? (w.isRow ? 'Row' : 'Column') : (w.isRow ? 'row' : 'column')} ${w.lineNo}`;
    const an = (x) => (x === 8 ? 'an ' : 'a ') + x;
    const list = (a) => a.length === 1 ? an(a[0]) : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1];
    switch (w.rule) {
      case 'given': return `This cage is just ${v}.`;
      case 'naked': return `Its row and column already use every number but ${v}.`;
      case 'cage': return `Only ${v} makes the ${cage(w.cage)} cage work here.`;
      case 'hidden': return `${line(true)} needs ${an(w.v)}, and this is the only spot left for it.`;
      case 'pair': return `Two cells in ${line()} share the same pair, leaving only ${v} here.`;
      case 'line': return `The ${cage(w.cage)} cage must put ${list(w.vals)} in ${line()}, leaving only ${v} here.`;
      case 'trial': return `Any other number here breaks a cage or line a few steps on.`;
      default: return `No simple step from here, so this one's on the house.`;
    }
  }
  function after() {
    const solved = render();
    saveWip();
    if (solved) win();
  }

  function cageState(cg) {
    const vals = cg.cells.map((c) => G.vals[c]);
    if (vals.some((v) => !v)) return 0;
    return KenGen.evalOp(cg.op, vals) === cg.target ? 1 : -1;
  }

  // paints the board; returns true if solved
  function render() {
    const { n, vals, notes, sel, cells } = G, N = n * n;
    const bad = new Uint8Array(N), count = new Array(n + 1).fill(0);
    for (let r = 0; r < n; r++) for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) {
      const i = r * n + a, j = r * n + b;
      if (vals[i] && vals[i] === vals[j]) bad[i] = bad[j] = 1;
      const ci = a * n + r, cj = b * n + r;
      if (vals[ci] && vals[ci] === vals[cj]) bad[ci] = bad[cj] = 1;
    }
    let filled = 0, anyBad = false;
    const hn0 = G.hint && !G.done && G.hint.sig === vals.join(',') ? G.hint : null;
    const hn = hn0 || (!G.done && tutStep()) || null, zone = new Set(hn ? hn.zone : []);
    const sr = sel >= 0 ? (sel / n) | 0 : -1, sc = sel >= 0 ? sel % n : -1, sv = sel >= 0 ? vals[sel] : 0;
    for (let i = 0; i < N; i++) {
      const c = cells[i], v = vals[i], r = (i / n) | 0, col = i % n;
      if (v) { filled++; if (!bad[i]) count[v]++; }
      if (bad[i]) anyBad = true;
      if (c.shown !== v) {
        c.val.textContent = v || '';
        c.val.classList.remove('pop');
        if (v) { void c.val.offsetWidth; c.val.classList.add('pop'); }
        c.shown = v;
      }
      c.val.classList.toggle('bad', !!bad[i]);
      c.el.classList.toggle('sel', i === sel);
      c.el.classList.toggle('peer', i !== sel && (r === sr || col === sc));
      c.el.classList.toggle('same', i !== sel && !!sv && v === sv);
      c.el.classList.toggle('hint', !!hn && i === hn.cell);
      c.el.classList.toggle('hintzone', !!hn && i !== hn.cell && zone.has(i));
      const nm = v ? 0 : notes[i];
      for (let k = 0; k < n; k++) c.notes[k].classList.toggle('on', !!(nm & (1 << (k + 1))));
    }
    let cagesOk = true;
    G.puz.cages.forEach((cg, k) => {
      const s = cageState(cg);
      if (s !== 1) cagesOk = false;
      G.labs[k].classList.toggle('bad', s === -1);
    });
    G.keys.forEach((k, idx) => k.classList.toggle('done', count[idx + 1] >= n));
    G.notesBtn.classList.toggle('on', G.notesMode);
    G.notesBtn.setAttribute('aria-pressed', G.notesMode);
    $('#pad').classList.toggle('notes-mode', G.notesMode);
    return filled === N && !anyBad && cagesOk;
  }

  // ---------- timer + progress ----------
  function elapsed() { return G ? G.elapsed + (G.running ? performance.now() - G.t0 : 0) : 0; }
  function tick() { if (G) $('#timer').textContent = fmt(elapsed()); }
  function startTimer() {
    clearInterval(G.tid);
    G.t0 = performance.now(); G.running = true;
    tick();
    G.tid = setInterval(tick, 500);
  }
  function pauseTimer() {
    if (G && G.running) { G.elapsed = elapsed(); G.running = false; clearInterval(G.tid); }
  }
  function saveWip() {
    if (!G || G.done || !G.cells || G.tut) return;
    const [n, d] = G.run.seq[G.run.i];
    local.set(K.wip, { key: G.key, url: runUrl(G.run), label: `${n}×${n} L${d}`, vals: G.vals, notes: G.notes, ms: Math.round(elapsed()), hinted: G.assisted });
  }
  document.addEventListener('visibilitychange', () => {
    if (!G || G.done || !G.cells) return;
    if (document.hidden) { pauseTimer(); saveWip(); }
    else if ($('#game').classList.contains('active')) startTimer();
  });
  window.addEventListener('pagehide', saveWip);

  function fmt(ms, tenths) {
    ms = Math.max(0, ms);
    const tot = Math.floor(ms / 1000), hh = Math.floor(tot / 3600), m = Math.floor(tot / 60) % 60, s = tot % 60;
    let out = (hh ? hh + ':' + String(m).padStart(2, '0') : m) + ':' + String(s).padStart(2, '0');
    if (tenths) out += '.' + Math.floor((ms % 1000) / 100);
    return out;
  }

  // ---------- win → sparkles → stats ----------
  function win() {
    pauseTimer();
    G.done = true;
    clearTimeout(toastT); $('#toast').classList.remove('show');
    const ms = G.elapsed, { run, n } = G, d = G.puz.d;
    if (G.tut) {
      G.sel = -1;
      render();
      $('#coach').hidden = true;
      const board = $('#board'), calm = G.assisted;
      board.classList.add('solved');
      board.classList.toggle('calm', calm);
      if (RM) { setTimeout(() => showTutorialStats(ms, calm), 300); return; }
      setTimeout(() => { sparkleBoard(board, calm); board.classList.add('poof'); $('#pad').classList.add('away'); }, 380);
      setTimeout(() => showTutorialStats(ms, calm), 1500);
      return;
    }
    const prev = timesFor(n, d);
    const prevBest = prev.length ? Math.min(...prev.map((x) => x.ms)) : Infinity;
    const hist = addTime(n, d, ms, `${run.seed}-${run.i}`);
    const rk = K.run + run.seed, rt = session.get(rk, {});
    rt[run.i] = Math.round(ms);
    session.set(rk, rt);
    local.del(K.wip);
    G.sel = -1;
    render();
    const board = $('#board'), calm = G.assisted;
    board.classList.add('solved');
    board.classList.toggle('calm', calm);
    const info = { ms, prevBest, hist, run, n, d, runTimes: rt, calm };
    if (RM) { setTimeout(() => showStats(info), 300); return; }
    setTimeout(() => {
      sparkleBoard(board, calm);
      board.classList.add('poof');
      $('#pad').classList.add('away');
    }, 380);
    setTimeout(() => showStats(info), 1500);
  }

  function showStats({ ms, prevBest, hist, run, n, d, runTimes, calm }) {
    const card = $('#statsCard'), last = run.i === run.seq.length - 1, multi = run.seq.length > 1;
    const times = hist.map((x) => x.ms), best = Math.min(...times);
    const avg = times.reduce((a, b) => a + b, 0) / times.length;
    const isFirst = prevBest === Infinity, isBest = !isFirst && ms < prevBest;
    const recent = hist.slice(-14), max = Math.max(...recent.map((x) => x.ms));
    const bestIdx = recent.reduce((a, x, i) => (x.ms < recent[a].ms ? i : a), 0);
    const bars = recent.map((x, i) =>
      `<i class="${i === recent.length - 1 ? 'now' : i === bestIdx ? 'best' : ''}" style="height:${Math.max(6, (x.ms / max) * 100)}%" title="${fmt(x.ms, true)}"></i>`).join('');
    let runHtml = '';
    if (multi) {
      const done = Object.keys(runTimes).length;
      const total = Object.values(runTimes).reduce((a, b) => a + b, 0);
      const dots = run.seq.map((_, i) => `<i class="${i === run.i ? 'cur' : runTimes[i] != null ? 'done' : ''}"></i>`).join('');
      runHtml = `<div class="runline reveal">${last ? 'Run complete' : `Game ${run.i + 1} of ${run.seq.length}`} · run total ${fmt(total)}${done < run.seq.length && last ? ` (${done} played)` : ''}</div><div class="dots reveal">${dots}</div>`;
    }
    const badge = isBest ? '<span class="badge best">🏆 New personal best!</span>'
      : isFirst ? '<span class="badge">⭐ First solve at this level</span>'
      : `<span class="muted">Best ${fmt(best, true)}</span>`;
    card.innerHTML = `
      <div class="kicker">${last && multi ? 'Run complete! 🎉' : 'Solved! ✨'}</div>
      <div class="sub">${n}×${n} · Level ${d} · ${MOOD[d - 1]}</div>
      <div class="big-time" id="bigTime">0:00.0</div>
      <div class="reveal">${badge}</div>
      <div class="trio reveal">
        <div><b>${fmt(best, true)}</b><small>best</small></div>
        <div><b>${fmt(avg, true)}</b><small>average</small></div>
        <div><b>${times.length}</b><small>solved</small></div>
      </div>
      <div class="bars-title reveal">Your ${n}×${n} L${d} times</div>
      <div class="bars reveal">${bars}</div>
      ${runHtml}
      <div class="actions">
        <button class="btn" id="toPresets">New Run</button>
        <button class="btn primary" id="onward">Onward!</button>
      </div>
      ${last ? '<div class="runline">Onward rolls a fresh run with new puzzles</div>' : ''}
      <button class="linkish" id="shareRun">Share this run</button>`;
    card.classList.remove('revealed');
    show('stats');
    $('#toPresets').onclick = () => { history.pushState(null, '', location.pathname); showHome(); };
    $('#onward').onclick = onward;
    $('#shareRun').onclick = () => share(runUrl({ ...run, i: 0 }));

    countUp(card, ms, calm ? 8 : isBest || isFirst ? 46 : 22, calm);
  }
  // rolls the big time up from zero, then reveals the rest of the card with a burst
  function countUp(card, ms, burst, calm) {
    const el = $('#bigTime'), t0 = performance.now(), dur = RM ? 1 : 1000;
    const step = (now) => {
      const t = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - t, 3);
      el.textContent = fmt(ms * e, true);
      if (t < 1) return requestAnimationFrame(step);
      el.textContent = fmt(ms, true);
      el.classList.add('land');
      card.classList.add('revealed');
      if (!RM) burstAt(el, burst, calm);
    };
    requestAnimationFrame(step);
  }

  function showTutorialStats(ms, calm) {
    const card = $('#statsCard');
    const ex = (label, vals, ci, text) =>
      `<div class="ex"><span class="mini">${vals.map((v) => `<i style="--cbg:var(--c${ci})">${v}</i>`).join('')}<em>${label}</em></span><span>${text}</span></div>`;
    card.innerHTML = `
      <div class="kicker">You did it! 🎉</div>
      <div class="sub">Your first kenken · 3×3</div>
      <div class="big-time" id="bigTime">0:00.0</div>
      <div class="cheat reveal">
        <div class="bars-title">Reading the clues</div>
        <div class="exs">
          ${ex('3', [3], 3, 'One cell: it\'s just that number')}
          ${ex('7+', [3, 4], 2, '<b>Add</b>: the cells sum to 7')}
          ${ex('1−', [3, 2], 0, '<b>Subtract</b>: bigger minus smaller is 1')}
          ${ex('12×', [3, 4], 1, '<b>Multiply</b>: the cells make 12')}
          ${ex('2÷', [4, 2], 4, '<b>Divide</b>: bigger over smaller is 2')}
        </div>
        <p class="tip">− and ÷ sets always have two cells, in either order. + and × sets can be bigger, and may repeat a number as long as the repeats sit in different rows and columns.</p>
        <p class="tip">Bigger boards work the same way: a 6×6 uses 1 to 6. Tap ✎ Notes to pencil in the numbers a cell could still be.</p>
      </div>
      <div class="actions solo">
        <button class="btn primary" id="toPresets">Back to run select</button>
      </div>`;
    card.classList.remove('revealed');
    show('stats');
    $('#toPresets').onclick = () => { history.pushState(null, '', location.pathname); showHome(); };
    countUp(card, ms, calm ? 8 : 46, calm);
  }

  function onward() {
    const r = G ? G.run : readRoute();
    if (!r || r.p === 'learn') { history.pushState(null, '', location.pathname); return showHome(); }
    if (r.i < r.seq.length - 1) go({ ...r, i: r.i + 1 });
    else go({ ...r, seed: newSeed(), i: 0 });
  }

  // ---------- sparkles ----------
  const fx = { c: $('#fx'), parts: [], raf: 0, last: 0 };
  fx.ctx = fx.c.getContext('2d');
  function fxSize() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    fx.c.width = innerWidth * dpr; fx.c.height = innerHeight * dpr;
    fx.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  fxSize();
  window.addEventListener('resize', fxSize);
  const pickColor = (calm) => { const p = calm ? CALM_COLORS : SPARK_COLORS; return p[(Math.random() * p.length) | 0]; };

  function spawn(p) {
    fx.parts.push({ age: 0, rot: Math.random() * Math.PI, vr: (Math.random() - 0.5) * 0.15, g: 0, peak: 0.55, color: pickColor(), ...p });
    if (!fx.raf) { fx.last = performance.now(); fx.raf = requestAnimationFrame(fxTick); }
  }
  function star(ctx, x, y, r, rot) {
    ctx.save();
    ctx.translate(x, y); ctx.rotate(rot);
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4, rr = i % 2 ? r * 0.3 : r;
      ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
    }
    ctx.closePath(); ctx.fill(); ctx.restore();
  }
  function fxTick(now) {
    const dt = Math.min(50, now - fx.last) / 16.67, ctx = fx.ctx;
    fx.last = now;
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    fx.parts = fx.parts.filter((p) => {
      p.age += dt * 16.67;
      if (p.age < 0) return true;
      const t = p.age / p.life;
      if (t >= 1) return false;
      p.x += p.vx * dt; p.y += p.vy * dt; p.vy += p.g * dt; p.rot += p.vr * dt;
      const grow = t < p.peak ? 1 - Math.pow(1 - t / p.peak, 3) : 1 - 0.25 * ((t - p.peak) / (1 - p.peak));
      const a = t < p.peak ? 1 : 1 - (t - p.peak) / (1 - p.peak);
      const r = p.size * grow;
      ctx.fillStyle = p.color;
      ctx.globalAlpha = a * 0.28;
      ctx.beginPath(); ctx.arc(p.x, p.y, r * 0.55, 0, Math.PI * 2); ctx.fill();
      ctx.globalAlpha = a;
      star(ctx, p.x, p.y, r, p.rot);
      ctx.fillStyle = '#fff';
      ctx.globalAlpha = a * 0.9;
      star(ctx, p.x, p.y, r * 0.35, p.rot + 0.4);
      return true;
    });
    ctx.globalAlpha = 1;
    if (fx.parts.length) fx.raf = requestAnimationFrame(fxTick);
    else { fx.raf = 0; ctx.clearRect(0, 0, innerWidth, innerHeight); }
  }
  // sparkles bloom out of every cell, swell to blanket the board, then fade away
  // calm (a hinted solve): one muted, slower sparkle per cell and no shower
  function sparkleBoard(board, calm) {
    const br = board.getBoundingClientRect(), n = G ? G.n : 6, cell = br.width / n;
    const per = calm ? 1 : n <= 5 ? 5 : n <= 7 ? 3 : 2, sp = calm ? 0.4 : 1;
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) for (let k = 0; k < per; k++) {
      spawn({
        x: br.left + (c + Math.random()) * cell, y: br.top + (r + Math.random()) * cell,
        vx: (Math.random() - 0.5) * 1.4 * sp, vy: (-0.4 - Math.random() * 1.2) * sp, g: 0.015,
        size: cell * (calm ? 0.2 + Math.random() * 0.2 : 0.28 + Math.random() * 0.4), life: 1100 + Math.random() * 700,
        age: -((r + c) / (2 * n)) * 420 - Math.random() * 160, color: pickColor(calm),
      });
    }
    for (let k = 0; k < (calm ? 0 : 40); k++) { // a shower falling from above
      spawn({
        x: br.left + Math.random() * br.width, y: br.top - Math.random() * 60,
        vx: (Math.random() - 0.5) * 0.8, vy: 2 + Math.random() * 3, g: 0.05,
        size: 6 + Math.random() * 12, life: 1300 + Math.random() * 600, age: -Math.random() * 600, peak: 0.3,
      });
    }
  }
  function burstAt(el, count, calm) {
    const r = el.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    for (let k = 0; k < count; k++) {
      const a = Math.random() * Math.PI * 2, sp = 2 + Math.random() * 5;
      spawn({ x: cx + (Math.random() - 0.5) * r.width * 0.6, y: cy, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 1.5, g: 0.12,
        size: 5 + Math.random() * 10, life: 700 + Math.random() * 600, peak: 0.25, age: -Math.random() * 120, color: pickColor(calm) });
    }
  }

  // ---------- share + toast ----------
  async function share(path) {
    const url = new URL(path, location.href).href;
    if (navigator.share) {
      try { await navigator.share({ title: 'kenken run', url }); return; } catch (e) { if (e.name === 'AbortError') return; }
    }
    try { await navigator.clipboard.writeText(url); toast('Link copied ✨'); } catch (e) { window.prompt('Copy this link', url); }
  }
  let toastT = 0;
  function toast(msg, ms = 1800) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.toggle('long', msg.length > 34);
    t.classList.add('show');
    clearTimeout(toastT);
    toastT = setTimeout(() => t.classList.remove('show'), ms);
  }

  $('#backBtn').onclick = () => { history.pushState(null, '', location.pathname); showHome(); };
  $('#shareBtn').onclick = () => { if (G) share(runUrl(G.run)); };
  $('#resetBtn').onclick = resetBoard;

  // ---------- hardware keyboard ----------
  document.addEventListener('keydown', (e) => {
    if ($('#stats').classList.contains('active') && e.key === 'Enter') { onward(); return; }
    if (!G || G.done || !G.cells || !$('#game').classList.contains('active')) return;
    const n = G.n, k = e.key;
    if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === 'z') { e.preventDefault(); undoMove(); return; }
    if (/^[1-9]$/.test(k) && +k <= n) input(+k);
    else if (k === 'Backspace' || k === 'Delete' || k === '0') input(0);
    else if (k === 'n' || k === 'N') { G.notesMode = !G.notesMode; render(); }
    else if (k === 'h' || k === 'H') useHint();
    else if (k.startsWith('Arrow')) {
      e.preventDefault();
      let r = (G.sel / n) | 0, c = G.sel % n;
      if (k === 'ArrowUp') r = (r + n - 1) % n;
      if (k === 'ArrowDown') r = (r + 1) % n;
      if (k === 'ArrowLeft') c = (c + n - 1) % n;
      if (k === 'ArrowRight') c = (c + 1) % n;
      G.sel = r * n + c;
      render();
    }
  });

  route();
})();
