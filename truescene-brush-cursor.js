let activeCursor = null;

export function createBrushCursor(viewEl) {
  const cursor = document.createElement('div');
  cursor.className = 'brush-cursor';
  const core = document.createElement('div');
  core.className = 'brush-cursor-core';
  cursor.append(core);
  cursor.hidden = true;
  document.body.append(cursor);

  function hide() {
    cursor.hidden = true;
    if (activeCursor === cursor) activeCursor = null;
  }

  function show(event, size, softness) {
    const rect = viewEl.getBoundingClientRect();
    if (!rect.width || !rect.height || event.clientX < rect.left || event.clientX > rect.right
      || event.clientY < rect.top || event.clientY > rect.bottom) {
      hide();
      return;
    }
    if (activeCursor && activeCursor !== cursor) activeCursor.hidden = true;
    activeCursor = cursor;
    const diameter = Math.max(2, size * rect.height);
    cursor.style.width = `${diameter}px`;
    cursor.style.height = `${diameter}px`;
    cursor.style.left = `${event.clientX}px`;
    cursor.style.top = `${event.clientY}px`;
    const coreDiameter = diameter * (1 - softness);
    core.hidden = coreDiameter < 3 || coreDiameter > diameter - 3;
    core.style.width = `${coreDiameter}px`;
    core.style.height = `${coreDiameter}px`;
    cursor.hidden = false;
  }

  return { show, hide };
}
