// Color profile preview (soft proof) picker in the zoom bar
const KEY = 'truescene.proof';
const TYPE_KEY = 'truescene.displayType';
// linear-light matrices: sRGB -> profile ("ignore profile") and profile -> sRGB ("vivid")
const M = {
  p3: { name: 'Display P3', raw: [.8225, .1775, 0, .0332, .9668, 0, .0171, .0724, .9105], look: [1.2249, -.2247, 0, -.042, 1.0419, 0, -.0197, -.0786, 1.0979] },
  adobe: { name: 'Adobe RGB', raw: [.7152, .2848, 0, 0, 1, 0, 0, .0412, .9588], look: [1.3984, -.3983, 0, 0, 1, 0, 0, -.0429, 1.0429] },
  prophoto: { name: 'ProPhoto RGB', raw: [.5293, .33, .1407, .0983, .8735, .0282, .0169, .1177, .8654], look: [2.0343, -.7274, -.3069, -.2288, 1.2317, -.0029, -.0086, -.1533, 1.1619] },
};

function filter([mode, id]) {
  const m = M[id].raw && M[id][mode], matrix = `<feColorMatrix values="${[0, 3, 6].map(i => `${m.slice(i, i + 3).join(' ')} 0 0`).join(' ')} 0 0 0 1 0"/>`;
  // ProPhoto uses gamma 1.8, the other two are close enough to the sRGB curve
  const gamma = e => id !== 'prophoto' ? '' : `<feComponentTransfer>${['R', 'G', 'B'].map(c => `<feFunc${c} type="gamma" exponent="${e}"/>`).join('')}</feComponentTransfer>`;
  return mode === 'raw' ? matrix + gamma(1.222) : gamma(.818) + matrix;
}

export function start(worker) {
  const select = document.createElement('select');
  select.id = 'proofSelect'; select.title = 'Preview color profile';
  select.style.cssText = 'margin-left:4px;flex:none;width:130px;height:32px;padding:0 6px;white-space:nowrap';
  document.getElementById('zoomBar').style.width = 'max-content'; // make room for the picker
  for (const [value, text] of [['auto', 'No proof'], ['srgb', 'sRGB'], ['adobe', 'Adobe RGB'], ['p3', 'Display P3'], ['prophoto', 'ProPhoto RGB']])
    select.add(new Option(text, value));
  const display = document.createElement('select');
  display.id = 'displayType'; display.title = 'Display type';
  for (const [value, label] of [['default', 'Default'], ['vivid', 'Vivid'], ['ignored', 'Ignored']])
    display.add(new Option(label, value));
  const displayLabel = document.createElement('label');
  displayLabel.style.cssText = 'display:flex;align-items:center;gap:4px;white-space:nowrap';
  displayLabel.append('Display type', display);
  document.getElementById('zoomBar').append(displayLabel, select);
  document.body.insertAdjacentHTML('beforeend', '<svg width="0" height="0" style="position:absolute"><filter id="proofFilter"></filter></svg>');
  const css = document.createElement('style'); document.head.append(css);
  let savedProfile = '', savedDisplay = '';
  try {
    savedProfile = localStorage.getItem(KEY) || '';
    savedDisplay = localStorage.getItem(TYPE_KEY) || '';
  } catch {}
  if (savedProfile.startsWith('look:')) {
    if (!savedDisplay) savedDisplay = 'vivid';
    savedProfile = savedProfile.slice(5);
  } else if (savedProfile.startsWith('raw:')) {
    if (!savedDisplay) savedDisplay = 'ignored';
    savedProfile = savedProfile.slice(4);
  }
  if (!savedProfile || savedProfile === 'none') savedProfile = 'auto';
  select.value = savedProfile;
  if (['srgb', 'adobe', 'p3', 'prophoto'].includes(window.cieSpace))
    select.value = window.cieSpace;
  if (select.selectedIndex < 0) select.value = 'auto';
  display.value = savedDisplay || 'default';
  if (display.selectedIndex < 0) display.value = 'default';

  const apply = () => {
    const mode = display.value === 'vivid' ? 'look' : display.value === 'ignored' ? 'raw' : null;
    const profileValue = select.value;
    const profile = profileValue.includes(':') ? profileValue.split(':')[1] : profileValue === 'auto' ? 'p3' : profileValue;
    const sim = !!mode, proof = !sim && profileValue !== 'auto';
    if (sim) document.getElementById('proofFilter').innerHTML = filter([mode, M[profile] ? profile : 'p3']);
    css.textContent = sim ? '#view, #view ~ canvas, #before { filter: url(#proofFilter); }' : '';
    worker.postMessage({ type: 'softProof', enabled: proof, profile: proof ? profileValue : 'srgb' });
    window.setCieSpace?.(profileValue);
    try { localStorage.setItem(KEY, profileValue); } catch {}
    try { localStorage.setItem(TYPE_KEY, display.value); } catch {}
    window.dispatchEvent(new Event('truescene:proof-change'));
  };
  select.onchange = () => {
    apply(); window.notify?.('render', 'done', select.value !== 'auto' ? `Display: ${select.selectedOptions[0].text}` : 'Display: Default');
  };
  display.onchange = () => { apply(); window.notify?.('render', 'done', `Display: ${display.selectedOptions[0].text}`); };
  if (select.value !== 'auto') apply();
  else if (display.value !== 'default') apply();
  window.app.proof = (profile = 'auto') => { select.value = profile || 'auto'; select.onchange(); };
}
