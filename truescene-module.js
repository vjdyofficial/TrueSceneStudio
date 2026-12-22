import { exports, connect, snapshot, parseCube } from './truescene-export.js';
import { drawScopes, drawCIE } from './truescene-scopes.js';
import { colorMixer, colorGrading } from './truescene-ui.js';
const loaders = [];
for (const [title, build] of [['Color equalizer', colorMixer], ['Color grading', colorGrading]]) {
  const el = document.createElement('div'); box[title].before(el); loaders.push(build(el, send)); // picked colors stay listed below
}

// Lens blur: mode, overlay, and click-to-place center
box['Lens blur'].innerHTML = `<label class="row"><span>Mode</span><select id="lensMode"><option value="0">Linear</option>
  <option value="1" selected>Ellipse</option><option value="2">Point depth</option></select></label>
  <label class="row"><span>Show blur area</span><input id="lensShow" type="checkbox"></label>`;
document.getElementById('lensMode').onchange = e => send({ lensMode: +e.target.value });
controls.lensMode = { set: v => { document.getElementById('lensMode').value = v; }, def: 1 };
document.getElementById('lensShow').onchange = e => send({ lensShow: e.target.checked });
document.getElementById('view').addEventListener('click', e => {
  if (tool !== 'lens') return; const r = e.target.getBoundingClientRect();
  send({ lensX: (e.clientX - r.left) / r.width, lensY: (e.clientY - r.top) / r.height });
});

// Manual depth points for Depth of Field: 0 = sharp, 1 = full blur around that spot
const depthPoints = [], dpBox = box['Depth of field'].appendChild(document.createElement('div'));
const syncDepth = () => send({ depthPoints });
const showDepth = () => list(dpBox, depthPoints, [['depth', 'Depth', 0, 1]], (p, i) => `Depth point ${i + 1}`, syncDepth);
document.getElementById('view').addEventListener('click', e => {
  if (tool !== 'depth' || depthPoints.length >= 8) return;
  const r = e.target.getBoundingClientRect();
  depthPoints.push({ x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height, depth: 0 });
  showDepth(); syncDepth(); box['Depth of field'].parentNode.open = true;
});
connect(worker); window.exports = exports; // also usable from DevTools: exports.resolution(1920, 1080).crop(true)

// Export panel (sample; swap in your Sound Effects Studio sliders)
const ex = document.createElement('details');
ex.innerHTML = `<summary>Export</summary>
  <label class="row"><span>Width</span><input id="exW" type="number" min="0" placeholder="Original"></label>
  <label class="row"><span>Height</span><input id="exH" type="number" min="0" placeholder="Original"></label>
  <label class="row"><span>Crop to size</span><input id="exCrop" type="checkbox"></label>
  <label class="row"><span>Keep metadata</span><input id="exMeta" type="checkbox" checked></label>
  <label class="row"><span>Watermark</span><input id="exWm" type="checkbox"></label>
  <label class="row"><span>Logo</span><input id="exWmFile" type="file" accept="image/png,image/webp,image/svg+xml,image/jpeg"></label>
  <label class="row"><span>Position</span><select id="exPos">${['top-left','top','top-right','left','center','right','bottom-left','bottom','bottom-right']
    .map(p => `<option ${p === 'bottom-right' ? 'selected' : ''}>${p}</option>`).join('')}</select></label>
  <label class="row"><span>Text</span><input id="exText" type="text" placeholder="© Your name"></label>
  <label class="row"><span>Date</span><input id="exDate" type="checkbox"></label>
  <label class="row"><span>Font</span><input id="exFont" type="text" value="system-ui"></label>
  <label class="row"><span>Auto-save to folder</span><input id="exInto" type="checkbox"></label>
  <label class="row"><span>Folder</span><input id="exDir" type="text" placeholder="Documents\VJDY Official\Truescene\Exported"></label>
  <label class="row"><span>Format</span><select id="exFmt"><option value="image/jpeg">JPG</option><option value="image/png">PNG</option></select></label>
  <label class="row"><span>Color space</span><select id="exSpace"><option value="srgb">sRGB</option><option value="adobe-rgb">Adobe RGB (1998)</option>
    <option value="display-p3">Display P3</option><option value="rec2020">Rec. 2020</option><option value="rec709">Rec. 709</option>
    <option value="prophoto">ProPhoto RGB</option><option value="colormatch">ColorMatch RGB</option>
    <option value="cmyk">CMYK (JPG only)</option></select></label>
  <div id="exSliders"></div><canvas id="exPreview"></canvas><button id="exSave">Save a copy</button>`;
