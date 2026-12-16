import { loadBrushMask, saveBrushMask } from './truescene-library.js';
import { createBrushCursor } from './truescene-brush-cursor.js';
import { createPerspectiveTransform } from './truescene-perspective.js';

let activeMaskPainter = null;

export function start({ panels, viewEl, worker, state, maskType = 'depth' }) {
  const mask = document.createElement('canvas');
  const context = mask.getContext('2d', { willReadFrequently: true });
  const cursor = createBrushCursor(viewEl, () => state);
  const controls = [];
  let base = null;
  let maskName = null;
  let maskRevision = 0;
  let saveQueue = Promise.resolve();
  let mode = null;
  let size = 0.08;
  let softness = 0.6;
  let painting = false;
  let uploadQueued = false;
  let uploadFrame = 0;
  let lastPoint = null;
  let lastPointer = null;
  let previousCursor = '';
  const painter = { setMode: (next, restoreCursor) => setMode(next, restoreCursor) };

  for (const panel of panels) {
    const root = document.createElement('div');
    root.className = 'subject-mask-tools';
    const tools = document.createElement('div');
    tools.className = 'brush-tools';
    tools.innerHTML = `<button type="button" data-mode="brush">Brush</button>
      <button type="button" data-mode="erase">Erase</button>`;
    root.append(tools);
    const hint = maskType === 'subject'
      ? 'Brush adds to the detected subject; Erase removes from it. This mask controls subject and background adjustments.'
      : 'Brush adds to the detected subject; Erase removes from it. This depth mask is shared by Depth of Field, Lens Blur, and Motion Blur.';
    root.insertAdjacentHTML('beforeend', `<p class="brush-hint">${hint}</p>
      <label class="row"><span>Brush size</span><input type="range" min="0.01" max="0.4" step="0.005" value="${size}"></label>
      <label class="row"><span>Softness</span><input type="range" min="0" max="1" step="0.01" value="${softness}"></label>
      <button type="button" data-reset>Reset to detected mask</button>`);
    panel.prepend(root);
    const sizeInput = root.querySelector('input[type="range"]');
    const softnessInput = root.querySelectorAll('input[type="range"]')[1];
    controls.push({ root, tools, sizeInput, softnessInput });
    for (const button of tools.querySelectorAll('[data-mode]')) {
      button.onclick = () => {
        const next = mode === button.dataset.mode ? null : button.dataset.mode;
        if (next && window.activeTool?.()) window.toggleTool(window.activeTool());
        setMode(next);
      };
    }
    sizeInput.oninput = () => {
      size = +sizeInput.value;
      syncControls();
    };
    softnessInput.oninput = () => {
      softness = +softnessInput.value;
      syncControls();
    };
    root.querySelector('[data-reset]').onclick = reset;
  }

  function syncControls() {
    for (const { root, tools, sizeInput, softnessInput } of controls) {
      sizeInput.value = String(size);
      softnessInput.value = String(softness);
      sizeInput.disabled = softnessInput.disabled = !base;
      root.querySelectorAll('[data-mode], [data-reset]').forEach(button => {
        button.disabled = !base;
      });
      tools.querySelectorAll('[data-mode]').forEach(button => {
        button.classList.toggle('on', button.dataset.mode === mode);
      });
    }
    if (lastPointer) updateCursor(lastPointer);
  }

  function updateCursor(event) {
    lastPointer = event;
    if (!mode || !base || document.body.dataset.fileOpen !== 'true') {
      cursor.hide();
      return;
    }
    const rect = viewEl.getBoundingClientRect();
    cursor.show(event, size, softness, rect.width / Math.max(1, rect.height));
  }

  function setMode(next, restoreCursor = true) {
    if (next && activeMaskPainter && activeMaskPainter !== painter) activeMaskPainter.setMode(null);
    if (next && !mode) previousCursor = viewEl.style.cursor;
    mode = next;
    if (mode) activeMaskPainter = painter;
    else if (activeMaskPainter === painter) activeMaskPainter = null;
    finishPainting();
    lastPoint = null;
    if (mode) viewEl.style.cursor = 'crosshair';
    else if (restoreCursor) viewEl.style.cursor = previousCursor;
    syncControls();
    if (!mode) cursor.hide();
  }

  function readMask() {
    const rgba = context.getImageData(0, 0, mask.width, mask.height).data;
    const data = new Uint8Array(mask.width * mask.height);
    for (let i = 0; i < data.length; i++) data[i] = rgba[i * 4];
    return data;
  }

  function persist() {
    const name = maskName;
    if (!name || !mask.width) return;
    const width = mask.width;
    const height = mask.height;
    const data = readMask();
    saveQueue = saveQueue.then(() => saveBrushMask(name, width, height, data, maskType)).catch(error => {
      console.error(`${maskType} mask save failed:`, error);
      window.notify?.('app', 'error', `${maskType} mask could not be saved: ${error.message}`);
    });
  }

  function upload(save = false) {
    uploadQueued = false;
    uploadFrame = 0;
    if (!mask.width) return;
    const data = readMask();
    worker.postMessage({ type: 'mask', maskKind: maskType, width: mask.width, height: mask.height, data }, [data.buffer]);
    if (save) persist();
  }

  function queueUpload() {
    if (uploadQueued) return;
    uploadQueued = true;
    uploadFrame = requestAnimationFrame(upload);
  }

  function finishPainting(flush = true) {
    const wasPainting = painting;
    painting = false;
    lastPoint = null;
    if (uploadQueued) {
      if (flush) {
        cancelAnimationFrame(uploadFrame);
        upload();
      } else {
        cancelAnimationFrame(uploadFrame);
        uploadQueued = false;
        uploadFrame = 0;
      }
    }
    if (wasPainting) {
      if (flush) persist();
      worker.postMessage({ type: 'maskPainting', active: false });
    }
  }

  function setMaskValues(values) {
    const rgba = new Uint8ClampedArray(values.length * 4);
    for (let i = 0; i < values.length; i++) {
      const value = values[i];
      rgba[i * 4] = rgba[i * 4 + 1] = rgba[i * 4 + 2] = value;
      rgba[i * 4 + 3] = 255;
    }
    context.putImageData(new ImageData(rgba, mask.width, mask.height), 0, 0);
  }

  function drawSavedMask(saved) {
    if (!mask.width) {
      mask.width = saved.width;
      mask.height = saved.height;
      base = new Uint8Array(saved.alpha);
    }
    if (saved.width === mask.width && saved.height === mask.height) {
      setMaskValues(saved.alpha);
      return;
    }
    const source = document.createElement('canvas');
    source.width = saved.width;
    source.height = saved.height;
    const sourceContext = source.getContext('2d', { willReadFrequently: true });
    const rgba = new Uint8ClampedArray(saved.alpha.length * 4);
    for (let i = 0; i < saved.alpha.length; i++) {
      const value = saved.alpha[i];
      rgba[i * 4] = rgba[i * 4 + 1] = rgba[i * 4 + 2] = value;
      rgba[i * 4 + 3] = 255;
    }
    sourceContext.putImageData(new ImageData(rgba, saved.width, saved.height), 0, 0);
    context.clearRect(0, 0, mask.width, mask.height);
    context.drawImage(source, 0, 0, mask.width, mask.height);
  }

  async function loadSavedMask(name = window.currentImageName) {
    if (!name) return;
    const revision = ++maskRevision;
    maskName = name;
    try {
      await saveQueue;
      const saved = await loadBrushMask(name, maskType);
      if (revision !== maskRevision) return;
      if (saved) drawSavedMask(saved);
      if (mask.width) upload();
      syncControls();
    } catch (error) {
      console.error(`${maskType} mask load failed:`, error);
      window.notify?.('app', 'error', `${maskType} mask could not be loaded: ${error.message}`);
      if (revision === maskRevision && mask.width) upload();
    }
  }

  async function setMask(detected) {
    finishPainting(false);
    lastPoint = null;
    const revision = ++maskRevision;
    if (!detected?.width || !detected?.height || detected.data?.length !== detected.width * detected.height) {
      base = null;
      maskName = null;
      mask.width = mask.height = 0;
      setMode(null);
      return;
    }
    base = new Uint8Array(detected.data);
    mask.width = detected.width;
    mask.height = detected.height;
    maskName = window.currentImageName || null;
    setMaskValues(base);
    syncControls();
    if (!maskName) {
      upload();
      return;
    }
    try {
      await saveQueue;
      const saved = await loadBrushMask(maskName, maskType);
      if (revision !== maskRevision) return;
      if (saved) drawSavedMask(saved);
      upload();
    } catch (error) {
      console.error(`${maskType} mask load failed:`, error);
      window.notify?.('app', 'error', `${maskType} mask could not be loaded: ${error.message}`);
      if (revision === maskRevision) upload();
    }
  }

  function reset() {
    if (!base) return;
    setMaskValues(base);
    upload(true);
  }

  function paint(event) {
    const rect = viewEl.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const crop = window.currentCrop || [0, 0, 1, 1];
    const point = createPerspectiveTransform(state, rect.width / rect.height)
      .outputToSource((event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height);
    if (point.x < 0 || point.x > 1 || point.y < 0 || point.y > 1) return;
    const x = (crop[0] + point.x * crop[2]) * mask.width;
    const y = (crop[1] + point.y * crop[3]) * mask.height;
    const radius = Math.max(1, size * mask.height * crop[3] / 2);
    const color = mode === 'erase' ? '0,0,0' : '255,255,255';
    const distance = lastPoint ? Math.hypot(x - lastPoint[0], y - lastPoint[1]) : 0;
    const steps = Math.max(1, Math.ceil(distance / Math.max(1, radius * 0.35)));
    context.save();
    context.globalCompositeOperation = 'source-over';
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const px = lastPoint ? lastPoint[0] + (x - lastPoint[0]) * t : x;
      const py = lastPoint ? lastPoint[1] + (y - lastPoint[1]) * t : y;
      const gradient = context.createRadialGradient(px, py, radius * (1 - softness), px, py, radius);
      gradient.addColorStop(0, `rgba(${color},1)`);
      gradient.addColorStop(1, `rgba(${color},0)`);
      context.fillStyle = gradient;
      context.beginPath();
      context.arc(px, py, radius, 0, Math.PI * 2);
      context.fill();
    }
    context.restore();
    lastPoint = [x, y];
    queueUpload();
  }

  window.addEventListener('pointerdown', event => {
    if (!mode || !base || event.button !== 0 || !viewEl.contains(event.target)) return;
    updateCursor(event);
    event.preventDefault();
    event.stopPropagation();
    painting = true;
    lastPoint = null;
    worker.postMessage({ type: 'maskPainting', active: true });
    paint(event);
  }, true);
  window.addEventListener('pointermove', event => {
    if (mode) updateCursor(event);
    if (!painting) return;
    event.stopPropagation();
    paint(event);
  }, true);
  window.addEventListener('pointerup', () => finishPainting(), true);
  window.addEventListener('pointercancel', () => finishPainting(), true);
  window.addEventListener('blur', () => { finishPainting(); cursor.hide(); }, true);
  window.addEventListener('truescene:edit', () => lastPointer && updateCursor(lastPointer));
  window.addEventListener('truescene:view', () => lastPointer && updateCursor(lastPointer));
  window.addEventListener('click', event => {
    if (!mode || !viewEl.contains(event.target)) return;
    event.preventDefault();
    event.stopPropagation();
  }, true);
  window.addEventListener('truescene:tool', ({ detail }) => {
    if (detail?.tool) setMode(null, false);
  });
  window.addEventListener('truescene:file', ({ detail }) => {
    if (!detail?.open) {
      finishPainting(true);
      maskRevision++;
      base = null;
      maskName = null;
      mask.width = mask.height = 0;
      previousCursor = '';
      setMode(null);
      cursor.hide();
    } else loadSavedMask();
  });
  syncControls();
  return { setMask };
}
