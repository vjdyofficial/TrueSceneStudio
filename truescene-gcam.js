// GCam (LMC 8.4) config parser: reads XML, decodes LibPatcher values and exposes per-camera settings.
//
// libpatcher values are stored as hex machine-code patches (ARM64, little-endian), not as numbers. LMC shows them as sliders,
// so decodePatch() turns each patch back into the number the slider would show:
//   MOVZ Xd,#imm,LSL#48 -> top 16 bits of a double      MOVZ Wd,#imm,LSL#16 -> top 16 bits of a float
//   FMOV Sd,#imm8 / FMOV Vd,#imm8 -> 8-bit float immediate      MOVK Wd,#imm,LSL#16 -> patches only the top of a float (approximate)
//   plain 4-byte little-endian float (red / green gains)

export const wordOf = hex => /^[0-9a-f]{8}$/i.test(hex)
  ? (parseInt(hex.slice(6, 8), 16) * 2 ** 24 + parseInt(hex.slice(4, 6), 16) * 65536 + parseInt(hex.slice(2, 4), 16) * 256 + parseInt(hex.slice(0, 2), 16)) >>> 0
  : null;
const view = new DataView(new ArrayBuffer(8));
const float32 = bits => { view.setUint32(0, bits >>> 0); return view.getFloat32(0); };
const double64 = top16 => { view.setUint32(0, (top16 << 16) >>> 0); view.setUint32(4, 0); return view.getFloat64(0); };
// ARM VFPExpandImm: sign, 3-bit exponent, 4-bit fraction
export const fpImm8 = i => {
  const b = (i >> 6) & 1, c = (i >> 5) & 1, d = (i >> 4) & 1;
  return (i & 128 ? -1 : 1) * 2 ** ((((b ^ 1) << 2) | (c << 1) | d) - 3) * (1 + (i & 15) / 16);
};

export function decodePatch(text) {
  const hex = String(text ?? '').trim();
  if (!hex || hex === '0') return { kind: 'off', value: null };
  const w = wordOf(hex);
  if (w === null) { const n = Number(hex); return Number.isFinite(n) ? { kind: 'number', value: n } : { kind: 'text', value: null }; }
  const imm16 = (w >>> 5) & 0xFFFF, hw = (w >>> 21) & 3;
  if ((w & 0xFF800000) >>> 0 === 0xD2800000) return hw === 3 ? { kind: 'movz-double', value: double64(imm16) } : { kind: 'movz-int', value: imm16 * 2 ** (16 * hw) };
  if ((w & 0xFF800000) >>> 0 === 0x52800000) return hw === 1 ? { kind: 'movz-float', value: float32(imm16 << 16) } : { kind: 'movz-int', value: imm16 * 2 ** (16 * hw) };
  if ((w & 0xFF800000) >>> 0 === 0x72800000) return hw === 1 ? { kind: 'movk-float', value: float32(imm16 << 16), approx: true } : { kind: 'movk', value: imm16, approx: true };
  if (((w & 0xFFA01FE0) >>> 0) === 0x1E201000) return { kind: 'fmov', value: fpImm8((w >>> 13) & 0xFF) };
  if (((w & 0x9FF80400) >>> 0) === 0x0F000400 && ((w >>> 12) & 15) === 15) return { kind: 'fmov-vec', value: fpImm8((((w >>> 16) & 7) << 5) | ((w >>> 5) & 31)) };
  const v = float32(w);
  if (Number.isFinite(v) && Math.abs(v) > 1e-3 && Math.abs(v) < 1e3) return { kind: 'float', value: v };
  return { kind: 'raw', value: null };
}

