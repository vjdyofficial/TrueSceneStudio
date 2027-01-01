// TrueScene Studio — Curves editor (RGB, CMYK, Lab)
// Points are [x, y] in 0..1 (x = input, y = output). The first and last points stay on the left and right edges.
// The spline here must match curve() in truescene-worker.js so the drawn line is the line that gets rendered.

const CHANNELS = {
  rgb: [['master', 'Global', '#e6e4df'], ['lum', 'Luminance', '#f4d35e'], ['r', 'Red', '#e04848'], ['g', 'Green', '#3fc85a'], ['b', 'Blue', '#4a78f0']],
  cmyk: [['c', 'Cyan', '#46c9d8'], ['m', 'Magenta', '#d853b6'], ['y', 'Yellow', '#ead34f'], ['k', 'Black', '#e6e4df']],
  lab: [['l', 'Lightness', '#e6e4df'], ['a', 'a*', '#d853b6'], ['b', 'b*', '#ead34f']],
};
const identity = () => [[0, 0], [1, 1]];
const DEFAULT = () => ({
  mode: 'rgb',
  enabled: { rgb: true, cmyk: false, lab: false },
  rgb: { master: identity(), lum: identity(), r: identity(), g: identity(), b: identity() },
  cmyk: { c: identity(), m: identity(), y: identity(), k: identity() },
  lab: { l: identity(), a: identity(), b: identity() },
});
const MAX_POINTS = 12, MIN_GAP = 0.01, STEP = 1 / 255;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const normalize = value => {
  const defaults = DEFAULT();
  const source = value && typeof value === 'object' ? value : {};
  const legacyRgb = source.rgb || source;
  const mode = ['rgb', 'cmyk', 'lab'].includes(source.mode) ? source.mode : 'rgb';
  const enabled = source.enabled && typeof source.enabled === 'object'
    ? Object.fromEntries(['rgb', 'cmyk', 'lab'].map(space => [
      space,
      typeof source.enabled[space] === 'boolean' ? source.enabled[space] : space === mode,
    ]))
    : { rgb: mode === 'rgb', cmyk: mode === 'cmyk', lab: mode === 'lab' };
  const out = { mode, enabled };
  for (const space of Object.keys(CHANNELS)) {
    const values = space === 'rgb' ? legacyRgb : source[space];
    out[space] = {};
    for (const [key] of CHANNELS[space]) {
      const points = values?.[key];
      out[space][key] = Array.isArray(points) && points.length >= 2
        ? points.map(point => Array.isArray(point) && point.length >= 2
          ? [clamp(Number(point[0]) || 0, 0, 1), clamp(Number(point[1]) || 0, 0, 1)]
          : null).filter(Boolean).sort((a, b) => a[0] - b[0])
        : defaults[space][key];
      if (out[space][key].length < 2) out[space][key] = defaults[space][key];
      out[space][key][0][0] = 0;
      out[space][key][out[space][key].length - 1][0] = 1;
    }
  }
  return out;
};

// Monotone cubic spline, same math as the worker: returns n samples across x = 0..1
export function sampleCurve(pts, n = 256) {
  pts = [...pts].sort((a, b) => a[0] - b[0]); const k = pts.length, out = new Float32Array(n);
  if (k < 2) { for (let i = 0; i < n; i++) out[i] = i / (n - 1); return out; }
  const dx = [], s = [], m = new Array(k);
  for (let i = 0; i < k - 1; i++) { dx[i] = pts[i + 1][0] - pts[i][0]; s[i] = dx[i] > 1e-6 ? (pts[i + 1][1] - pts[i][1]) / dx[i] : 0; }
  m[0] = s[0]; m[k - 1] = s[k - 2];
  for (let i = 1; i < k - 1; i++) m[i] = s[i - 1] * s[i] <= 0 ? 0 : (s[i - 1] + s[i]) / 2;
  for (let i = 0; i < k - 1; i++) {
    if (Math.abs(s[i]) < 1e-9) { m[i] = 0; m[i + 1] = 0; continue; }
    const a = m[i] / s[i], b = m[i + 1] / s[i], h = a * a + b * b;
    if (h > 9) { const t = 3 / Math.sqrt(h); m[i] = t * a * s[i]; m[i + 1] = t * b * s[i]; } }
  for (let i = 0, j = 0; i < n; i++) { const x = i / (n - 1);
    while (j < k - 2 && x > pts[j + 1][0]) j++;
    const d = dx[j] || 1e-6, t = clamp((x - pts[j][0]) / d, 0, 1), t2 = t * t, t3 = t2 * t;
    out[i] = clamp((2*t3 - 3*t2 + 1) * pts[j][1] + (t3 - 2*t2 + t) * d * m[j] + (-2*t3 + 3*t2) * pts[j + 1][1] + (t3 - t2) * d * m[j + 1], 0, 1); }
  return out;
}

