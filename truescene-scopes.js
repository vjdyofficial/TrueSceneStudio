// sRGB -> linear, precomputed once (was a pow() per pixel)
const LIN_TABLE = Float32Array.from({ length: 256 }, (_, i) => { const v = i / 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; });
// TrueScene Studio — histogram and color space (vectorscope) from a small rendered snapshot
export function drawScopes(bitmap, histSvg, vecCanvas) {
  const w = bitmap.width, h = bitmap.height, g0 = new OffscreenCanvas(w, h).getContext('2d');
  g0.drawImage(bitmap, 0, 0); const d = g0.getImageData(0, 0, w, h).data;
  const H = [0, 1, 2, 3].map(() => new Uint32Array(256));
  const S = vecCanvas.width, V = new Float32Array(S * S * 3);
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i], g = d[i + 1], b = d[i + 2];
    H[0][r]++; H[1][g]++; H[2][b]++; H[3][(r * 54 + g * 183 + b * 19) >> 8]++;
    const cb = (-.169 * r - .331 * g + .5 * b) / 255, cr = (.5 * r - .419 * g - .081 * b) / 255;
    const x = (S / 2 + cb * S * .9) | 0, y = (S / 2 - cr * S * .9) | 0, k = (y * S + x) * 3;
    V[k] += r * .15; V[k + 1] += g * .15; V[k + 2] += b * .15;
  }
  // Histogram (SVG): R, G, B blended with screen, luminance in gray, quarter grid and tone labels
  const HW = histSvg.clientWidth || 256, HH = histSvg.clientHeight || 100, top = 4, bot = HH - 14;
  let max = 1; for (const c of H) for (let i = 2; i < 254; i++) max = Math.max(max, c[i]);
  const path = c => `M0 ${bot} ` + Array.from(c, (n, i) => `L${(i / 255 * HW).toFixed(1)} ${(bot - Math.min(1, n / max) * (bot - top)).toFixed(1)}`).join(' ') + ` L${HW} ${bot}Z`;
  const cols = ['#e04848', '#3fc85a', '#4a78f0', '#bbbbbb'];
  histSvg.setAttribute('viewBox', `0 0 ${HW} ${HH}`);
  histSvg.innerHTML = [1, 2, 3].map(q => `<line x1="${q * HW / 4}" y1="${top}" x2="${q * HW / 4}" y2="${bot}" stroke="#ffffff22"/>`).join('')
    + H.map((c, i) => `<path d="${path(c)}" fill="${cols[i]}" fill-opacity="${i < 3 ? .55 : .3}" style="mix-blend-mode:screen"/>`).join('')
    + ['Shadows', 'Midtones', 'Highlights'].map((t, i) => `<text x="${[4, HW / 2, HW - 4][i]}" y="${HH - 3}" text-anchor="${['start', 'middle', 'end'][i]}" font-size="9" fill="#999">${t}</text>`).join('');
  // Vectorscope: hue = angle, saturation = distance from center
  const vg = vecCanvas.getContext('2d'), img = vg.createImageData(S, S);
  for (let i = 0, j = 0; i < V.length; i += 3, j += 4) {
    img.data[j] = Math.min(255, V[i] + 20); img.data[j + 1] = Math.min(255, V[i + 1] + 20); img.data[j + 2] = Math.min(255, V[i + 2] + 22); img.data[j + 3] = 255; }
  vg.putImageData(img, 0, 0);
  vg.strokeStyle = 'rgba(255,255,255,.25)'; vg.beginPath(); vg.arc(S / 2, S / 2, S * .45, 0, Math.PI * 2);
  vg.moveTo(S / 2, S / 2); vg.lineTo(S / 2 - S * .2, S / 2 - S * .38); vg.stroke(); // skin tone line
}

// CIE 1931 xy chromaticity diagram: spectral locus, gamut triangles, and the photo's colors
const LOCUS = [[.1741,.005],[.1566,.0177],[.144,.0297],[.1241,.0578],[.0913,.1327],[.0454,.295],[.0082,.5384],[.0139,.7502],
  [.0743,.8338],[.1547,.8059],[.2296,.7543],[.3016,.6923],[.3731,.6245],[.4441,.5547],[.5125,.4866],[.5752,.4242],[.627,.3725],[.6915,.3083],[.719,.2809],[.7347,.2653]];
export const GAMUTS = {
  sRGB: { p: [[.64,.33],[.3,.6],[.15,.06]], c: '#ffffff' },
  'Adobe RGB': { p: [[.64,.33],[.21,.71],[.15,.06]], c: '#ff8a3d' },
  'Display P3': { p: [[.68,.32],[.265,.69],[.15,.06]], c: '#4fd1c5' },
  'ProPhoto RGB': { p: [[.7347,.2653],[.1596,.8404],[.0366,.0001]], c: '#b57bff' }
};
export function drawCIE(bitmap, canvas, svg) { // colored points on canvas, diagram + labels in SVG
  const W = canvas.width, H = canvas.height, g = canvas.getContext('2d'), X = x => 14 + x / .8 * (W - 20), Y = y => H - 14 - y / .9 * (H - 20);
  const w = bitmap.width, h = bitmap.height, c0 = new OffscreenCanvas(w, h).getContext('2d'); c0.drawImage(bitmap, 0, 0);
  const d = c0.getImageData(0, 0, w, h).data, LIN = LIN_TABLE;
  g.fillStyle = '#111'; g.fillRect(0, 0, W, H);
  for (let i = 0; i < d.length; i += 8) { // sRGB -> XYZ (D65) -> xy
    const r = LIN[d[i]], gg = LIN[d[i + 1]], b = LIN[d[i + 2]];
    const Xc = .4124 * r + .3576 * gg + .1805 * b, Yc = .2126 * r + .7152 * gg + .0722 * b, Zc = .0193 * r + .1192 * gg + .9505 * b, s = Xc + Yc + Zc;
    if (s < 1e-4) continue; g.fillStyle = `rgba(${d[i]},${d[i + 1]},${d[i + 2]},.35)`; g.fillRect(X(Xc / s), Y(Yc / s), 1.5, 1.5);
  }
  if (svg && !svg.dataset.ready) cieSvg(svg, W, H, X, Y);
}
function cieSvg(svg, W, H, X, Y) { // drawn once: spectral locus, axes, gamut triangles, D65
  const poly = pts => pts.map(([x, y]) => `${X(x).toFixed(1)},${Y(y).toFixed(1)}`).join(' ');
  let s = `<polygon points="${poly(LOCUS)}" fill="none" stroke="#ffffff88"/>`;
  [0, .2, .4, .6, .8].forEach(t => s += `<text x="${X(t)}" y="${H - 2}" font-size="8" fill="#777" text-anchor="middle">${t}</text>`);
  [.2, .4, .6, .8].forEach(t => s += `<text x="2" y="${Y(t) + 3}" font-size="8" fill="#777">${t}</text>`);
  Object.entries(GAMUTS).forEach(([n, { p, c }], i) => s += `<polygon points="${poly(p)}" fill="none" stroke="${c}"/>`
    + `<text x="${W - 4}" y="${10 + i * 11}" font-size="9" fill="${c}" text-anchor="end">${n}</text>`);
  s += `<circle cx="${X(.3127)}" cy="${Y(.329)}" r="3" fill="none" stroke="#fff"/><text x="${X(.3127) + 5}" y="${Y(.329) + 3}" font-size="8" fill="#ccc">D65</text>`;
  svg.innerHTML = s; svg.dataset.ready = 1;
}