// ---- what we know about the keys ----
// [label, group, usedFor]: group decides the checkbox in the dialog; usedFor is the TrueScene control(s) it drives (null = shown only)
export const KEYS = {
  lib_saturation_key: ['Saturation', 'color', 'Saturation'],
  lib_saturation2_key: ['Saturation 2', 'color', null],
  lib_saturation3_key: ['Saturation 3', 'color', null],
  lib_saturation_pro_key: ['Saturation (Pro)', 'color', null],
  lib_saturation2_pro_key: ['Saturation 2 (Pro)', 'color', null],
  lib_saturation3_pro_key: ['Saturation 3 (Pro)', 'color', null],
  lib_saturation3_ldr_key: ['Saturation 3 (LDR)', 'color', null],
  lib_tuncolsatpar1_key: ['Color saturation tune 1', 'color', null],
  lib_tuncolsatpar2_key: ['Color saturation tune 2', 'color', null],
  lib_tuncolsatpar1_pro_key: ['Color saturation tune 1 (Pro)', 'color', null],
  lib_tuncolsatpar2_pro_key: ['Color saturation tune 2 (Pro)', 'color', null],
  lib_colprocessing_key: ['Color processing', 'color', null],
  lib_colprocessing_pro_key: ['Color processing (Pro)', 'color', null],
  lib_red_pro_key: ['Red gain (Pro)', 'wb', null],
  lib_green_pro_key: ['Green gain (Pro)', 'wb', null],
  lib_chromaa_pro_key: ['Chroma denoise A (Pro)', 'nr', null],
  lib_chromab_pro_key: ['Chroma denoise B (Pro)', 'nr', null],
  lib_red_key: ['Red gain', 'wb', 'Temperature, Tint'],
  lib_green_key: ['Green gain', 'wb', 'Temperature, Tint'],
  lib_sharpnessa_key: ['Sharpness A', 'detail', 'Sharpen'],
  lib_sharpnessb_key: ['Sharpness B', 'detail', null],
  lib_sharpeningedge_key: ['Sharpening edge', 'detail', null],
  lib_lumanoise_key: ['Luma noise', 'nr', 'Noise reduction'],
  lib_lumaa_key: ['Luma denoise A', 'nr', null],
  lib_lumab_key: ['Luma denoise B', 'nr', null],
  lib_chromaa_key: ['Chroma denoise A', 'nr', 'Color noise'],
  lib_chromab_key: ['Chroma denoise B', 'nr', 'Color noise'],
  lib_hdrrangeplus_key: ['HDR+ range +', 'hdr', null],
  lib_hdrrangeminus_key: ['HDR+ range −', 'hdr', null],
  lib_dehazedexpo_key: ['Dehazed exposure', 'hdr', null],
  lib_temporal_radius_key: ['Temporal merge radius', 'merge', null],
  lib_smoothness_key: ['Smoothness', 'merge', null],
  lib_lutnoisefix_key: ['LUT noise fix', 'merge', null],
  lib_vignette_key: ['Vignette', 'other', null],
  lib_depth1_key: ['Depth 1', 'other', null],
};
for (let i = 1; i <= 10; i++) {
  KEYS[`lib_cg${i}_key`] = [`Color gain CG${i}`, 'color', null];
  KEYS[`lib_cg${i}_pro_key`] = [`Color gain CG${i} (Pro)`, 'color', null];
}

const CAMERAS = [
  ['', 'Main Back Camera (ID 0)'],
  ['_2', 'Auxiliary Slot 2 (Tele / ID 2)'],
  ['_3', 'Auxiliary Slot 3 (Wide / ID 3)'],
  ['_4', 'Auxiliary Slot 4 (ID 0)'],
  ['_5', 'Auxiliary Slot 5 (ID 0)'],
  ['_front', 'Front Camera (ID 1)'],
];
export const INFO = {
  pref_frames_hdr_key: 'HDR+ burst frames',
  pref_gammacurve_preset_key: 'Gamma curve preset #',
  pref_tonecurve_preset_key: 'Tone curve preset #',
  pref_color_transform_key: 'Color transform #',
  pref_awb_key: 'AWB library #',
};
export const COLOR_PREFS = {
  pref_satCCT_key: ['CCT saturation', false],
  pref_satCCT_R_key: ['CCT red saturation', false],
  pref_satCCT_G_key: ['CCT green saturation', false],
  pref_satCCT_B_key: ['CCT blue saturation', false],
  CCT_WB_intensity_key: ['CCT white-balance intensity', false],
  CCT_WB_Offset_key: ['CCT white-balance offset', false],
  pref_color_transform_key: ['Color transform preset', true],
  pref_awb_key: ['AWB library preset', true],
  pref_R_hue_key: ['Red hue', false],
  pref_G_hue_key: ['Green hue', false],
  pref_B_hue_key: ['Blue hue', false],
  pref_global_hue_key: ['Global hue', false],
  pref_color_key: ['Color preset', true],
};

