// Duotone colors + presets dialog (localStorage list + .tsc files through IPC)
const KEY = 'truescene.presets';
const skip = /^(points|picks|perspX|perspY|perspZ|crop|redEyes|depthPoints|lensDepthPoints|lensX|lensY|mbX|mbY|gradX1|gradY1|gradX2|gradY2|dofShowMask|lensShow|maskShow|gradShowMask|subjectMaskShow)$/i;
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

export function start({ state, send, loaders, box }) {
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
    window.applyEdits({ ...own, ...preset }); window.onEdit?.();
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

  const d = document.createElement('dialog'); d.className = 'ts';
  d.innerHTML = '<form method="dialog" class="ts-head"><h3>Presets</h3><button class="transparent_button"><img src="icons/monosource/close.svg" class="tint"></button></form><label><input type="text" placeholder="Preset name"><button type="button">Save current</button></label><div class="preset-files"><button type="button" id="presetSaveFile">Save .tsc</button><button type="button" id="presetOpenFile">Open .tsc</button></div><div class="preset-list"></div><section class="lut-manager"><h4>LUT manager</h4><div id="lutMgrList"></div><button type="button" id="lutMgrAdd">Add LUT…</button></section>';
  document.body.append(d);
  const [name, add] = d.querySelector('label').children, list = d.querySelector('.preset-list');
  d.querySelector('#presetSaveFile').onclick = () => saveTsc(name.value.trim() || 'Preset', look());
  d.querySelector('#presetOpenFile').onclick = openTsc;
  if (ipc && fs) ipc.on('preset-file', (_e, filePath) => {
    try { importTsc(fs.readFileSync(filePath, 'utf8'), path.basename(filePath, path.extname(filePath))); }
    catch (err) { window.notify?.('app', 'error', `Cannot read preset: ${err.message}`); }
  });
  const button = (text, fn) => { const b = document.createElement('button'); b.type = 'button'; b.className = "icon_button"; b.innerHTML = `<img src="icons/monosource/${text}.svg" class="tint">`; b.onclick = fn; return b; };
  const render = () => {
    list.replaceChildren(...[...Object.entries(saved), ...Object.entries(BUILTIN)].map(([n, p]) => {
      const row = document.createElement('label'), own = saved[n] === p;
      const title = document.createElement(own ? 'input' : 'span');
      title[own ? 'value' : 'textContent'] = n; title.style.flex = 1;
      row.append(title, button('check', () => apply(p)), button('save_as', () => saveTsc(n, p)));
      if (own) {
        title.onchange = () => { const t = title.value.trim(); if (t && !saved[t]) { saved[t] = p; delete saved[n]; store(); } render(); };
        row.append(button('refresh', () => { saved[n] = look(); store(); render(); }),
          button('delete', () => { delete saved[n]; store(); render(); }));
      }
      return row;
    }));
  };
  add.onclick = () => {
    let n = name.value.trim() || 'Preset';
    for (let i = 2, base = n; saved[n]; i++) n = `${base} ${i}`;
    saved[n] = look(); name.value = ''; store(); render();
  };

  // ---- LUT manager: add and remove LUT files from inside the presets dialog ----
  const lutMgr = d.querySelector('#lutMgrList');
  const confirmRemove = async message => {
    const title = "Confirmation"
    try { return await globalThis.require('electron').ipcRenderer.invoke('truescene:confirm', { title, message }); }
    catch { return window.confirm(message); }
  };
  const renderLuts = async () => {
    try {
      const lib = await import('./truescene-library.js');
      const names = await lib.listLuts();
      if (!names.length) { lutMgr.innerHTML = '<p style="opacity:.6;margin:6px 0">No LUTs in the library.</p>'; return; }
      lutMgr.replaceChildren(...names.map(n => {
        const row = document.createElement('div'); row.className = 'item';
        const title = document.createElement('span'); title.textContent = n.replace(/\.cube$/i, ''); title.title = n;
        const remove = document.createElement('button'); remove.type = 'button'; remove.textContent = 'Remove';
        remove.onclick = async () => {
          if (!(await confirmRemove(`Do you want to remove ${title.textContent}? This deletes the file from the LUT library.`))) return;
          if (state.lut === n) await window.setLutByName?.(null);
          await lib.removeLut(n);
          window.refreshLuts?.(); renderLuts();
        };
        row.append(title, remove); lutMgr.append(row);
        return row;
      }));
    } catch (err) { lutMgr.innerHTML = `<p style="opacity:.6;margin:6px 0">Cannot read the LUT library: ${err.message}</p>`; }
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
  window.app.presets = () => { document.querySelectorAll('dialog[open]').forEach(x => x.close()); render(); renderLuts(); d.showModal(); };
  const open = document.createElement('button'); open.innerHTML = '<img src="icons/monosource/presets.svg" class="tint">'; open.onclick = window.app.presets;
  document.getElementById('tools').append(open);
  open.title = "Manage Presets";
}