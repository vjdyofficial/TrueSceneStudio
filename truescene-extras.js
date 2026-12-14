// Undo / redo per photo, undo limit setting, material snackbar for alert()
export function start({ state }) {
  // ---- snackbar ----
  let bar, hide;
  window.alert = message => {
    bar?.remove(); clearTimeout(hide);
    bar = document.createElement('div'); bar.setAttribute('role', 'alert'); bar.textContent = message;
    bar.className = "snackbar";
    (document.querySelector('dialog:modal') || document.body).append(bar); // stay above open dialogs
    bar.animate([{ opacity: 0, translate: '0 12px' }, { opacity: 1, translate: '0 0' }], 150);
    hide = setTimeout(() => bar.remove(), 4000);
  };

  // ---- undo / redo ----
  const clamp = n => Math.min(50, Math.max(15, Math.round(n) || 30));
  let limit = clamp(+localStorage.getItem('truescene.undoLimit') || 30);
  let stack = [JSON.stringify(state)], at = 0, timer, applying = false;
  const record = () => {
    clearTimeout(timer); timer = 0;
    const now = JSON.stringify(state);
    if (now === stack[at]) return;
    stack.splice(at + 1, Infinity, now); // a new edit drops the redo steps
    stack.splice(0, stack.length - limit - 1);
    at = stack.length - 1;
  };
  // one slider drag = one step
  window.addEventListener('truescene:edit', () => { if (!applying) { clearTimeout(timer); timer = setTimeout(record, 400); } });
  window.addEventListener('truescene:status', ({ detail }) => { // each opened photo starts fresh
    if (detail.task !== 'open' || detail.state === 'error') return;
    clearTimeout(timer); stack = [JSON.stringify(state)]; at = 0;
  });
  const go = step => {
    if (timer) record();
    if (!stack[at + step] || !window.applyEdits) return false;
    at += step; applying = true;
    try { window.applyEdits(JSON.parse(stack[at])); } finally { applying = false; }
    window.onEdit?.(); // save with the photo
    return true;
  };
  window.app.undo = () => go(-1);
  window.app.redo = () => go(1);

  // ---- setting ----
  const section = document.querySelector('dialog.ts section[data-s="preview"]');
  section?.insertAdjacentHTML('beforeend', `<label>Undo steps (15–50)<input type="number" min="15" max="50" value="${limit}"></label>`);
  if (section) section.lastElementChild.firstElementChild.onchange = e => {
    limit = clamp(+e.target.value); e.target.value = limit;
    localStorage.setItem('truescene.undoLimit', limit);
    const extra = Math.max(0, stack.length - limit - 1); stack.splice(0, extra); at = Math.max(0, at - extra);
  };
}
