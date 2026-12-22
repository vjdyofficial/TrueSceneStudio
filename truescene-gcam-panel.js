// GCAM LMC config editor and independent shader parameter bridge.
import { decodePatch, parseGcamConfig, COLOR_PREFS, KEYS, INFO, fpImm8, wordOf, labelOf } from './truescene-gcam.js';

const STORE = 'truescene.gcam.config';
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const escapeRegex = value => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const escapeXml = value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escapeXmlAttribute = value => escapeXml(value).replace(/"/g, '&quot;').replace(/'/g, '&apos;');

const DEFAULT_PREFS = {
  ...Object.fromEntries(Object.entries(COLOR_PREFS).map(([key, [, integer]]) => [key, integer ? 0 : /hue|Offset/i.test(key) ? 0 : 1])),
  ...Object.fromEntries(Object.keys(INFO).map(key => [key, 0])),
  pref_enable_patcher_key: 1,
  pref_qjpg_key: 100,
};
const defaultPatchValue = key => /saturation|gain|sharp|noise|lumaa|lumab|chromaa|chromab|cg\d+|_red(?:_|$)|_green(?:_|$)/i.test(key) ? 1 : 0;
const defaultValues = () => Object.fromEntries(Object.keys(KEYS).map(key => [key, defaultPatchValue(key)]));
const SHADER_DETAIL_KEYS = ['lib_sharpnessa_key', 'lib_sharpnessb_key', 'lib_sharpeningedge_key'];
const SHADER_DENOISE_KEYS = ['lib_lumanoise_key', 'lib_lumaa_key', 'lib_lumab_key', 'lib_chromaa_key', 'lib_chromab_key'];
const SHADER_CG_KEYS = Array.from({ length: 10 }, (_, index) => `lib_cg${index + 1}_key`);
const SHADER_LIB_KEYS = new Set([
  'lib_saturation_key', 'lib_red_key', 'lib_green_key',
  ...SHADER_DETAIL_KEYS, ...SHADER_DENOISE_KEYS, ...SHADER_CG_KEYS,
]);
const SHADER_PREF_KEYS = new Set([
  'pref_satCCT_key', 'pref_satCCT_R_key', 'pref_satCCT_G_key', 'pref_satCCT_B_key',
  'pref_R_hue_key', 'pref_G_hue_key', 'pref_B_hue_key', 'pref_global_hue_key',
]);
const SHADER_PREF_RANGES = {
  pref_satCCT_key: [0, 4, 1],
  pref_satCCT_R_key: [0, 4, 1],
  pref_satCCT_G_key: [0, 4, 1],
  pref_satCCT_B_key: [0, 4, 1],
  pref_R_hue_key: [-360, 360, 0],
  pref_G_hue_key: [-360, 360, 0],
  pref_B_hue_key: [-360, 360, 0],
  pref_global_hue_key: [-360, 360, 0],
};
export const blank = () => ({
  on: false, cam: null, destSuffix: '', strength: 1, v: defaultValues(), edited: [],
  rawValues: {}, rawEdited: [], prefValues: { ...DEFAULT_PREFS }, prefEdited: [],
});

// ---- writing a value back as a libpatcher patch ----
const dv = new DataView(new ArrayBuffer(8));
const hexOf = w => [w & 255, (w >>> 8) & 255, (w >>> 16) & 255, (w >>> 24) & 255].map(b => b.toString(16).padStart(2, '0')).join('').toUpperCase();
const IMM8 = Array.from({ length: 256 }, (_, i) => fpImm8(i));
const nearestImm8 = value => { let best = 0, err = Infinity; IMM8.forEach((x, i) => { const e = Math.abs(x - value); if (e < err) { err = e; best = i; } }); return best; };
// Safe starter patches for settings whose encoding is known.
const TEMPLATE = { lib_saturation_key: 'A8FEE7D2', lib_sharpnessa_key: '60F6036F', lib_lumanoise_key: '00F7034F', lib_chromaa_key: '00F6036F', lib_chromab_key: 'A8FDE7D2', lib_red_key: '0000803F', lib_green_key: '0000803F' };

export function encodePatch(raw, value) {
  const w = wordOf(raw), d = decodePatch(raw);
  if (w === null || !Number.isFinite(value)) return raw;
  const put = (mask, bits) => hexOf(((w & ~mask) | bits) >>> 0);
  switch (d.kind) {
    case 'movz-double': dv.setFloat64(0, value); return put(0xFFFF << 5, dv.getUint16(0) << 5);
    case 'movz-float': case 'movk-float': dv.setFloat32(0, value); return put(0xFFFF << 5, dv.getUint16(0) << 5);
    case 'movz-int': return put(0xFFFF << 5, clamp(Math.round(value), 0, 65535) << 5);
    case 'fmov': return put(0xFF << 13, nearestImm8(value) << 13);
    case 'fmov-vec': { const i = nearestImm8(value); return put((7 << 16) | (31 << 5), ((i >> 5) << 16) | ((i & 31) << 5)); }
    case 'float': dv.setFloat32(0, value); return hexOf(dv.getUint32(0));
    default: return raw;
  }
}
export const quantize = (key, raw, value) => { const r = raw && raw !== '0' ? raw : TEMPLATE[key]; return r ? decodePatch(encodePatch(r, value)).value : value; };

export function patchXml(text, suffix, v, edited, prefValues = {}, prefEdited = [], templates = {}, rawValues = {}, rawEdited = []) {
  let count = 0;
  const skipped = [];
  for (const key of new Set(edited)) {
    const re = new RegExp(`(<string\\s+name="${escapeRegex(key + suffix)}"[^>]*>)([^<]*)(</string>)`);
    const m = text.match(re); if (!m) { skipped.push(key); continue; }
    const raw = m[2].trim() && m[2].trim() !== '0' ? m[2].trim() : templates[key] || TEMPLATE[key];
    if (!raw || !Number.isFinite(v[key])) { skipped.push(key); continue; }
    const encoded = encodePatch(raw, v[key]);
    text = text.replace(re, (_match, open, _old, close) => `${open}${encoded}${close}`); count++;
  }
  for (const key of new Set(rawEdited)) {
    const raw = String(rawValues[key] ?? '').trim();
    const re = new RegExp(`(<string\\s+name="${escapeRegex(key + suffix)}"[^>]*>)([^<]*)(</string>)`);
    if (!/^(?:0|[0-9a-f]{8})$/i.test(raw) || !re.test(text)) { skipped.push(key); continue; }
    text = text.replace(re, (_match, open, _old, close) => `${open}${raw.toUpperCase()}${close}`); count++;
  }
  for (const key of new Set(prefEdited)) {
    const value = prefValues[key];
    if (value === undefined || value === null || String(value).trim() === '') { skipped.push(key); continue; }
    const name = escapeRegex(key + suffix);
    const attr = new RegExp(`(<(?:string|int|long|float|boolean)\\s+name="${name}"[^>]*\\bvalue=")[^"]*(")`, 'i');
    const body = new RegExp(`(<(string|int|long|float|boolean)\\s+name="${name}"[^>]*>)[^<]*(</\\2\\s*>)`, 'i');
    if (attr.test(text)) text = text.replace(attr, (_match, open, close) => `${open}${escapeXmlAttribute(value)}${close}`);
    else if (body.test(text)) text = text.replace(body, (_match, open, element, close) => `${open}${escapeXml(value)}${close}`);
    else { skipped.push(key); continue; }
    count++;
  }
  return { text, count, skipped };
}

export const valuesOf = cam => Object.fromEntries(Object.entries(cam.patches).filter(([, p]) => Number.isFinite(p.value)).map(([k, p]) => [k, p.value]));

// ---- the panel ----
// Display ranges for shader-supported LibPatcher values.
const SLIDERS = {
  lib_saturation_key: [0, 4, 1],
  lib_red_key: [0, 4, 1],
  lib_green_key: [0, 4, 1],
  ...Object.fromEntries([...SHADER_DETAIL_KEYS, ...SHADER_DENOISE_KEYS, ...SHADER_CG_KEYS].map(key => [key, [0, 4, 1]])),
};
const ENCODABLE_KINDS = new Set(['float', 'movz-double', 'movz-float', 'movk-float', 'movz-int', 'fmov', 'fmov-vec']);
export function start({ state, send, loaders, box, worker, container = null }) {
  let config = null;                                  // { name, text, parsed }
  try { const s = JSON.parse(localStorage.getItem(STORE)); if (s?.text) config = { ...s, parsed: parseGcamConfig(s.text, s.name) }; } catch { /* no saved config */ }

  const panel = document.createElement('div');
  panel.className = 'gcam-panel';
  panel.innerHTML = `<div class="gcam-panel-toggle"><span>Enable independent LMC preview shader</span><label class="byp"><input type="checkbox" class="switch"> On</label></div><div class="gcam-in"></div>`;
  if (container) container.append(panel);
  else (document.querySelector('.ts-preset-panel') || box.Color.parentNode).after(panel);
  const body = panel.querySelector('.gcam-in'), onBox = panel.querySelector('.byp input');

  const syncers = [];
  const normalize = s => {
    const g = blank();
    return s ? {
      ...g,
      ...JSON.parse(JSON.stringify(s)),
      v: { ...defaultValues(), ...s.v },
      edited: [...(s.edited || [])],
      rawValues: { ...(s.rawValues || {}) },
      rawEdited: [...(s.rawEdited || [])],
      prefValues: { ...DEFAULT_PREFS, ...(s.prefValues || {}) },
      prefEdited: [...(s.prefEdited || [])],
    } : g;
  };
  const cur = () => normalize(state.gcam);
  const camOf = g => config?.parsed.cameras.find(c => c.suffix === g.cam) ?? null;
  const destinationCam = g => config?.parsed.cameras.find(c => c.suffix === (g.cam ?? g.destSuffix)) ?? null;
  const customSeed = (destSuffix = '') => {
    const v = defaultValues(), rawValues = {};
    for (const camera of config?.parsed.cameras ?? []) for (const [key, patch] of Object.entries(camera.patches)) {
      if (Number.isFinite(patch.value)) v[key] ??= defaultPatchValue(key);
      else if (!KEYS[key]) rawValues[key] = '0';
    }
    return { cam: null, destSuffix, v, edited: [], rawValues, rawEdited: [], prefValues: { ...DEFAULT_PREFS }, prefEdited: [] };
  };
  const safePatch = raw => raw && raw !== '0' && ENCODABLE_KINDS.has(decodePatch(raw).kind) ? raw : null;
  const patchTemplate = (key, g = cur(), suffix = g.cam ?? g.destSuffix) => {
    const current = safePatch(config?.parsed.cameras.find(c => c.suffix === suffix)?.patches[key]?.raw);
    if (current) return current;
    for (const camera of config?.parsed.cameras ?? []) {
      const candidate = safePatch(camera.patches[key]?.raw);
      if (candidate) return candidate;
    }
    return safePatch(TEMPLATE[key]);
  };
  const shaderEffects = g => {
    const cam = camOf(g), v = g.v || {}, pref = g.prefValues || {}, info = cam?.info || {};
    const value = (key, fallback) => {
      const raw = pref[key] ?? info[key];
      const candidate = Object.hasOwn(pref, key) ? Number(raw) : Number.isFinite(v[key]) ? v[key] : Number(raw);
      return Number.isFinite(candidate) ? candidate : fallback;
    };
    return {
      enabled: !!g.on,
      strength: clamp(Number(g.strength) || 0, 0, 1),
      params: {
        saturation: value('lib_saturation_key', 1),
        redGain: value('lib_red_key', 1),
        greenGain: value('lib_green_key', 1),
        sharpnessA: value('lib_sharpnessa_key', 1),
        sharpnessB: value('lib_sharpnessb_key', 1),
        sharpnessEdge: value('lib_sharpeningedge_key', 1),
        lumaNoise: value('lib_lumanoise_key', 1),
        lumaA: value('lib_lumaa_key', 1),
        lumaB: value('lib_lumab_key', 1),
        chromaA: value('lib_chromaa_key', 1),
        chromaB: value('lib_chromab_key', 1),
        ...Object.fromEntries(SHADER_CG_KEYS.map((key, index) => [`cg${index + 1}`, value(key, 1)])),
        cctSat: value('pref_satCCT_key', 1),
        cctRed: value('pref_satCCT_R_key', 1),
        cctGreen: value('pref_satCCT_G_key', 1),
        cctBlue: value('pref_satCCT_B_key', 1),
        hue: value('pref_global_hue_key', 0),
        hueRed: value('pref_R_hue_key', 0),
        hueGreen: value('pref_G_hue_key', 0),
        hueBlue: value('pref_B_hue_key', 0),
      },
    };
  };
  const emitShader = g => worker?.postMessage({ type: 'lmcEffects', effects: shaderEffects(g) });
  const commit = (mutate, { edit = [], rawEdit = [], prefEdit = [], keepOff = false } = {}) => {
    const g = cur(); mutate(g);
    if (!keepOff) g.on = true;                         // touching a parameter switches the panel on
    for (const key of edit) if (!g.edited.includes(key)) g.edited.push(key);
    for (const key of rawEdit) if (!g.rawEdited.includes(key)) g.rawEdited.push(key);
    for (const key of prefEdit) if (!g.prefEdited.includes(key)) g.prefEdited.push(key);
    send({ gcam: g }); syncAll(g);
  };
  const syncAll = (g = cur()) => { onBox.checked = g.on; syncers.forEach(f => f(g)); emitShader(g); };
  onBox.onchange = () => commit(g => { g.on = onBox.checked; }, { keepOff: true });

  const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html !== undefined) e.innerHTML = html; return e; };
  const fmt = (v, digits = 4) => String(+(+v).toFixed(digits));

  // a slider with a native-value number box (double-click resets)
  function addSlider(parent, { label, min, max, def, get, set, digits = 4 }) {
    const row = el('label', 'row gcam-row', `<span></span><input type="range" min="${min}" max="${max}" step="${(max - min) / 400}"><input class="num" type="number" step="any">`);
    row.firstChild.textContent = label;
    const [range, num] = row.querySelectorAll('input');
    range.oninput = () => set(+range.value);
    range.ondblclick = () => set(def);
    num.onchange = () => set(+num.value);
    num.onkeydown = e => { if (e.key === 'Enter' || e.key === 'Escape') num.blur(); };
    parent.append(row);
    syncers.push(g => { const v = get(g) ?? def; range.value = clamp(v, min, max); if (document.activeElement !== num) num.value = fmt(v, digits); });
    return row;
  }

  // ---- header: camera profile, import / export, reset ----
  const profile = el('select');
  const profileRow = el('label', 'row gcam-profile', '<span>Camera slot</span>');
  profileRow.append(profile);
  body.append(profileRow);
  const destination = el('select');
  const destinationRow = el('label', 'row gcam-profile gcam-destination', '<span>Export target</span>');
  destinationRow.append(destination);
  body.append(destinationRow);
  body.append(el('div', 'gcam-buttons', '<button type="button" id="gpImport">Import XML / .lmc</button><button type="button" id="gpExport">Save .lmc</button><button type="button" id="gpReset">Reset</button>'));
  const fillProfile = () => {
    profile.replaceChildren(new Option('Custom', ''), ...(config?.parsed.cameras ?? []).map(c => new Option(c.label, `cam:${c.suffix}`)));
    destination.replaceChildren(...(config?.parsed.cameras ?? []).map(c => new Option(c.label, c.suffix)));
  };
  syncers.push(g => {
    profile.value = g.cam === null ? '' : `cam:${g.cam}`;
    destinationRow.hidden = !config || g.cam !== null;
    if (destination.options.length) destination.value = [...destination.options].some(option => option.value === g.destSuffix) ? g.destSuffix : destination.options[0].value;
  });
  destination.onchange = () => commit(g => { g.destSuffix = destination.value; }, { keepOff: true });
  profile.onchange = () => {
    if (!profile.value) {
      const current = cur();
      const seed = customSeed(current.destSuffix || config?.parsed.cameras[0]?.suffix || '');
      commit(g => { Object.assign(g, seed); }, { keepOff: true });
      return;
    }
    const suffix = profile.value.slice(4), cam = config.parsed.cameras.find(c => c.suffix === suffix);
    const prefValues = Object.fromEntries(Object.entries(cam.info).map(([key, value]) => [key, Number.isFinite(Number(value)) ? Number(value) : value]));
    const rawValues = Object.fromEntries(Object.entries(cam.patches).filter(([, patch]) => !Number.isFinite(patch.value)).map(([key, patch]) => [key, patch.raw]));
    commit(g => {
      g.cam = suffix;
      g.destSuffix = suffix;
      g.edited = [];
      g.prefValues = prefValues;
      g.prefEdited = [];
      g.rawValues = rawValues;
      g.rawEdited = [];
      g.v = valuesOf(cam);
    });
  };

  const download = (text, name) => {
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'application/xml' })); a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  panel.querySelector('#gpImport').onclick = () => {
    const input = document.createElement('input'); input.type = 'file'; input.accept = '.xml,.lmc,application/xml,text/xml';
    input.onchange = async () => {
      const file = input.files[0]; if (!file) return;
      try {
        const text = await file.text();
        config = { name: file.name.replace(/\.(?:xml|lmc)$/i, ''), text, parsed: parseGcamConfig(text, file.name) };
        try {
          localStorage.setItem(STORE, JSON.stringify({ name: config.name, text }));
        } catch (error) {
          window.notify?.('app', 'error', `Config is loaded for this session but could not be saved for next time: ${error.message}`);
        }
        fillProfile(); profile.value = `cam:${config.parsed.cameras[0].suffix}`; profile.onchange();
      } catch (error) { window.notify?.('app', 'error', `Cannot read config: ${error.message}`); }
    };
    input.click();
  };
  panel.querySelector('#gpExport').onclick = () => {
    const g = cur();
    if (!config || !g) { window.notify?.('app', 'error', 'Import an LMC config before exporting .lmc'); return; }
    const suffix = g.cam ?? (g.destSuffix || config.parsed.cameras[0]?.suffix);
    if (!config.parsed.cameras.some(c => c.suffix === suffix)) { window.notify?.('app', 'error', 'Choose a destination camera slot in the imported config'); return; }
    const edited = g.edited.filter(key => SHADER_LIB_KEYS.has(key));
    const rawEdited = g.rawEdited.filter(key => SHADER_LIB_KEYS.has(key));
    const prefEdited = g.prefEdited.filter(key => SHADER_PREF_KEYS.has(key));
    const templates = Object.fromEntries(edited.map(key => [key, patchTemplate(key, g, suffix)]).filter(([, raw]) => raw));
    const { text, count, skipped } = patchXml(config.text, suffix, g.v, edited, g.prefValues, prefEdited, templates, g.rawValues, rawEdited);
    download(text, `${config.name}_TrueScene.lmc`);
    const target = config.parsed.cameras.find(c => c.suffix === suffix);
    const warning = skipped.length ? ` ${skipped.length} value${skipped.length === 1 ? '' : 's'} could not be encoded or found in the target slot: ${skipped.join(', ')}.` : '';
    window.notify?.('app', skipped.length ? 'error' : 'done', `Saved ${config.name}: ${count} edited value${count === 1 ? '' : 's'} written to ${target?.label} in .lmc format.${warning}`);
  };
  panel.querySelector('#gpReset').onclick = () => { send({ gcam: null }); syncAll(); };

  addSlider(body, { label: 'Shader strength', min: 0, max: 1, def: 1, digits: 2, get: g => g.strength, set: v => commit(g => { g.strength = v; }) });

  // ---- reference-based color groups, followed by the remaining LMC sections ----
  const secBox = el('div', 'gcam-secs'); body.append(secBox);
  const effectGroups = [
    { title: 'Saturation', icon: 'color.svg', libKeys: ['lib_saturation_key'], prefKeys: [] },
    { title: 'Channel / Color Balance', icon: 'tuning.svg', libKeys: ['lib_red_key', 'lib_green_key'], prefKeys: [] },
    { title: 'Sharpness', icon: 'detail.svg', libKeys: SHADER_DETAIL_KEYS, prefKeys: [] },
    { title: 'Denoise', icon: 'blur_on.svg', libKeys: SHADER_DENOISE_KEYS, prefKeys: [] },
    { title: 'Color Grading', icon: 'color_grading.svg', libKeys: SHADER_CG_KEYS, prefKeys: [] },
    { title: 'CCT & Hue', icon: 'colorize.svg', libKeys: [], prefKeys: [...SHADER_PREF_KEYS] },
  ];
  const open = new Set(effectGroups.map(group => group.title));
  let secSig = '', rows = [], prefRows = [];

  const sliderSpec = (key, value, integer = false) => {
    if (SLIDERS[key]) {
      const [min, max, def] = SLIDERS[key];
      return [min, max, Math.max(0.001, (max - min) / 400), def];
    }
    if (integer) return [0, Math.max(100, Math.ceil(Math.max(0, value) / 10) * 10), 1, 0];
    const radius = Math.max(1, Math.abs(value) * 0.5);
    return [Math.floor(Math.min(0, value - radius) * 10) / 10, Math.ceil(Math.max(1, value + radius) * 10) / 10, Math.max(0.001, radius / 200), defaultPatchValue(key)];
  };

  function buildRow(key, rawMode) {
    const row = el('div', 'gcam-key');
    const property = el('label', 'row gcam-property');
    const label = el('span'); label.textContent = labelOf(key);
    let val, range = null, rawInput = null;
    if (rawMode) {
      rawInput = el('input', 'num gcam-raw-input'); rawInput.type = 'text'; rawInput.spellcheck = false;
      property.append(label, rawInput);
    } else {
      val = el('input', 'num val'); val.type = 'number'; val.step = 'any';
      range = el('input'); range.type = 'range';
      property.append(label, range, val);
    }
    row.append(property);
    const rawLine = el('small', 'gcam-raw');
    row.append(rawLine);
    const entry = { key, row, val, sl: null, range, rawInput, rawLine };
    if (rawInput) {
      rawInput.onchange = () => {
        const value = rawInput.value.trim();
        if (!/^(?:0|[0-9a-f]{8})$/i.test(value)) { window.notify?.('app', 'error', 'Raw LibPatcher values must be 8 hex digits or 0'); syncAll(); return; }
        commit(g => { g.rawValues[key] = value.toUpperCase(); }, { rawEdit: [key] });
      };
    } else {
      val.onchange = () => {
        if (val.value === '' || !Number.isFinite(Number(val.value))) { syncAll(); return; }
        commit(g => { g.v[key] = Number(val.value); }, { edit: [key] });
      };
      range.oninput = () => commit(g => { g.v[key] = +range.value; }, { edit: [key] });
      range.ondblclick = () => commit(g => { g.v[key] = entry.sl?.[3] ?? defaultPatchValue(key); }, { edit: [key] });
      val.onkeydown = e => { if (e.key === 'Enter' || e.key === 'Escape') val.blur(); };
    }
    return entry;
  }

  function buildPrefRow(key) {
    const [labelText] = COLOR_PREFS[key];
    const [min, max, def] = SHADER_PREF_RANGES[key];
    const row = el('label', 'row gcam-property gcam-pref-row');
    const label = el('span'); label.textContent = labelText;
    const range = el('input'); range.type = 'range'; range.min = min; range.max = max; range.step = (max - min) / 400;
    const input = el('input', 'num'); input.type = 'number'; input.step = 'any';
    row.append(label, range, input);
    const set = value => {
      if (!Number.isFinite(Number(value))) { syncAll(); return; }
      const normalized = clamp(Number(value), min, max);
      commit(g => { g.prefValues[key] = normalized; }, { prefEdit: [key] });
    };
    range.oninput = () => set(range.value);
    input.onchange = () => input.value === '' ? syncAll() : set(input.value);
    input.onkeydown = e => { if (e.key === 'Enter' || e.key === 'Escape') input.blur(); };
    return { key, row, range, input, min, max, def };
  }

  syncers.push(g => {
    const sourceCam = destinationCam(g);
    const sig = `${g.cam}|${g.destSuffix}|${[...SHADER_LIB_KEYS].map(key => sourceCam?.patches[key]?.kind).join(',')}`;
    if (sig !== secSig) {
      secSig = sig; rows = []; prefRows = [];
      secBox.replaceChildren(...effectGroups.map(group => {
        const { title, icon: iconName } = group;
        const d = el('details', 'gcam-sub'); d.open = open.has(title);
        const summary = document.createElement('summary');
        const icon = document.createElement('img'); icon.src = `icons/monosource/${iconName}`; icon.className = 'tint details_icon'; icon.alt = '';
        const heading = document.createElement('span'); heading.textContent = title;
        const count = document.createElement('small'); count.className = 'gcam-section-count'; count.textContent = String(group.libKeys.length + group.prefKeys.length);
        summary.append(icon, heading, count); d.append(summary);
        d.ontoggle = () => { if (d.open) open.add(title); else open.delete(title); };
        for (const key of group.libKeys) {
          const patch = sourceCam?.patches[key];
          const rawMode = g.cam !== null && !!patch && !Number.isFinite(patch.value) && patch.kind !== 'off';
          const r = buildRow(key, rawMode);
          rows.push(r); d.append(r.row);
        }
        for (const key of group.prefKeys) {
          const r = buildPrefRow(key);
          prefRows.push(r); d.append(r.row);
        }
        return d;
      }));
    }
    for (const r of rows) {
      const v = g.v[r.key], patch = sourceCam?.patches[r.key];
      const template = patch?.kind === 'off' ? patchTemplate(r.key, g) : null;
      const templateValue = template ? decodePatch(template).value : null;
      const shownValue = Number.isFinite(v) ? v : Number.isFinite(templateValue) ? templateValue : defaultPatchValue(r.key);
      const editable = g.cam === null || !!patch || g.edited.includes(r.key);
      if (r.rawInput) {
        const raw = g.rawValues[r.key] ?? patch?.raw ?? '0';
        if (document.activeElement !== r.rawInput) r.rawInput.value = raw;
        r.rawInput.disabled = !editable;
      } else {
        if (document.activeElement !== r.val) r.val.value = editable ? fmt(shownValue) : '';
        r.val.disabled = !editable;
        r.sl = sliderSpec(r.key, shownValue, patch?.kind === 'movz-int');
        r.range.min = r.sl[0]; r.range.max = r.sl[1]; r.range.step = r.sl[2];
        r.range.disabled = !editable;
        r.range.value = clamp(shownValue, r.sl[0], r.sl[1]);
      }
      r.rawLine.hidden = !patch;
      if (patch) {
        r.rawLine.replaceChildren(document.createTextNode(patch.kind === 'off' ? 'LMC value is off · patch ' : 'XML patch '));
        const code = document.createElement('code'); code.textContent = patch.raw; r.rawLine.append(code);
      }
    }
    for (const r of prefRows) {
      const value = Number(g.prefValues[r.key] ?? DEFAULT_PREFS[r.key] ?? r.def);
      const editable = g.cam === null || sourceCam?.info[r.key] !== undefined;
      if (document.activeElement !== r.input) r.input.value = fmt(value);
      r.input.disabled = !editable;
      r.range.disabled = !editable;
      r.range.value = clamp(value, r.min, r.max);
    }
  });

  loaders.push({ load: p => { fillProfile(); syncAll(normalize(p.gcam)); } });
  fillProfile(); syncAll();
}
