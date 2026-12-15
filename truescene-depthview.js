// 3D depth preview (drag to rotate). Green plane = Near (sharp), orange plane = Far (full blur).
export function depthView(host, worker, snapshot) {
  const cv = document.createElement('canvas'); cv.width = 320; cv.height = 220;
  cv.style.cssText = 'width:100%;background:#111;border-radius:4px;touch-action:none;cursor:grab';
  host.append(cv);
  const g = cv.getContext('2d'), panel = host.closest('details');
  let map, colors, near = 0, far = 1, yaw = -0.7, pitch = 0.25, last;

  function draw() {
    g.clearRect(0, 0, 320, 220);
    if (!map) { g.fillStyle = '#888'; g.fillText('Waiting for subject mask…', 90, 112); return; }
    const { width: w, height: h, data } = map, asp = w / h;
    const sx = asp > 1 ? 1 : asp, sy = asp > 1 ? 1 / asp : 1;
    const project = (x, y, z) => { // x,y: -1..1, z: depth 0..1
      const zz = (z - 0.5) * 1.4, c = Math.cos(yaw), s = Math.sin(yaw), x1 = x * sx * c + zz * s, z1 = -x * sx * s + zz * c;
      const y1 = y * sy * Math.cos(pitch) - z1 * Math.sin(pitch), z2 = y * sy * Math.sin(pitch) + z1 * Math.cos(pitch);
      const f = 3 / (3 + z2); return [160 + x1 * f * 95, 110 + y1 * f * 95, z2];
    };
    const pts = [];
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const k = (j * w + i) * 4;
      pts.push([...project((i / (w - 1 || 1)) * 2 - 1, (j / (h - 1 || 1)) * 2 - 1, data[k] / 255), k]);
    }
    pts.sort((a, b) => b[2] - a[2]);
    for (const [x, y, , k] of pts) {
      g.fillStyle = colors ? `rgb(${colors[k]},${colors[k + 1]},${colors[k + 2]})` : '#ccc';
      g.fillRect(x, y, 2.5, 2.5);
    }
    for (const [z, col, name] of [[near, '#3c6', 'Near'], [far, '#f93', 'Far']]) {
      const q = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => project(x, y, z));
      g.beginPath(); q.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y)); g.closePath();
      g.fillStyle = col + '2'; g.fill(); g.strokeStyle = col; g.stroke();
      g.fillStyle = col; g.fillText(name, q[0][0], q[0][1] - 3);
    }
  }
  const request = () => { if (panel.open) worker.postMessage({ type: 'depthMap' }); };
  worker.addEventListener('message', async ({ data: m }) => {
    if (m.type !== 'depth' || document.body.dataset.fileOpen !== 'true') return;
    map = m;
    let bitmap;
    try {
      ({ bitmap } = await snapshot(256));
      if (document.body.dataset.fileOpen !== 'true') return;
      const c = new OffscreenCanvas(m.width, m.height).getContext('2d');
      c.drawImage(bitmap, 0, 0, m.width, m.height);
      colors = c.getImageData(0, 0, m.width, m.height).data; draw();
    } catch (error) {
      if (document.body.dataset.fileOpen === 'true') console.error('Depth preview refresh failed:', error);
    } finally {
      bitmap?.close();
    }
  });
  panel.addEventListener('toggle', request);
  cv.onpointerdown = e => { cv.setPointerCapture(e.pointerId); last = e; };
  cv.onpointermove = e => {
    if (!last) return;
    yaw += (e.clientX - last.clientX) * 0.01;
    pitch = Math.max(-1.2, Math.min(1.2, pitch + (e.clientY - last.clientY) * 0.01));
    last = e; draw();
  };
  cv.onpointerup = () => { last = null; };
  draw();
  return { request, range(n, f) { near = n; far = f; draw(); } };
}
