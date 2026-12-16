// Duotone colors + presets dialog (localStorage list + .tsc files through IPC)
const KEY = 'truescene.presets';
const skip = /^(points|picks|perspX|perspY|perspZ|crop|redEyes|depthPoints|lensDepthPoints|lensX|lensY|mbX|mbY|gradX1|gradY1|gradX2|gradY2|grad[1-4]X[12]|grad[1-4]Y[12]|gradSelected|dofShowMask|lensShow|maskShow|gradShowMask|subjectMaskShow|grad[1-4]Show)$/i;
const duo = (duoShadow, duoHigh) => ({ duo: 1, duoShadow, duoHigh });
const BUILTIN = { 'Default': { duo: 0, duoShadow: '#1b1f5e', duoHigh: '#ffd27a' },
  'Duotone: Sunset': duo('#2b1055', '#ffb36b'), 'Duotone: Cyanotype': duo('#0b2545', '#e8f4f8'),
  'Duotone: Sepia': duo('#2e1b0f', '#f3e2c0'), 'Duotone: Neon': duo('#14002e', '#00f5d4') };

const ipc = globalThis.require?.('electron').ipcRenderer;
const fs = globalThis.require?.('fs');
const path = globalThis.require?.('path');
const pack = (name, params) => JSON.stringify({
  format: 'truescene-preset', version: 1, name,
  created: new Date().toISOString(), params,
}, null, 2);
const unpack = text => {
  const data = JSON.parse(text);
  const params = data?.params && typeof data.params === 'object' ? data.params : data;
  if (!params || typeof params !== 'object' || Array.isArray(params)) throw new Error('not a TrueScene preset');
  return { name: typeof data?.name === 'string' ? data.name : '', params };
};
const upgradeGradientParams = params => {
  const upgraded = { ...params };
  const legacyGradient = [
    ['gradShape', 'grad1Shape'], ['gradInvert', 'grad1Invert'],
    ['gradExp', 'grad1Exp'], ['gradCon', 'grad1Con'], ['gradSat', 'grad1Sat'], ['gradTemp', 'grad1Temp'],
  ];
  if (legacyGradient.some(([oldKey]) => Object.hasOwn(upgraded, oldKey))) {
    upgraded.grad1On ??= true;
    for (const [oldKey, newKey] of legacyGradient)
      if (!Object.hasOwn(upgraded, newKey) && Object.hasOwn(upgraded, oldKey)) upgraded[newKey] = upgraded[oldKey];
  }
  for (const key of ['gradShape', 'gradInvert', 'gradExp', 'gradCon', 'gradSat', 'gradTemp',
    'gradShowMask', 'gradX1', 'gradY1', 'gradX2', 'gradY2']) delete upgraded[key];
  return upgraded;
};
const upgradeRelightParams = params => {
  const upgraded = { ...params };
  const mode = Math.max(1, Math.min(4, Math.round(Number(upgraded.relightMode) || 1)));
  const targets = mode === 4 ? [4] : Array.from({ length: mode }, (_, index) => index + 1);
  for (const [oldKey, suffix] of [
    ['relight', 'Strength'], ['relightSize', 'Radius'], ['relightTransition', 'Softness'],
    ['relightWarm', 'Warm'], ['relightHue', 'Hue'], ['relightSat', 'Sat'],
  ]) {
    for (const target of targets) {
      const newKey = `relight${target}${suffix}`;
      if (!Object.hasOwn(upgraded, newKey) && Object.hasOwn(upgraded, oldKey)) upgraded[newKey] = upgraded[oldKey];
    }
    delete upgraded[oldKey];
  }
  for (let mode = 1; mode <= 4; mode++) {
    const oldKey = `relight${mode}Transition`, newKey = `relight${mode}Softness`;
    if (!Object.hasOwn(upgraded, newKey) && Object.hasOwn(upgraded, oldKey)) upgraded[newKey] = upgraded[oldKey];
    delete upgraded[oldKey];
  }
  return upgraded;
};
const upgradeParams = params => upgradeRelightParams(upgradeGradientParams(params));

