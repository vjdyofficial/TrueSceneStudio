// Queue export in its own worker, so the photo on screen is never touched
import { parseCube } from './truescene-export.js';
import { customPalette, extractPalette } from './truescene-palette.js';
const clone = o => JSON.parse(JSON.stringify(o));
const perPhoto = /^(points|picks|perspX|perspY|perspZ|crop|redEyes|depthPoints|lensDepthPoints|lensX|lensY|mbX|mbY|gradX1|gradY1|gradX2|gradY2|grad[1-4]X[12]|grad[1-4]Y[12]|dofShowMask|lensShow|maskShow|gradShowMask|subjectMaskShow|grad[1-4]Show)$/i;

export async function createBackground(main) {
  const worker = new Worker('truescene-worker.js'), canvas = new OffscreenCanvas(1, 1);
  worker.postMessage({ type: 'init', canvas }, [canvas]);
  const module = await import('./truescene-export.js?background'); // a second, independent exporter
  module.connect(worker);
  const dx = await (await import('./truescene-double.js')).dxBitmap();
  if (dx) worker.postMessage({ type: 'dx', bitmap: dx }, [dx]);
  const out = module.exports;
  Object.assign(out.o, main.o);
  const logo = localStorage.getItem('truescene.logo');
  if (logo) await out.loadwatermark(await (await fetch(logo)).blob());
  const lib = await import('./truescene-library.js');
  let fail;
  worker.addEventListener('message', ({ data: m }) => { if (m.type === 'error') fail?.(new Error(m.message)); });

  return {
    close: () => worker.terminate(),
    // choice: 'saved', 'none' or 'preset:<name>'
    async export(file, dir, choice) {
      let edits = {};
      if (choice === 'saved') edits = (await lib.loadEdits(file.name))?.params || {};
      else {
        const source = choice.startsWith('preset:') ? JSON.parse(localStorage.getItem('truescene.presets'))[choice.slice(7)] : {};
        edits = Object.fromEntries(Object.entries(clone(source)).filter(([k]) => !perPhoto.test(k)));
      }
      // never fall back to the defaults silently
      console.info('[queue]', file.name, choice, edits);
      const count = Object.keys(edits).length;
      // a photo that was never edited exports as the original, and says so
      if (choice === 'saved' && !count) window.alert(`${file.name} has no saved edits, so it is exported as the original.`);
      else if (choice !== 'none' && !count) throw new Error('No adjustments to apply (the preset is empty)');
      window.notify?.('image', 'busy', `${file.name}: ${choice}, ${count} settings`);
      const failed = new Promise((_, reject) => fail = reject);
      const work = (async () => {
        const { isRaw, loadRaw } = await import('./truescene-raw.js');
        if (isRaw(file.name)) await loadRaw(file, worker);
        else { const bitmap = await createImageBitmap(file); worker.postMessage({ type: 'image', bitmap }, [bitmap]); }
        const { lut, ...params } = edits;
        worker.postMessage({ type: 'reset' });
        if (lut) { const { size, data } = parseCube(await lib.readLut(lut)); worker.postMessage({ type: 'lut', size, data }, [data.buffer]); }
        // never bake the helper overlays into an export
        worker.postMessage({ type: 'params', params: { ...params, dofShowMask: false, lensShow: false, maskShow: false, gradShowMask: false,
          grad1Show: false, grad2Show: false, grad3Show: false, grad4Show: false, subjectMaskShow: false } });
        let depthMask = null, subjectMask = null;
        if (choice === 'saved') {
          [depthMask, subjectMask] = await Promise.all([
            lib.loadBrushMask(file.name, 'depth'),
            lib.loadBrushMask(file.name, 'subject'),
          ]);
          const mask = await lib.loadBrushMask(file.name, 'brush');
          if (mask) {
            const data = new Uint8ClampedArray(mask.width * mask.height * 4);
            for (let i = 0; i < mask.alpha.length; i++) data[i * 4 + 3] = mask.alpha[i];
            worker.postMessage({ type: 'brushMask', width: mask.width, height: mask.height, data }, [data.buffer]);
          }
        }
        const needsDepth = (params.dofOn !== false && (params.dof > 0 || params.dofShowMask)) ||
          (params.lensOn !== false && (params.lens > 0 || params.lensShow)) ||
          (params.mb > 0 && params.mbOn !== false && params.mbMaskMode > 0);
        const needsSubject = params.subjectMaskOn || params.subjectMaskShow;
        let detectedMask = null;
        if ((needsDepth && !depthMask) || (needsSubject && !subjectMask)) {
          const { detectSubject } = await import('./truescene-dof.js');
          detectedMask = await detectSubject(worker, main.o.maskModel, () => true, true);
        }
        const sendMask = (mask, maskKind) => {
          if (!mask) return;
          const data = new Uint8Array(mask.alpha || mask.data);
          worker.postMessage({ type: 'mask', maskKind, width: mask.width, height: mask.height, data }, [data.buffer]);
        };
        sendMask(depthMask || (detectedMask && needsDepth ? detectedMask : null), 'depth');
        sendMask(subjectMask || (detectedMask && needsSubject ? detectedMask : null), 'subject');
        if (main.o.palette?.enabled) {
          let swatches = main.o.palette.swatches || [];
          if (main.o.palette.source === 'photo') {
            const { bitmap } = await module.snapshot(256);
            try { swatches = extractPalette(bitmap, main.o.palette.seed, main.o.palette.count); }
            finally { bitmap.close(); }
          } else if (main.o.palette.source === 'custom') {
            swatches = customPalette(main.o.palette.baseColor, main.o.palette.count);
          }
          out.palette({ ...main.o.palette, swatches });
        }
        out.source(file);
        if (await out.saveascopy({ dir }) === null) throw new Error('save was canceled');
      })();
      await Promise.race([work, failed]);
    },
  };
}
