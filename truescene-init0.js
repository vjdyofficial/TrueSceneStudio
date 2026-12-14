const worker = new Worker('truescene-worker.js');
const view = document.getElementById('view').transferControlToOffscreen();
worker.postMessage({ type: 'init', canvas: view }, [view]);

const state = {}; // every edit of the current photo (saved per image)
const send = params => { Object.assign(state, params); worker.postMessage({ type: 'params', params }); window.onEdit?.(); };
const download = (blob, name) => { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); };
worker.onmessage = ({ data: m }) => {
  if (m.type === 'cube') download(new Blob([m.text], { type: 'text/plain' }), 'truescene.cube');
  else if (m.type === 'image') download(m.blob, 'truescene.jpg');
  else if (m.type === 'error') console.error('TrueScene worker:', m.message);
};

// [key, label, min, max, default, heading]
const bands = ['Red','Orange','Yellow','Green','Aqua','Blue','Purple','Magenta'];
const ranges = [['S','Shadows'],['M','Midtones'],['H','Highlights'],['G','Global']];
const PANELS = {
  Basic: [['exposure','Exposure',-5,5],['contrast','Contrast'],['highlights','Highlights'],['shadows','Shadows'],['whites','Whites'],['blacks','Blacks'],['brightness','Brightness']],
  Color: [['temp','Temperature'],['tint','Tint'],['vibrance','Vibrance'],['saturation','Saturation'],['lutAmt','LUT amount',0,1,1]],
  'Color equalizer': [],   // built by colorMixer() in truescene-ui.js
  'Color grading': [],     // built by colorGrading() in truescene-ui.js
  Selective: [],
  Detail: [['sharpen','Sharpen / blur',-1,1]],
  Effects: [['glow','Glow',0,1],['texture','Texture'],['grain','Grain',0,1],['vignette','Vignette'],['dehaze','Dehaze']],
  Bloom: { bypass: 'bloom', s: [['bloom','Strength',0,1],['bloomSize','Size',0,1,.5],['bloomRange','Source range',0,1,.7],['bloomSoft','Softness',0,1,.3]] },
  Halation: { bypass: 'hal', s: [['hal','Strength',0,1],['halSize','Size',0,1,.4],['halHardness','Hardness',0,1,.5],['halGrainless','Grainless',0,1,1],
    ['halSrc','Source range',0,1,.75],['halDst','Destination range',0,1,.5],['halShift','Global shift',0,1],['halHue','Hue',0,360,10]] },
  'Chromatic aberration': { bypass: 'ca', s: [['ca','Strength',0,1],['caFall','Falloff',0,4,2],['caBal','Color balance'],['caAna','Anamorphic',0,1]] },
  'Depth of field': { bypass: 'dof', s: [['dof','Blur',0,1],['dofFeather','Edge feather',0,1,.1],['dofBokeh','Bokeh highlights',0,1,.3],
    ['dofSens','Mask sensitivity',0,1,.5],['dofGrow','Expand / shrink mask']] },
  'Lens blur': { bypass: 'lens', s: [['lens','Blur',0,1],['lensSize','Sharp area',0,1,.15],['lensTrans','Transition',0,1,.25],
    ['lensAngle','Angle',-90,90,0],['lensRatio','Ellipse shape',.3,3,1.5],['lensBokeh','Bokeh highlights',0,1,.3]] },
  Perspective: [['vertical','Vertical tilt'],['horizontal','Horizontal tilt'],['rotate','Rotate',-45,45],['scale','Scale',.5,2,1]]
};

function slider(label, min, max, def, onInput) {
  const row = document.createElement('label'); row.className = 'row';
  row.innerHTML = `<span>${label}</span><input type="range" min="${min}" max="${max}" step="${(max - min) / 400}" value="${def}"><input class="num" type="number">`;
  const range = row.querySelector('input'), num = row.querySelector('.num'), scale = max > 10 ? 1 : 100;
  const show = () => num.value = Math.round(+range.value * scale), update = () => { show(); onInput(+range.value); };
  const commit = v => { range.value = Math.min(max, Math.max(min, v)); update(); };
  range.oninput = update; range.ondblclick = () => commit(def); // double-click resets
  // Keyboard: arrows nudge by 1, Shift + arrows by 10; type an exact value in the number box
  range.onkeydown = e => { const d = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key]; if (!d) return;
    e.preventDefault(); commit(+range.value + d * (e.shiftKey ? 10 : 1) / scale); };
  num.onchange = () => commit(+num.value / scale);
  num.onkeydown = e => { if (e.key === 'Enter' || e.key === 'Escape') num.blur(); };
  row.set = v => { range.value = v; show(); }; show(); return row;
}
const OFF = ['bloom', 'hal', 'ca', 'dof'], controls = {}; // effects that start switched off; key -> { set, def }
const root = document.getElementById('panels'), box = {};
for (const [title, p] of Object.entries(PANELS)) {
  const d = document.createElement('details'); d.open = title === 'Basic';
  d.innerHTML = `<summary>${title}</summary>`;
  if (p.bypass) { // bypass switch: checked = effect on
    d.querySelector('summary').insertAdjacentHTML('beforeend', `<label class="byp"><input type="checkbox" ${OFF.includes(p.bypass) ? '' : 'checked'}> On</label>`);
    const cb = d.querySelector('.byp input'); cb.onclick = e => e.stopPropagation(); cb.onchange = () => send({ [p.bypass + 'On']: cb.checked });
    controls[p.bypass + 'On'] = { set: v => { cb.checked = !!v; }, def: !OFF.includes(p.bypass) };
  }
  for (const [key, label, min = -1, max = 1, def = 0, heading] of (p.s || p)) {
    if (heading) d.insertAdjacentHTML('beforeend', `<h4>${heading}</h4>`);
    const row = slider(label, min, max, def, v => send({ [key]: v })); controls[key] = { set: row.set, def }; d.append(row);
  }
  box[title] = d.appendChild(document.createElement('div')); root.append(d);
}

