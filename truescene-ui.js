// TrueScene Studio — Color grading wheels and Color mixer (sample UI, swap sliders for your own)
const BANDS = [['Red', 0], ['Orange', 30], ['Yellow', 60], ['Green', 120], ['Aqua', 180], ['Blue', 240], ['Purple', 270], ['Magenta', 300]];
const hsl = (h, s = 90, l = 55) => `hsl(${h} ${s}% ${l}%)`;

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

const COLOR_FILTERS = [
  { id: 'dark-pearl', name: 'Dark Pearl', color: '#435967' },
  { id: 'matte-bronze', name: 'Matte Bronze', color: '#795849', matte: true },
  { id: 'venture-teal', name: 'Venture Teal', color: '#17464A' },
  { id: 'palladium', name: 'Palladium', color: '#667680' },
  { id: 'caramel', name: 'Caramel', color: '#B97848' },
  { id: 'matte-caramel', name: 'Matte Caramel', color: '#9A674B', matte: true },
  { id: 'matte-teal', name: 'Matte Teal', color: '#42686A', matte: true },
  { id: 'leaf-green', name: 'Leaf Green', color: '#52754D' },
  { id: 'matte-leaf', name: 'Matte Leaf', color: '#667451', matte: true },
];

export function colorFilters(el, send) {
  const selected = [];
  let amount = 0.65;
  let tolerance = 24;
  const palette = document.createElement('div');
  palette.className = 'color-filter-palette';
  const stack = document.createElement('ol');
  stack.className = 'color-filter-stack';
  const status = document.createElement('small');
  status.className = 'color-filter-status';
  status.textContent = 'Choose up to five presets. Similar colors are matched while brightness is preserved; filters apply from top to bottom.';
  const strength = document.createElement('label');
  strength.className = 'color-filter-strength';
  strength.innerHTML = '<span>Strength <output>65%</output></span><input type="range" min="0" max="100" value="65">';
  const strengthRange = strength.querySelector('input');
  const strengthOutput = strength.querySelector('output');
  const matchRange = document.createElement('label');
  matchRange.className = 'color-filter-strength';
  matchRange.innerHTML = '<span>Match tolerance <output>24</output></span><input type="range" min="4" max="60" step="1" value="24">';
  const toleranceRange = matchRange.querySelector('input');
  const toleranceOutput = matchRange.querySelector('output');
  const clear = document.createElement('button');
  clear.type = 'button';
  clear.className = 'color-filter-clear';
  clear.textContent = 'Clear filters';

  function emit() {
    const presets = selected.map(id => COLOR_FILTERS.find(preset => preset.id === id));
    send({
      colorFilters: [...selected],
      colorFilterData: presets.flatMap(preset => {
        const rgb = preset.color.match(/[A-Fa-f0-9]{2}/g).map(value => parseInt(value, 16) / 255);
        return [...rgb, preset.matte ? 1 : 0];
      }),
      colorFilterAmount: amount,
      colorFilterTolerance: tolerance,
    });
  }

  function render() {
    palette.replaceChildren();
    for (const preset of COLOR_FILTERS) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'color-filter-preset';
      button.setAttribute('aria-pressed', String(selected.includes(preset.id)));
      button.title = selected.includes(preset.id) ? `Remove ${preset.name}` : `Use ${preset.name}`;
      const swatch = document.createElement('i');
      swatch.style.backgroundColor = preset.color;
      const name = document.createElement('span');
      name.textContent = preset.name;
      button.append(swatch, name);
      button.onclick = () => {
        const index = selected.indexOf(preset.id);
        if (index >= 0) selected.splice(index, 1);
        else if (selected.length < 5) selected.push(preset.id);
        else status.textContent = 'You can use up to five filters at once.';
        render();
        emit();
      };
      palette.append(button);
    }

    stack.replaceChildren();
    selected.forEach((id, index) => {
      const preset = COLOR_FILTERS.find(item => item.id === id);
      const item = document.createElement('li');
      item.className = 'color-filter-slot';
      const swatch = document.createElement('i');
      swatch.style.backgroundColor = preset.color;
      const name = document.createElement('span');
      name.textContent = `${index + 1}. ${preset.name}`;
      const up = document.createElement('button');
      up.type = 'button';
      up.textContent = '↑';
      up.title = 'Move up';
      up.setAttribute('aria-label', `Move ${preset.name} up`);
      up.disabled = index === 0;
      up.onclick = () => move(index, -1);
      const down = document.createElement('button');
      down.type = 'button';
      down.textContent = '↓';
      down.title = 'Move down';
      down.setAttribute('aria-label', `Move ${preset.name} down`);
      down.disabled = index === selected.length - 1;
      down.onclick = () => move(index, 1);
      item.append(swatch, name, up, down);
      stack.append(item);
    });
    for (const button of palette.children)
      button.classList.toggle('on', button.getAttribute('aria-pressed') === 'true');
  }

  function move(index, offset) {
    const target = index + offset;
    if (target < 0 || target >= selected.length) return;
    [selected[index], selected[target]] = [selected[target], selected[index]];
    render();
    emit();
  }

  strengthRange.oninput = () => {
    amount = Number(strengthRange.value) / 100;
    strengthOutput.value = `${strengthRange.value}%`;
    emit();
  };
  toleranceRange.oninput = () => {
    tolerance = Number(toleranceRange.value);
    toleranceOutput.value = String(tolerance);
    emit();
  };
  clear.onclick = () => {
    selected.length = 0;
    status.textContent = 'Filters cleared.';
    render();
    emit();
  };
  el.classList.add('color-filter-controls');
  el.append(palette, stack, strength, matchRange, clear, status);
  render();

  return {
    load(P) {
      const saved = Array.isArray(P.colorFilters) ? P.colorFilters : [];
      selected.splice(0, selected.length, ...saved
        .filter((id, index) => COLOR_FILTERS.some(preset => preset.id === id) && saved.indexOf(id) === index)
        .slice(0, 5));
      amount = Number.isFinite(+P.colorFilterAmount) ? Math.max(0, Math.min(1, +P.colorFilterAmount)) : 0.65;
      tolerance = Number.isFinite(+P.colorFilterTolerance) ? Math.max(4, Math.min(60, +P.colorFilterTolerance)) : 24;
      strengthRange.value = String(Math.round(amount * 100));
      strengthOutput.value = `${strengthRange.value}%`;
      toleranceRange.value = String(Math.round(tolerance));
      toleranceOutput.value = String(Math.round(tolerance));
      render();
      emit();
    },
  };
}
