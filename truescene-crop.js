// Crop and Red Eye tools
import { createPerspectiveTransform } from './truescene-perspective.js';

export function start({ state, send, loaders, viewEl, worker }) {
  const icon = (name, title, fn) => {
    const b = document.createElement('button'); b.type = 'button'; b.title = title;
    b.dataset.tool = name === 'crop' ? 'crop' : 'redEye';
    b.innerHTML = `<img src="icons/monosource/${name}.svg" class="tint" alt="${title}">`;
    b.onclick = fn; document.getElementById('tools').append(b); return b;
  };
  // where a pointer is on the photo, 0..1 from the top left
  const at = e => {
    const r = viewEl.getBoundingClientRect();
    return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))];
  };
  const atPerspective = e => {
    const r = viewEl.getBoundingClientRect();
    const point = createPerspectiveTransform(state, r.width / Math.max(1, r.height))
      .outputToSource(...at(e));
    return [Math.min(1, Math.max(0, point.x)), Math.min(1, Math.max(0, point.y))];
  };

  // ---- crop ----
  let ui = null, cancelCrop = null, originalRequest = null, originalRequestId = 0;
  const crop = () => {
    if (ui) { window.toggleTool?.('crop'); return; }
    if (window.toggleTool?.('crop') !== 'crop') return;
    const before = state.crop || null;
    send({ crop: null }); // show the whole photo while choosing
    document.getElementById('viewport').dataset.cropping = 'true';
    document.getElementById('stage').dataset.cropping = 'true';
    let box = before ? [...before] : [0, 0, 1, 1], drag = null, frame;
    const blocker = document.createElement('div'), layer = document.createElement('div'), photo = document.createElement('canvas'),
      mark = document.createElement('div'), bar = document.createElement('div');
    blocker.style.cssText = 'position:fixed;z-index:49;touch-action:none';
    layer.style.cssText = 'position:fixed;z-index:50;cursor:crosshair;overflow:hidden;touch-action:none';
    photo.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none';
    mark.style.cssText = 'position:absolute;z-index:1;box-sizing:border-box;border:2px solid #fff;box-shadow:0 0 0 9999px #0008;cursor:move;touch-action:none';
    for (const pos of ['nw','n','ne','e','se','s','sw','w']) {
      const handle = document.createElement('i'); handle.dataset.handle = pos;
      const x = pos.includes('w') ? '0' : pos.includes('e') ? '100%' : '50%';
      const y = pos.includes('n') ? '0' : pos.includes('s') ? '100%' : '50%';
      const cursor = pos.length === 2 ? (pos === 'nw' || pos === 'se' ? 'nwse-resize' : 'nesw-resize')
        : pos === 'n' || pos === 's' ? 'ns-resize' : 'ew-resize';
      handle.style.cssText = `position:absolute;left:${x};top:${y};width:10px;height:10px;transform:translate(-50%,-50%);border:1px solid #222;background:#fff;border-radius:50%;cursor:${cursor};z-index:1`;
      mark.append(handle);
    }
    bar.className = 'cropbar';
    bar.innerHTML = '<select><option value="0">Free</option><option value="1">1:1</option><option value="1.3333">4:3</option><option value="1.5">3:2</option><option value="1.7778">16:9</option><option value="0.8">4:5 Portrait</option><option value="0.75">3:4 Portrait</option><option value="0.6667">2:3 Portrait</option><option value="0.5625">9:16 Portrait</option><option value="custom">Custom</option></select>' +
    '<span class="crop-custom" hidden>W <input type="number" min="0.01" max="1000" step="0.1" value="4" aria-label="Custom aspect width"> H <input type="number" min="0.01" max="1000" step="0.1" value="3" aria-label="Custom aspect height"></span>' +
    '<button type="button" class="icon_button"><img src="icons/monosource/check.svg" class="tint" title="Apply"></button>' + 
    '<button type="button" class="icon_button"><img src="icons/monosource/fullscreen.svg" class="tint" title="Fit to photo"></button> ' + 
    '<button type="button" class="icon_button"><img src="icons/monosource/close.svg" class="tint" title="Cancel"></button>';
    layer.append(photo, mark); document.body.append(blocker, layer, bar);
    const [aspect, customAspect, apply, full, cancel] = bar.children;
    customAspect.style.cssText = 'display:none;align-items:center;gap:3px';
    for (const input of customAspect.querySelectorAll('input')) input.style.width = '52px';
    const ratio = () => {
      if (aspect.value !== 'custom') return +aspect.value;
      const [width, height] = [...customAspect.querySelectorAll('input')].map(input => +input.value);
      return width > 0 && height > 0 && Number.isFinite(width / height) ? width / height : 0;
    };
    const applyAspect = () => {
      const r = viewEl.getBoundingClientRect(), selectedRatio = ratio();
      customAspect.hidden = aspect.value !== 'custom';
      customAspect.style.display = aspect.value === 'custom' ? 'inline-flex' : 'none';
      if (!selectedRatio || !box[2] || !box[3]) return;
      const ar = selectedRatio * r.height / r.width, w = Math.min(box[2], box[3] * ar, 1), h = Math.min(w / ar, 1);
      box = [Math.min(box[0], 1 - w), Math.min(box[1], 1 - h), w, h];
    };
    const showOriginal = () => {
      if (!worker) return;
      const id = `crop-original-${++originalRequestId}`;
      const onMessage = ({ data: message }) => {
        if (message.type !== 'snapshot' || message.id !== id) return;
        worker.removeEventListener('message', onMessage);
        if (originalRequest?.id === id) originalRequest = null;
        message.bitmap?.close();
        if (message.error) {
          window.notify?.('app', 'error', `Original crop preview failed: ${message.error}`);
          return;
        }
        const bitmap = message.beforeBitmap;
        if (!bitmap || ui?.layer !== layer) { bitmap?.close(); return; }
        photo.width = bitmap.width; photo.height = bitmap.height;
        photo.getContext('2d').drawImage(bitmap, 0, 0);
        bitmap.close();
      };
      originalRequest = { id };
      worker.addEventListener('message', onMessage);
      worker.postMessage({ type: 'snapshot', id, size: 1600, before: true });
    };
    const follow = () => {
      const viewportRect = document.getElementById('viewport').getBoundingClientRect();
      Object.assign(blocker.style, { left: `${viewportRect.left}px`, top: `${viewportRect.top}px`,
        width: `${viewportRect.width}px`, height: `${viewportRect.height}px` });
      const r = viewEl.getBoundingClientRect();
      Object.assign(layer.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
      Object.assign(mark.style, { left: `${box[0] * 100}%`, top: `${box[1] * 100}%`, width: `${box[2] * 100}%`, height: `${box[3] * 100}%` });
      frame = requestAnimationFrame(follow);
    };
    const close = value => {
      cancelAnimationFrame(frame);
      originalRequest = null;
      blocker.remove(); layer.remove(); bar.remove(); ui = null; cancelCrop = null;
      delete document.getElementById('viewport').dataset.cropping;
      delete document.getElementById('stage').dataset.cropping;
      removeEventListener('keydown', key);
      send({ crop: value });
      if (window.activeTool?.() === 'crop') window.toggleTool('crop');
    };
    cancelCrop = () => close(before);
    const key = e => { if (e.key === 'Escape') close(before); if (e.key === 'Enter') apply.click(); };
    const resizeBox = (initial, handle, p) => {
      let [x, y, w, h] = initial, right = x + w, bottom = y + h;
      if (handle.includes('w')) { x = Math.min(right - .02, p[0]); w = right - x; }
      if (handle.includes('e')) w = Math.max(.02, p[0] - x);
      if (handle.includes('n')) { y = Math.min(bottom - .02, p[1]); h = bottom - y; }
      if (handle.includes('s')) h = Math.max(.02, p[1] - y);
      return [Math.max(0, x), Math.max(0, y), Math.min(w, 1 - x), Math.min(h, 1 - y)];
    };
    const lockAspect = (initial, handle, next, ratio, r) => {
      if (!ratio) return next;
      const ar = ratio * r.height / r.width;
      let [x, y, w, h] = next;
      if (handle === 'n' || handle === 's') w = h * ar;
      else if (handle === 'e' || handle === 'w') h = w / ar;
      else if (w / Math.max(h, 1e-6) > ar) w = h * ar;
      else h = w / ar;
      const fixedX = handle.includes('w') ? initial[0] + initial[2] : handle.includes('e') ? initial[0] : initial[0] + initial[2] / 2;
      const fixedY = handle.includes('n') ? initial[1] + initial[3] : handle.includes('s') ? initial[1] : initial[1] + initial[3] / 2;
      x = handle.includes('w') ? fixedX - w : handle.includes('e') ? fixedX : fixedX - w / 2;
      y = handle.includes('n') ? fixedY - h : handle.includes('s') ? fixedY : fixedY - h / 2;
      const scale = Math.min(1, 1 / Math.max(w, 1e-6), 1 / Math.max(h, 1e-6));
      w *= scale; h *= scale;
      x = Math.max(0, Math.min(1 - w, x)); y = Math.max(0, Math.min(1 - h, y));
      return [x, y, w, h];
    };
    aspect.onchange = applyAspect;
    customAspect.querySelectorAll('input').forEach(input => input.oninput = applyAspect);
    layer.onpointerdown = e => {
      if (e.button !== 0) return;
      const p = at(e), handle = e.target.dataset.handle;
      if (handle) drag = { type: 'resize', handle, from: p, box: [...box] };
      else if (e.target === mark && box[2] < .999 && box[3] < .999)
        drag = { type: 'move', from: p, box: [...box] };
      else drag = { type: 'select', from: p, box: [...box] };
      layer.setPointerCapture(e.pointerId); e.preventDefault();
    };
    layer.onpointerup = () => drag = null;
    layer.onpointermove = e => {
      if (!drag) return;
      const p = at(e), r = viewEl.getBoundingClientRect(), selectedRatio = ratio();
      if (drag.type === 'select') {
        let w = Math.abs(p[0] - drag.from[0]), h = Math.abs(p[1] - drag.from[1]);
        if (selectedRatio) {
          const roomW = p[0] < drag.from[0] ? drag.from[0] : 1 - drag.from[0];
          const roomH = p[1] < drag.from[1] ? drag.from[1] : 1 - drag.from[1];
          h = w * r.width / selectedRatio / r.height;
          if (h > roomH) { w *= roomH / h; h = roomH; }
          w = Math.min(w, roomW);
        }
        box = [p[0] < drag.from[0] ? drag.from[0] - w : drag.from[0],
          p[1] < drag.from[1] ? drag.from[1] - h : drag.from[1], w, h];
      } else if (drag.type === 'move') {
        const x = Math.min(1 - drag.box[2], Math.max(0, drag.box[0] + p[0] - drag.from[0]));
        const y = Math.min(1 - drag.box[3], Math.max(0, drag.box[1] + p[1] - drag.from[1]));
        box = [x, y, drag.box[2], drag.box[3]];
      } else {
        const resized = resizeBox(drag.box, drag.handle, p);
        box = lockAspect(drag.box, drag.handle, resized, selectedRatio, r);
      }
    };
    apply.onclick = () => close(box[2] > .02 && box[3] > .02 && (box[2] < 1 || box[3] < 1) ? box : null);
    full.onclick = () => close(null);
    cancel.onclick = () => close(before);
    addEventListener('keydown', key);
    ui = { layer, bar };
    follow();
    showOriginal();
  };

  // ---- red eye ----
  let eyes = [], enabled = false, redEyeButton = null;
  const panel = document.createElement('details');
  panel.innerHTML = '<summary><img src="icons/monosource/red_eye.svg" class="tint details_icon"><span>Red Eye</span></summary><div></div>';
  document.getElementById('panels').append(panel);
  const list = panel.lastChild;
  const sync = () => { send({ redEyes: eyes.map(p => ({ ...p })) }); window.dispatchEvent(new Event('truescene:points')); };
  const render = () => {
    list.innerHTML = eyes.length ? '' : '<p style="opacity:.6;margin:6px 0">Click the eye button, then click on a red pupil.</p>';
    eyes.forEach((p, i) => {
      const item = document.createElement('div');
      for (const [key, label, min, max] of [['x', 'Position X', 0, 1], ['y', 'Position Y', 0, 1], ['r', 'Size', .003, .1], ['k', 'Darken', 0, 1]]) {
        const row = document.createElement('label'); row.className = 'row';
        row.innerHTML = `<span>${label}</span><input type="range" min="${min}" max="${max}" step="0.001" value="${p[key]}">`;
        row.lastChild.oninput = e => { p[key] = +e.target.value; sync(); };
        item.append(row);
      }
      const remove = document.createElement('button'); remove.type = 'button'; remove.textContent = `Remove eye ${i + 1}`;
      remove.onclick = () => { eyes.splice(i, 1); render(); sync(); };
      item.append(remove); list.append(item);
    });
  };
  const redEye = () => {
    enabled = window.toggleTool ? window.toggleTool('redEye') === 'redEye' : !enabled;
    syncRedEye();
  };
  const syncRedEye = () => {
    redEyeButton?.classList.toggle('on', enabled);
    if (redEyeButton) redEyeButton.title = enabled ? 'Red eye (on)' : 'Red eye';
    if (enabled) panel.open = true;
    const state = panel.querySelector('summary');
    if (state) state.querySelector("span").textContent = enabled ? 'Red eye (on selection)' : 'Red eye';
    viewEl.style.cursor = enabled ? 'crosshair' : '';
    window.dispatchEvent(new Event('truescene:points'));
  };
  window.addEventListener('truescene:tool', ({ detail }) => {
    if (detail.tool !== 'redEye' && enabled) { enabled = false; syncRedEye(); }
    if (detail.tool !== 'crop' && ui) cancelCrop?.();
  });
  document.getElementById('viewport').addEventListener('click', e => {
    if (!enabled) return;
    e.stopPropagation();
    if (eyes.length >= 8) return window.alert('Up to 8 red-eye spots per photo.');
    const [x, y] = atPerspective(e);
    eyes.push({ x, y, r: .015, k: .5 }); render(); sync();
  }, true);
  loaders.push({ load: p => { eyes = (p.redEyes || []).map(e => ({ ...e })); render(); window.dispatchEvent(new Event('truescene:points')); } });
  window.redEyeRings = () => (enabled || panel.open) ? eyes : [];
  window.redEyePoints = () => (enabled || panel.open) ? eyes : [];
  window.syncRedEyes = sync;
  panel.addEventListener('toggle', () => window.dispatchEvent(new Event('truescene:points')));
  panel.dataset.tool = 'redEye';
  render();

  icon('crop', 'Crop', crop);
  redEyeButton = icon('red_eye', 'Red eye', redEye);
  Object.assign(window.app, { crop, redEye });
}
