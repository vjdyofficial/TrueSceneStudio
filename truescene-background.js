// Queue export in its own worker, so the photo on screen is never touched
import { parseCube } from './truescene-export.js';
const clone = o => JSON.parse(JSON.stringify(o));
const perPhoto = /^(points|depthPoints|lensDepthPoints|crop|redEyes|gradMaskOn|gradInvert|gradShowMask|gradShape|grad(X1|Y1|X2|Y2|Exp|Con|Sat|Temp))$|^lens(X|Y|Pts|Points)/;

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
        worker.postMessage({ type: 'params', params: { ...params, dofShowMask: false, lensShow: false, maskShow: false, gradShowMask: false } });
        if (choice === 'saved') {
          const mask = await lib.loadBrushMask(file.name);
          if (mask) {
            const data = new Uint8ClampedArray(mask.width * mask.height * 4);
            for (let i = 0; i < mask.alpha.length; i++) data[i * 4 + 3] = mask.alpha[i];
            worker.postMessage({ type: 'brushMask', width: mask.width, height: mask.height, data }, [data.buffer]);
          }
        }
        // depth of field needs a subject mask made for this very photo
        if (params.dof > 0 && params.dofOn !== false) {
          const { detectSubject } = await import('./truescene-dof.js');
          await detectSubject(worker);
        }
        out.source(file);
        if (await out.saveascopy({ dir }) === null) throw new Error('save was canceled');
      })();
      await Promise.race([work, failed]);
    },
  };
}