document.getElementById('panels').append(ex);
const $ = id => document.getElementById(id), pv = $('exPreview');
const updatePreview = () => ex.open && exports.preview(pv).catch(() => {});
$('exSliders').append(slider('Logo size', .03, .5, .15, v => { exports.size(v); updatePreview(); }),
  slider('Logo opacity', .1, 1, .85, v => { exports.opacity(v); updatePreview(); }),
  slider('Text size', .01, .1, .03, v => { exports.textsize(v); updatePreview(); }));
$('exText').addEventListener('input', () => ex.dispatchEvent(new Event('change')));
ex.addEventListener('change', () => {
  exports.resolution(+$('exW').value || 0, +$('exH').value || 0).crop($('exCrop').checked)
    .metadata($('exMeta').checked).watermark($('exWm').checked).position($('exPos').value)
    .text($('exText').value).date($('exDate').checked).format($('exFmt').value).colorspace($('exSpace').value)
    .font($('exFont').value.trim() || 'system-ui').exportintoDirectory($('exInto').checked).exportDirectory($('exDir').value.trim());
  updatePreview();
});
$('exWmFile').onchange = async e => { if (e.target.files[0]) { await exports.loadwatermark(e.target.files[0]); $('exWm').checked = true; exports.watermark(true); updatePreview(); } };
ex.addEventListener('toggle', updatePreview);
$('exSave').onclick = () => exports.saveascopy();
$('file').addEventListener('change', e => e.target.files[0] && exports.source(e.target.files[0]));

$('cubeIn').onchange = async e => {
  const f = e.target.files[0]; if (!f) return;
  try { const { size, data } = parseCube(await f.text()); worker.postMessage({ type: 'lut', size, data }, [data.buffer]); }
  catch (err) { console.error(err.message); }
};

// ---- Disk: per-image edits (appData), LUT library, open by path, drag & drop ----
import('./truescene-library.js').then(lib => {
  let current = null, saveTimer;
  window.onEdit = () => { if (!current) return; clearTimeout(saveTimer); const name = current; saveTimer = setTimeout(() => lib.saveEdits(name, state), 1000); };
  function applyState(p) { // reset everything to defaults, then apply the saved edits
    const name = current; current = null; worker.postMessage({ type: 'reset' }); for (const k in state) delete state[k];
    for (const [k, c] of Object.entries(controls)) c.set(p[k] ?? c.def);
    points.splice(0, Infinity, ...(p.points || [])); picks.splice(0, Infinity, ...(p.picks || [])); showPoints(); showPicks();
    depthPoints.splice(0, Infinity, ...(p.depthPoints || [])); showDepth(); loaders.forEach(l => l.load(p));
    const { lut, ...rest } = p; setLut(lut || null, false); send(rest); current = name;
  }
  window.openImage = async src => { // a File, or a path on disk: openImage('C:\\Photos\\IMG_0001.CR3')
    const f = typeof src === 'string' ? await lib.fileFromPath(src) : src;
    current = null; exports.source(f); if (!(await loadImageFile(f))) return;
    current = f.name; applyState((await lib.loadEdits(f.name))?.params || {});
  };
  window.rollback = async (steps = 1) => { const p = current && await lib.rollback(current, steps); if (p) applyState(p); };

  // LUT library panel: imported .cube files, click to apply, Remove deletes the file
  const lutPanel = document.createElement('details'); lutPanel.innerHTML = '<summary>LUTs</summary><div id="lutList"></div>';
  box.Color.parentNode.after(lutPanel);
  async function refreshLuts() {
    const list = $('lutList'); list.innerHTML = '';
    for (const n of ['', ...await lib.listLuts()]) {
      const row = document.createElement('div'), lab = document.createElement('label'); row.className = 'item head';
      lab.style.cssText = 'flex:1;cursor:pointer'; lab.innerHTML = `<input type="radio" name="lut" ${(state.lut || '') === n ? 'checked' : ''}> `;
      lab.append(n ? n.replace(/\.cube$/i, '') : 'None'); lab.firstChild.onchange = () => setLut(n || null); row.append(lab);
      if (n) { const b = document.createElement('button'); b.textContent = 'Remove';
        b.onclick = async () => { if (state.lut === n) await setLut(null); await lib.removeLut(n); refreshLuts(); }; row.append(b); }
      list.append(row);
    }
  }
  async function setLut(name, record = true) {
    if (name) { try { const { size, data } = parseCube(await lib.readLut(name)); worker.postMessage({ type: 'lut', size, data }, [data.buffer]); }
      catch (err) { console.error(err.message); return; } }
    else worker.postMessage({ type: 'lutClear' });
    if (record) send({ lut: name }); else state.lut = name; refreshLuts();
  }
  const addLut = async f => setLut(await lib.importLut(f));
  $('cubeIn').onchange = e => e.target.files[0] && addLut(e.target.files[0]);
  refreshLuts();

  document.addEventListener('dragover', e => e.preventDefault());
  document.addEventListener('drop', e => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (!f) return;
    /\.cube$/i.test(f.name) ? addLut(f) : window.openImage(f); });
});

