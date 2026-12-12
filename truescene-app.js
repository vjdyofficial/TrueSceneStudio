// TrueScene Studio — menu commands, Settings dialog, Export dialog, stage monitors
import { exports, snapshot } from './truescene-export.js';
const ipc = window.require?.('electron').ipcRenderer;
const $ = id => document.getElementById(id);
const KEY = 'truescene.settings';
const S = { previewMax: 1600, interval: 500, theme: 'system', navigator: true, scopes: true, info: true, rgb: true, cmyk: true, export: {} };
try { Object.assign(S, JSON.parse(localStorage.getItem(KEY))); } catch {}
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch {} };

export function start(worker) {
  document.head.insertAdjacentHTML('beforeend', `<style>
  #side .bar{display:none}
  dialog.ts{width:auto;max-height:85vh;overflow:auto;border:1px solid var(--line);border-radius:8px;background:var(--panel);color:var(--text)}
  dialog.ts::backdrop{background:#0008} dialog.ts summary{pointer-events:none;list-style:none}
  dialog.ts label{display:flex;justify-content:space-between;gap:8px;margin:6px 0}
  </style>`);
  const dialog = () => {
    const d = document.createElement('dialog'); d.className = 'ts';
    d.innerHTML = '<form method="dialog"><button>Close</button></form>';
    document.body.append(d); return d;
  };
  const show = d => { document.querySelectorAll('dialog.ts[open]').forEach(x => x.close()); d.showModal(); };

  // ---- Export dialog: reuses the existing export panel ----
  const ex = $('exSave').closest('details'), exDlg = dialog();
  exDlg.append(ex);
  const fields = [...ex.querySelectorAll('input[id]:not([type=file]), select[id]')];
  for (const f of fields) if (f.id in S.export) f[f.type === 'checkbox' ? 'checked' : 'value'] = S.export[f.id];
  ex.dispatchEvent(new Event('change'));
  ex.addEventListener('change', () => { for (const f of fields) S.export[f.id] = f.type === 'checkbox' ? f.checked : f.value; save(); });
  exDlg.addEventListener('close', () => ex.open = false);
  const exportCopy = () => { show(exDlg); ex.open = true; };

  // ---- Settings dialog ----
  const set = dialog();
  const pick = (k, label, opts) => `<label>${label}<select data-k="${k}">${opts.map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select></label>`;
  const check = (k, label) => `<label>${label}<input type="checkbox" data-k="${k}"></label>`;
  set.insertAdjacentHTML('beforeend', `
    <section data-s="preview"><h3>Preview</h3>
      ${pick('previewMax', 'Render size while editing', [[800, '800 px'], [1000, '1000 px'], [1600, '1600 px'], [2400, '2400 px'], [100000, 'Full']])}
      ${pick('interval', 'Blur render interval', [[100, '100 ms'], [250, '250 ms'], [500, '500 ms'], [1000, '1 second']])}
      ${pick('theme', 'App theme', [['system', 'System'], ['light', 'Light'], ['dark', 'Dark']])}
      ${check('navigator', 'Zoom navigator')}</section>
    <section data-s="monitors"><h3>Monitors</h3>
      ${check('info', 'Photo properties')}${check('rgb', 'RGB bars')}${check('cmyk', 'CMYK bars')}${check('scopes', 'Histogram and color scopes')}</section>`);
  const settings = (section = 'preview') => {
    if (section === 'export') return exportCopy();
    set.querySelectorAll('section').forEach(s => s.hidden = s.dataset.s !== section); show(set);
  };

  // ---- Stage monitors ----
  const info = document.createElement('div'); info.id = 'info'; info.hidden = true;
  info.innerHTML = '<div id="mProps"><b id="mName"></b><div id="mCam"></div><div id="mSize"></div></div><div id="mRgb"></div><div id="mCmyk"></div>';
  $('stage').append(info);
  let file = null;
  const apply = () => {
    worker.postMessage({ type: 'settings', previewMax: +S.previewMax, interval: +S.interval });
    ipc?.send('truescene:theme', S.theme);
    $('nav').style.display = S.navigator ? '' : 'none';
    $('scopes').style.display = S.scopes ? '' : 'none';
    $('mProps').hidden = !S.info; $('mRgb').hidden = !S.rgb; $('mCmyk').hidden = !S.cmyk;
    info.hidden = !file || !(S.info || S.rgb || S.cmyk);
  };
  set.querySelectorAll('[data-k]').forEach(el => {
    const k = el.dataset.k, box = el.type === 'checkbox';
    el[box ? 'checked' : 'value'] = S[k];
    el.onchange = () => { S[k] = box ? el.checked : el.value; save(); apply(); };
  });

  const source = exports.source;
  exports.source = function (f) {
    file = f; $('mName').textContent = f.name; $('mCam').textContent = ''; apply();
    camera(f).then(t => { if (file === f) $('mCam').innerText = t; }).catch(() => {});
    return source.call(this, f);
  };
  const bars = (el, list) => el.innerHTML = list.map(([n, v, c]) =>
    `<div class="mbar"><span>${n}</span><span><i style="display:block;width:${v}%;background:${c}"></i></span><span>${Math.round(v)}</span></div>`).join('');
  let timer;
  worker.addEventListener('message', ({ data: m }) => {
    if (m.type !== 'rendered' || !file) return;
    clearTimeout(timer);
    timer = setTimeout(async () => {
      const { bitmap, fullW, fullH } = await snapshot(64);
      const g = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d'); g.drawImage(bitmap, 0, 0); bitmap.close();
      const d = g.getImageData(0, 0, g.canvas.width, g.canvas.height).data, sum = [0, 0, 0, 0, 0, 0, 0];
      for (let i = 0; i < d.length; i += 4) { // RGB and (uncalibrated) CMYK averages
        const rgb = [d[i] / 255, d[i + 1] / 255, d[i + 2] / 255], k = 1 - Math.max(...rgb);
        [...rgb, ...rgb.map(v => k < 1 ? (1 - v - k) / (1 - k) : 0), k].forEach((v, j) => sum[j] += v);
      }
      const a = sum.map(v => v / (d.length / 4) * 100);
      $('mSize').textContent = `${fullW} × ${fullH} · ${(fullW * fullH / 1e6).toFixed(1)} MP · ${(file.size / 1048576).toFixed(1)} MB`;
      bars($('mRgb'), [['R', a[0], '#f55'], ['G', a[1], '#5c5'], ['B', a[2], '#59f']]);
      bars($('mCmyk'), [['C', a[3], '#0cd'], ['M', a[4], '#e3a'], ['Y', a[5], '#ed3'], ['K', a[6], '#999']]);
    }, 200);
  });

  // ---- Commands (menu bar in main.js, or DevTools: app.exportCopy()) ----
  const app = {
    open: path => path && window.openImage(path),
    loadLUT: path => {
      if (!path) return;
      const fs = window.require('fs'), name = window.require('path').basename(path);
      $('cubeIn').onchange({ target: { files: [new File([fs.readFileSync(path)], name)] } });
    },
    exportCUBE: () => file && worker.postMessage({ type: 'exportCube', size: 33 }),
    exportCopy, settings,
  };
  window.app = app;
  window.saveCube = async text => {
    const name = `${(file?.name || 'truescene').replace(/\.[^.]+$/, '')}.cube`;
    try { await ipc.invoke('truescene:export-cube', { name, text }); }
    catch { // until main.js has the handler: normal download
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text])); a.download = name; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    }
  };
  ipc?.on('truescene:menu', (_e, cmd, arg) => app[cmd]?.(arg));

  app["reset"] = () => {
    choice({
      title: "Security Warning",
      message: "Are you sure you want to reset all adjustments?",
      onConfirm: () => {
        document
          .getElementById("side")
          .querySelectorAll("input[type=range]")
          .forEach((id) => {
            id.dispatchEvent(new Event("dbclick"));
          });
      },
    });
  };

  apply();
}

