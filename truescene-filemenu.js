// Right-click menu for photos in the library tree (the menu itself lives in main.js)
document.getElementById('leftside')?.addEventListener('contextmenu', async e => {
  const item = e.target.closest('.lib-file, [data-path]');
  const file = item?.dataset.path || item?.title;
  if (!file) return;
  e.preventDefault();
  try {
    const done = await window.require('electron').ipcRenderer.invoke('truescene:file-menu', { file });
    if (done === 'removed') { item.remove(); window.notify?.('app', 'done', 'File removed'); }
  } catch (err) { window.alert(`File action failed: ${err.message}`); }
});
