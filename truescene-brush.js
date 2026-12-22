import { loadBrushMask, saveBrushMask } from './truescene-library.js';
import { createBrushCursor } from './truescene-brush-cursor.js';
import { createPerspectiveTransform } from './truescene-perspective.js';

// Brush mask: paint a mask on the photo, then adjust only the painted area.
export function start({ state, send, box, viewEl, worker, loaders }) {
  const panel = box["Brush mask"];
  panel.innerHTML = `<div class="brush-tools">
      <button type="button" data-mode="brush">Brush</button>
      <button type="button" data-mode="eraser">Eraser</button>
    </div>
    <p class="brush-hint">Pick Brush or Eraser, then paint on the photo.</p>
    <label class="row"><span>Size</span><input id="brushSize" type="range" min="0.01" max="0.4" step="0.005" value="0.08"></label>
    <label class="row"><span>Softness</span><input id="brushSoft" type="range" min="0" max="1" step="0.01" value="0.6"></label>
    <label class="row"><span>Show mask</span><input id="brushShow" class="switch" type="checkbox"></label>
    <button type="button" id="brushClear">Clear mask</button>
    <h4>Masked adjustments</h4>
    <div id="brushAdjust"></div>`;

  const size = panel.querySelector("#brushSize");
  const soft = panel.querySelector("#brushSoft");
  const show = panel.querySelector("#brushShow");
  const clear = panel.querySelector("#brushClear");
  const adjust = panel.querySelector("#brushAdjust");
  const cursor = createBrushCursor(viewEl, () => state);
  let lastPointer = null;

  const fields = {};

  const sliders = [
    { key: "maskExp", label: "Exposure", min: -1, max: 1, value: 0 },
    { key: "maskCon", label: "Contrast", min: -1, max: 1, value: 0 },
    { key: "maskSat", label: "Saturation", min: -2, max: 0, value: -1 },
    { key: "maskTemp", label: "Temperature", min: -1, max: 1, value: 0 },
  ];

  for (const { key, label, min, max, value } of sliders) {
    const row = document.createElement("label");
    row.className = "row";
    row.innerHTML = `
    <span>${label}</span>
    <input type="range"
      min="${min}"
      max="${max}"
      step="0.01"
      value="${value}">
  `;

    const input = row.querySelector("input");

    input.oninput = () => send({ [key]: Number(input.value) });

    input.ondblclick = () => {
      input.value = value;
      send({ [key]: value });
    };

    fields[key] = input;
    adjust.append(row);
  }

  // The mask lives in a canvas; only its alpha channel is sent to the worker.
  const mask = document.createElement("canvas");
  let mode = null,
    painting = false,
    queued = false,
    saveTimer = 0,
    loadRevision = 0,
    saveQueue = Promise.resolve();

  const ctx = () => mask.getContext("2d", { willReadFrequently: true });
  const updateCursor = event => {
    lastPointer = event;
    if (!mode || document.body.dataset.fileOpen !== 'true') {
      cursor.hide();
      return;
    }
    const rect = viewEl.getBoundingClientRect();
    cursor.show(event, +size.value, +soft.value, rect.width / Math.max(1, rect.height));
  };
  size.oninput = () => lastPointer && updateCursor(lastPointer);
  soft.oninput = () => lastPointer && updateCursor(lastPointer);
  window.addEventListener('truescene:edit', () => lastPointer && updateCursor(lastPointer));
  window.addEventListener('truescene:view', () => lastPointer && updateCursor(lastPointer));

  const resize = () => {
    const w = Number(viewEl.dataset.sourceWidth) || Number(viewEl.dataset.fullWidth) || viewEl.width || 1024,
      h = Number(viewEl.dataset.sourceHeight) || Number(viewEl.dataset.fullHeight) || viewEl.height || 1024;
    const k = Math.min(1, 1024 / Math.max(w, h));
    const nw = Math.max(16, Math.round(w * k)),
      nh = Math.max(16, Math.round(h * k));
    if (mask.width === nw && mask.height === nh) return;
    const old = document.createElement("canvas");
    old.width = mask.width;
    old.height = mask.height;
    if (mask.width) old.getContext("2d").drawImage(mask, 0, 0);
    mask.width = nw;
    mask.height = nh;
    if (old.width) ctx().drawImage(old, 0, 0, nw, nh);
  };

  const alphaData = () => {
    const rgba = ctx().getImageData(0, 0, mask.width, mask.height).data;
    const alpha = new Uint8Array(mask.width * mask.height);
    for (let i = 0; i < alpha.length; i++) alpha[i] = rgba[i * 4 + 3];
    return alpha;
  };
  const persist = () => {
    clearTimeout(saveTimer);
    const name = window.currentImageName;
    if (!name || !mask.width) return;
    const width = mask.width, height = mask.height, alpha = alphaData();
    saveTimer = setTimeout(() => {
      saveQueue = saveQueue.then(() => saveBrushMask(name, width, height, alpha)).catch(err => {
        console.error('Brush mask save failed:', err);
        window.notify?.('app', 'error', `Brush mask could not be saved: ${err.message}`);
      });
    }, 150);
  };
  const upload = (save = false) => {
    queued = false;
    if (!mask.width) return;
    const data = ctx().getImageData(0, 0, mask.width, mask.height).data;
    worker.postMessage(
      { type: "brushMask", width: mask.width, height: mask.height, data },
      [data.buffer],
    );
    if (save) persist();
  };
  const queue = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(upload);
  };

  const paint = (e) => {
    resize();
    const r = viewEl.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const crop = window.currentCrop || [0, 0, 1, 1];
    const point = createPerspectiveTransform(state, r.width / Math.max(1, r.height))
      .outputToSource((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y)
      || point.x < 0 || point.x > 1 || point.y < 0 || point.y > 1) return;
    const x = (crop[0] + point.x * crop[2]) * mask.width;
    const y = (crop[1] + point.y * crop[3]) * mask.height;
    const radius = Math.max(2, (+size.value * mask.height * crop[3]) / 2);
    const g = ctx();
    const grad = g.createRadialGradient(
      x,
      y,
      radius * (1 - +soft.value),
      x,
      y,
      radius,
    );
    grad.addColorStop(0, "rgba(255,255,255,1)");
    grad.addColorStop(1, "rgba(255,255,255,0)");
    g.save();
    g.globalCompositeOperation =
      mode === "eraser" ? "destination-out" : "source-over";
    g.fillStyle = grad;
    g.beginPath();
    g.arc(x, y, radius, 0, Math.PI * 2);
    g.fill();
    g.restore();
    queue();
  };

  const stop = () => {
    if (!painting) return;
    painting = false;
    upload(true);
  };

  // Window capture runs before the viewport pan and dot handlers.
  window.addEventListener(
    "pointerdown",
    (e) => {
      if (!mode || e.button !== 0 || !viewEl.contains(e.target)) return;
      updateCursor(e);
      e.stopPropagation();
      e.preventDefault();
      painting = true;
      paint(e);
    },
    true,
  );
  window.addEventListener(
    "pointermove",
    (e) => {
      if (mode) updateCursor(e);
      if (!painting) return;
      e.stopPropagation();
      paint(e);
    },
    true,
  );
  for (const type of ["pointerup", "pointercancel"])
    window.addEventListener(type, stop, true);
  window.addEventListener('blur', cursor.hide);
  window.addEventListener('truescene:file', ({ detail }) => {
    if (!detail?.open) cursor.hide();
  });
  window.addEventListener(
    "click",
    (e) => {
      if (mode && viewEl.contains(e.target)) {
        e.stopPropagation();
        e.preventDefault();
      }
    },
    true,
  );

  for (const b of panel.querySelectorAll(".brush-tools button"))
    b.onclick = () => {
      mode = mode === b.dataset.mode ? null : b.dataset.mode;
      panel
        .querySelectorAll(".brush-tools button")
        .forEach((x) => x.classList.toggle("on", x.dataset.mode === mode));
      viewEl.style.cursor = mode ? "crosshair" : "";
      if (mode && lastPointer) updateCursor(lastPointer);
      else if (!mode) cursor.hide();
      if (mode) panel.parentNode.open = true;
    };
  window.addEventListener('blur', cursor.hide);

  clear.onclick = () => {
    if (!mask.width) resize();
    ctx().clearRect(0, 0, mask.width, mask.height);
    upload(true);
  };
  show.onchange = () => send({ maskShow: show.checked });

  async function loadCurrentMask() {
    const revision = ++loadRevision, name = window.currentImageName;
    clearTimeout(saveTimer);
    mask.width = 0;
    resize();
    ctx().clearRect(0, 0, mask.width, mask.height);
    if (!name) { upload(); return; }
    try {
      const saved = await loadBrushMask(name);
      if (revision !== loadRevision) return;
      if (saved) {
        mask.width = saved.width;
        mask.height = saved.height;
        const rgba = new Uint8ClampedArray(saved.width * saved.height * 4);
        for (let i = 0; i < saved.alpha.length; i++) {
          rgba[i * 4] = rgba[i * 4 + 1] = rgba[i * 4 + 2] = 255;
          rgba[i * 4 + 3] = saved.alpha[i];
        }
        ctx().putImageData(new ImageData(rgba, saved.width, saved.height), 0, 0);
      }
      upload();
    } catch (err) {
      console.error('Brush mask load failed:', err);
      window.notify?.('app', 'error', `Brush mask could not be loaded: ${err.message}`);
    }
  }
  window.addEventListener("truescene:status", ({ detail }) => {
    if (detail.task === "open" && detail.state === "busy") {
      window.currentImageName = null;
      loadCurrentMask();
    } else if (detail.task === "open" && detail.state === "done") loadCurrentMask();
  });

  loaders.push({
    load: (p) => {
      for (const [key, input] of Object.entries(fields))
        input.value = p[key] || 0;
      show.checked = !!p.maskShow;
    },
  });
}
