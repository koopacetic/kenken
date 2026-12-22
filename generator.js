/* KenKen puzzle generator: seeded, deterministic, uniqueness-checked.
   generate(size 3..9, level 1..10, seedString) -> { n, d, seed, solution, cages:[{cells, op, target}] }
   op is one of '' (single given), '+', '-', '*', '/'. */
(function (root) {
  'use strict';

  // ---------- seeded RNG ----------
  function hashStr(str) {
    let h = 1779033703 ^ str.length;
    for (let i = 0; i < str.length; i++) {
      h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
      h = (h << 13) | (h >>> 19);
    }
    h = Math.imul(h ^ (h >>> 16), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return (h ^= h >>> 16) >>> 0;
  }
  function makeRng(seed) {
    let a = hashStr(String(seed));
    const next = () => {
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    return {
      next,
      int: (n) => Math.floor(next() * n),
      pick: (arr) => arr[Math.floor(next() * arr.length)],
      shuffle(arr) {
        for (let i = arr.length - 1; i > 0; i--) {
          const j = Math.floor(next() * (i + 1));
          [arr[i], arr[j]] = [arr[j], arr[i]];
        }
        return arr;
      },
    };
  }
  function weighted(pairs, rng) {
    let tot = 0;
    for (const [, w] of pairs) tot += w;
    let r = rng.next() * tot;
    for (const [v, w] of pairs) { r -= w; if (r <= 0) return v; }
    return pairs[pairs.length - 1][0];
  }

  // ---------- difficulty knobs ----------
  const MAX_CAGE = [2, 2, 3, 3, 3, 4, 4, 4, 5, 5];
  const SINGLES = [0.22, 0.17, 0.12, 0.09, 0.07, 0.05, 0.035, 0.02, 0.01, 0];
  function levelParams(n, d) {
    d = Math.max(1, Math.min(10, d | 0));
    return {
      d,
      maxCage: Math.min(MAX_CAGE[d - 1], n <= 3 ? 3 : 6),
      single: SINGLES[d - 1],
      ops: d <= 2 ? '+-' : d <= 4 ? '+-*' : '+-*/',
      mu: 1.6 + d * 0.28, // preferred cage size
    };
  }

  // ---------- latin square ----------
  function latinSquare(n, rng) {
    for (let attempt = 0; attempt < 6; attempt++) {
      const g = new Array(n * n).fill(0);
      const rowM = new Array(n).fill(0), colM = new Array(n).fill(0);
      let nodes = 0;
      const fill = (idx) => {
        if (idx === n * n) return true;
        if (++nodes > 20000) return false;
        const r = (idx / n) | 0, c = idx % n;
        const vals = rng.shuffle(Array.from({ length: n }, (_, i) => i + 1));
        for (const v of vals) {
          const b = 1 << v;
          if ((rowM[r] | colM[c]) & b) continue;
          g[idx] = v; rowM[r] |= b; colM[c] |= b;
          if (fill(idx + 1)) return true;
          rowM[r] &= ~b; colM[c] &= ~b; g[idx] = 0;
        }
        return false;
      };
      if (fill(0)) return g;
    }
    const rows = rng.shuffle([...Array(n).keys()]);
    const cols = rng.shuffle([...Array(n).keys()]);
    const sym = rng.shuffle(Array.from({ length: n }, (_, i) => i + 1));
    return Array.from({ length: n * n }, (_, i) => sym[(rows[(i / n) | 0] + cols[i % n]) % n]);
  }

  // ---------- cages ----------
  function neighbors(c, n) {
    const r = (c / n) | 0, col = c % n, out = [];
    if (r > 0) out.push(c - n);
    if (r < n - 1) out.push(c + n);
    if (col > 0) out.push(c - 1);
    if (col < n - 1) out.push(c + 1);
    return out;
  }
  function pickSize(P, rng) {
    if (rng.next() < P.single) return 1;
    const pairs = [];
    for (let k = 2; k <= P.maxCage; k++) pairs.push([k, Math.exp(-((k - P.mu) ** 2) / 1.2)]);
    return weighted(pairs, rng);
  }
  function partition(n, P, rng) {
    const N = n * n, owner = new Array(N).fill(-1), cages = [], wanted = [];
    for (const start of rng.shuffle([...Array(N).keys()])) {
      if (owner[start] !== -1) continue;
      const target = pickSize(P, rng), id = cages.length, cells = [start];
      owner[start] = id;
      while (cells.length < target) {
        const front = new Set();
        for (const c of cells) for (const nb of neighbors(c, n)) if (owner[nb] === -1) front.add(nb);
        if (!front.size) break;
        const nx = rng.pick([...front]);
        owner[nx] = id; cells.push(nx);
      }
      cages.push(cells); wanted.push(target);
    }
    // fold accidental singletons into a neighbouring cage
    for (let id = 0; id < cages.length; id++) {
      if (cages[id].length !== 1 || wanted[id] === 1) continue;
      const c = cages[id][0];
      const opts = neighbors(c, n).map((nb) => owner[nb])
        .filter((o) => o !== id && cages[o].length > 0 && cages[o].length < Math.min(P.maxCage + 1, 5));
      if (!opts.length) continue;
      const to = opts.reduce((a, b) => (cages[a].length <= cages[b].length ? a : b));
      cages[to].push(c); owner[c] = to; cages[id] = [];
    }
    return cages.filter((c) => c.length);
  }
  function components(cells, n) {
    const left = new Set(cells), out = [];
    while (left.size) {
      const start = left.values().next().value, comp = [start], stack = [start];
      left.delete(start);
      while (stack.length) {
        const c = stack.pop();
        for (const nb of neighbors(c, n)) if (left.has(nb)) { left.delete(nb); comp.push(nb); stack.push(nb); }
      }
      out.push(comp);
    }
    return out;
  }

  // ---------- operations ----------
  function evalOp(op, vals) {
    switch (op) {
      case '': return vals[0];
      case '+': return vals.reduce((a, b) => a + b, 0);
      case '*': return vals.reduce((a, b) => a * b, 1);
      case '-': return Math.abs(vals[0] - vals[1]);
      case '/': {
        const hi = Math.max(vals[0], vals[1]), lo = Math.min(vals[0], vals[1]);
        return hi % lo === 0 ? hi / lo : NaN;
      }
    }
    return NaN;
  }
  function allOps(vals, P) {
    if (vals.length === 1) return [''];
    const out = ['+'];
    if (P.ops.includes('*') && (vals.length === 2 || evalOp('*', vals) <= 3000)) out.push('*');
    if (vals.length === 2) {
      out.push('-');
      if (P.ops.includes('/') && !isNaN(evalOp('/', vals))) out.push('/');
    }
    return out;
  }
  function chooseOp(vals, P, rng) {
    if (vals.length === 1) return { op: '', target: vals[0] };
    const pairs = [];
    for (const op of allOps(vals, P)) {
      let w = 1;
      if (vals.length === 2) {
        if (op === '/') w = Math.min(...vals) === 1 ? 0.6 : 4;
        else if (op === '-') w = 3;
        else if (op === '+') w = 1.2;
      } else {
        w = op === '+' ? 2 : P.d >= 7 ? 2 : 1.2;
      }
      pairs.push([op, w]);
    }
    const op = weighted(pairs, rng);
    return { op, target: evalOp(op, vals) };
  }

  // ---------- solver (counts up to `limit` solutions) ----------
  // every value tuple that satisfies a cage on its own (distinct within shared rows/cols)
  function cageTuples(cg, n) {
    const cells = cg.cells, m = cells.length, t = cg.target, out = [], cur = new Array(m);
    const clash = cells.map((a, i) => cells.slice(0, i)
      .map((b, j) => (((a / n) | 0) === ((b / n) | 0) || a % n === b % n ? j : -1)).filter((j) => j >= 0));
    const rec = (i, sum, prod) => {
      if (i === m) { if (evalOp(cg.op, cur) === t) out.push(...cur); return; }
      for (let v = 1; v <= n; v++) {
        if (clash[i].some((j) => cur[j] === v)) continue;
        if (cg.op === '+' && sum + v + (m - i - 1) > t) break;
        if (cg.op === '*' && t % (prod * v)) continue;
        if (cg.op === '' && v !== t) continue;
        cur[i] = v;
        rec(i + 1, sum + v, prod * v);
      }
    };
    rec(0, 0, 1);
    return Int8Array.from(out);
  }

  function solve(n, cages, limit, nodeLimit, cache) {
    const N = n * n, K = cages.length;
    const live = cages.map((cg) => {
      if (!cache) return cageTuples(cg, n);
      const key = cg.op + cg.target + ':' + cg.cells.join(',');
      if (!cache.has(key)) cache.set(key, cageTuples(cg, n));
      return cache.get(key);
    });
    const g = new Int8Array(N);
    const left = cages.map((cg) => cg.cells.length);
    const cageOf = new Int16Array(N), posOf = new Int8Array(N);
    cages.forEach((cg, i) => cg.cells.forEach((c, j) => { cageOf[c] = i; posOf[c] = j; }));
    // cages that share a row or column with each cell
    const touch = Array.from({ length: N }, (_, c) => {
      const r = (c / n) | 0, col = c % n, set = new Set();
      for (let x = 0; x < n; x++) { set.add(cageOf[r * n + x]); set.add(cageOf[x * n + col]); }
      return [...set];
    });
    const mask = new Int32Array(N);
    const sols = [];
    let nodes = 0, aborted = false;

    function recompute(k) {
      const cells = cages[k].cells, m = cells.length, T = live[k];
      for (let j = 0; j < m; j++) mask[cells[j]] = 0;
      for (let o = 0; o < T.length; o += m) for (let j = 0; j < m; j++) mask[cells[j]] |= 1 << T[o + j];
    }
    for (let k = 0; k < K; k++) { if (!live[k].length) return { sols, aborted: false, nodes }; recompute(k); }

    // place v at c: filter the live tuples of every touched cage. Returns false on contradiction.
    function assign(c, v, trail) {
      const r = (c / n) | 0, col = c % n;
      for (const k of touch[c]) {
        if (!left[k]) continue;
        const cells = cages[k].cells, m = cells.length, T = live[k];
        const hit = [];
        for (let j = 0; j < m; j++) {
          const x = cells[j];
          if (x === c) hit.push(j, 1);
          else if (!g[x] && (((x / n) | 0) === r || x % n === col)) hit.push(j, 0);
        }
        if (!hit.length) continue;
        const out = [];
        outer: for (let o = 0; o < T.length; o += m) {
          for (let h = 0; h < hit.length; h += 2) {
            const tv = T[o + hit[h]];
            if (hit[h + 1] ? tv !== v : tv === v) continue outer;
          }
          for (let j = 0; j < m; j++) out.push(T[o + j]);
        }
        trail.push(k, T);
        live[k] = out;
        if (!out.length) return false;
        recompute(k);
      }
      return true;
    }
    function rec() {
      if (aborted || sols.length >= limit) return;
      if (++nodes > nodeLimit) { aborted = true; return; }
      let best = -1, bestCount = 99, bm = 0;
      for (let c = 0; c < N; c++) {
        if (g[c]) continue;
        let x = mask[c], cnt = 0;
        while (x) { x &= x - 1; cnt++; }
        if (cnt < bestCount) { bestCount = cnt; best = c; bm = mask[c]; if (cnt <= 1) break; }
      }
      if (best === -1) { sols.push(Array.from(g)); return; }
      if (!bestCount) return;
      // every row/col needs a home for every value; a lone home is forced
      if (bestCount > 1) {
        for (let line = 0; line < 2 * n && bestCount > 1; line++) {
          for (let v = 1; v <= n; v++) {
            let spots = 0, at = -1;
            for (let x = 0; x < n; x++) {
              const c = line < n ? line * n + x : x * n + (line - n);
              if (g[c] === v) { spots = -1; break; }
              if (!g[c] && mask[c] & (1 << v)) { spots++; at = c; }
            }
            if (spots === 0) return;
            if (spots === 1) { best = at; bm = 1 << v; bestCount = 1; break; }
          }
        }
      }
      const k = cageOf[best];
      const saved = mask.slice();
      for (let v = 1; v <= n; v++) {
        if (!(bm & (1 << v))) continue;
        const trail = [];
        if (assign(best, v, trail)) {
          g[best] = v; left[k]--;
          rec();
          g[best] = 0; left[k]++;
        }
        for (let t = trail.length - 2; t >= 0; t -= 2) live[trail[t]] = trail[t + 1];
        mask.set(saved);
        if (aborted || sols.length >= limit) return;
      }
    }
    rec();
    return { sols, aborted, nodes };
  }

  // ---------- generate ----------
  function generate(n, d, seed) {
    n = Math.max(3, Math.min(9, n | 0));
    const P = levelParams(n, d);
    const rng = makeRng(`${seed}|${n}|${P.d}`);
    let last = null;
    const cache = new Map();
    for (let attempt = 0; attempt < 6; attempt++) {
      const sol = latinSquare(n, rng);
      const mk = (cells) => ({ cells, tweak: 0, ...chooseOp(cells.map((c) => sol[c]), P, rng) });
      const cages = partition(n, P, rng).map(mk);
      last = { sol, cages };
      for (let iter = 0; iter < 250; iter++) {
        const res = solve(n, cages, 2, 6000, cache);
        if (res.sols.length === 1 && !res.aborted) return finish(n, P.d, seed, sol, cages, true);
        let c, k;
        if (res.sols.length >= 2) {
          const [a, b] = res.sols;
          const diffs = [];
          for (let i = 0; i < n * n; i++) if (a[i] !== b[i]) diffs.push(i);
          c = rng.pick(diffs);
          k = cages.findIndex((cg) => cg.cells.includes(c));
        } else {
          // search too deep to prove: break up the biggest cage
          k = cages.reduce((a, cg, i) => (cg.cells.length > cages[a].cells.length ? i : a), 0);
          c = rng.pick(cages[k].cells);
          cages[k].tweak = 1;
        }
        const cg = cages[k];
        if (cg.tweak < 1) { // first try a different operation on this cage
          cg.tweak++;
          const vals = cg.cells.map((x) => sol[x]);
          const alts = allOps(vals, P).filter((o) => o !== cg.op);
          if (alts.length) { cg.op = rng.pick(alts); cg.target = evalOp(cg.op, vals); continue; }
        }
        // otherwise split that cell off as a given
        const parts = components(cg.cells.filter((x) => x !== c), n);
        cages.splice(k, 1, mk([c]), ...parts.map(mk));
      }
    }
    return finish(n, P.d, seed, last.sol, last.cages, false);
  }
  function finish(n, d, seed, sol, cages, unique) {
    const out = cages
      .map(({ cells, op, target }) => ({ cells: cells.slice().sort((a, b) => a - b), op, target }))
      .sort((a, b) => a.cells[0] - b.cells[0]);
    return { n, d, seed, solution: sol, cages: out, unique };
  }

  // ---------- hints ----------
  // hint(puz, vals, notes, focus) finds the easiest cell a player can prove from the board as it stands.
  // Tiers: 0 single-cell cage · 1 row/col + cage arithmetic · 2 hidden singles, naked pairs
  //        3 a cage forces values into a line · 4 one-step contradiction · 5 reveal (no simple step)
  // Returns { kind:'wrong', cells } when entries disagree with the solution, null when the board is full,
  // else { kind:'cell', cell, value, tier, why:{rule,...}, zone:[cells to highlight] }.
  const popc = (x) => { let c = 0; while (x) { x &= x - 1; c++; } return c; };
  const bit1 = (x) => 31 - Math.clz32(x);
  const hintCtxs = new WeakMap();
  function hintCtx(puz) {
    let ctx = hintCtxs.get(puz);
    if (ctx) return ctx;
    const n = puz.n, lines = [];
    for (let l = 0; l < 2 * n; l++) {
      const a = [];
      for (let x = 0; x < n; x++) a.push(l < n ? l * n + x : x * n + (l - n));
      lines.push(a);
    }
    const cages = puz.cages.map((cg) => {
      const byLine = new Map();
      cg.cells.forEach((c, j) => {
        for (const l of [(c / n) | 0, n + (c % n)]) {
          if (!byLine.has(l)) byLine.set(l, []);
          byLine.get(l).push(j);
        }
      });
      return { cells: cg.cells, m: cg.cells.length, T: cageTuples(cg, n), byLine: [...byLine], set: new Set(cg.cells) };
    });
    ctx = { n, N: n * n, lines, cages, full: (1 << (n + 1)) - 2 };
    hintCtxs.set(puz, ctx);
    return ctx;
  }
  function baseMasks(ctx, vals) {
    const m = new Int32Array(ctx.N).fill(ctx.full);
    for (let i = 0; i < ctx.N; i++) if (vals[i]) m[i] = 1 << vals[i];
    return m;
  }
  // one pass of every rule allowed at `tier`; records why a cell became single. false = contradiction.
  function hintRound(ctx, m, tier, why) {
    const { n, lines, cages } = ctx;
    let bad = false;
    const narrow = (c, keep, reason) => {
      if ((m[c] & keep) === m[c]) return true;
      m[c] &= keep;
      if (!m[c]) return false;
      if (why && popc(m[c]) === 1) why[c] = reason;
      return true;
    };
    for (const idx of lines) for (const z of idx) {
      if (popc(m[z]) !== 1) continue;
      for (const y of idx) if (y !== z && !narrow(y, ~m[z], { rule: 'naked' })) return false;
    }
    cages.forEach((cg, k) => {
      if (bad) return;
      const { cells, m: len, T, byLine } = cg;
      const union = new Int32Array(len), must = new Int32Array(byLine.length).fill(-1);
      let any = false;
      for (let o = 0; o < T.length; o += len) {
        let ok = true;
        for (let j = 0; j < len; j++) if (!(m[cells[j]] & (1 << T[o + j]))) { ok = false; break; }
        if (!ok) continue;
        any = true;
        for (let j = 0; j < len; j++) union[j] |= 1 << T[o + j];
        if (tier >= 3) byLine.forEach(([, pos], b) => {
          let mk = 0;
          for (const j of pos) mk |= 1 << T[o + j];
          must[b] &= mk;
        });
      }
      if (!any) { bad = true; return; }
      for (let j = 0; j < len; j++) if (!narrow(cells[j], union[j], { rule: 'cage', cage: k })) { bad = true; return; }
      if (tier >= 3) byLine.forEach(([l], b) => {
        if (must[b] <= 0) return;
        for (const z of lines[l]) {
          if (cg.set.has(z)) continue;
          if (!narrow(z, ~must[b], { rule: 'line', cage: k, line: l, vals: must[b] })) bad = true;
        }
      });
    });
    if (bad) return false;
    if (tier >= 2) for (let l = 0; l < lines.length; l++) {
      const idx = lines[l];
      for (let v = 1; v <= n; v++) {
        let homes = 0, at = -1;
        for (const z of idx) if (m[z] & (1 << v)) { homes++; at = z; }
        if (!homes) return false;
        if (homes === 1 && m[at] !== 1 << v) { m[at] = 1 << v; if (why) why[at] = { rule: 'hidden', line: l, v }; }
      }
      for (let a = 0; a < n; a++) {
        const pa = m[idx[a]];
        if (popc(pa) !== 2) continue;
        for (let b = a + 1; b < n; b++) {
          if (m[idx[b]] !== pa) continue;
          for (const z of idx) if (z !== idx[a] && z !== idx[b] && !narrow(z, ~pa, { rule: 'pair', line: l })) return false;
        }
      }
    }
    return true;
  }
  function settle(ctx, m, tier) { // run rounds to a fixpoint; false = contradiction
    for (let r = 0; r < 60; r++) {
      const before = m.slice();
      if (!hintRound(ctx, m, tier, null)) return false;
      if (m.every((x, i) => x === before[i])) return true;
    }
    return true;
  }
  function hint(puz, vals, notes, focus) {
    const ctx = hintCtx(puz), { n, N, lines, cages } = ctx, sol = puz.solution;
    const wrong = [];
    for (let i = 0; i < N; i++) if (vals[i] && vals[i] !== sol[i]) wrong.push(i);
    if (wrong.length) return { kind: 'wrong', cells: wrong };
    const empty = [];
    for (let i = 0; i < N; i++) if (!vals[i]) empty.push(i);
    if (!empty.length) return null;

    let found = [], tier = 0, m = null;
    puz.cages.forEach((cg, k) => {
      if (cg.cells.length === 1 && !vals[cg.cells[0]]) found.push({ cell: cg.cells[0], value: cg.target, why: { rule: 'given', cage: k } });
    });
    // tiers 1-3: rounds from the entered values only; stop at the first round that pins any empty cell
    for (let t = 1; t <= 3 && !found.length; t++) {
      tier = t;
      m = baseMasks(ctx, vals);
      const why = [];
      for (let r = 0; r < 60; r++) {
        const before = m.slice();
        if (!hintRound(ctx, m, t, why)) break;
        for (const i of empty) if (popc(m[i]) === 1) found.push({ cell: i, value: bit1(m[i]), why: why[i] || { rule: 'naked' } });
        if (found.length || m.every((x, i) => x === before[i])) break;
      }
    }
    // tier 4: try each value of a 2-3 way cell; a value that collapses the board is ruled out
    if (!found.length) {
      tier = 4;
      for (const i of empty) {
        const c = popc(m[i]);
        if (c < 2 || c > 3) continue;
        let keep = m[i];
        for (let v = 1; v <= n; v++) {
          if (!(m[i] & (1 << v))) continue;
          const t = m.slice();
          t[i] = 1 << v;
          if (!settle(ctx, t, 3)) keep &= ~(1 << v);
        }
        if (popc(keep) === 1) found.push({ cell: i, value: bit1(keep), why: { rule: 'trial', out: m[i] & ~keep } });
        if (found.length >= 6) break;
      }
    }
    found = found.filter((f) => f.value === sol[f.cell]); // deductions are sound; this is a guard
    if (!found.length) { // tier 5: no simple step, reveal the tightest cell
      tier = 5;
      const best = empty.reduce((a, i) => (m && popc(m[i]) < popc(m[a]) ? i : a), empty[0]);
      found = [{ cell: best, value: sol[best], why: { rule: 'reveal' } }];
    }

    // rank: skip what the notes already show, then most cells unlocked, then nearest the player
    const fresh = found.filter((f) => !notes || notes[f.cell] !== 1 << f.value);
    let pool = fresh.length ? fresh : found;
    if (pool.length > 1) {
      const fr = focus >= 0 ? (focus / n) | 0 : -1, fc = focus >= 0 ? focus % n : -1;
      for (const f of pool.slice(0, 16)) {
        const v2 = vals.slice();
        v2[f.cell] = f.value;
        const m2 = baseMasks(ctx, v2);
        hintRound(ctx, m2, 2, null);
        f.unlock = 0;
        for (let i = 0; i < N; i++) if (!v2[i] && popc(m2[i]) === 1) f.unlock++;
        f.dist = fr < 0 ? 0 : Math.abs(((f.cell / n) | 0) - fr) + Math.abs((f.cell % n) - fc);
      }
      pool = pool.slice(0, 16).sort((a, b) => b.unlock - a.unlock || a.dist - b.dist);
    }
    const pick = pool[0], w = pick.why;
    const r = (pick.cell / n) | 0, col = pick.cell % n;
    let zone;
    if (w.rule === 'given' || w.rule === 'cage') zone = cages[w.cage].cells;
    else if (w.rule === 'hidden' || w.rule === 'pair') zone = lines[w.line];
    else if (w.rule === 'line') zone = [...new Set([...cages[w.cage].cells, ...lines[w.line]])];
    else if (w.rule === 'naked') zone = [...lines[r], ...lines[n + col]];
    else zone = [];
    if (w.line != null) { w.isRow = w.line < n; w.lineNo = (w.line % n) + 1; }
    if (w.vals) w.vals = [...Array(n)].map((_, i) => i + 1).filter((v) => w.vals & (1 << v));
    if (w.out) w.out = [...Array(n)].map((_, i) => i + 1).filter((v) => w.out & (1 << v));
    return { kind: 'cell', cell: pick.cell, value: pick.value, tier, why: w, zone };
  }

  const api = { generate, evalOp, levelParams, solve, makeRng, hint };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.KenGen = api;
})(typeof window !== 'undefined' ? window : globalThis);
