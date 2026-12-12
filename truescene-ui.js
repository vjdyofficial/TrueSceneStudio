// TrueScene Studio — Color grading wheels and Color mixer (sample UI, swap sliders for your own)
const BANDS = [['Red', 0], ['Orange', 30], ['Yellow', 60], ['Green', 120], ['Aqua', 180], ['Blue', 240], ['Purple', 270], ['Magenta', 300]];
const hsl = (h, s = 90, l = 55) => `hsl(${h} ${s}% ${l}%)`;

document.head.insertAdjacentHTML('beforeend', `<style>
.swatches{display:flex;gap:6px;margin:8px 0}.sw-btn{width:26px;height:26px;border-radius:50%;border:2px solid transparent;padding:0;cursor:pointer}
.sw-btn.on{border-color:var(--text);box-shadow:0 0 0 2px var(--panel) inset}
.tabs{display:flex;gap:4px;margin:6px 0}.tabs button{flex:1;padding:4px}.tabs button.on{background:var(--accent);color:var(--panel)}
.gs{display:block;margin:6px 0}.gs-h{display:flex;justify-content:space-between;color:var(--muted);margin-bottom:4px}
.grad{-webkit-appearance:none;appearance:none;width:100%;height:6px;border-radius:3px;outline:none}
.grad::-webkit-slider-thumb{-webkit-appearance:none;width:16px;height:16px;border-radius:50%;background:#fff;border:2px solid #333;cursor:pointer}
.wheel{position:relative;width:180px;aspect-ratio:1;margin:8px auto;border-radius:50%;touch-action:none;cursor:crosshair;
  background:radial-gradient(circle,#fff 0,rgba(255,255,255,0) 70%),conic-gradient(red,yellow,lime,cyan,blue,magenta,red)}
.num{width:56px;text-align:right;background:transparent;border:1px solid transparent;border-radius:3px;color:var(--text);font:inherit}
.num:hover,.num:focus{border-color:var(--line)}.num::-webkit-inner-spin-button{display:none}
.knob{position:absolute;width:14px;height:14px;margin:-7px 0 0 -7px;border-radius:50%;background:#fff;border:2px solid #333;pointer-events:none}
</style>`);

function gradSlider(label, min, max, onInput, scale = 100, def = 0) { // gradient track + editable number, double-click resets
  const row = document.createElement('label'); row.className = 'gs';
  row.innerHTML = `<div class="gs-h"><span>${label}</span><input class="num" type="number" step="1"></div><input type="range" class="grad" min="${min}" max="${max}" step="${(max - min) / 400}" value="0">`;
  const range = row.querySelector('.grad'), num = row.querySelector('.num'), show = () => num.value = Math.round(+range.value * scale);
  const commit = v => { range.value = Math.min(max, Math.max(min, v)); show(); onInput(+range.value); };
  range.oninput = () => { show(); onInput(+range.value); };
  range.ondblclick = () => commit(def);
  // Keyboard: arrows nudge by 1, Shift + arrows by 10; type an exact value in the number box
  range.onkeydown = e => { const d = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key]; if (!d) return;
    e.preventDefault(); commit(+range.value + d * (e.shiftKey ? 10 : 1) / scale); };
  num.onchange = () => commit(+num.value / scale);
  num.onkeydown = e => { if (e.key === 'Enter' || e.key === 'Escape') num.blur(); };
  range.value = def; show(); return { row, set(v) { range.value = v; show(); }, bg(b) { range.style.background = b; } };
}

// Color equalizer: 8 color buttons + Hue / Saturation / Luminance for the selected color
export function colorMixer(el, send) {
  const vals = BANDS.map(() => ({ h: 0, s: 0, l: 0 })); let cur = 0;
  const sw = document.createElement('div'); sw.className = 'swatches';
  BANDS.forEach(([name, h], i) => { const b = document.createElement('button'); b.className = 'sw-btn'; b.title = name;
    b.style.background = hsl(h); b.onclick = () => select(i); sw.append(b); });
  const set = k => v => { vals[cur][k] = v; send({ [`hsl${cur}${k}`]: v }); };
  const H = gradSlider('Hue', -1, 1, set('h')), S = gradSlider('Saturation', -1, 1, set('s')), L = gradSlider('Luminance', -1, 1, set('l'));
  function select(i) {
    cur = i; const h = BANDS[i][1];
    [...sw.children].forEach((b, j) => b.classList.toggle('on', j === i));
    H.bg(`linear-gradient(90deg,${hsl(h - 30)},${hsl(h)},${hsl(h + 30)})`);
    S.bg(`linear-gradient(90deg,${hsl(h, 0)},${hsl(h, 100, 50)})`);
    L.bg(`linear-gradient(90deg,#000,${hsl(h)},#fff)`);
    H.set(vals[i].h); S.set(vals[i].s); L.set(vals[i].l);
  }
  el.append(sw, H.row, S.row, L.row); select(0);
  return { load(P) { BANDS.forEach((_, i) => { vals[i] = { h: P[`hsl${i}h`] || 0, s: P[`hsl${i}s`] || 0, l: P[`hsl${i}l`] || 0 }; }); select(cur); } };
}