// Curves panel: channel tabs, an SVG graph, numeric Input/Output boxes, and keyboard editing.
// Mouse: click empty space to add a point, drag to move, right-click a point to remove it.
// Keyboard (when the graph is focused): arrows nudge (Shift = 10x), Delete removes, Escape deselects.
export function curveEditor(el, send) {
  let curves = DEFAULT(), space = 'rgb', ch = 'master', sel = -1, dragging = false, histogram = null;
  const channels = () => CHANNELS[space];
  const color = () => channels().find(c => c[0] === ch)[2];
  const list = () => curves[space][ch];

  el.innerHTML = `
    <div class="tabs curve-spaces">${[['rgb', 'RGB'], ['cmyk', 'CMYK'], ['lab', 'LAB']].map(([k, n]) => `
      <div class="curve-space-option">
        <button type="button" data-space="${k}">${n}</button>
        <label title="Apply ${n} curves"><input type="checkbox" data-enable="${k}" aria-label="Apply ${n} curves"><span>On</span></label>
      </div>`).join('')}</div>
    <div class="tabs curve-channels"></div>
    <p class="curve-mode-note" style="color:var(--muted);font-size:11px;margin:4px 0">Curve Spectrum: enabled spaces apply in RGB, CMYK, then Lab order.</p>
    <svg class="curve" viewBox="0 0 256 256" tabindex="0" aria-label="Curve graph with histogram"
      style="width:100%;aspect-ratio:1;display:block;background:#111;border-radius:6px;touch-action:none;cursor:crosshair;color:var(--muted)"></svg>
    <div class="row"><span>Input</span><input class="num in" type="number" min="0" max="255" step="1" disabled></div>
    <div class="row"><span>Output</span><input class="num out" type="number" min="0" max="255" step="1" disabled></div>
    <div class="bar" style="margin:6px 0 2px"><button class="rm" disabled>Remove point</button><button class="reset">Reset channel</button></div>
    <p class="hint" style="color:var(--muted);font-size:11px;margin:4px 0">Click to add · drag to move · right-click or Delete to remove · arrows nudge</p>`;

  const svg = el.querySelector('svg'), inBox = el.querySelector('.in'), outBox = el.querySelector('.out'), rm = el.querySelector('.rm');
  const channelTabs = el.querySelector('.curve-channels');
  const X = x => x * 256, Y = y => 256 - y * 256;

  function drawTabs() {
    channelTabs.innerHTML = channels().map(([key, name]) => `<button data-ch="${key}">${name}</button>`).join('');
    channelTabs.querySelectorAll('button').forEach(button => {
      button.classList.toggle('on', button.dataset.ch === ch);
      button.onclick = () => { ch = button.dataset.ch; sel = -1; draw(); };
    });
    el.querySelectorAll('.curve-space-option').forEach(option => {
      const button = option.querySelector('[data-space]');
      const toggle = option.querySelector('[data-enable]');
      button.classList.toggle('on', button.dataset.space === space);
      button.setAttribute('aria-pressed', String(button.dataset.space === space));
      toggle.checked = curves.enabled[button.dataset.space];
      toggle.onchange = () => {
        curves.enabled[button.dataset.space] = toggle.checked;
        commit();
      };
      button.onclick = () => {
        space = button.dataset.space;
        ch = CHANNELS[space][0][0];
        curves.mode = space;
        sel = -1;
        commit();
      };
    });
  }

  function draw() {
    const pts = list(), c = color(); let s = '';
    for (let i = 1; i < 4; i++) s += `<line x1="${i * 64}" y1="0" x2="${i * 64}" y2="256" stroke="rgba(255,255,255,.12)"/>`
      + `<line x1="0" y1="${i * 64}" x2="256" y2="${i * 64}" stroke="rgba(255,255,255,.12)"/>`;
    const histogramChannels = space !== 'rgb' ? [] : ch === 'master' ? [0, 1, 2] : [ch === 'lum' ? 3 : ({ r: 0, g: 1, b: 2 })[ch]];
    const histogramColors = ['#e04848', '#3fc85a', '#4a78f0', '#bbbbbb'];
    for (const index of histogramChannels) {
      const bins = histogram?.channels?.[index];
      if (!bins) continue;
      const max = histogram.max || 1;
      const points = Array.from(bins, (n, i) => `${(i / 255 * 256).toFixed(1)},${(256 - Math.min(1, n / max) * 210).toFixed(1)}`).join(' ');
      s += `<polygon points="0,256 ${points} 256,256" fill="${histogramColors[index]}" fill-opacity=".2" stroke="${histogramColors[index]}" stroke-opacity=".55" stroke-width="1"/>`;
    }
    s += `<line x1="0" y1="256" x2="256" y2="0" stroke="rgba(255,255,255,.22)" stroke-dasharray="4 4"/>`; // no change
    const samples = sampleCurve(pts, 64);
    s += `<polyline fill="none" stroke="${c}" stroke-width="2" points="${Array.from(samples, (y, i) => `${i * 256 / 63},${Y(y)}`).join(' ')}"/>`;
    pts.forEach(([x, y], i) => {
      s += `<circle data-i="${i}" cx="${X(x)}" cy="${Y(y)}" r="${i === sel ? 6 : 4.5}" fill="${i === sel ? c : '#111'}" stroke="${c}" stroke-width="2" style="cursor:grab"/>`; });
    svg.innerHTML = s;
    drawTabs();
    const has = sel >= 0;
    inBox.disabled = outBox.disabled = !has;
    inBox.value = has ? Math.round(pts[sel][0] * 255) : '';
    outBox.value = has ? Math.round(pts[sel][1] * 255) : '';
    rm.disabled = !has || sel === 0 || sel === pts.length - 1;  // edge points can't be removed
  }

  function commit() { curves.mode = space; draw(); send({ curves: structuredClone(curves) }); }

  function move(i, p) {
    const pts = list(), last = pts.length - 1;
    let x = clamp(p.x, 0, 1), y = clamp(p.y, 0, 1);
    if (i === 0) x = 0; else if (i === last) x = 1;
    else { const lo = pts[i - 1][0] + MIN_GAP, hi = pts[i + 1][0] - MIN_GAP; x = lo <= hi ? clamp(x, lo, hi) : pts[i][0]; }
    pts[i] = [x, y];
  }

  function add(p) {
    const pts = list(); if (pts.length >= MAX_POINTS) return -1;
    const x = clamp(p.x, MIN_GAP, 1 - MIN_GAP), near = pts.findIndex(q => Math.abs(q[0] - x) < MIN_GAP);
    if (near > 0) return near;              // a point is already there: select it instead
    const k = pts.findIndex(q => q[0] > x);
    pts.splice(k, 0, [x, clamp(p.y, 0, 1)]); return k;
  }

  function remove(i) {
    const pts = list();
    if (i <= 0 || i >= pts.length - 1) return;
    pts.splice(i, 1); sel = -1; commit();
  }

  const local = e => { const r = svg.getBoundingClientRect(); return { x: (e.clientX - r.left) / r.width, y: 1 - (e.clientY - r.top) / r.height }; };
  const hitIndex = e => { const v = e.target.getAttribute && e.target.getAttribute('data-i'); return v == null ? -1 : +v; };

  svg.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    svg.focus(); const hit = hitIndex(e);
    if (hit >= 0) sel = hit;
    else { const k = add(local(e)); if (k < 0) return; sel = k; }
    dragging = true; svg.setPointerCapture(e.pointerId); commit();
  });
  svg.addEventListener('pointermove', e => { if (dragging && sel >= 0) { move(sel, local(e)); commit(); } });
  svg.addEventListener('pointerup', () => { dragging = false; });
  svg.addEventListener('contextmenu', e => { const i = hitIndex(e); if (i >= 0) { e.preventDefault(); remove(i); } });

  svg.addEventListener('keydown', e => {
    if (sel < 0 && !['Delete', 'Backspace'].includes(e.key)) return;
    const big = e.shiftKey ? 10 : 1, pts = list(), p = sel >= 0 ? pts[sel] : null;
    const moves = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key];
    if (moves && p) { e.preventDefault(); move(sel, { x: p[0] + moves[0] * STEP * big, y: p[1] + moves[1] * STEP * big }); commit(); }
    else if ((e.key === 'Delete' || e.key === 'Backspace') && sel >= 0) { e.preventDefault(); remove(sel); }
    else if (e.key === 'Escape') { sel = -1; draw(); }
  });

  // Numeric boxes: 0-255 like Photoshop/Lightroom readouts
  inBox.addEventListener('change', () => { if (sel >= 0) { move(sel, { x: +inBox.value / 255, y: list()[sel][1] }); commit(); } });
  outBox.addEventListener('change', () => { if (sel >= 0) { move(sel, { x: list()[sel][0], y: +outBox.value / 255 }); commit(); } });
  [inBox, outBox].forEach(b => b.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === 'Escape') b.blur(); }));

  rm.onclick = () => remove(sel);
  el.querySelector('.reset').onclick = () => { curves[space][ch] = DEFAULT()[space][ch]; sel = -1; commit(); };

  draw();
  // Called by the page when a photo's saved edits are restored (or reset to defaults for a new photo)
  return {
    load(p) { curves = normalize(p.curves); space = curves.mode; ch = CHANNELS[space][0][0]; sel = -1; draw(); },
    setHistogram(value) { histogram = value; draw(); }
  };
}
