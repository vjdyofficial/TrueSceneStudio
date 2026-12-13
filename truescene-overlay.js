// Viewport guides and point markers. Preview-only: this canvas is never captured
// for exports (see truescene-export.js) and is hidden when printing.
const KEY = 'truescene.guides';
const DEFAULTS = { golden: false, thirds: false, halves: false, safe: false };
const LINKS = [
  ['golden', 'Golden ratio'],
  ['thirds', '3 × 3'],
  ['halves', '2 × 2'],
  ['safe', 'Safe zone'],
];

const load = () => {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || '{}');
    return { ...DEFAULTS, ...(saved && typeof saved === 'object' ? saved : {}) };
  } catch {
    return { ...DEFAULTS };
  }
};

export function start({ viewEl, viewport, getPoints, getDepthPoints, panel }) {
  const canvas = document.getElementById('overlay');
  if (!canvas || !viewEl || !viewport) return;
  const ctx = canvas.getContext('2d');
  const grid = load();
  let raf = 0;

  const store = () => {
    try {
      localStorage.setItem(KEY, JSON.stringify(grid));
    } catch {
      /* storage can be unavailable; guides still work */
    }
  };

  const resize = () => {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const width = Math.max(1, Math.round(viewport.clientWidth * dpr));
    const height = Math.max(1, Math.round(viewport.clientHeight * dpr));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    draw();
  };

  const redraw = (duration = 0) => {
    cancelAnimationFrame(raf);
    const until = performance.now() + duration;
    const tick = () => {
      draw();
      if (performance.now() < until) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
  };

  const line = (x1, y1, x2, y2) => {
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  };

  // dark underlay + light line keeps guides readable on any photo
  const stroke = (color, width, dash = []) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.setLineDash(dash);
  };

  function draw() {
    const dpr = canvas.width / Math.max(1, viewport.clientWidth);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, viewport.clientWidth, viewport.clientHeight);

    const v = viewEl.getBoundingClientRect();
    const p = viewport.getBoundingClientRect();
    if (!v.width || !v.height) return;

    const x = v.left - p.left;
    const y = v.top - p.top;
    const w = v.width;
    const h = v.height;

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, viewport.clientWidth, viewport.clientHeight);
    ctx.clip();

    if (grid.golden || grid.thirds || grid.halves || grid.safe) {
      const xs = [];
      const ys = [];
      if (grid.golden) {
        xs.push(0.382, 0.618);
        ys.push(0.382, 0.618);
      }
      if (grid.thirds) {
        xs.push(1 / 3, 2 / 3);
        ys.push(1 / 3, 2 / 3);
      }
      if (grid.halves) {
        xs.push(0.5);
        ys.push(0.5);
      }

      for (const pass of [
        ['rgba(0,0,0,.45)', 3],
        ['rgba(255,255,255,.85)', 1],
      ]) {
        stroke(pass[0], pass[1]);
        for (const fx of xs) line(x + w * fx, y, x + w * fx, y + h);
        for (const fy of ys) line(x, y + h * fy, x + w, y + h * fy);
        if (grid.safe) {
          const inset = 0.05;
          ctx.strokeRect(x + w * inset, y + h * inset, w * (1 - inset * 2), h * (1 - inset * 2));
        }
      }
      ctx.setLineDash([]);
    }

    const dot = (cx, cy, fill) => {
      ctx.beginPath();
      ctx.arc(cx, cy, 6, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(0,0,0,.55)';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(cx, cy, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = '#fff';
      ctx.stroke();
    };

    // Selective points: red. Depth points: green. Coordinates are top-left based.
    for (const point of getPoints?.() || []) {
      if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) continue;
      dot(x + point.x * w, y + point.y * h, '#e5484d');
    }
    for (const point of getDepthPoints?.() || []) {
      if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) continue;
      dot(x + point.x * w, y + point.y * h, '#3cb371');
    }

    ctx.restore();
  }

  // ---- Grid panel ----
  if (panel) {
    for (const [key, text] of LINKS) {
      const row = document.createElement('label');
      row.className = 'row';
      row.innerHTML = `<span>${text}</span><input type="checkbox">`;
      const input = row.querySelector('input');
      input.checked = !!grid[key];
      input.onchange = () => {
        grid[key] = input.checked;
        store();
        redraw(0);
      };
      panel.append(row);
    }
  }

  // ---- redraw triggers ----
  window.addEventListener('truescene:view', () => redraw(280));
  window.addEventListener('truescene:points', () => redraw(0));
  window.addEventListener('resize', resize);
  viewEl.addEventListener('transitionrun', () => redraw(300));
  viewEl.addEventListener('transitionend', () => redraw(0));

  if (typeof ResizeObserver !== 'undefined') {
    const observer = new ResizeObserver(() => resize());
    observer.observe(viewport);
    observer.observe(viewEl);
  }

  requestAnimationFrame(resize);
}
