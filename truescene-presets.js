// Duotone colors + presets dialog (presets are kept in localStorage)
const KEY = 'truescene.presets';
const skip = /points|persp|crop|^lens|^dof/i; // photo-specific edits stay with the photo
const duo = (duoShadow, duoHigh) => ({ duo: 1, duoShadow, duoHigh });
const BUILTIN = { 'Duotone: Sunset': duo('#2b1055', '#ffb36b'), 'Duotone: Cyanotype': duo('#0b2545', '#e8f4f8'),
  'Duotone: Sepia': duo('#2e1b0f', '#f3e2c0'), 'Duotone: Neon': duo('#14002e', '#00f5d4') };

export function start({ state, send, loaders, box }) {
  // color pickers under Effects
  const picks = [['duoShadow', 'Duotone shadows', '#1b1f5e'], ['duoHigh', 'Duotone highlights', '#ffd27a']].map(([key, text, def]) => {
    const row = document.createElement('label'); row.className = 'row';
    row.innerHTML = `<span>${text}</span><input type="color" value="${def}">`;
    const input = row.lastChild;
    input.oninput = () => send({ [key]: input.value });
    box.Effects.append(row);
    loaders.push({ load: p => input.value = p[key] || def });
    return row;
  });

  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(KEY)) || {}; } catch {}
  const store = () => { try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch {} };
  const look = () => JSON.parse(JSON.stringify(Object.fromEntries(Object.entries(state).filter(([k]) => !skip.test(k)))));
  const apply = preset => {
    if (!window.applyEdits) return;
    const own = Object.fromEntries(Object.entries(state).filter(([k]) => skip.test(k)));
    window.applyEdits({ ...own, ...preset }); window.onEdit?.();
  };

  const d = document.createElement('dialog'); d.className = 'ts';
  d.innerHTML = '<form method="dialog"><button>Close</button></form><h3>Presets</h3><label><input type="text" placeholder="Preset name"><button type="button">Save current</button></label><div></div>';
  document.body.append(d);
  const [name, add] = d.querySelector('label').children, list = d.lastChild;
  const button = (text, fn) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = text; b.onclick = fn; return b; };
  const render = () => {
    list.replaceChildren(...[...Object.entries(saved), ...Object.entries(BUILTIN)].map(([n, p]) => {
      const row = document.createElement('label'), own = saved[n] === p;
      const title = document.createElement(own ? 'input' : 'span');
      title[own ? 'value' : 'textContent'] = n; title.style.flex = 1;
      row.append(title, button('Apply', () => apply(p)));
      if (own) {
        title.onchange = () => { const t = title.value.trim(); if (t && !saved[t]) { saved[t] = p; delete saved[n]; store(); } render(); };
        row.append(button('Update', () => { saved[n] = look(); store(); render(); }),
          button('Delete', () => { delete saved[n]; store(); render(); }));
      }
      return row;
    }));
  };
  add.onclick = () => {
    let n = name.value.trim() || 'Preset';
    for (let i = 2, base = n; saved[n]; i++) n = `${base} ${i}`;
    saved[n] = look(); name.value = ''; store(); render();
  };
  window.app.presets = () => { document.querySelectorAll('dialog[open]').forEach(x => x.close()); render(); d.showModal(); };
  const open = document.createElement('button'); open.textContent = 'Presets'; open.onclick = window.app.presets;
  document.getElementById('tools').append(open);
}