// ---- LMC color reference groups, followed by the remaining LibPatcher menus ----
export const SECTIONS = ['Saturation & Chroma', 'Color Gain', 'Channel / Color Balance', 'CCT, AWB, Hue & Color Transform',
  'Set Curves', 'Advanced Settings', 'TEST', 'Main settings', 'Sharpness', 'Sharpness Gain', 'Color', 'Exposure', 'Sabre', 'Processing',
  'Noise reduction', 'Light and Shadow', 'Subtle denoise levels (Merge 1)', 'Subtle denoise levels (Merge 3)', 'Subtle Sabre Levels', 'Night mode'];
const stem = key => key.replace(/^lib_/, '').replace(/_key$/, '').replace(/_(pro|ldr)$/, '');
const SECTION_RULES = [
  [/night/, 'Night mode'],
  [/^user_|^test/, 'TEST'],
  [/^sabrelnew|^lumad[hml]s?sabre/, 'Subtle Sabre Levels'],
  [/^sabrburmerge3/, 'Subtle denoise levels (Merge 3)'],
  [/^sabrburmerge1|^lumad[hml]s?_l\d/, 'Subtle denoise levels (Merge 1)'],
  [/sabr/, 'Sabre'],
  [/^sharpgain|^gain(large|med|small|rad|threshold)/, 'Sharpness Gain'],
  [/^(sharp|softsharp|shasta)/, 'Sharpness'],
  [/^(curve|gamma|tone)/, 'Set Curves'],
  [/^(saturation|chromaa|chromab|tuncolsat)/, 'Saturation & Chroma'],
  [/^cg\d/, 'Color Gain'],
  [/^(red$|green$|colprocessing|bettercolwiener|orgb)/, 'Channel / Color Balance'],
  [/^(expo|exposure|exposition|brightn|hdrbrightness|isoexpotun|dehazedexpo|appdigainset)/, 'Exposure'],
  [/^(hdrrange|shadow|highlight|hightlight|light|liteldr|darkenlight|preservinghigh|whitelevel|contr|ccontrast|ncontrast|clarity|dehazed|vignette)/, 'Light and Shadow'],
  [/^(luma|chroma|denoise|noisereduct|noisemodel|shotnoise|savmergchrden|smoothing|spatial|temporal|robustness|lutnoisefix|smoothness)/, 'Noise reduction'],
  [/^(hdr|volumeprocessing|zipper|resampl|raisr|ldr)/, 'Processing'],
  [/^(allowtemporalbinning|hardjpgquality|hardmerge|simultaneousmerge|tripod|raw_compress|wbbaseframe|hotpixel|tunsupresshotpixel|skipmetadatacheck|fixraw16merge|fixshastamerge|downsamplebybeforemerge|maxrelativetetfactor|withtetmismatch|depth)/, 'Main settings'],
];
export const sectionOf = key => { const n = stem(key); for (const [re, name] of SECTION_RULES) if (re.test(n)) return name; return 'Advanced Settings'; };
export function labelOf(key) {
  if (KEYS[key]) return KEYS[key][0];
  let tag = '';
  const n = key.replace(/^lib_/, '').replace(/_key$/, '').replace(/_(pro|ldr)$/, (m, t) => { tag = t === 'pro' ? ' (Pro)' : ' (LDR)'; return ''; });
  return n.replace(/_/g, ' ').replace(/^\w/, c => c.toUpperCase()) + tag;
}

const prettify = key => key.replace(/^lib_/, '').replace(/_key$/, '').replace(/_/g, ' ');

// ---- parse ----
const unescapeXml = value => String(value).replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (match, entity) => {
  if (entity[0] === '#') {
    const code = entity[1].toLowerCase() === 'x' ? Number.parseInt(entity.slice(2), 16) : Number.parseInt(entity.slice(1), 10);
    return Number.isInteger(code) && code >= 0 && code <= 0x10FFFF ? String.fromCodePoint(code) : match;
  }
  return ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" })[entity.toLowerCase()] ?? match;
});

