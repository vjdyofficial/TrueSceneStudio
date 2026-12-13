// Status messages for a status bar.
//   TrueSceneStatus.onmessage = ({ task, state, text }) => { ... };
// task:  'open' | 'render' | 'image' | 'cube' | 'print' | 'app'
// state: 'busy' | 'done' | 'canceled' | 'error'
(() => {
  let handler = null, last = null;
  window.TrueSceneStatus = {
    get onmessage() { return handler; },
    set onmessage(fn) { handler = fn; if (last) fn?.(last); }, // late listeners get the latest message
  };
  window.notify = (task, state, text) => {
    last = { task, state, text, time: Date.now() };
    try { handler?.(last); } catch (err) { console.error('onmessage failed:', err); }
    window.dispatchEvent(new CustomEvent('truescene:status', { detail: last }));
  };
})();

// Built-in status bar. Uses your own #statusbar element if the page has one.
window.addEventListener('DOMContentLoaded', () => {
  let bar = document.getElementById('statusbar');
  if (!bar) {
    bar = document.createElement('div'); bar.id = 'statusbar';
    bar.style.cssText = 'position:absolute;left:12px;bottom:12px;z-index:11;max-width:35%;padding:4px 10px 4px 8px;border-radius:4px;border-left:4px solid #888;background:#000c;color:#eee;font:12px/18px system-ui;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;pointer-events:none';
    (document.getElementById('stage') || document.body).append(bar);
  }
  bar.setAttribute('role', 'status');
  const colors = { busy: '#e0a526', done: '#3cb371', canceled: '#888', error: '#e5484d' };
  const show = ({ task, state, text }) => {
    bar.textContent = text; bar.title = text;
    bar.dataset.task = task; bar.dataset.state = state;
    bar.style.borderLeftColor = colors[state];
    document.title = "TrueScene Studio - " + text;
  };
  show({ task: 'app', state: 'done', text: 'Ready' });
  window.addEventListener('truescene:status', e => show(e.detail));
});