async function camera(f) {
  const v = new DataView(await f.slice(0, 1 << 20).arrayBuffer()), txt = (o, n) => String.fromCharCode(...new Uint8Array(v.buffer, o, n)).replace(/\0.*$/, '').trim();
  let base = 0;
  if (v.getUint16(0) === 0xffd8) { // JPEG: find the Exif header
    while (base < Math.min(v.byteLength - 4, 65536) && v.getUint32(base) !== 0x45786966) base++;
    base += 6;
  }
  const le = v.getUint16(base) === 0x4949;
  if (!le && v.getUint16(base) !== 0x4d4d) return 'No camera data';
  const u16 = o => v.getUint16(o, le), u32 = o => v.getUint32(o, le), t = {};
  const read = dir => {
    for (let i = 0, n = u16(dir); i < n; i++) {
      const e = dir + 2 + i * 12, tag = u16(e), type = u16(e + 2), len = u32(e + 4);
      const at = len * ([0, 1, 1, 2, 4, 8][type] || 1) > 4 ? base + u32(e + 8) : e + 8;
      try { t[tag] = type === 2 ? txt(at, len) : type === 5 ? u32(at) / u32(at + 4) : type === 3 ? u16(at) : u32(at); } catch {}
    }
  };
  read(base + u32(base + 4));
  if (t[0x8769]) read(base + t[0x8769]);
  const s = t[0x829a];
  return [
    [t[0x10f], t[0x110]].filter(Boolean).join(' '), t[0xa434],
    [s && (s < 1 ? `1/${Math.round(1 / s)} s` : `${s} s`), t[0x829d] && `f/${+t[0x829d].toFixed(1)}`, t[0x8827] && `ISO ${t[0x8827]}`, t[0x920a] && `${Math.round(t[0x920a])} mm`].filter(Boolean).join('  '),
    t[0x9003],
  ].filter(Boolean).join('\n') || 'No camera data';
}
