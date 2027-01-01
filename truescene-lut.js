// LUT settings: .cube / Hald CLUT export, with a HALD preview and preview grid.
const KEY = 'truescene.lut';
const PREVIEW = 320;

export function formatCubeTitle(cube, title) {
  const safeTitle = String(title || 'TrueScene LUT').replace(/["\r\n]/g, ' ').trim();
  const titleLine = `TITLE "${safeTitle}"`;
  return /^TITLE .*$/m.test(cube)
    ? cube.replace(/^TITLE .*$/m, titleLine)
    : `${titleLine}\n${cube}`;
}

export function haldImage(text, level) {
  if (!Number.isInteger(level) || level < 2 || level > 16) throw new Error('Hald level must be between 2 and 16.');
  const values = [];
  for (const line of text.split(/\r?\n/)) {
    const parts = line.trim().split(/\s+/);
    if (parts.length === 3 && parts.every(value => value !== '' && Number.isFinite(Number(value))))
      values.push(...parts.map(Number));
  }
  const n = Math.round(Math.cbrt(values.length / 3));
  if (n < 2 || values.length !== n ** 3 * 3) throw new Error('Invalid or empty .cube LUT.');
  const m = level * level, side = level ** 3;
  const img = new ImageData(side, side), at = [];
  for (let i = 0; i < m; i++) {
    const x = i / (m - 1) * (n - 1), lo = Math.min(n - 2, Math.floor(x));
    at.push([lo, x - lo]);
  }
  let p = 0;
  for (let b = 0; b < m; b++) for (let g = 0; g < m; g++) for (let r = 0; r < m; r++, p += 4) {
    const [ri, rf] = at[r], [gi, gf] = at[g], [bi, bf] = at[b], o = (bi * n * n + gi * n + ri) * 3;
    for (let c = 0; c < 3; c++) {
      const mix = k => values[o + k + c] + (values[o + k + 3 + c] - values[o + k + c]) * rf;
      const lo = mix(0) + (mix(n * 3) - mix(0)) * gf;
      const hi = mix(n * n * 3) + (mix(n * n * 3 + n * 3) - mix(n * n * 3)) * gf;
      img.data[p + c] = Math.round(Math.max(0, Math.min(1, lo + (hi - lo) * bf)) * 255);
    }
    img.data[p + 3] = 255;
  }
  return { img, side };
}

export async function cubeToHaldPng(text, level) {
  const { img, side } = haldImage(text, level);
  const canvas = new OffscreenCanvas(side, side);
  canvas.getContext('2d').putImageData(img, 0, 0);
  return new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer());
}

export function start({ dialog, show }) {
  const P = { format: 'cube', destination: 'file', size: 33, level: 8, grid: true, gridN: 8, title: 'file', custom: '' };
  try { Object.assign(P, JSON.parse(localStorage.getItem(KEY))); } catch {}
  if (!['file', 'resolve'].includes(P.destination)) P.destination = 'file';
  const d = dialog('LUT Export');
  d.classList.add('ts-lut');
  const pick = (k, label, list) => `<label data-row="${k}">${label}<select data-k="${k}">${list.map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select></label>`;
  d.insertAdjacentHTML('beforeend', `
    ${pick('title', 'Title', [['file', 'Photo file name'], ['path', 'Full path of the photo'], ['custom', 'Custom title']])}
    <label data-row="custom">Custom title<input type="text" data-k="custom" maxlength="120"></label>
    ${pick('format', 'Format', [['cube', '.cube file'], ['hald', 'Hald CLUT (PNG)']])}
    ${pick('destination', 'Save to', [['file', 'Choose a file'], ['resolve', 'DaVinci Resolve']])}
    ${pick('size', 'CUBE size', [[17, '17'], [33, '33'], [65, '65']])}
    ${pick('level', 'Hald level', [[8, '8 (512 × 512)'], [12, '12 (1728 × 1728)'], [16, '16 (4096 × 4096)']])}
    <div class="lut-preview-wrap">
      <canvas id="lutPreview" width="${PREVIEW}" height="${PREVIEW}"></canvas>
      <canvas id="lutGrid" width="${PREVIEW}" height="${PREVIEW}"></canvas>
      <span id="lutPreviewEmpty">HALD preview</span>
    </div>
    <label class="row"><span>Preview grid</span><input id="lutGridOn" type="checkbox"></label>
    ${pick('gridN', 'Grid divisions', [[4, '4 × 4'], [8, '8 × 8'], [16, '16 × 16']])}
    <button type="button">Export</button>`);

  const exportButton = d.lastElementChild;
  const preview = d.querySelector('#lutPreview');
  const gridCanvas = d.querySelector('#lutGrid');
  const empty = d.querySelector('#lutPreviewEmpty');
  const gridOn = d.querySelector('#lutGridOn');

  const rows = () => {
    d.querySelector('[data-row=size]').style.display = P.format === 'cube' ? '' : 'none';
    d.querySelector('[data-row=level]').style.display = P.format === 'hald' ? '' : 'none';
    d.querySelector('[data-row=destination]').style.display = P.format === 'cube' ? '' : 'none';
    exportButton.textContent = P.format === 'cube' && P.destination === 'resolve'
      ? 'Export to DaVinci Resolve'
      : 'Export';
  };

  const store = () => {
    try { localStorage.setItem(KEY, JSON.stringify(P)); } catch {}
  };

  const drawGrid = () => {
    const g = gridCanvas.getContext('2d');
    g.clearRect(0, 0, PREVIEW, PREVIEW);
    if (!P.grid) return;
    const n = Math.max(2, Math.min(32, +P.gridN || 8));
    const step = (PREVIEW - 1) / n;
    for (const [color, width] of [['rgba(0,0,0,.6)', 3], ['rgba(255,255,255,.8)', 1]]) {
      g.strokeStyle = color;
      g.lineWidth = width;
      g.beginPath();
      for (let i = 0; i <= n; i++) {
        const p = i * step + 0.5;
        g.moveTo(p, 0); g.lineTo(p, PREVIEW);
        g.moveTo(0, p); g.lineTo(PREVIEW, p);
      }
      g.stroke();
    }
  };

  const drawPreview = text => {
    try {
      const { img, side } = haldImage(text, 4);
      const c = new OffscreenCanvas(side, side);
      c.getContext('2d').putImageData(img, 0, 0);
      const g = preview.getContext('2d');
      g.imageSmoothingEnabled = false;
      g.clearRect(0, 0, PREVIEW, PREVIEW);
      g.drawImage(c, 0, 0, PREVIEW, PREVIEW);
      empty.hidden = true;
      drawGrid();
    } catch (err) {
      empty.hidden = false;
      empty.textContent = `Preview failed: ${err.message}`;
    }
  };

  const requestPreview = () => {
    const file = document.getElementById('mName')?.textContent;
    if (!file) {
      empty.hidden = false;
      empty.textContent = 'Open a photo to preview the LUT';
      drawGrid();
      return;
    }
    empty.hidden = false;
    empty.textContent = 'Rendering HALD preview…';
    window.lutWorker?.postMessage({ type: 'previewCube', size: 17 });
  };

  window.lutWorker?.addEventListener('message', ({ data: m }) => {
    if (m.type !== 'cubePreview') return;
    if (m.error || !m.text) {
      empty.hidden = false;
      empty.textContent = `Preview failed: ${m.error || 'no LUT'}`;
      return;
    }
    drawPreview(m.text);
  });

  d.querySelectorAll('[data-k]').forEach(el => {
    el.value = P[el.dataset.k];
    el.onchange = () => {
      P[el.dataset.k] = el.dataset.k === 'gridN' ? +el.value : el.value;
      rows(); store();
      if (el.dataset.k === 'gridN') drawGrid();
      else requestPreview();
    };
  });
  gridOn.checked = !!P.grid;
  gridOn.onchange = () => { P.grid = gridOn.checked; store(); drawGrid(); };
  rows();

  let base = 'truescene';
  // ask the worker for a cube; level 8 is exact (64 points), 12 and 16 are interpolated from 65
  const run = () => {
    const file = document.getElementById('mName')?.textContent;
    if (!file) return notify('cube', 'error', 'Open a photo first');
    notify('cube', 'busy', 'Exporting LUT…');
    base = file.replace(/\.[^.]+$/, '');
    const size = P.format === 'cube' ? +P.size : +P.level === 8 ? 64 : 65;
    window.lutWorker.postMessage({ type: 'exportCube', size });
  };

  const lutTitle = () => {
    const f = window.lastFile;
    let full = f?.path;
    try { full ||= window.require('electron').webUtils.getPathForFile(f); } catch {}
    const text = P.title === 'custom' ? P.custom.trim() : P.title === 'path' ? full : '';
    return (text || base).replace(/["\r\n]/g, ' ');
  };
  window.previewCubeText = drawPreview;
  window.exportCubeText = async (cube, options = {}) => {
    const title = options.title || lutTitle();
    const png = (options.format || P.format) === 'hald';
    const level = +(options.level || P.level);
    const data = png ? await cubeToHaldPng(cube, level) : formatCubeTitle(cube, title);
    const requestedName = options.name || base;
    const name = png
      ? /\.png$/i.test(requestedName)
        ? requestedName
        : `${requestedName.replace(/\.cube$/i, '')}_hald${level}.png`
      : requestedName.replace(/\.(?:cube|png)$/i, '.cube');
    const ipc = window.require?.('electron')?.ipcRenderer;
    if (ipc) {
      if (options.destination === 'resolve') {
        if (png) throw new Error('DaVinci Resolve export requires a .cube LUT.');
        return ipc.invoke('truescene:export-resolve-lut', { name, text: data });
      }
      return png
        ? ipc.invoke('truescene:export-hald', { name, data })
        : ipc.invoke('truescene:export-cube', { name, text: data });
    }
    if (options.destination === 'resolve')
      throw new Error('DaVinci Resolve export is only available in the desktop app.');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([data], { type: png ? 'image/png' : 'text/plain' }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    return name;
  };

  window.saveCube = async cube => {
    try {
      const stem = P.title === 'custom' && P.custom.trim() ? P.custom.trim().replace(/[\\/:*?"<>|]/g, '_') : base;
      const png = P.format === 'hald';
      const name = png ? `${stem}_hald${P.level}.png` : `${stem}.cube`;
      const toResolve = !png && P.destination === 'resolve';
      const saved = await window.exportCubeText(cube, {
        name,
        title: lutTitle(),
        format: P.format,
        level: +P.level,
        destination: toResolve ? 'resolve' : 'file',
      });
      if (toResolve) {
        if (saved?.status === 'not-installed') return;
        if (saved?.status !== 'exported')
          throw new Error('DaVinci Resolve LUT export did not complete.');
        return;
      }
      if (saved === null) notify('cube', 'canceled', 'LUT export canceled');
      else notify('cube', 'done', `Exported ${name}`);
    } catch (err) { notify('cube', 'error', `LUT export failed: ${err.message}`); }
  };
  exportButton.onclick = run;
  window.app.exportCUBE = run;
  window.app.lutSettings = () => { show(d); requestPreview(); };
}