export function parseGcamConfig(text, fileName = 'GCam config') {
  const map = {};
  for (const m of String(text).matchAll(/<(?:string|int|long|float|boolean)\s+name="([^"]*)"(?:\s+value="([^"]*)")?\s*(?:\/>|>([^<]*)<\/)/g)) map[m[1]] = unescapeXml((m[2] ?? m[3] ?? '').trim());
  if (!Object.keys(map).some(k => k.startsWith('lib_') || k.startsWith('pref_')))
    throw new Error('this does not look like a GCam / LMC config XML');
  const cameras = [];
  for (const [suffix, label] of CAMERAS) {
    const patches = {}, info = {};
    for (const key of Object.keys(KEYS)) {
      const raw = map[key + suffix];
      if (raw === undefined || raw === '') continue;
      const d = decodePatch(raw);
      patches[key] = { raw, ...d };
    }
    // Keep every preference so the editor can round-trip settings beyond the known color controls.
    for (const name of Object.keys(map)) {
      const suffixMatch = name.match(/(_front|_\d+)$/);
      const nameSuffix = suffixMatch?.[1] ?? '';
      if (nameSuffix !== suffix) continue;
      const key = suffixMatch ? name.slice(0, -nameSuffix.length) : name;
      if ((key.startsWith('pref_') || key.startsWith('CCT_WB_')) && map[name] !== '') info[key] = map[name];
      if (!key.startsWith('lib_') || !key.endsWith('_key') || KEYS[key] || map[name] === '') continue;
      patches[key] = { raw: map[name], ...decodePatch(map[name]), unnamed: true };
    }
    if (Object.keys(patches).length || Object.keys(info).length) cameras.push({ suffix, label, patches, info });
  }
  if (!cameras.length) throw new Error('no libpatcher values found in this config');
  return {
    name: fileName.replace(/\.(?:xml|lmc)$/i, ''),
    jpegQuality: map.pref_qjpg_key ? +map.pref_qjpg_key : null,
    patcherEnabled: map.pref_enable_patcher_key === '1',
    cameras,
  };
}

// ---- Legacy approximate converter; the active LMC panel uses its own worker shader ----
// Every number here is an estimate of how the GCam constant would look in TrueScene: 1.0 saturation is neutral (as in LMC),
// so TrueScene's chroma multiplier (1 + saturation) matches it exactly; the rest are tuned by eye.
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
// GCam applies its saturation constant before its own tone mapping, so the visible gain is much smaller than the number says.
// Calibrated against one GCam photo vs. its TrueScene render (mean HSV saturation); Strength scales it further.
const SAT_RESPONSE = .25;
const soft = (v, lim) => lim * Math.tanh(v / lim);
export const GROUPS = {
  color: 'Saturation', wb: 'White balance gains (per-lens)', detail: 'Sharpness', nr: 'Noise reduction', hdr: 'HDR+ tone feel',
};