// Histogram + color space refresh after each render (debounced)
let timer;
worker.addEventListener('message', ({ data: m }) => {
  if (m.type !== 'rendered') return; clearTimeout(timer);
  timer = setTimeout(async () => { const { bitmap } = await snapshot(256); drawScopes(bitmap, $('hist'), $('vec')); drawCIE(bitmap, $('cie'), $('cieSvg')); bitmap.close(); updatePreview(); }, 150);
});

const points = [], picks = [];
let tool = null;


// ---- Canvas Zoom and Pan ----
const viewEl = document.getElementById('view');
const viewport = document.getElementById('viewport');

const zoomRange = document.getElementById('zoomRange');
const zoomValue = document.getElementById('zoomValue');

let zoom = 1;
let panX = 0;
let panY = 0;

let dragging = false;
let panMoved = false;

let startX = 0;
let startY = 0;
let startPanX = 0;
let startPanY = 0;

function updateZoom() {
  viewEl.style.setProperty('--zoom', zoom);
  viewEl.style.setProperty('--pan-x', `${panX}px`);
  viewEl.style.setProperty('--pan-y', `${panY}px`);
  viewport.style.setProperty('--zoom', zoom);
  viewport.style.setProperty('--pan-x', `${panX}px`);
  viewport.style.setProperty('--pan-y', `${panY}px`);
  window.updateBeforeAfterSplit?.();

  zoomRange.value = Math.round(zoom * 100);
  zoomValue.textContent = `${Math.round(zoom * 100)}%`;
}

function setZoom(value) {
  zoom = Math.max(0.25, Math.min(10, value));
  updateZoom();
}

function resetZoom() {
  zoom = 1;
  panX = 0;
  panY = 0;
  updateZoom();
}

// Slider
zoomRange.addEventListener('input', () => {
  setZoom(Number(zoomRange.value) / 100);
});

// Buttons
document.getElementById('zoomIn').onclick = () => {
  setZoom(zoom + 0.1);
};

document.getElementById('zoomOut').onclick = () => {
  setZoom(zoom - 0.1);
};

document.getElementById('zoomFit').onclick = resetZoom;

// Mouse wheel zoom
viewport.addEventListener('wheel', e => {
  e.preventDefault();

  const factor = e.deltaY < 0 ? 1.1 : 1 / 1.1;
  setZoom(zoom * factor);
}, { passive: false });

// Drag to pan when zoomed in
viewport.addEventListener('pointerdown', e => {
  if (e.button !== 0 || zoom <= 1 || tool) return;

  dragging = true;
  panMoved = false;

  // Match navigator dragging: disable transform animation only while panning.
  viewport.style.setProperty('--view-transition', 'none');

  startX = e.clientX;
  startY = e.clientY;

  startPanX = panX;
  startPanY = panY;

  viewport.setPointerCapture(e.pointerId);
});

viewport.addEventListener('pointermove', e => {
  if (!dragging) return;

  const dx = e.clientX - startX;
  const dy = e.clientY - startY;

  if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
    panMoved = true;
  }

  panX = startPanX + dx;
  panY = startPanY + dy;

  updateZoom();
});

function endPan() {
  if (!dragging) return;

  dragging = false;
  viewport.style.removeProperty('--view-transition');

  // Prevent a drag from accidentally activating a selection tool.
  if (panMoved) {
    setTimeout(() => {
      panMoved = false;
    }, 0);
  }
}

viewport.addEventListener('pointerup', endPan);
viewport.addEventListener('pointercancel', endPan);

// Prevent drag-release from triggering canvas tools.
viewport.addEventListener('click', e => {
  if (!panMoved) return;

  e.preventDefault();
  e.stopImmediatePropagation();
}, true);

updateZoom();