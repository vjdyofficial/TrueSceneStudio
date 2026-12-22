export function createPerspectiveTransform(state = {}, aspect = 1) {
  aspect = Number.isFinite(aspect) && aspect > 0 ? aspect : 1;
  const fov = state.fovOn && Number.isFinite(state.fov) ? Math.max(-1, Math.min(1, state.fov)) : 0;
  const fovRadius = Math.hypot(aspect, 1) * 0.5;
  const distortFov = (x, y, inverse = false) => {
    let dx = (x - 0.5) * aspect / fovRadius;
    let dy = (y - 0.5) / fovRadius;
    const radius = Math.hypot(dx, dy);
    if (radius < 1e-8 || !fov) return { x, y };
    const k = fov * 0.3;
    let mappedRadius;
    if (inverse) {
      const discriminant = 1 - 4 * k * radius * radius;
      if (discriminant < 0) return { x: NaN, y: NaN };
      mappedRadius = (2 * radius) / (1 + Math.sqrt(discriminant));
    } else {
      mappedRadius = radius / (1 + k * radius * radius);
    }
    const scale = mappedRadius / radius;
    dx *= scale;
    dy *= scale;
    return { x: 0.5 + dx * fovRadius / aspect, y: 0.5 + dy * fovRadius };
  };
  const r = (-(Number.isFinite(state.rotate) ? state.rotate : 0) * Math.PI) / 180;
  const c = Math.cos(r), s = Math.sin(r);
  const scale = Number.isFinite(state.scale) && state.scale !== 0 ? state.scale : 1;
  const z = 1 + (Number.isFinite(state.perspZ) ? state.perspZ : 0) * 0.5;
  const k = 1 / (scale * (z > 0.05 ? z : 0.05));
  const shear = Number.isFinite(state.skew) ? state.skew * 0.5 : 0;
  const tx = Number.isFinite(state.perspX) ? state.perspX : 0;
  const ty = Number.isFinite(state.perspY) ? state.perspY : 0;
  const mul = (a, b) => a.map((_, i) => {
    const y = (i / 3) | 0, x = i % 3;
    return a[y * 3] * b[x] + a[y * 3 + 1] * b[3 + x] + a[y * 3 + 2] * b[6 + x];
  });
  const matrix = [
    [1, 0, -tx, 0, 1, -ty, 0, 0, 1],
    [1 / aspect, 0, 0, 0, 1, 0, 0, 0, 1],
    [1, 0, 0, 0, 1, 0, (Number.isFinite(state.horizontal) ? state.horizontal : 0) * 0.5,
      (Number.isFinite(state.vertical) ? state.vertical : 0) * 0.5, 1],
    [c * k, -s * k, 0, s * k, c * k, 0, 0, 0, 1],
    [1, shear, 0, 0, 1, 0, 0, 0, 1],
    [aspect, 0, 0, 0, 1, 0, 0, 0, 1],
  ].reduce(mul);
  const a = matrix[0], b = matrix[1], c0 = matrix[2];
  const d = matrix[3], e = matrix[4], f = matrix[5];
  const g = matrix[6], h = matrix[7], i = matrix[8];
  const cofactors = [
    e * i - f * h, f * g - d * i, d * h - e * g,
    c0 * h - b * i, a * i - c0 * g, b * g - a * h,
    b * f - c0 * e, c0 * d - a * f, a * e - b * d,
  ];
  const determinant = a * cofactors[0] + b * cofactors[1] + c0 * cofactors[2];
  const inverse = Math.abs(determinant) > 1e-10
    ? [cofactors[0], cofactors[3], cofactors[6], cofactors[1], cofactors[4], cofactors[7],
      cofactors[2], cofactors[5], cofactors[8]].map(value => value / determinant)
    : null;
  const project = (matrix3, x, y) => {
    const px = x * 2 - 1, py = 1 - y * 2;
    const qx = matrix3[0] * px + matrix3[1] * py + matrix3[2];
    const qy = matrix3[3] * px + matrix3[4] * py + matrix3[5];
    const qz = matrix3[6] * px + matrix3[7] * py + matrix3[8];
    if (!Number.isFinite(qz) || Math.abs(qz) < 1e-10) return { x: NaN, y: NaN };
    return { x: qx / qz * 0.5 + 0.5, y: 0.5 - qy / qz * 0.5 };
  };
  return {
    sourceToOutput: (x, y) => {
      const point = distortFov(x, y, true);
      return inverse && Number.isFinite(point.x) && Number.isFinite(point.y)
        ? project(inverse, point.x, point.y) : point;
    },
    outputToSource: (x, y) => {
      const point = project(matrix, x, y);
      if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return { x, y };
      return distortFov(point.x, point.y);
    },
  };
}
