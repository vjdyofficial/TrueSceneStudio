// TrueScene Studio — export, watermark, metadata and .cube loading
let worker, source = null, wm = null, seq = 0;
export function connect(w) { worker = w; }

// Rendered photo from the worker as { bitmap, fullW, fullH }; size = longest side (omit for full size)
export function snapshot(size) {
  return new Promise((resolve, reject) => {
    const id = ++seq, onMsg = ({ data: m }) => {
      if (m.type === 'snapshot' && m.id === id) {
        worker.removeEventListener('message', onMsg);
        if (m.error) reject(new Error(m.error));
        else resolve(m);
      }
    };
    worker.addEventListener('message', onMsg); worker.postMessage({ type: 'snapshot', id, size });
  });
}

function layout(sw, sh, o) { // fit inside w×h, or fill and crop the center when crop is on
  if (!o.w || !o.h) return { w: sw, h: sh, sx: 0, sy: 0, sW: sw, sH: sh };
  if (!o.crop) { const k = Math.min(o.w / sw, o.h / sh); return { w: Math.round(sw * k), h: Math.round(sh * k), sx: 0, sy: 0, sW: sw, sH: sh }; }
  const k = Math.max(o.w / sw, o.h / sh), sW = o.w / k, sH = o.h / k;
  return { w: Math.round(o.w), h: Math.round(o.h), sx: (sw - sW) / 2, sy: (sh - sH) / 2, sW, sH };
}
function drawPalette(g, L, pad, palette) {
  const swatches = palette?.enabled ? palette.swatches?.filter(swatch => /^#[\da-f]{6}$/i.test(swatch.hex)) : null;
  if (!swatches?.length) return;
  const style = ['square', 'circle'].includes(palette.style) ? palette.style : 'strip';
  const horizontal = palette.orientation !== 'vertical', short = Math.min(L.w, L.h);
  if (style !== 'strip') {
    const gap = Math.min(3, Math.max(1, short * 0.008));
    const maxCell = Math.min(32, short * 0.075);
    const cell = Math.max(2, Math.min(maxCell, ((horizontal ? L.w : L.h) * 0.82 - gap * (swatches.length - 1)) / swatches.length));
    const length = cell * swatches.length + gap * (swatches.length - 1);
    const width = horizontal ? length : cell, height = horizontal ? cell : length;
    const margin = Math.min(short * (pad ?? 0.03), Math.max(0, (short - Math.max(width, height)) / 2));
    const position = palette.position || 'bottom-center';
    const x = position.includes('left') ? margin : position.includes('right') ? L.w - width - margin : (L.w - width) / 2;
    const y = position.includes('top') ? margin : position.includes('bottom') ? L.h - height - margin : (L.h - height) / 2;
    g.save();
    g.fillStyle = 'rgba(0,0,0,.7)'; g.shadowColor = 'rgba(0,0,0,.55)'; g.shadowBlur = Math.max(2, cell * 0.12);
    g.fillRect(x - gap, y - gap, width + gap * 2, height + gap * 2);
    g.shadowBlur = 0;
    swatches.forEach((swatch, i) => {
      const sx = horizontal ? x + i * (cell + gap) : x;
      const sy = horizontal ? y : y + i * (cell + gap);
      g.fillStyle = swatch.hex;
      if (style === 'circle') {
        g.beginPath(); g.arc(sx + cell / 2, sy + cell / 2, cell / 2, 0, Math.PI * 2); g.fill();
      } else g.fillRect(sx, sy, cell, cell);
    });
    g.restore();
    return;
  }
  const thickness = Math.min(short, Math.max(1, Math.min(64, short * 0.055)));
  const span = Math.min(horizontal ? L.w : L.h, 640) * 0.38;
  const width = horizontal ? span : thickness, height = horizontal ? thickness : span;
  const margin = Math.min(short * (pad ?? 0.03), Math.max(0, (short - Math.max(width, height)) / 2));
  const position = palette.position || 'bottom-center';
  const x = position.includes('left') ? margin : position.includes('right') ? L.w - width - margin : (L.w - width) / 2;
  const y = position.includes('top') ? margin : position.includes('bottom') ? L.h - height - margin : (L.h - height) / 2;
  const stripLength = horizontal ? width : height;
  const gap = Math.min(2, thickness * 0.035, stripLength / (swatches.length * 2));
  const cell = (stripLength - gap * (swatches.length - 1)) / swatches.length;
  g.save();
  g.globalAlpha = 0.96;
  g.shadowColor = 'rgba(0,0,0,.55)'; g.shadowBlur = Math.max(2, thickness * 0.12);
  g.fillStyle = 'rgba(0,0,0,.7)'; g.fillRect(x - 2, y - 2, width + 4, height + 4);
  g.shadowBlur = 0;
  swatches.forEach((swatch, i) => {
    g.fillStyle = swatch.hex;
    if (horizontal) g.fillRect(x + i * (cell + gap), y, cell, height);
    else g.fillRect(x, y + i * (cell + gap), width, cell);
  });
  g.restore();
}
function compose(bmp, L, o) {
  const c = new OffscreenCanvas(L.w, L.h), g = c.getContext('2d');
  g.imageSmoothingQuality = 'high'; g.drawImage(bmp, L.sx, L.sy, L.sW, L.sH, 0, 0, L.w, L.h);
  const style = { font: o.font, size: o.textSize, color: o.color, weight: 600, italic: false };
  const lines = o.watermark ? [
    [o.text, o.title], [o.sub?.text, o.sub],
    [o.date && new Date(source?.lastModified || Date.now()).toLocaleDateString(), o.dateStyle],
  ].filter(([t]) => t).map(([t, st = style]) => {
    const fs = Math.max(8, L.w * st.size);
    return { t, fs, color: st.color, ls: `${fs * (st.spacing || 0)}px`, lh: st.line || 1.3, font: `${st.italic ? 'italic ' : ''}${st.weight} ${fs}px "${st.font}", system-ui, sans-serif` };
  }) : [];
  if (o.watermark && (wm || lines.length)) { // logo, then title, subtitle and date, as one block at the chosen position
    const m = Math.min(L.w, L.h) * (o.pad ?? .03), lw = wm ? L.w * o.size : 0, lh = wm ? lw * wm.height / wm.width : 0;
    const sx = o.stretch || 1;
    for (const line of lines) { g.font = line.font; g.letterSpacing = line.ls; line.w = g.measureText(line.t).width * sx; }
    const gap = wm && lines.length ? lines[0].fs * .3 : 0, bw = Math.max(lw, ...lines.map(l => l.w));
    const bh = lh + gap + lines.reduce((sum, l) => sum + l.fs * l.lh, 0);
    const left = o.pos.includes('left'), right = o.pos.includes('right');
    const x = left ? m : right ? L.w - bw - m : (L.w - bw) / 2, y = o.pos.includes('top') ? m : o.pos.includes('bottom') ? L.h - bh - m : (L.h - bh) / 2;
    const ax = w => left ? x : right ? x + bw - w : x + (bw - w) / 2;
    g.globalAlpha = o.opacity;
    if (wm) {
      let logo = wm;
      if (o.tint) { // keep the logo's shape, replace its colors
        logo = new OffscreenCanvas(wm.width, wm.height);
        const t = logo.getContext('2d'); t.drawImage(wm, 0, 0);
        t.globalCompositeOperation = 'source-in'; t.fillStyle = o.tint; t.fillRect(0, 0, wm.width, wm.height);
      }
      g.drawImage(logo, ax(lw), y, lw, lh);
    }
    g.textBaseline = 'top'; g.shadowColor = o.shadow === false ? 'transparent' : 'rgba(0,0,0,.5)';
    let ty = y + lh + gap;
    for (const l of lines) {
      g.save(); g.font = l.font; g.fillStyle = l.color; g.letterSpacing = l.ls; g.shadowBlur = l.fs * .3;
      g.translate(ax(l.w), ty); g.scale(sx, 1); g.fillText(l.t, 0, 0); g.restore();
      ty += l.fs * l.lh;
    }
  }
  drawPalette(g, L, o.pad, o.palette);
  return c;
}

// Copy EXIF from the original JPEG into the export (orientation reset, pixels are already upright)
async function withMetadata(blob) {
  if (!source || !/\.jpe?g$/i.test(source.name) || blob.type !== 'image/jpeg') return blob;
  const src = new Uint8Array(await source.arrayBuffer()); let i = 2, app1 = null;
  while (i < src.length - 4 && src[i] === 0xFF) {
    const marker = src[i + 1], len = src[i + 2] << 8 | src[i + 3];
    if (marker === 0xE1 && String.fromCharCode(...src.subarray(i + 4, i + 8)) === 'Exif') { app1 = src.slice(i, i + 2 + len); break; }
    if (marker === 0xDA) break; i += 2 + len;
  }
  if (!app1) return blob;
  const t = 10, le = app1[t] === 0x49, r16 = o => le ? app1[o] | app1[o + 1] << 8 : app1[o] << 8 | app1[o + 1];
  const r32 = o => le ? (app1[o] | app1[o+1] << 8 | app1[o+2] << 16 | app1[o+3] << 24) >>> 0 : (app1[o] << 24 | app1[o+1] << 16 | app1[o+2] << 8 | app1[o+3]) >>> 0;
  const ifd = t + r32(t + 4);
  for (let k = 0, n = r16(ifd); k < n; k++) { const e = ifd + 2 + k * 12; if (r16(e) === 0x0112) { app1[e + 8] = le ? 1 : 0; app1[e + 9] = le ? 0 : 1; } }
  const out = new Uint8Array(await blob.arrayBuffer());
  return new Blob([out.subarray(0, 2), app1, out.subarray(2)], { type: blob.type });
}

export const exports = {
  o: { w: 0, h: 0, crop: false, watermark: false, pos: 'bottom-right', size: .15, opacity: .85, metadata: true, metadataFields: {}, type: 'image/jpeg', quality: .95, text: '', date: false, color: '#ffffff', space: 'srgb', textSize: .03, font: 'system-ui', intoDir: false, dir: '', palette: { enabled: false, swatches: [], orientation: 'horizontal', position: 'bottom-center' } },
  source(file) { source = file; return this; },
  resolution(w, h) { this.o.w = w; this.o.h = h; return this; },   // 0, 0 = original size
  crop(on = true) { this.o.crop = on; return this; },
  watermark(on = true) { this.o.watermark = on; return this; },
  async loadwatermark(file) { wm?.close?.(); wm = await createImageBitmap(file); return this; },
  removewatermark() { wm?.close?.(); wm = null; return this; },
  position(p) { this.o.pos = p; return this; },  // top-left, top, top-right, left, center, right, bottom-left, bottom, bottom-right
  size(s) { this.o.size = s; return this; },     // logo width as a fraction of the image width
  opacity(a) { this.o.opacity = a; return this; },
  text(t = '') { this.o.text = t; return this; },
  date(on = true) { this.o.date = on; return this; },   // photo file date
  textsize(s) { this.o.textSize = s; return this; },   // text height as a fraction of the image width
  textstyle(s) { Object.assign(this.o, s); return this; },
  font(name = 'system-ui') { this.o.font = name; return this; },
  exportintoDirectory(on = true) { this.o.intoDir = on; return this; }, // save straight into the folder, no dialog
  exportDirectory(dir = '') { this.o.dir = dir; return this; },          // missing/empty = Documents/VJDY Official/Truescene/Exported
  textcolor(c) { this.o.color = c; return this; },
  colorspace(s = 'srgb') { this.o.space = s; return this; }, // srgb, adobe-rgb, display-p3, rec2020, rec709, prophoto, colormatch, cmyk
  palette(config = {}) { this.o.palette = { ...this.o.palette, ...config, swatches: [...(config.swatches || [])] }; return this; },
  metadata(keep = true) { this.o.metadata = keep; return this; },
  metadataFields(fields = {}) { this.o.metadataFields = { ...this.o.metadataFields, ...fields }; return this; },
  format(type = 'image/jpeg', quality = .95) { this.o.type = type; this.o.quality = quality; return this; },

  async preview(canvas, size = 1440) { // same layout and watermark as the export, at preview size
    const { bitmap, fullW } = await snapshot(size), k = bitmap.width / fullW;
    const o = { ...this.o, w: this.o.w * k, h: this.o.h * k }, c = compose(bitmap, layout(bitmap.width, bitmap.height, o), o);
    canvas.width = c.width; canvas.height = c.height; canvas.getContext('2d').drawImage(c, 0, 0); bitmap.close();
  },
  async render() {
    const { bitmap } = await snapshot(), c = compose(bitmap, layout(bitmap.width, bitmap.height, this.o), this.o); bitmap.close();
    const blob = await c.convertToBlob({ type: this.o.type, quality: this.o.quality });
    return this.o.metadata ? withMetadata(blob) : blob;
  },
  async saveascopy(options = {}) { // never overwrites the original; options: { dir, name }
    if (typeof options === 'string') options = { name: options };
    const ext = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[this.o.type], q = this.o.quality, space = this.o.space, conv = space !== 'srgb';
    const base = options.name || (source ? source.name.replace(/\.[^.]+$/, '') : 'truescene');
    let blob;
    try {
      if (conv) this.o.quality = 1;
      blob = await this.render();
    } finally {
      this.o.quality = q;
    }
    const req = globalThis.require; // Electron with nodeIntegration: main process converts, encodes and saves
    if (req) return req('electron').ipcRenderer.invoke('truescene:export', { name: `${base}_copy.${ext}`, ext,
      data: new Uint8Array(await blob.arrayBuffer()), space, quality: Math.round(q * 100), metadata: this.o.metadata,
      metadataFields: this.o.metadataFields,
      revealInFolder: this.o.intoDir && !options.dir,
      dir: options.dir || (this.o.intoDir ? (await import('./truescene-library.js')).resolveDir(this.o.dir) : null) });
    if (conv) throw new Error('Color-space conversion requires the TrueScene Studio export service.');
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `${base}_copy.${ext}`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
};

export function parseCube(text) {
  let size = 0; const v = [];
  for (const line of text.split(/\r?\n/)) {
    const p = line.trim().split(/\s+/);
    if (p[0] === 'LUT_3D_SIZE') size = +p[1];
    else if (/^[-+\d.]/.test(p[0]) && p.length >= 3) v.push(+p[0], +p[1], +p[2]);
  }
  if (!size || v.length !== size ** 3 * 3) throw new Error('This .cube file is not a 3D LUT or is incomplete.');
  return { size, data: new Float32Array(v) };
}
