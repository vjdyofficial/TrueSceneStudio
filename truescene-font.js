export async function pickFont() {
  const buttons = [...document.querySelectorAll('[role="font"]')];
  const wasDisabled = buttons.map(button => button.disabled);
  buttons.forEach(button => { button.disabled = true; });
  try {
    const ipc = window.require?.('electron')?.ipcRenderer;
    if (!ipc) throw new Error('Font picker requires Electron.');
    const font = await ipc.invoke('FONT_PICKER_OPEN');
    return Array.isArray(font) && font.length ? font : null;
  } finally {
    buttons.forEach((button, index) => { button.disabled = wasDisabled[index]; });
  }
}