export function mapCamera(cam, { strength = 1, groups = {}, hdrAmount = .6 } = {}) {
  const val = key => cam.patches[key]?.value ?? null;
  const on = g => groups[g] !== false;
  const params = {}, used = {};
  const set = (key, value, source) => { params[key] = +value.toFixed(3); (used[source] ??= []).push(`${key} ${value.toFixed(2)}`); };

  const sat = val('lib_saturation_key');
  if (on('color') && sat !== null) set('saturation', clamp((sat - 1) * SAT_RESPONSE * strength, -1, 1), 'lib_saturation_key');

  const red = val('lib_red_key'), green = val('lib_green_key');
  if (on('wb') && (red !== null || green !== null)) {
    const r = red ?? 1, g = green ?? 1;                       // blue stays 1
    const temp = soft(4 * (r - 1) / (r + 1) * strength, .4);  // TrueScene red/blue = (1 + .25 t) / (1 - .25 t)
    const tint = soft((1 - g / Math.sqrt(r)) / .15 * strength, .4);
    set('temp', temp, 'lib_red_key'); set('tint', tint, 'lib_green_key');
  }

  const sharp = val('lib_sharpnessa_key');
  if (on('detail') && sharp !== null) set('sharpen', clamp((sharp - 1) * .5 * strength, 0, 1), 'lib_sharpnessa_key');

  const luma = val('lib_lumanoise_key'), ca = val('lib_chromaa_key'), cb = val('lib_chromab_key');
  if (on('nr') && luma !== null) set('noise', clamp((luma - 1) * .6 * strength, 0, 1), 'lib_lumanoise_key');
  if (on('nr') && (ca !== null || cb !== null)) {
    const c = [ca, cb].filter(v => v !== null), mean = c.reduce((a, b) => a + b) / c.length;
    set('noiseColor', clamp(.5 + (mean - 1) * strength, 0, 1), 'lib_chromaa_key');
  }

  // GCam's signature HDR+ tone (lifted shadows, held highlights) comes from tone curves that the config only names by preset
  // number, so it cannot be decoded; this is a macro that you set yourself (default 60%).
  if (on('hdr') && hdrAmount > 0 && (val('lib_hdrrangeplus_key') !== null || cam.info.pref_frames_hdr_key)) {
    // measured on a GCam photo: dark areas ~1 stop brighter, mid tones about the same, highlights ~0.3 stop lower
    const h = hdrAmount * strength;
    set('shadows', clamp(1.5 * h, 0, 1), 'hdr'); set('highlights', -.7 * h, 'hdr'); set('whites', -.35 * h, 'hdr');
    set('brightness', .15 * h, 'hdr'); set('structure', .15 * h, 'hdr');
  }
  return { params, used };
}

export const fmt = (v, approx) => v === null ? '' : `${approx ? '≈ ' : ''}${+v.toFixed(4)}`;
export function describe(cam) {
  const rows = Object.entries(cam.patches).map(([key, p]) => {
    const known = KEYS[key];
    return { key, label: known?.[0] ?? prettify(key), group: known?.[1] ?? 'other', raw: p.raw, value: p.value, approx: !!p.approx, used: known?.[2] ?? null, kind: p.kind };
  });
  return rows.sort((a, b) => (b.used ? 1 : 0) - (a.used ? 1 : 0) || a.label.localeCompare(b.label));
}

