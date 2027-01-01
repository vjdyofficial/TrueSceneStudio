// Print layout and printer options (saved in localStorage)
import { exports } from './truescene-export.js';
import { pickFont } from './truescene-font.js';
const KEY = 'truescene.print';
const PAGES = {
  '4 × 6 in': [101.6, 152.4], '8 × 13.5 in': [203.2, 342.9],
  Letter: [215.9, 279.4], Legal: [215.9, 355.6], Tabloid: [279.4, 431.8], Executive: [184.15, 266.7], Statement: [139.7, 215.9],
  A1: [594, 841], A2: [420, 594], A3: [297, 420], A4: [210, 297], A5: [148, 210],
  B1: [707, 1000], B4: [250, 353], B5: [176, 250]
};

export function start({ dialog, show }) {
  const P = { page: 'A4', orientation: 'portrait', margin: 10, fit: 'contain', design: 'default',
    polaroidSize: 6, polaroidFont: 'handwriting', polaroidWeight: 400, polaroidItalic: false, copies: 1,
    deviceName: '', printerCopies: 1, color: true, duplexMode: 'simplex', dpi: 300, collate: true };
  try { Object.assign(P, JSON.parse(localStorage.getItem(KEY)) || {}); } catch (error) { console.warn('Could not load print preferences:', error); }
  P.polaroidSize = Math.min(15, Math.max(2, +P.polaroidSize || 6));
  P.polaroidFont = ({ handwriting: 'Segoe Print', serif: 'Georgia', 'sans-serif': 'Arial', monospace: 'Courier New' })[P.polaroidFont] || P.polaroidFont || 'Segoe Print';
  P.polaroidWeight = [300, 400, 600, 700].includes(+P.polaroidWeight) ? +P.polaroidWeight : 400;
  P.polaroidItalic = !!P.polaroidItalic;
  P.copies = Math.min(6, Math.max(1, Math.round(+P.copies || 1)));
  P.printerCopies = Math.min(99, Math.max(1, Math.round(+P.printerCopies || 1)));
  P.color = P.color !== false;
  P.collate = P.collate !== false;
  P.duplexMode = ['simplex', 'shortEdge', 'longEdge'].includes(P.duplexMode) ? P.duplexMode : 'simplex';
  P.dpi = [300, 600, 1200].includes(+P.dpi) ? +P.dpi : 300;
  const d = dialog('Print');
  const pick = (k, label, list) => `<label>${label}<select data-k="${k}">${list.map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select></label>`;
  d.insertAdjacentHTML('beforeend', `
    ${pick('page', 'Page size', Object.keys(PAGES).map(n => [n, n]))}
    ${pick('orientation', 'Orientation', [['portrait', 'Portrait'], ['landscape', 'Landscape']])}
    <label>Margin (mm)<input type="number" data-k="margin" min="0" max="40" step="1"></label>
    <label>Printer<select data-k="deviceName"><option value="">Loading printers…</option></select></label>
    <small id="printerStatus" role="status">Finding available printers…</small>
    <label>Copies<input type="number" data-k="printerCopies" min="1" max="99" step="1"></label>
    <label>Color printing<input type="checkbox" data-k="color"></label>
    ${pick('duplexMode', 'Sides', [['simplex', 'One-sided'], ['longEdge', 'Two-sided (long edge)'], ['shortEdge', 'Two-sided (short edge)']])}
    ${pick('dpi', 'Print quality', [[300, '300 DPI'], [600, '600 DPI'], [1200, '1200 DPI']])}
    <label>Collate copies<input type="checkbox" data-k="collate"></label>
    ${pick('design', 'Design', [['default', 'Default'], ['polaroid', 'Polaroid'], ['filmstrip', 'Filmstrip']])}
    <div id="polaroidOptions">
      ${pick('polaroidSize', 'Caption size (mm)', [[2,'2'],[3,'3'],[4,'4'],[5,'5'],[6,'6'],[7,'7'],[8,'8'],[9,'9'],[10,'10'],[12,'12'],[15,'15']])}
      <label class="row"><span>Caption font</span><input type="text" data-k="polaroidFont"><button type="button" role="font" data-font-target="polaroidFont">Select</button></label>
      ${pick('polaroidWeight', 'Caption weight', [[300,'Light'],[400,'Regular'],[600,'Semi-bold'],[700,'Bold']])}
      <label>Italic<input type="checkbox" data-k="polaroidItalic"></label>
      ${pick('copies', 'Pieces per page', [[1,'1'],[2,'2'],[3,'3'],[4,'4'],[5,'5'],[6,'6']])}
    </div>
    ${pick('fit', 'Photo', [['contain', 'Fit whole photo'], ['cover', 'Fill page (crops)']])}
    <div id="printPreview" style="margin:12px auto;background:#fff;border:1px solid #999;box-sizing:border-box;width:fit-content"></div>
    <button type="button">Print</button>`);
  const sheet = d.querySelector('#printPreview'), go = d.lastElementChild;
  const printerSelect = d.querySelector('[data-k="deviceName"]');
  const printerStatus = d.querySelector('#printerStatus');
  const ipc = window.require?.('electron')?.ipcRenderer;
  go.disabled = true;
  const size = () => P.orientation === 'landscape' ? [...PAGES[P.page]].reverse() : PAGES[P.page];
  const margin = () => Math.min(40, Math.max(0, +P.margin || 0));
  let url = '';

  // one layout for preview and print; u() turns millimetres into CSS lengths
  const layout = u => {
    const img = `<img src="${url}" style="display:block;width:100%;height:100%;min-height:0;object-fit:${P.fit}">`;
    const box = 'box-sizing:border-box;width:100%;height:100%;position:relative;-webkit-print-color-adjust:exact;print-color-adjust:exact';
    if (P.design === 'polaroid') {
      const name = (document.getElementById('mName')?.textContent || '').replace(/\.[^.]+$/, '');
      const safeName = name.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
      const family = String(P.polaroidFont).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\r\n]/g, ' ');
      const font = `&quot;${family.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')}&quot;,sans-serif`;
      return `<div style="${box};display:flex;flex-direction:column;background:#fff;border:${u(.3)} solid #ccc;padding:${u(6)} ${u(6)} 0">${img}
        <div style="flex:none;height:${u(24)};line-height:${u(24)};text-align:center;white-space:nowrap;overflow:hidden;color:#333;font-family:${font};font-size:${u(P.polaroidSize)};font-weight:${P.polaroidWeight};font-style:${P.polaroidItalic ? 'italic' : 'normal'}">${safeName}</div></div>`;
    }
    if (P.design === 'filmstrip') {
      const holes = side => `<div style="position:absolute;left:0;right:0;${side}:${u(3)};height:${u(5)};background:repeating-linear-gradient(90deg,transparent 0 ${u(3)},#fff ${u(3)} ${u(7)},transparent ${u(7)} ${u(10)})"></div>`;
      return `<div style="${box};background:#111;padding:${u(11)} ${u(4)}">${holes('top')}${img}${holes('bottom')}</div>`;
    }
    return img;
  };
  const polaroidGrid = u => {
    const count = P.copies, [w, h] = size();
    const columns = Math.min(count, Math.ceil(Math.sqrt(count * w / h)));
    const rows = Math.ceil(count / columns);
    const pieces = Array.from({ length: count }, () =>
      `<div style="min-width:0;min-height:0">${layout(u)}</div>`).join('');
    return `<div style="display:grid;width:100%;height:100%;grid-template-columns:repeat(${columns},minmax(0,1fr));grid-template-rows:repeat(${rows},minmax(0,1fr));gap:${u(4)}">${pieces}</div>`;
  };

  const preview = () => { // page drawn to scale
    const [w, h] = size(), k = 240 / Math.max(w, h), m = margin() * k;
    sheet.style.width = `${w * k}px`; sheet.style.height = `${h * k}px`; sheet.style.padding = `${m}px`;
    sheet.innerHTML = url ? (P.design === 'polaroid' ? polaroidGrid(mm => `${mm * k}px`) : layout(mm => `${mm * k}px`)) : '';
    d.querySelector('#polaroidOptions').hidden = P.design !== 'polaroid';
  };
  d.querySelectorAll('[data-k]').forEach(el => {
    if (el.type === 'checkbox') el.checked = !!P[el.dataset.k];
    else el.value = P[el.dataset.k];
    el.oninput = () => {
      P[el.dataset.k] = el.type === 'checkbox' ? el.checked
        : el.type === 'number' || ['copies', 'printerCopies', 'dpi', 'polaroidSize', 'polaroidWeight'].includes(el.dataset.k) ? +el.value : el.value;
      try { localStorage.setItem(KEY, JSON.stringify(P)); } catch {}
      preview();
    };
  });
  async function loadPrinters() {
    if (!ipc) throw new Error('Printer access is unavailable in this window.');
    const printers = await ipc.invoke('truescene:printers');
    printerSelect.replaceChildren();
    for (const printer of printers) {
      const option = document.createElement('option');
      option.value = printer.name;
      option.textContent = printer.displayName || printer.name;
      printerSelect.append(option);
    }
    if (!printers.length) {
      printerSelect.add(new Option('No printers found', ''));
      printerSelect.disabled = true;
      printerStatus.textContent = 'No printers are installed or available.';
      go.disabled = true;
      return;
    }
    printerSelect.disabled = false;
    const preferred = printers.some(printer => printer.name === P.deviceName)
      ? P.deviceName : (printers.find(printer => printer.isDefault) || printers[0]).name;
    printerSelect.value = preferred;
    P.deviceName = preferred;
    try { localStorage.setItem(KEY, JSON.stringify(P)); } catch {}
    printerStatus.textContent = `${printers.length} printer${printers.length === 1 ? '' : 's'} available.`;
    go.disabled = false;
  }
  d.querySelector('[role="font"]').onclick = async event => {
    try {
      const font = await pickFont();
      if (!font) return;
      P.polaroidFont = font[0];
      P.polaroidWeight = [300, 400, 600, 700].includes(Number(font[3])) ? Number(font[3]) : 400;
      P.polaroidItalic = !!Number(font[2]);
      d.querySelector('[data-k="polaroidFont"]').value = P.polaroidFont;
      d.querySelector('[data-k="polaroidWeight"]').value = P.polaroidWeight;
      d.querySelector('[data-k="polaroidItalic"]').checked = P.polaroidItalic;
      try { localStorage.setItem(KEY, JSON.stringify(P)); } catch {}
      preview();
    } catch (error) {
      console.error('Font picker failed:', error);
      notify('app', 'error', `Font picker failed: ${error.message}`);
    }
  };

  const printPage = async () => {
    if (!url) return;
    const [w, h] = size(), page = document.createElement('div'), style = document.createElement('style');
    page.id = 'printPage';
    const printed = P.design === 'polaroid' ? polaroidGrid(mm => `${mm}mm`) : layout(mm => `${mm}mm`);
    page.innerHTML = `<section class="print-copy">${printed}</section>`;
    style.textContent = `#printPage{display:none}
      @page{size:${w}mm ${h}mm;margin:0}
      @media print{
        html,body{display:block!important;margin:0!important;padding:0!important;width:auto!important;height:auto!important;overflow:visible!important;background:#fff!important}
        body>*:not(#printPage){display:none!important}
        #printPage{display:block!important;width:${w}mm;height:auto;overflow:visible}
        #printPage .print-copy{display:block!important;box-sizing:border-box;width:${w}mm;height:${h - 0.5}mm;padding:${margin()}mm;overflow:hidden;break-after:page;page-break-after:always}
        #printPage .print-copy:last-child{break-after:auto;page-break-after:auto}
        #printPage,#printPage *{visibility:visible!important}
        #printPage img{display:block}
      }`;
    document.head.append(style); document.body.append(page);
    await Promise.all([...page.querySelectorAll('img')].map(img => img.decode()));
    try {
      if (!ipc) throw new Error('Direct printer access is unavailable in this window.');
      const [width, height] = size();
      await ipc.invoke('truescene:print', {
        deviceName: P.deviceName,
        widthMm: width,
        heightMm: height,
        landscape: P.orientation === 'landscape',
        copies: P.printerCopies,
        color: P.color,
        duplexMode: P.duplexMode,
        dpi: P.dpi,
        collate: P.collate,
      });
      notify('print', 'done', `Print job sent to ${printerSelect.selectedOptions[0]?.textContent || P.deviceName}`);
    } finally {
      page.remove();
      style.remove();
    }
  };
  go.onclick = async () => { go.disabled = true; notify('print', 'busy', 'Preparing print…');
    try { await printPage(); } catch (err) { notify('print', 'error', `Print failed: ${err.message}`); } finally { go.disabled = false; } };

  window.app.printPDF = async () => {
    show(d); preview();
    try {
      await loadPrinters();
      const blob = await exports.render(); URL.revokeObjectURL(url); url = URL.createObjectURL(blob); preview();
    } catch (err) {
      go.disabled = true;
      printerStatus.textContent = err.message;
      notify('print', 'error', `Cannot prepare print: ${err.message}`);
    }
  };
}