// Color grading: Shadows / Midtones / Highlights / Global tabs, one color wheel + luminance
export function colorGrading(el, send) {
  const R = [['S', 'Shadows'], ['M', 'Midtones'], ['H', 'Highlights'], ['G', 'Global']];
  const vals = Object.fromEntries(R.map(([k]) => [k, { h: 0, s: 0, l: 0 }])); let cur = 'M';
  const tabs = document.createElement('div'); tabs.className = 'tabs';
  R.forEach(([k, n]) => { const b = document.createElement('button'); b.textContent = n; b.dataset.k = k; b.onclick = () => select(k); tabs.append(b); });
  const wheel = document.createElement('div'); wheel.className = 'wheel'; wheel.innerHTML = '<i class="knob"></i>';
  const knob = wheel.firstChild;
  const sync = () => { const { h, s } = vals[cur]; Hs.set(h); Ss.set(s); Ss.bg(`linear-gradient(90deg,#808080,${hsl(h, 100, 50)})`); place(); };
  const Hs = gradSlider('Hue', 0, 360, v => { vals[cur].h = v; sync(); send({ [`g${cur}h`]: v }); }, 1);
  const Ss = gradSlider('Saturation', 0, 1, v => { vals[cur].s = v; sync(); send({ [`g${cur}s`]: v }); });
  Hs.bg('linear-gradient(90deg,red,yellow,lime,cyan,blue,magenta,red)');
  const L = gradSlider('☼ Luminance', -1, 1, v => { vals[cur].l = v; send({ [`g${cur}l`]: v }); });
  L.bg('linear-gradient(90deg,#000,#fff)');
  const B = gradSlider('Blending', 0, 1, v => send({ gBlend: v }), 100, 0.5);
  const Bal = gradSlider('Balance', -1, 1, v => send({ gBal: v }));
  Bal.bg('linear-gradient(90deg,#222,#888,#eee)');
  const place = () => { const { h, s } = vals[cur], a = h * Math.PI / 180;
    knob.style.left = `${50 + Math.sin(a) * s * 50}%`; knob.style.top = `${50 - Math.cos(a) * s * 50}%`; };
  const drag = e => { // angle = hue, distance from center = strength
    const r = wheel.getBoundingClientRect(), dx = e.clientX - r.left - r.width / 2, dy = e.clientY - r.top - r.height / 2;
    const h = (Math.atan2(dx, -dy) * 180 / Math.PI + 360) % 360, s = Math.min(1, Math.hypot(dx, dy) / (r.width / 2));
    vals[cur].h = h; vals[cur].s = s; sync(); send({ [`g${cur}h`]: h, [`g${cur}s`]: s });
  };
  wheel.onpointerdown = e => { wheel.setPointerCapture(e.pointerId); drag(e); wheel.onpointermove = drag; };
  wheel.onpointerup = () => { wheel.onpointermove = null; };
  wheel.ondblclick = () => { vals[cur].s = 0; sync(); send({ [`g${cur}s`]: 0 }); }; // double-click resets
  function select(k) { cur = k; [...tabs.children].forEach(b => b.classList.toggle('on', b.dataset.k === k)); sync(); L.set(vals[k].l); }
  el.append(tabs, wheel, Hs.row, Ss.row, L.row, B.row, Bal.row); select('M');
  return { load(P) { for (const [k] of R) vals[k] = { h: P[`g${k}h`] || 0, s: P[`g${k}s`] || 0, l: P[`g${k}l`] || 0 }; B.set(P.gBlend ?? 0.5); Bal.set(P.gBal || 0); select(cur); } };
}