// ---- dialog ----
export function openGcamImport({ getState, applyEdits, addPreset, notify }) {
  const base = JSON.parse(JSON.stringify(getState()));
  let config = null, cam = null, applied = false;
  const settings = { strength: 1, hdrAmount: .6, groups: { color: true, wb: false, detail: true, nr: true, hdr: true } }; // wb is off by default: those gains are mostly per-lens sensor calibration

  const d = document.createElement('dialog');
  d.className = 'ts ts-gcam';
  d.innerHTML = `<form method="dialog" class="ts-head"><h3>Import GCam config</h3><button class="transparent_button" aria-label="Close"><img src="icons/monosource/close.svg" class="tint"></button></form>
    <div class="gcam-body">
      <div class="gcam-row"><button type="button" id="gcFile">Choose config XML…</button><span id="gcName" class="gcam-muted">LMC 8.4 / GCam .xml</span></div>
      <div id="gcMain" hidden>
        <label class="gcam-row">Camera ID<select id="gcCam"></select></label>
        <label class="gcam-row">Strength<input id="gcStrength" type="range" min="0" max="1.5" step=".05" value="1"><output id="gcStrengthOut">100%</output></label>
        <div class="gcam-groups" id="gcGroups"></div>
        <label class="gcam-row">HDR+ tone feel<input id="gcHdr" type="range" min="0" max="1" step=".05" value=".6"><output id="gcHdrOut">60%</output></label>
        <div class="gcam-table-wrap"><table class="gcam-table"><thead><tr><th>Setting</th><th>Patch</th><th>Value</th><th>Used for</th></tr></thead><tbody id="gcRows"></tbody></table></div>
        <p class="gcam-muted" id="gcInfo"></p>
        <div class="gcam-row gcam-buttons"><button type="button" id="gcApply">Apply to photo</button><button type="button" id="gcSave">Save as preset</button><button type="button" id="gcSaveAll">Save all cameras</button></div>
      </div>
    </div>`;
  document.body.append(d);
  const $ = s => d.querySelector(s);

  const preview = () => {
    if (!cam) return;
    const { params } = mapCamera(cam, settings);
    applyEdits({ ...base, ...params });
  };
  const render = () => {
    $('#gcRows').replaceChildren(...describe(cam).map(r => {
      const tr = document.createElement('tr');
      tr.className = r.used ? 'gcam-used' : '';
      const mapped = r.used && settings.groups[r.group];
      tr.innerHTML = `<td></td><td><code></code></td><td></td><td></td>`;
      tr.children[0].textContent = r.label;
      tr.children[1].firstChild.textContent = r.raw;
      tr.children[2].textContent = r.value === null ? r.kind : fmt(r.value, r.approx);
      tr.children[3].textContent = r.used ? (mapped ? r.used : `${r.used} (off)`) : '';
      return tr;
    }));
    const i = cam.info, bits = [];
    if (i.pref_frames_hdr_key) bits.push(`HDR+ burst ${i.pref_frames_hdr_key} frames`);
    if (i.pref_gammacurve_preset_key && i.pref_gammacurve_preset_key !== '0') bits.push(`gamma curve preset ${i.pref_gammacurve_preset_key}`);
    if (i.pref_tonecurve_preset_key && i.pref_tonecurve_preset_key !== '0') bits.push(`tone curve preset ${i.pref_tonecurve_preset_key}`);
    if (config.jpegQuality) bits.push(`JPEG quality ${config.jpegQuality}`);
    $('#gcInfo').textContent = `${bits.join(' · ')}${bits.length ? '. ' : ''}Curve presets are built into LMC and are not stored in the file, so only the decoded values drive the look.`;
  };
  const select = suffix => { cam = config.cameras.find(c => c.suffix === suffix) || config.cameras[0]; render(); preview(); };

  $('#gcFile').onclick = () => {
    const input = document.createElement('input'); input.type = 'file'; input.accept = '.xml,text/xml';
    input.onchange = async () => {
      const file = input.files[0]; if (!file) return;
      try {
        config = parseGcamConfig(await file.text(), file.name);
      } catch (error) { notify?.('app', 'error', `Cannot read config: ${error.message}`); return; }
      $('#gcName').textContent = file.name;
      $('#gcMain').hidden = false;
      $('#gcCam').replaceChildren(...config.cameras.map(c => new Option(`${c.label} (${Object.keys(c.patches).length} patches)`, c.suffix)));
      $('#gcGroups').replaceChildren(...Object.entries(GROUPS).map(([g, text]) => {
        const label = document.createElement('label'); label.innerHTML = '<input type="checkbox"><span></span>'; label.firstChild.checked = settings.groups[g];
        label.lastChild.textContent = text;
        label.firstChild.onchange = e => { settings.groups[g] = e.target.checked; render(); preview(); };
        return label;
      }));
      select(config.cameras[0].suffix);
    };
    input.click();
  };
  $('#gcCam').onchange = e => select(e.target.value);
  $('#gcStrength').oninput = e => { settings.strength = +e.target.value; $('#gcStrengthOut').textContent = `${Math.round(settings.strength * 100)}%`; preview(); };
  $('#gcHdr').oninput = e => { settings.hdrAmount = +e.target.value; $('#gcHdrOut').textContent = `${Math.round(settings.hdrAmount * 100)}%`; preview(); };

  const presetFor = c => mapCamera(c, settings).params;
  $('#gcApply').onclick = () => { applied = true; preview(); window.onEdit?.(); notify?.('app', 'done', `GCam look applied: ${cam.label}`); d.close(); };
  $('#gcSave').onclick = () => { const n = addPreset(`${config.name} · ${cam.label}`, presetFor(cam)); notify?.('app', 'done', `Preset saved: ${n}`); };
  $('#gcSaveAll').onclick = () => {
    const names = config.cameras.map(c => addPreset(`${config.name} · ${c.label}`, presetFor(c)));
    notify?.('app', 'done', `${names.length} presets saved`);
  };
  d.addEventListener('close', () => {
    if (!applied && config) applyEdits(base); // closing without Apply puts the photo back as it was
    d.remove();
  });
  d.show();
}
