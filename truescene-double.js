// Double exposure: second image (kept in localStorage), blend mode, Open / Remove
const KEY = 'truescene.dx';
export const dxBitmap = async () => {
  const data = localStorage.getItem(KEY);
  return data ? createImageBitmap(await (await fetch(data)).blob()) : null;
};
export function start({ worker, send, loaders, box }) {
  const row = document.createElement('div');
  row.innerHTML = `<label class="row"><span>Exposure blend</span><select><option value="0">Default</option><option value="1">Lighten</option><option value="2">Darken</option><option value="3">Add</option></select></label>
    <div class="row"><img alt="No image" style="width:64px;height:40px;object-fit:cover"><button type="button">Open</button><button type="button">Remove</button></div>`;
  box['Double exposure'].append(row);
  const mode = row.querySelector('select'), img = row.querySelector('img'), [open, remove] = row.querySelectorAll('button');
  const load = async () => {
    const data = localStorage.getItem(KEY), bitmap = await dxBitmap();
    if (data) img.src = data; else img.removeAttribute('src');
    worker.postMessage({ type: 'dx', bitmap }, bitmap ? [bitmap] : []);
  };
  mode.onchange = () => send({ dxMode: +mode.value });
  loaders.push({ load: p => mode.value = p.dxMode || 0 });
  open.onclick = async () => {
    try {
      const [handle] = await window.showOpenFilePicker({ types: [{ description: 'Image', accept: { 'image/*': ['.jpg', '.jpeg', '.png', '.webp'] } }] });
      const b = await createImageBitmap(await handle.getFile()), k = Math.min(1, 1600 / Math.max(b.width, b.height));
      const c = document.createElement('canvas'); c.width = b.width * k; c.height = b.height * k;
      c.getContext('2d').drawImage(b, 0, 0, c.width, c.height);
      localStorage.setItem(KEY, c.toDataURL('image/jpeg', 0.88));
      await load();
      const opacity = box['Double exposure'].querySelector('input[type=range]');
      if (opacity && !+opacity.value) { opacity.value = 0.5; opacity.dispatchEvent(new Event('input')); }
    } catch (err) { if (err.name !== 'AbortError') window.alert(`Cannot use that image: ${err.message}`); }
  };
  remove.onclick = () => { localStorage.removeItem(KEY); load(); };
  load().catch(console.warn);
}
