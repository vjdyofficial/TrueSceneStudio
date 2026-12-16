import { createPerspectiveTransform } from './truescene-perspective.js';

let activeCursor = null;

export function createBrushCursor(viewEl, getState = () => ({})) {
  const cursor = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  cursor.classList.add('brush-cursor');
  const ring = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  ring.classList.add('brush-cursor-ring');
  const core = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  core.classList.add('brush-cursor-core');
  cursor.append(ring, core);
  cursor.hidden = true;
  cursor.style.display = 'none';
  document.body.append(cursor);
  let pointerOverView = false;

  function hide() {
    cursor.hidden = true;
    cursor.style.display = 'none';
    if (activeCursor === cursor) activeCursor = null;
  }

  const pointerIsOverView = event => {
    const rect = viewEl.getBoundingClientRect();
    return viewEl.contains(event.target) && event.clientX >= rect.left && event.clientX <= rect.right
      && event.clientY >= rect.top && event.clientY <= rect.bottom;
  };
  viewEl.addEventListener('pointerenter', () => { pointerOverView = true; });
  viewEl.addEventListener('pointerleave', () => {
    pointerOverView = false;
    hide();
  });
  window.addEventListener('pointermove', event => {
    pointerOverView = pointerIsOverView(event);
    if (!pointerOverView) hide();
  }, true);

  function show(event, size, softness, sourceAspect = 1) {
    const rect = viewEl.getBoundingClientRect();
    if (!pointerOverView || (event.target && !viewEl.contains(event.target)) || !rect.width || !rect.height
      || event.clientX < rect.left || event.clientX > rect.right
      || event.clientY < rect.top || event.clientY > rect.bottom) {
      hide();
      return;
    }
    if (activeCursor && activeCursor !== cursor) {
      activeCursor.hidden = true;
      activeCursor.style.display = 'none';
    }
    const transform = createPerspectiveTransform(getState(), sourceAspect);
    const center = transform.outputToSource(
      (event.clientX - rect.left) / rect.width,
      (event.clientY - rect.top) / rect.height,
    );
    if (!Number.isFinite(center.x) || !Number.isFinite(center.y)
      || center.x < 0 || center.x > 1 || center.y < 0 || center.y > 1) {
      hide();
      return;
    }

    const radiusY = size / 2;
    const radiusX = radiusY / Math.max(sourceAspect, 1e-6);
    const pathFor = factor => {
      const points = [];
      for (let i = 0; i <= 48; i++) {
        const angle = i / 48 * Math.PI * 2;
        const point = transform.sourceToOutput(
          center.x + Math.cos(angle) * radiusX * factor,
          center.y + Math.sin(angle) * radiusY * factor,
        );
        if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return '';
        points.push(`${i ? 'L' : 'M'}${point.x * rect.width},${point.y * rect.height}`);
      }
      return `${points.join('')}Z`;
    };

    cursor.style.left = `${rect.left}px`;
    cursor.style.top = `${rect.top}px`;
    cursor.style.width = `${rect.width}px`;
    cursor.style.height = `${rect.height}px`;
    cursor.setAttribute('viewBox', `0 0 ${rect.width} ${rect.height}`);
    ring.setAttribute('d', pathFor(1));
    const inner = 1 - softness;
    core.hidden = inner < 0.02;
    if (!core.hidden) core.setAttribute('d', pathFor(inner));
    cursor.hidden = false;
    cursor.style.display = 'block';
    activeCursor = cursor;
  }

  return { show, hide };
}