// Depth of field: AI subject detection runs after each photo loads
box['Depth of field'].innerHTML = `<label class="row"><span>Show mask</span><input id="dofMask" type="checkbox"></label><p id="dofStatus" class="row"></p>`;
document.getElementById('dofMask').onchange = e => send({ dofShowMask: e.target.checked });
async function detect() {
  const st = document.getElementById('dofStatus'); st.textContent = 'Detecting subject…';
  try { const { detectSubject } = await import('./truescene-dof.js'); await detectSubject(worker); st.textContent = 'Subject detected'; }
  catch (err) { st.textContent = 'Subject detection failed. Check the console for details.'; console.error(err); }
}

// Selective points and picked equalizer colors (up to 8 each)
const points = [], picks = []; let tool = null;
function list(el, arr, fields, head, sync) {
  el.innerHTML = '';
  arr.forEach((it, i) => {
    const item = document.createElement('div'); item.className = 'item';
    item.innerHTML = `<div class="head"><span>${head(it, i)}</span><button>Remove</button></div>`;
    item.querySelector('button').onclick = () => { arr.splice(i, 1); list(el, arr, fields, head, sync); sync(); };
    for (const [k, label, min = -1, max = 1] of fields) item.append(slider(label, min, max, it[k], v => { it[k] = v; sync(); }));
    el.append(item);
  });
}
const syncPoints = () => send({ points }), syncPicks = () => send({ picks });
const showPoints = () => list(box.Selective, points, [['r','Radius',.02,.6],['brightness','Brightness'],['contrast','Contrast'],['saturation','Saturation'],['structure','Structure']], (p, i) => `Point ${i + 1}`, syncPoints);
const showPicks = () => list(box['Color equalizer'], picks, [['h','Hue'],['s','Saturation'],['l','Luminance']],
  p => `<i class="sw" style="background:rgb(${p.rgb})"></i>Picked color`, syncPicks);

document.querySelectorAll('#tools button').forEach(b => b.onclick = () => {
  tool = tool === b.dataset.tool ? null : b.dataset.tool;
  document.querySelectorAll('#tools button').forEach(x => x.classList.toggle('on', x.dataset.tool === tool));
});
document.getElementById('view').addEventListener('click', e => {
  const r = e.target.getBoundingClientRect(), x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
  if (tool === 'point' && points.length < 8) { points.push({ x, y, r: .15, brightness: 0, contrast: 0, saturation: 0, structure: 0 }); showPoints(); syncPoints(); box.Selective.parentNode.open = true; }
  if (tool === 'pick' && picks.length < 8) worker.postMessage({ type: 'pick', x, y });
});
worker.addEventListener('message', ({ data: m }) => {
  if (m.type === 'picked') { picks.push({ hue: m.hue, rgb: m.rgb, h: 0, s: 0, l: 0 }); showPicks(); syncPicks(); box['Color equalizer'].parentNode.open = true; }
});

async function loadImageFile(f) {
  const { isRaw, loadRaw } = await import('./truescene-raw.js');
  if (isRaw(f.name)) { try { await loadRaw(f, worker); } catch (err) { console.error('RAW decode failed:', err); return false; } }
  else { const bitmap = await createImageBitmap(f); worker.postMessage({ type: 'image', bitmap }, [bitmap]); }
  detect(); return true;
}
document.getElementById('file').onchange = e => e.target.files[0] && window.openImage(e.target.files[0]);
document.getElementById('cube').onclick = () => worker.postMessage({ type: 'exportCube', size: 33 });
document.getElementById('jpg').onclick = () => worker.postMessage({ type: 'exportImage', mime: 'image/jpeg' });

// Curves (no editor UI yet): points are [input, output] in 0..1
// send({ curves: { master: [[0,0],[.25,.2],[.75,.8],[1,1]], r: [[0,0],[1,1]] } });