
// Viewport guides and point markers. Preview-only: this canvas is never captured
// for exports (see truescene-export.js) and is hidden when printing.
import { createPerspectiveTransform } from './truescene-perspective.js';

const KEY = 'truescene.guides';

const DEFAULTS = {
  golden: false,
  thirds: false,
  halves: false,
  safe: false,
  triangles: false,
  spiral: false,
  flip: '',
  spiralOrientation: 'landscape'
};

const LINKS = [
  ['golden', 'Golden ratio'],
  ['thirds', '3 × 3'],
  ['halves', '2 × 2'],
  ['safe', 'Safe zone'],
  ['triangles', 'Golden triangles'],
  ['spiral', 'Golden spiral'],
];

const load = () => {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || '{}');

    return {
      ...DEFAULTS,
      ...(saved && typeof saved === 'object' ? saved : {})
    };
  } catch {
    return { ...DEFAULTS };
  }
};

export function start({
  viewEl,
  viewport,
  state,
  send,
  getTool,
  getPoints,
  getDepthPoints,
  getLensDepthPoints,
  getWhiteBalancePoint,
  getSelectedGradient,
  panel
}) {
  const canvas = document.getElementById('overlay');
  const relightDetails = document.querySelector('#panels > details[data-category="relight"]');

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

    const width = Math.max(
      1,
      Math.round(viewport.clientWidth * dpr)
    );

    const height = Math.max(
      1,
      Math.round(viewport.clientHeight * dpr)
    );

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

      if (performance.now() < until) {
        raf = requestAnimationFrame(tick);
      }
    };

    raf = requestAnimationFrame(tick);
  };

  const line = (x1, y1, x2, y2) => {
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  };

  // Dark underlay + light line keeps guides readable on any photo.
  const stroke = (color, width, dash = []) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.setLineDash(dash);
  };

  function draw() {
    const dpr = canvas.width / Math.max(1, viewport.clientWidth);

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    ctx.clearRect(
      0,
      0,
      viewport.clientWidth,
      viewport.clientHeight
    );

    const v = viewEl.getBoundingClientRect();
    const p = viewport.getBoundingClientRect();

    if (!v.width || !v.height) return;

    const x = v.left - p.left;
    const y = v.top - p.top;

    const w = v.width;
    const h = v.height;
    const perspective = createPerspectiveTransform(state, w / h);
    const projectPoint = (sx, sy) => {
      const point = perspective.sourceToOutput(sx, sy);
      return Number.isFinite(point.x) && Number.isFinite(point.y)
        ? { x: x + point.x * w, y: y + point.y * h }
        : null;
    };

    ctx.save();

    ctx.beginPath();
    ctx.rect(
      0,
      0,
      viewport.clientWidth,
      viewport.clientHeight
    );
    ctx.clip();

    const perspectiveActive = ['perspX', 'perspY', 'perspZ', 'horizontal', 'vertical', 'rotate', 'skew']
      .some(key => Math.abs(Number(state?.[key]) || 0) > 1e-5)
      || (Number.isFinite(state?.scale) && Math.abs(state.scale - 1) > 1e-5)
      || (state?.fovOn && Math.abs(Number(state?.fov) || 0) > 1e-5);
    if (perspectiveActive) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, y, w, h);
      ctx.clip();
      const corners = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([sx, sy]) => projectPoint(sx, sy));
      if (corners.every(Boolean)) {
        ctx.beginPath();
        ctx.moveTo(corners[0].x, corners[0].y);
        for (const point of corners.slice(1)) ctx.lineTo(point.x, point.y);
        ctx.closePath();
        stroke('rgba(0,0,0,.7)', 3);
        ctx.stroke();
        stroke('rgba(255,255,255,.9)', 1);
        ctx.stroke();
      }
      ctx.restore();
    }

    // ---- Composition grids ----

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

        for (const fx of xs) {
          line(
            x + w * fx,
            y,
            x + w * fx,
            y + h
          );
        }

        for (const fy of ys) {
          line(
            x,
            y + h * fy,
            x + w,
            y + h * fy
          );
        }

        if (grid.safe) {
          const inset = 0.05;

          ctx.strokeRect(
            x + w * inset,
            y + h * inset,
            w * (1 - inset * 2),
            h * (1 - inset * 2)
          );
        }
      }

      ctx.setLineDash([]);
    }

    // ---- Golden triangles and spiral ----

    if (grid.triangles || grid.spiral) {
      const fx = grid.flip.includes('h');
      const fy = grid.flip.includes('v');

      const paint = build => {
        for (const [color, width] of [
          ['rgba(0,0,0,.45)', 3],
          ['rgba(255,255,255,.9)', 1.25]
        ]) {
          ctx.save();

          // Mirror inside the photo.
          ctx.translate(
            x + (fx ? w : 0),
            y + (fy ? h : 0)
          );

          ctx.scale(
            fx ? -1 : 1,
            fy ? -1 : 1
          );

          ctx.beginPath();

          build();

          // Stroke unscaled so line width stays even.
          ctx.restore();

          stroke(color, width);
          ctx.stroke();
        }
      };

      // ---- Golden triangles ----

      if (grid.triangles) {
        paint(() => {
          const len = w * w + h * h;

          // Main diagonal.
          ctx.moveTo(0, h);
          ctx.lineTo(w, 0);

          // Perpendicular lines.
          for (const [cx, cy, t] of [
            [0, 0, (h * h) / len],
            [w, h, (w * w) / len]
          ]) {
            ctx.moveTo(cx, cy);
            ctx.lineTo(
              w * t,
              h - h * t
            );
          }
        });
      }

      // ---- Golden spiral ----

      if (grid.spiral) {
        const phi = (1 + Math.sqrt(5)) / 2;
        const portrait = grid.spiralOrientation === 'portrait';

        // Fit a true golden-ratio rectangle inside the image.
        // Uniform scaling prevents distortion.

        let unit;
        let rectX;
        let rectY;

        if (portrait) {
          // Portrait rectangle: 1 × φ
          unit = Math.min(w, h / phi);

          rectX = (w - unit) / 2;
          rectY = (h - phi * unit) / 2;
        } else {
          // Landscape rectangle: φ × 1
          unit = Math.min(w / phi, h);

          rectX = (w - phi * unit) / 2;
          rectY = (h - unit) / 2;
        }

        // Generate the golden rectangle's square subdivisions.
        const walk = draw => {
          let rx = 0;
          let ry = 0;
          let rw = phi;
          let rh = 1;

          for (let i = 0; i < 9; i++) {
            const s = Math.min(rw, rh);
            const side = i % 4;

            if (side === 0) {
              draw(
                rx,
                ry,
                s,
                rx + s,
                ry + s,
                Math.PI
              );

              rx += s;
              rw -= s;

            } else if (side === 1) {
              draw(
                rx,
                ry,
                s,
                rx,
                ry + s,
                Math.PI * 1.5
              );

              ry += s;
              rh -= s;

            } else if (side === 2) {
              draw(
                rx + rw - s,
                ry,
                s,
                rx + rw - s,
                ry,
                0
              );

              rw -= s;

            } else {
              draw(
                rx + rw - s,
                ry + rh - s,
                s,
                rx + rw,
                ry + rh - s,
                Math.PI / 2
              );

              rh -= s;
            }
          }
        };

        // Rotate the landscape construction for portrait orientation.
        const withOrientation = build => {
          ctx.save();

          if (portrait) {
            ctx.translate(
              rectX + unit,
              rectY
            );

            ctx.rotate(Math.PI / 2);
          } else {
            ctx.translate(rectX, rectY);
          }

          build();

          ctx.restore();
        };

        // Golden rectangle squares.
        paint(() => {
          withOrientation(() => {
            walk((qx, qy, s) => {
              ctx.rect(
                qx * unit,
                qy * unit,
                s * unit,
                s * unit
              );
            });
          });
        });

        // Golden spiral arcs.
        paint(() => {
          withOrientation(() => {
            walk((qx, qy, s, cx, cy, from) => {
              ctx.arc(
                cx * unit,
                cy * unit,
                s * unit,
                from,
                from + Math.PI / 2
              );
            });
          });
        });
      }
    }

    // ---- Point markers ----
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();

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

    const ring = (cx, cy, radius, color) => {
      for (const [strokeColor, width] of [
        ['rgba(0,0,0,.55)', 3],
        [color, 1.5]
      ]) {
        ctx.beginPath();

        ctx.arc(
          cx,
          cy,
          radius,
          0,
          Math.PI * 2
        );

        ctx.lineWidth = width;
        ctx.strokeStyle = strokeColor;
        ctx.stroke();
      }
    };
    const photoPath = (points, color, width, dash = [], close = false) => {
      const projected = points.map(([sx, sy]) => projectPoint(sx, sy));
      if (!projected.length || projected.some(point => !point)) return;
      ctx.beginPath();
      ctx.moveTo(projected[0].x, projected[0].y);
      for (const point of projected.slice(1)) ctx.lineTo(point.x, point.y);
      if (close) ctx.closePath();
      stroke('rgba(0,0,0,.65)', width + 2, dash);
      ctx.stroke();
      stroke(color, width, dash);
      ctx.stroke();
      ctx.setLineDash([]);
    };
    const photoLine = (ax, ay, bx, by, color, width, dash = []) => {
      const points = Array.from({ length: 25 }, (_, i) => {
        const t = i / 24;
        return [ax + (bx - ax) * t, ay + (by - ay) * t];
      });
      photoPath(points, color, width, dash);
    };
    const photoRing = (sx, sy, radius, color) => {
      const points = Array.from({ length: 49 }, (_, i) => {
        const angle = i / 48 * Math.PI * 2;
        return [sx + Math.cos(angle) * radius / w, sy + Math.sin(angle) * radius / h];
      });
      photoPath(points, color, 1.5, [], true);
    };
    const photoEllipse = (sx, sy, rx, ry, angle, color, width, dash = []) => {
      const ca = Math.cos(angle), sa = Math.sin(angle);
      const points = Array.from({ length: 49 }, (_, i) => {
        const t = i / 48 * Math.PI * 2, px = Math.cos(t) * rx, py = Math.sin(t) * ry;
        return [sx + (px * ca - py * sa) / w, sy + (px * sa + py * ca) / h];
      });
      photoPath(points, color, width, dash, true);
    };
    const photoHandle = (sx, sy, color) => {
      const point = projectPoint(sx, sy);
      if (point) handle(point.x, point.y, color);
    };

    // Selective points: red.
    // Depth points: green.
    // Coordinates are top-left based.

    // red-eye spots (shown while the Red eye panel is open)
    for (const eye of window.redEyeRings?.() || []) {
      if (!Number.isFinite(eye.x) || !Number.isFinite(eye.y)) continue;
      const point = projectPoint(eye.x, eye.y);
      if (!point) continue;
      photoRing(eye.x, eye.y, Math.max(4, eye.r * h), '#e5484d');
      dot(point.x, point.y, '#e5484d');
    }

    for (const point of getPoints?.() || []) {
      if (
        !Number.isFinite(point.x) ||
        !Number.isFinite(point.y)
      ) continue;

      const projected = projectPoint(point.x, point.y);
      if (!projected) continue;
      photoRing(point.x, point.y, (point.r || 0.15) * h, '#e5484d');
      dot(projected.x, projected.y, '#e5484d');
    }

    for (const point of getDepthPoints?.() || []) {
      if (
        !Number.isFinite(point.x) ||
        !Number.isFinite(point.y)
      ) continue;

      const projected = projectPoint(point.x, point.y);
      if (!projected) continue;
      photoRing(point.x, point.y, (point.range || 0.2) * h, '#3cb371');
      dot(projected.x, projected.y, '#3cb371');
    }

    for (const point of getLensDepthPoints?.() || []) {
      if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) continue;
      const projected = projectPoint(point.x, point.y);
      if (!projected) continue;
      photoRing(point.x, point.y, 0.2 * h, '#64b5f6');
      dot(projected.x, projected.y, '#64b5f6');
    }

    const whiteBalancePoint = getWhiteBalancePoint?.();
    if (whiteBalancePoint && Number.isFinite(whiteBalancePoint.x) && Number.isFinite(whiteBalancePoint.y)) {
      const projected = projectPoint(whiteBalancePoint.x, whiteBalancePoint.y);
      if (projected) {
        photoRing(whiteBalancePoint.x, whiteBalancePoint.y, 10, '#f6c85f');
        dot(projected.x, projected.y, '#f6c85f');
      }
    }

    const handle = (cx, cy, color) => {
      ctx.beginPath(); ctx.arc(cx, cy, 5, 0, Math.PI * 2);
      ctx.fillStyle = '#111'; ctx.fill();
      ctx.lineWidth = 2; ctx.strokeStyle = color; ctx.stroke();
    };
    const tool = getTool?.();
    if (tool === 'gradient' && state?.gradMaskOn) {
      const colors = ['#52d98a', '#45a9ff', '#ff9c45', '#d47bff'];
      for (let n = 1; n <= 4; n++) {
        if (!state[`grad${n}On`]) continue;
        const color = colors[n - 1], selected = n === (getSelectedGradient?.() || 1);
        const ax = state[`grad${n}X1`] ?? 0.2, ay = state[`grad${n}Y1`] ?? 0.5;
        const bx = state[`grad${n}X2`] ?? 0.8, by = state[`grad${n}Y2`] ?? 0.5;
        const dx = bx - ax, dy = by - ay, shape = +(state[`grad${n}Shape`] ?? 0);
        const dash = [6, 4], width = selected ? 2 : 1.5;
        if (shape === 1) {
          photoRing(ax, ay, Math.max(4, Math.hypot(dx * w, dy * h)), color);
          photoLine(ax, ay, bx, by, color, width, dash);
        } else if (shape === 2) {
          const left = ax - Math.abs(dx), right = ax + Math.abs(dx);
          const top = ay - Math.abs(dy), bottom = ay + Math.abs(dy);
          photoPath([[left, top], [right, top], [right, bottom], [left, bottom], [left, top]], color, width, dash);
        }
        else if (shape === 3) {
          photoLine(ax - dx, ay - dy, ax + dx, ay + dy, color, width, dash);
          photoLine(ax, ay, bx, by, color, width, dash);
        } else photoLine(ax, ay, bx, by, color, width, dash);
        if (selected) {
          photoHandle(ax, ay, color); photoHandle(bx, by, color);
          photoHandle((ax + bx) / 2, (ay + by) / 2, '#fff');
        }
      }
    }

    if (relightDetails?.open && state?.relightOn !== false) {
      const colors = ['#e5e7eb', '#125cff', '#ef3434'];
      for (let i = 0; i < 3; i++) {
        const point = relightPoint(i), projected = projectPoint(point.x, point.y);
        if (!projected) continue;
        const { x: cx, y: cy } = projected;
        const color = colors[i];
        const radius = (state?.[`relight${i + 1}Radius`] ?? 0.4) * h;
        const softness = state?.[`relight${i + 1}Softness`] ?? 0.5;
        photoRing(point.x, point.y, Math.max(5, radius), color);
        if (Number(state?.relightMode) === i + 1) ring(cx, cy, 17, '#fff');
        const inner = radius * (1 - softness);
        if (inner > 4) photoRing(point.x, point.y, inner, color);
        ctx.beginPath(); ctx.arc(cx, cy, 13, 0, Math.PI * 2);
        ctx.fillStyle = '#111'; ctx.fill();
        ctx.beginPath(); ctx.arc(cx, cy, 10, 0, Math.PI * 2);
        ctx.fillStyle = color; ctx.fill();
        ctx.lineWidth = 1.5; ctx.strokeStyle = '#fff'; ctx.stroke();
        ctx.fillStyle = i === 0 ? '#333' : '#fff';
        ctx.font = 'bold 12px system-ui, sans-serif';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(String(i + 1), cx, cy);
      }
      if (Number(state?.relightMethod) === 1) {
        const point = { x: state?.relightCenterX ?? 0.5, y: state?.relightCenterY ?? 0.5 };
        const center = projectPoint(point.x, point.y);
        if (center) {
          const cx = center.x, cy = center.y;
          ring(cx, cy, 15, '#fff');
          ring(cx, cy, 7, '#fff');
          ctx.fillStyle = '#fff'; ctx.font = 'bold 10px system-ui, sans-serif';
          ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.fillText('C', cx, cy);
        }
      }
    }

    if (tool === 'lens' || state?.lensShow) {
      const sx = state?.lensX ?? 0.5, sy = state?.lensY ?? 0.5;
      const center = projectPoint(sx, sy);
      const size = state?.lensSize ?? 0.15, ratio = state?.lensRatio ?? 1.5;
      const angle = (state?.lensAngle ?? 0) * Math.PI / 180;
      if (center && (state?.lensMode ?? 1) < 0.5) {
        const nx = Math.sin(angle), ny = Math.cos(angle), tx = Math.cos(angle), ty = -Math.sin(angle);
        const length = Math.hypot(w, h), dx = nx * size * h, dy = ny * size * h;
        for (const d of [size, size + (state?.lensTrans ?? 0.25)]) {
          const ox = nx * d * h, oy = ny * d * h;
          photoLine(sx + (ox - tx * length) / w, sy + (oy - ty * length) / h,
            sx + (ox + tx * length) / w, sy + (oy + ty * length) / h, '#f6c85f', 2, [6, 4]);
        }
        handle(center.x, center.y, '#f6c85f');
        photoHandle(sx + nx * size * h / w, sy + ny * size, '#f6c85f');
        photoHandle(sx + tx * 26 / w, sy + ty * 26 / h, '#f6c85f');
      } else if (center) {
        const rx = Math.max(8, size * ratio * h), ry = Math.max(8, size * h);
        photoEllipse(sx, sy, rx, ry, angle, '#f6c85f', 2, [6, 4]);
        handle(center.x, center.y, '#f6c85f');
        photoHandle(sx + Math.cos(angle) * rx / w, sy + Math.sin(angle) * rx / h, '#f6c85f');
        photoHandle(sx - Math.sin(angle) * ry / w, sy + Math.cos(angle) * ry / h, '#f6c85f');
        const rotationAngle = angle - Math.PI / 4;
        photoHandle(sx + Math.cos(rotationAngle) * (rx + 16) / w,
          sy + Math.sin(rotationAngle) * (ry + 16) / h, '#f6c85f');
      }
    }

    ctx.restore();
    ctx.restore();
  }

  let editDrag = null, suppressLensClick = false;
  const norm = e => {
    const r = viewEl.getBoundingClientRect();
    return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)),
      y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)), r };
  };
  const distance = (a, b, r) => Math.hypot((a.x - b.x) * r.width, (a.y - b.y) * r.height);
  const transform = () => {
    const r = viewEl.getBoundingClientRect();
    return createPerspectiveTransform(state, r.width / Math.max(1, r.height));
  };
  const sourcePoint = screen => {
    const point = transform().outputToSource(screen.x, screen.y);
    return {
      x: Math.min(1, Math.max(0, point.x)),
      y: Math.min(1, Math.max(0, point.y)),
      r: screen.r,
    };
  };
  const projectedDistance = (screen, photo, rect) => {
    const point = transform().sourceToOutput(photo.x, photo.y);
    return Number.isFinite(point.x) && Number.isFinite(point.y)
      ? distance(screen, point, rect) : Infinity;
  };
  const relightPoint = index => {
    const suffix = index === 0 ? '' : index + 1;
    const defaults = [[0.5, 0.5], [0.28, 0.5], [0.72, 0.5]][index];
    return {
      x: state?.[`relightX${suffix}`] ?? defaults[0],
      y: state?.[`relightY${suffix}`] ?? defaults[1],
    };
  };
  const relightPreviewActive = () => relightDetails?.open && state?.relightOn !== false;
  viewport.addEventListener('pointerdown', e => {
    if (e.button !== 0 || !send) return;
    const screen = norm(e), p = sourcePoint(screen), tool = getTool?.(), r = screen.r;
    if (!r.width || !r.height) return;
    if (tool === 'gradient' && state?.gradMaskOn) {
      const slot = getSelectedGradient?.() || 1;
      if (!state[`grad${slot}On`]) return;
      const a = { x: state[`grad${slot}X1`] ?? 0.2, y: state[`grad${slot}Y1`] ?? 0.5 };
      const b = { x: state[`grad${slot}X2`] ?? 0.8, y: state[`grad${slot}Y2`] ?? 0.5 };
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const da = projectedDistance(screen, a, r), db = projectedDistance(screen, b, r),
        dm = projectedDistance(screen, mid, r);
      const near = Math.min(da, db, dm);
      if (near > 14) return;
      editDrag = { type: near === da ? 'gradient-start' : near === db ? 'gradient-end' : 'gradient-move',
        start: p, a, b, slot };
    } else if (tool === 'lens' || state?.lensShow) {
      const cx = state.lensX ?? 0.5, cy = state.lensY ?? 0.5, size = state.lensSize ?? 0.15;
      const ratio = state.lensRatio ?? 1.5, angle = (state.lensAngle ?? 0) * Math.PI / 180;
      const center = { x: cx, y: cy };
      const linear = (state.lensMode ?? 1) < 0.5;
      const rx = Math.max(8, size * ratio * r.height), ry = Math.max(8, size * r.height);
      const right = linear
        ? { x: cx + Math.sin(angle) * size * r.height / r.width, y: cy + Math.cos(angle) * size }
        : { x: cx + Math.cos(angle) * size * ratio * r.height / r.width, y: cy + Math.sin(angle) * size * ratio };
      const bottom = { x: cx - Math.sin(angle) * size * r.height / r.width, y: cy + Math.cos(angle) * size };
      const rotation = linear
        ? { x: cx + Math.cos(angle) * 26 / r.width, y: cy - Math.sin(angle) * 26 / r.height }
        : { x: cx + Math.cos(angle - Math.PI / 4) * (rx + 16) / r.width,
          y: cy + Math.sin(angle - Math.PI / 4) * (ry + 16) / r.height };
      const handles = [['lens-center', center], [linear ? 'lens-size' : 'lens-ratio', right],
        ...linear ? [] : [['lens-size', bottom]], ['lens-angle', rotation]]
        .map(([type, q]) => ({ type, d: projectedDistance(screen, q, r) })).sort((a, b) => a.d - b.d);
      if (handles[0].d > 14) return;
      editDrag = { type: handles[0].type };
      suppressLensClick = true;
      if (editDrag.type === 'lens-angle') {
        const dx = (p.x - cx) * r.width, dy = (p.y - cy) * r.height;
        editDrag.startAngle = angle;
        editDrag.startPointer = Math.atan2(linear ? -dy : dy, dx);
        editDrag.angleSign = linear ? -1 : 1;
      }
    } else if (!tool && relightPreviewActive()) {
      if (Number(state.relightMethod) === 1) {
        const center = { x: state.relightCenterX ?? 0.5, y: state.relightCenterY ?? 0.5 };
        if (projectedDistance(screen, center, r) <= 14) editDrag = { type: 'relight-center' };
      }
      if (!editDrag) {
        const points = Array.from({ length: 3 }, (_, index) => relightPoint(index));
        const nearest = points.map((point, index) => ({ index, distance: projectedDistance(screen, point, r) }))
          .sort((a, b) => a.distance - b.distance)[0];
        if (nearest.distance > 14) return;
        editDrag = { type: 'relight-point', point: nearest.index };
      }
    } else return;
    e.stopPropagation(); e.preventDefault(); viewport.setPointerCapture(e.pointerId);
  }, true);
  viewport.addEventListener('pointermove', e => {
    if (!editDrag || !send) return;
    e.stopPropagation();
    const p = sourcePoint(norm(e));
    if (editDrag.type === 'relight-center') {
      send({ relightCenterX: p.x, relightCenterY: p.y });
    } else if (editDrag.type === 'relight-point') {
      const suffix = editDrag.point === 0 ? '' : editDrag.point + 1;
      send({ [`relightX${suffix}`]: p.x, [`relightY${suffix}`]: p.y });
    } else if (editDrag.type === 'gradient-start' || editDrag.type === 'gradient-end') {
      const key = `grad${editDrag.slot}${editDrag.type === 'gradient-start' ? 'X1' : 'X2'}`;
      const yKey = `grad${editDrag.slot}${editDrag.type === 'gradient-start' ? 'Y1' : 'Y2'}`;
      send({ [key]: p.x, [yKey]: p.y });
    } else if (editDrag.type === 'gradient-move') {
      const dx = p.x - editDrag.start.x, dy = p.y - editDrag.start.y;
      const clamp = v => Math.min(1, Math.max(0, v));
      const ax = clamp(editDrag.a.x + dx), ay = clamp(editDrag.a.y + dy);
      const bx = clamp(editDrag.b.x + dx), by = clamp(editDrag.b.y + dy);
      send({
        [`grad${editDrag.slot}X1`]: ax, [`grad${editDrag.slot}Y1`]: ay,
        [`grad${editDrag.slot}X2`]: bx, [`grad${editDrag.slot}Y2`]: by,
      });
    } else if (editDrag.type === 'lens-center') send({ lensX: p.x, lensY: p.y });
    else if (editDrag.type === 'lens-angle') {
      const cx = state.lensX ?? 0.5, cy = state.lensY ?? 0.5;
      const dx = (p.x - cx) * p.r.width, dy = (p.y - cy) * p.r.height;
      const linear = (state.lensMode ?? 1) < 0.5;
      const pointer = Math.atan2(linear ? -dy : dy, dx);
      let delta = pointer - editDrag.startPointer;
      delta = Math.atan2(Math.sin(delta), Math.cos(delta));
      const degrees = (editDrag.startAngle + editDrag.angleSign * delta) * 180 / Math.PI;
      send({ lensAngle: Math.max(-90, Math.min(90, degrees)) });
    } else {
      const cx = state.lensX ?? 0.5, cy = state.lensY ?? 0.5;
      const angle = (state.lensAngle ?? 0) * Math.PI / 180;
      const dx = (p.x - cx) * p.r.width, dy = (p.y - cy) * p.r.height;
      const linear = (state.lensMode ?? 1) < 0.5;
      const localX = dx * Math.cos(angle) + dy * Math.sin(angle);
      const localY = -dx * Math.sin(angle) + dy * Math.cos(angle);
      if (linear) {
        const size = Math.max(0.02, Math.min(0.5, (dx * Math.sin(angle) + dy * Math.cos(angle)) / p.r.height));
        send({ lensSize: size });
      } else if (editDrag.type === 'lens-size') {
        const size = Math.max(0.02, Math.min(0.5, Math.abs(localY) / p.r.height));
        send({ lensSize: size });
      } else {
        const size = Math.max(0.02, state.lensSize ?? 0.15);
        const ratio = Math.max(0.3, Math.min(3, Math.abs(localX) / (p.r.height * size)));
        send({ lensRatio: ratio });
      }
    }
  }, true);
  for (const type of ['pointerup', 'pointercancel'])
    viewport.addEventListener(type, () => {
      editDrag = null;
      setTimeout(() => { suppressLensClick = false; }, 0);
    }, true);
  viewport.addEventListener('click', e => {
    if (!suppressLensClick) return;
    suppressLensClick = false;
    e.stopPropagation();
    e.preventDefault();
  }, true);

  // ---- Grid panel ----

  if (panel) {
    // Guide checkboxes.
    for (const [key, text] of LINKS) {
      const row = document.createElement('label');

      row.className = 'row';

      row.innerHTML = `
        <span>${text}</span>
        <input type="checkbox" class="switch">
      `;

      const input = row.querySelector('input');

      input.checked = !!grid[key];

      input.onchange = () => {
        grid[key] = input.checked;

        store();
        redraw(0);
      };

      panel.append(row);
    }

    // Flip triangles / spiral.
    const flip = document.createElement('label');

    flip.className = 'row';

    flip.innerHTML = `
      <span>Flip triangles / spiral</span>
      <select>
        <option value="">None</option>
        <option value="h">Horizontal</option>
        <option value="v">Vertical</option>
        <option value="hv">Both</option>
      </select>
    `;

    const select = flip.querySelector('select');

    select.value = grid.flip;

    select.onchange = () => {
      grid.flip = select.value;

      store();
      redraw(0);
    };

    panel.append(flip);

    // Golden spiral orientation.
    const orientation = document.createElement('label');

    orientation.className = 'row';

    orientation.innerHTML = `
      <span>Golden spiral orientation</span>
      <select>
        <option value="landscape">Landscape</option>
        <option value="portrait">Portrait</option>
      </select>
    `;

    const orientationSelect = orientation.querySelector('select');

    orientationSelect.value = grid.spiralOrientation;

    orientationSelect.onchange = () => {
      grid.spiralOrientation = orientationSelect.value;

      store();
      redraw(0);
    };

    panel.append(orientation);
  }

  // ---- Redraw triggers ----

  window.addEventListener('truescene:view', () => redraw(280));
  window.addEventListener('truescene:tool', () => redraw(0));
  relightDetails?.addEventListener('toggle', () => redraw(0));

  window.addEventListener('truescene:points', () => redraw(0));
  window.addEventListener('truescene:edit', () => redraw(0));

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