export function start({ state, send, loaders, box, parseCube }) {
  // color pickers under Effects
  const picks = [['duoShadow', 'Shadows', '#1b1f5e'], ['duoHigh', 'Highlights', '#ffd27a']].map(([key, text, def]) => {
    const row = document.createElement('label'); row.className = 'row';
    row.innerHTML = `<span>${text}</span><input type="color" value="${def}">`;
    const input = row.lastChild;
    input.oninput = () => send({ [key]: input.value });
    box["Gradient Map"].append(row);
    loaders.push({ load: p => input.value = p[key] || def });
    return row;
  });

  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(KEY)) || {}; } catch {}
  const store = () => { try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch {} };
  const look = () => JSON.parse(JSON.stringify(Object.fromEntries(Object.entries(state).filter(([k]) => !skip.test(k)))));
  const apply = preset => {
    if (!window.applyEdits) return;
    const own = Object.fromEntries(Object.entries(state).filter(([k]) => skip.test(k)));
    window.applyEdits({ ...own, ...upgradeParams(preset) }); window.onEdit?.();
  };

  const saveTsc = async (presetName, params) => {
    const name = (presetName || 'Preset').trim() || 'Preset';
    try {
      const text = pack(name, params);
      if (ipc) {
        const saved = await ipc.invoke('truescene:save-preset', { name, text });
        if (saved === null) window.notify?.('app', 'canceled', 'Preset save canceled');
        else window.notify?.('app', 'done', `Preset saved: ${path.basename(saved)}`);
      } else {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
        a.download = `${name}.tsc`; a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      }
    } catch (err) { window.notify?.('app', 'error', `Preset save failed: ${err.message}`); }
  };
  const importTsc = (text, fallbackName) => {
    try {
      const { name, params } = unpack(text);
      let n = (name || fallbackName || 'Preset').trim() || 'Preset';
      for (let i = 2, base = n; saved[n]; i++) n = `${base} ${i}`;
      saved[n] = params; store(); render();
      window.notify?.('app', 'done', `Preset imported: ${n}`);
    } catch (err) { window.notify?.('app', 'error', `Cannot read preset: ${err.message}`); }
  };
  const openTsc = async () => {
    if (ipc) {
      try {
        const f = await ipc.invoke('truescene:open-preset');
        if (f) importTsc(f.text, f.name);
      } catch (err) { window.notify?.('app', 'error', `Cannot open preset: ${err.message}`); }
    } else {
      const input = document.createElement('input'); input.type = 'file'; input.accept = '.tsc';
      input.onchange = async () => input.files[0] && importTsc(await input.files[0].text(), input.files[0].name.replace(/\.tsc$/i, ''));
      input.click();
    }
  };

  const d = document.createElement('dialog'); d.className = 'ts ts-presets';
  d.innerHTML = `<form method="dialog" class="ts-head"><h3>Preset Manager</h3><button class="transparent_button"><img src="icons/monosource/close.svg" class="tint"></button></form>
    <div class="preset-tabs" role="tablist" aria-label="Preset library">
      <button type="button" class="tab active" id="presetTab" role="tab" aria-selected="true" aria-controls="presetTabPanel">PRESETS</button>
      <button type="button" class="tab" id="lutTab" role="tab" aria-selected="false" aria-controls="lutTabPanel" tabindex="-1">LUTS</button>
    </div>
    <section class="preset-tab-panel" id="presetTabPanel" role="tabpanel" aria-labelledby="presetTab">
      <label class="preset-save-row"><input id="presetName" type="text" placeholder="Preset name"><button type="button" id="presetSaveCurrent">Save current</button></label>
      <div class="preset-files"><button type="button" id="presetSaveFile">Save as file</button><button type="button" id="presetOpenFile">Open from file</button></div>
      <div class="preset-list"></div>
    </section>
    <section class="preset-tab-panel" id="lutTabPanel" role="tabpanel" aria-labelledby="lutTab" hidden>
      <div class="lut-manager"><div id="lutMgrList"></div><button type="button" id="lutMgrAdd">Add LUT…</button></div>
    </section>`;
  document.body.append(d);
  const name = d.querySelector('#presetName'), add = d.querySelector('#presetSaveCurrent');
  const list = d.querySelector('.preset-list');
  const presetPanel = d.querySelector('#presetTabPanel');
  let previewRevision = 0, previewQueue = Promise.resolve();
  let previewWorker = null, previewSource = null, previewRunning = false, disposeAfterPreview = false;
  let previewSnapshotId = 0;
  const disposePreviewWorker = () => {
    previewWorker?.terminate();
    previewWorker = previewSource = null;
  };
  const waitForPreviewImage = worker => {
    let timeout;
    let cancel;
    let onMessage, onError;
    const cleanup = () => {
      clearTimeout(timeout);
      worker.removeEventListener('message', onMessage);
      worker.removeEventListener('error', onError);
    };
    const promise = new Promise((resolve, reject) => {
      onMessage = ({ data }) => {
        if (data.type === 'dimensions') { cleanup(); resolve(); }
        else if (data.type === 'error' || data.type === 'webgl-fatal') {
          cleanup(); reject(new Error(data.message || 'Preview renderer failed to initialize.'));
        }
      };
      onError = event => { cleanup(); reject(event.error || new Error(event.message)); };
      timeout = setTimeout(() => {
        cleanup(); reject(new Error('Preview renderer did not load the photo in time.'));
      }, 60000);
      worker.addEventListener('message', onMessage);
      worker.addEventListener('error', onError);
      cancel = () => {
        cleanup();
        reject(new Error('Preview renderer initialization was canceled.'));
      };
    });
    promise.catch(() => {});
    return { promise, cancel: () => cancel?.() };
  };
  const ensurePreviewWorker = async file => {
    if (previewWorker && previewSource === file) return previewWorker;
    disposePreviewWorker();
    const worker = new Worker('./truescene-worker.js');
    previewWorker = worker;
    previewSource = file;
    const ready = waitForPreviewImage(worker);
    try {
      const canvas = new OffscreenCanvas(1, 1);
      worker.postMessage({ type: 'init', canvas }, [canvas]);
      const { isRaw, loadRaw } = await import('./truescene-raw.js');
      if (isRaw(file.name)) await loadRaw(file, worker);
      else {
        const bitmap = await createImageBitmap(file);
        worker.postMessage({ type: 'image', bitmap }, [bitmap]);
      }
      await ready.promise;
      const lib = await import('./truescene-library.js');
      for (const kind of ['depth', 'subject', 'brush']) {
        const mask = await lib.loadBrushMask(file.name, kind);
        if (!mask) continue;
        if (kind === 'brush') {
          const data = new Uint8Array(mask.alpha.length * 4);
          for (let i = 0; i < mask.alpha.length; i++) data[i * 4 + 3] = mask.alpha[i];
          worker.postMessage({ type: 'brushMask', width: mask.width, height: mask.height, data }, [data.buffer]);
        } else {
          const data = new Uint8Array(mask.alpha);
          worker.postMessage({ type: 'mask', maskKind: kind, width: mask.width, height: mask.height, data }, [data.buffer]);
        }
      }
      return worker;
    } catch (error) {
      ready.cancel?.();
      disposePreviewWorker();
      throw error;
    }
  };
  const previewSnapshot = worker => new Promise((resolve, reject) => {
    const id = ++previewSnapshotId;
    const cleanup = () => {
      worker.removeEventListener('message', onMessage);
      worker.removeEventListener('error', onError);
    };
    const onMessage = ({ data }) => {
      if (data.type === 'snapshot' && data.id === id) {
        cleanup();
        if (data.error) reject(new Error(data.error));
        else resolve(data.bitmap);
      } else if (data.type === 'error') {
        cleanup(); reject(new Error(data.message || 'Preset preview rendering failed.'));
      }
    };
    const onError = event => { cleanup(); reject(event.error || new Error(event.message)); };
    worker.addEventListener('message', onMessage);
    worker.addEventListener('error', onError);
    worker.postMessage({ type: 'snapshot', id, size: 256 });
  });
  const renderPresetPreview = async (worker, params) => {
    const { lut, ...workerParams } = upgradeParams(params);
    worker.postMessage({ type: 'reset' });
    if (lut) {
      const lib = await import('./truescene-library.js');
      const { size, data } = parseCube(await lib.readLut(lut));
      worker.postMessage({ type: 'lut', size, data }, [data.buffer]);
    } else worker.postMessage({ type: 'lutClear' });
    worker.postMessage({ type: 'params', params: workerParams });
    return previewSnapshot(worker);
  };
  const tabs = [...d.querySelectorAll('[role="tab"]')];
  const switchTab = tab => {
    for (const button of tabs) {
      const active = button === tab;
      button.classList.toggle('active', active);
      button.setAttribute('aria-selected', String(active));
      button.tabIndex = active ? 0 : -1;
      d.querySelector(`#${button.getAttribute('aria-controls')}`).hidden = !active;
    }
  };
  for (const [index, tab] of tabs.entries()) {
    tab.onclick = () => switchTab(tab);
    tab.onkeydown = event => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      const next = tabs[(index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length];
      switchTab(next);
      next.focus();
    };
  }
  const releasePreview = image => {
    if (!image.dataset.previewUrl) return;
    URL.revokeObjectURL(image.dataset.previewUrl);
    delete image.dataset.previewUrl;
  };
  const drawPreviewMessage = (image, message) => {
    releasePreview(image);
    image.alt = message;
    image.src = `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="100%" height="100%" fill="#171717"/><text x="50%" y="50%" fill="#aaa" font-family="sans-serif" font-size="16" text-anchor="middle" dominant-baseline="middle">${message}</text></svg>`)}`;
  };
  const drawPreview = async (image, bitmap, revision) => {
    const canvas = new OffscreenCanvas(256, 256);
    const context = canvas.getContext('2d');
    const scale = Math.min(canvas.width / bitmap.width, canvas.height / bitmap.height);
    const width = bitmap.width * scale, height = bitmap.height * scale;
    context.fillStyle = '#111';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height);
    const url = URL.createObjectURL(await canvas.convertToBlob({ type: 'image/png' }));
    if (revision !== previewRevision || !d.open) {
      URL.revokeObjectURL(url);
      return;
    }
    releasePreview(image);
    image.dataset.previewUrl = url;
    image.alt = `Preset preview`;
    image.src = url;
  };
  d.addEventListener('close', () => {
    previewRevision++;
    presetPanel.querySelectorAll('input, button').forEach(control => { control.disabled = false; });
    presetPanel.querySelectorAll('img.preset-preview').forEach(releasePreview);
    if (previewRunning) disposeAfterPreview = true;
    else disposePreviewWorker();
  });
  d.querySelector('#presetSaveFile').onclick = () => saveTsc(name.value.trim() || 'Preset', look());
  d.querySelector('#presetOpenFile').onclick = openTsc;
  if (ipc && fs) ipc.on('preset-file', (_e, filePath) => {
    try { importTsc(fs.readFileSync(filePath, 'utf8'), path.basename(filePath, path.extname(filePath))); }
    catch (err) { window.notify?.('app', 'error', `Cannot read preset: ${err.message}`); }
  });
  const button = (text, fn) => { const b = document.createElement('button'); b.type = 'button'; b.className = "icon_button"; b.innerHTML = `<img src="icons/monosource/${text}.svg" class="tint">`; b.onclick = fn; return b; };
  const render = () => {
    const revision = ++previewRevision;
    const entries = [...Object.entries(saved), ...Object.entries(BUILTIN)];
    const rows = entries.map(([n, p]) => {
      const row = document.createElement('div'); row.className = 'preset-item';
      const preview = document.createElement('img');
      preview.className = 'preset-preview';
      preview.setAttribute('aria-label', `Preview of ${n}`);
      drawPreviewMessage(preview, 'Preparing preview…');
      const own = saved[n] === p;
      const title = document.createElement(own ? 'input' : 'span');
      title[own ? 'value' : 'textContent'] = n; title.style.flex = 1;
      row.append(preview, title, button('check', () => apply(p)));
      if (own) row.append(button('save_as', () => saveTsc(n, p)));
      if (own) {
        title.onchange = () => { const t = title.value.trim(); if (t && !saved[t]) { saved[t] = p; delete saved[n]; store(); } render(); };
        row.append(button('refresh', () => { saved[n] = look(); store(); render(); }),
          button('delete', () => { delete saved[n]; store(); render(); }));
      }
      return { row, preview, name: n, params: p };
    });
    list.querySelectorAll('img.preset-preview').forEach(releasePreview);
    list.replaceChildren(...rows.map(({ row }) => row));
    presetPanel.querySelectorAll('input, button').forEach(control => { control.disabled = false; });
    if (!d.open || document.body.dataset.fileOpen !== 'true' || !window.lastFile) {
      for (const { preview } of rows) drawPreviewMessage(preview, 'Open a photo to preview');
      return;
    }

    const controls = [...presetPanel.querySelectorAll('input, button')];
    const disabled = controls.map(control => control.disabled);
    controls.forEach(control => { control.disabled = true; });
    previewQueue = previewQueue.then(async () => {
      previewRunning = true;
      try {
        const source = window.lastFile;
        const worker = await ensurePreviewWorker(source);
        for (const { preview, name: presetName, params } of rows) {
          if (revision !== previewRevision || !d.open) break;
          let bitmap;
          try {
            bitmap = await renderPresetPreview(worker, params);
            try {
              await drawPreview(preview, bitmap, revision);
            } finally {
              bitmap.close();
            }
          } catch (error) {
            console.error(`Preset preview failed for ${presetName}:`, error);
            if (revision === previewRevision && d.open) drawPreviewMessage(preview, 'Preview unavailable');
          }
        }
      } catch (error) {
        console.error('Could not initialize preset preview renderer:', error);
        if (revision === previewRevision && d.open)
          rows.forEach(({ preview }) => drawPreviewMessage(preview, 'Preview unavailable'));
      } finally {
        previewRunning = false;
        if (disposeAfterPreview) {
          disposeAfterPreview = false;
          if (!d.open) disposePreviewWorker();
        }
        if (revision === previewRevision) controls.forEach((control, index) => {
          control.disabled = disabled[index];
        });
      }
    });
  };
  add.onclick = () => {
    let n = name.value.trim() || 'Preset';
    for (let i = 2, base = n; saved[n]; i++) n = `${base} ${i}`;
    saved[n] = look(); name.value = ''; store(); render();
  };

  // ---- LUT manager: add and remove LUT files from inside the presets dialog ----
  const lutMgr = d.querySelector('#lutMgrList');
  let lutRender = 0;
  const confirmRemove = async message => {
    const title = "Confirmation"
    try { return await globalThis.require('electron').ipcRenderer.invoke('truescene:confirm', { title, message }); }
    catch { return window.confirm(message); }
  };
  const renderLuts = async () => {
    const revision = ++lutRender;
    try {
      const lib = await import('./truescene-library.js');
      const names = await lib.listLuts();
      if (!names.length) {
        if (revision === lutRender) lutMgr.innerHTML = '<p style="opacity:.6;margin:6px 0">No LUTs in the library.</p>';
        return;
      }
      const rows = await Promise.all(names.map(async n => {
        const row = document.createElement('div'); row.className = 'lut-library-item';
        const preview = await window.renderLutThumbnail?.(n);
        if (preview) {
          preview.className = 'lut-library-preview';
          preview.setAttribute('aria-label', `Preview for ${n}`);
          row.append(preview);
        }
        const title = document.createElement('span'); title.textContent = n.replace(/\.cube$/i, ''); title.title = n;
        title.className = 'lut-library-title';
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'icon_button';
        remove.title = `Remove ${title.textContent}`;
        remove.setAttribute('aria-label', `Remove ${title.textContent}`);
        remove.innerHTML = '<img src="icons/monosource/delete.svg" class="tint" alt="">';
        remove.onclick = async () => {
          if (!(await confirmRemove(`Do you want to remove ${title.textContent}? This deletes the file from the LUT library.`))) return;
          if (state.lut === n) await window.setLutByName?.(null);
          await lib.removeLut(n);
          window.refreshLuts?.(); renderLuts();
        };
        row.append(title, remove);
        return row;
      }));
      if (revision === lutRender) lutMgr.replaceChildren(...rows);
    } catch (err) {
      if (revision === lutRender) lutMgr.innerHTML = `<p style="opacity:.6;margin:6px 0">Cannot read the LUT library: ${err.message}</p>`;
    }
  };
  d.querySelector('#lutMgrAdd').onclick = () => {
    const input = document.createElement('input'); input.type = 'file'; input.accept = '.cube';
    input.onchange = async () => {
      const f = input.files[0]; if (!f) return;
      try {
        const lib = await import('./truescene-library.js');
        const n = await lib.importLut(f);
        window.refreshLuts?.(); renderLuts();
        window.notify?.('app', 'done', `LUT added: ${n}`);
      } catch (err) { window.notify?.('app', 'error', `Cannot add LUT: ${err.message}`); }
    };
    input.click();
  };
  window.app.presets = () => { document.querySelectorAll('dialog[open]').forEach(x => x.close()); d.showModal(); render(); renderLuts(); };
  const open = document.createElement('button'); open.innerHTML = '<img src="icons/monosource/presets.svg" class="tint">'; open.onclick = window.app.presets;
  document.getElementById('tools').append(open);
  open.title = "Manage Presets";
}