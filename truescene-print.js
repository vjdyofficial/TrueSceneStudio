// Print to PDF: page size, orientation, margin and photo fit (saved in localStorage)
import { exports } from './truescene-export.js';
const KEY = 'truescene.print';
const PAGES = {
  '4 × 6 in': [101.6, 152.4], '8 × 13.5 in': [203.2, 342.9],
  Letter: [215.9, 279.4], Legal: [215.9, 355.6], Tabloid: [279.4, 431.8], Executive: [184.15, 266.7], Statement: [139.7, 215.9],
  A1: [594, 841], A2: [420, 594], A3: [297, 420], A4: [210, 297], A5: [148, 210],
  B1: [707, 1000], B4: [250, 353], B5: [176, 250]
};

export function start({ dialog, show }) {
  const P = { page: 'A4', orientation: 'portrait', margin: 10, fit: 'contain' };
  try { Object.assign(P, JSON.parse(localStorage.getItem(KEY))); } catch {}
  const d = dialog('Print');
  const pick = (k, label, list) => `<label>${label}<select data-k="${k}">${list.map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select></label>`;
  d.insertAdjacentHTML('beforeend', `
    ${pick('page', 'Page size', Object.keys(PAGES).map(n => [n, n]))}
    ${pick('orientation', 'Orientation', [['portrait', 'Portrait'], ['landscape', 'Landscape']])}
    <label>Margin (mm)<input type="number" data-k="margin" min="0" max="40" step="1"></label>
    ${pick('fit', 'Photo', [['contain', 'Fit whole photo'], ['cover', 'Fill page (crops)']])}
    <div style="margin:12px auto;background:#fff;border:1px solid #999;box-sizing:border-box;width:fit-content"></div>
    <button type="button">Print in system dialog</button>`);
  const sheet = d.querySelector('div:not([class])'), go = d.lastElementChild;
  const size = () => P.orientation === 'landscape' ? [...PAGES[P.page]].reverse() : PAGES[P.page];
  const margin = () => Math.min(40, Math.max(0, +P.margin || 0));
  let url = '';

  const preview = () => { // page drawn to scale
    const [w, h] = size(), k = 240 / Math.max(w, h), m = margin() * k;
    sheet.style.width = `${w * k}px`; sheet.style.height = `${h * k}px`; sheet.style.padding = `${m}px`;
    sheet.innerHTML = url ? `<img src="${url}" style="display:block;width:100%;height:100%;object-fit:${P.fit}">` : '';
  };
  d.querySelectorAll('[data-k]').forEach(el => {
    el.value = P[el.dataset.k];
    el.oninput = () => {
      P[el.dataset.k] = el.value;
      try { localStorage.setItem(KEY, JSON.stringify(P)); } catch {}
      preview();
    };
  });

  const printPage = async () => {
    if (!url) return;
    const [w, h] = size(), page = document.createElement('div'), style = document.createElement('style');
    page.id = 'printPage';
    page.innerHTML = `<img src="${url}">`;
    style.textContent = `#printPage{display:none}
      @page{size:${w}mm ${h}mm;margin:0}
      @media print{
        html,body{display:block!important;margin:0!important;padding:0!important;width:auto!important;height:auto!important;overflow:visible!important;background:#fff!important}
        body>*:not(#printPage){display:none!important}
        #printPage{display:block!important;box-sizing:border-box;width:${w}mm;height:${h - 0.5}mm;padding:${margin()}mm;overflow:hidden}
        #printPage,#printPage *{visibility:visible!important}
        #printPage img{display:block;width:100%;height:100%;object-fit:${P.fit}}
      }`;
    document.head.append(style); document.body.append(page);
    await page.firstChild.decode();
    const done = () => { page.remove(); style.remove(); };
    const ipc = window.require?.('electron').ipcRenderer;
    let saved;
    try { saved = await ipc.invoke('truescene:print-pdf', { name: 'truescene.pdf' }); done(); }
    catch { window.addEventListener('afterprint', done, { once: true }); window.print(); } // no handler yet: system print dialog
    if (saved === null) notify('print', 'canceled', 'Print canceled');
    else notify('print', 'done', saved ? 'PDF saved' : 'Print dialog closed');
  };
  go.onclick = async () => { go.disabled = true; notify('print', 'busy', 'Preparing print…');
    try { await printPage(); } catch (err) { notify('print', 'error', `Print failed: ${err.message}`); } finally { go.disabled = false; } };

  window.app.printPDF = async () => {
    show(d); preview();
    try { const blob = await exports.render(); URL.revokeObjectURL(url); url = URL.createObjectURL(blob); preview(); }
    catch (err) { console.warn('Open a photo first:', err.message); }
  };
}
