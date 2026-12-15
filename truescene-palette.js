const TARGETS = [
  { name: 'Vibrant', saturation: 0.78, luminance: 0.5, vibrant: true },
  { name: 'Muted', saturation: 0.24, luminance: 0.5, vibrant: false },
  { name: 'Dark Vibrant', saturation: 0.78, luminance: 0.25, vibrant: true, dark: true },
  { name: 'Light Vibrant', saturation: 0.78, luminance: 0.75, vibrant: true, light: true },
  { name: 'Dark Muted', saturation: 0.24, luminance: 0.25, vibrant: false, dark: true },
  { name: 'Light Muted', saturation: 0.24, luminance: 0.75, vibrant: false, light: true },
];

function hsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), delta = max - min;
  const luminance = (max + min) / 2;
  if (!delta) return { hue: 0, saturation: 0, luminance };
  const saturation = delta / (1 - Math.abs(2 * luminance - 1));
  const hue = max === r ? 60 * (((g - b) / delta) % 6)
    : max === g ? 60 * ((b - r) / delta + 2)
      : 60 * ((r - g) / delta + 4);
  return { hue: (hue + 360) % 360, saturation, luminance };
}

const hex = (r, g, b) => `#${[r, g, b].map(v => Math.round(v).toString(16).padStart(2, '0')).join('').toUpperCase()}`;
const paletteSize = count => [8, 16, 24].includes(Number(count)) ? Number(count) : 8;

export function extractPalette(bitmap, seed = 1, count = 8) {
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.drawImage(bitmap, 0, 0);
  const pixels = context.getImageData(0, 0, bitmap.width, bitmap.height).data;
  const pixelCount = pixels.length / 4;
  if (!pixelCount) throw new Error('The rendered image has no pixels to sample.');

  let randomState = (Math.trunc(Number(seed) || 0) >>> 0) || 0x6d2b79f5;
  const random = () => {
    randomState ^= randomState << 13;
    randomState ^= randomState >>> 17;
    randomState ^= randomState << 5;
    return (randomState >>> 0) / 4294967296;
  };
  const bins = new Map(), sampleCount = Math.min(pixelCount, 12000);
  for (let i = 0; i < sampleCount; i++) {
    const offset = Math.floor(random() * pixelCount) * 4;
    if (pixels[offset + 3] < 128) continue;
    const r = pixels[offset], g = pixels[offset + 1], b = pixels[offset + 2];
    const key = `${r >> 3},${g >> 3},${b >> 3}`;
    const bin = bins.get(key) || { count: 0, r: 0, g: 0, b: 0 };
    bin.count++;
    bin.r += r; bin.g += g; bin.b += b;
    bins.set(key, bin);
  }
  const colors = [...bins].map(([key, bin]) => {
    const r = bin.r / bin.count, g = bin.g / bin.count, b = bin.b / bin.count;
    return { key, count: bin.count, r, g, b, hex: hex(r, g, b), ...hsl(r, g, b) };
  });
  if (!colors.length) throw new Error('The rendered image has no visible pixels to sample.');

  const dominant = colors.reduce((best, color) => color.count > best.count ? color : best);
  const selected = new Set([dominant.key]);
  const swatches = [{ name: 'Dominant', hex: dominant.hex, population: dominant.count, luminance: dominant.luminance }];
  for (const target of TARGETS) {
    let candidates = colors.filter(color =>
      (target.vibrant ? color.saturation >= 0.5 : color.saturation < 0.5) &&
      (!target.dark || color.luminance <= 0.4) &&
      (!target.light || color.luminance >= 0.6));
    if (!candidates.length) candidates = colors;
    const unused = candidates.filter(color => !selected.has(color.key));
    if (unused.length) candidates = unused;
    const best = candidates.reduce((choice, color) => {
      const score = color.count / sampleCount * 0.22 +
        (1 - Math.abs(color.saturation - target.saturation)) * 0.43 +
        (1 - Math.abs(color.luminance - target.luminance)) * 0.35;
      return !choice || score > choice.score ? { color, score } : choice;
    }, null).color;
    selected.add(best.key);
    swatches.push({ name: target.name, hex: best.hex, population: best.count, luminance: best.luminance });
  }
  const selectedColors = swatches.map(swatch => swatch.hex.slice(1).match(/.{2}/g).map(value => parseInt(value, 16)));
  for (let i = swatches.length; i < paletteSize(count); i++) {
    const unused = colors.filter(color => !selected.has(color.key));
    const candidates = unused.length ? unused : colors;
    const best = candidates.reduce((choice, color) => {
      let nearest = Infinity;
      for (const [r, g, b] of selectedColors) {
        const dr = color.r - r, dg = color.g - g, db = color.b - b;
        nearest = Math.min(nearest, dr * dr + dg * dg + db * db);
      }
      const score = Math.sqrt(nearest) / 441.67 * 0.78 + color.count / sampleCount * 0.22;
      return !choice || score > choice.score ? { color, score } : choice;
    }, null).color;
    selected.add(best.key);
    selectedColors.push([best.r, best.g, best.b]);
    swatches.push({ name: `Color ${i + 1}`, hex: best.hex, population: best.count, luminance: best.luminance });
  }
  return swatches;
}

function hslHex(hue, saturation, luminance) {
  const chroma = (1 - Math.abs(2 * luminance - 1)) * saturation;
  const x = chroma * (1 - Math.abs((hue / 60) % 2 - 1));
  const m = luminance - chroma / 2;
  const [r, g, b] = hue < 60 ? [chroma, x, 0] : hue < 120 ? [x, chroma, 0]
    : hue < 180 ? [0, chroma, x] : hue < 240 ? [0, x, chroma]
      : hue < 300 ? [x, 0, chroma] : [chroma, 0, x];
  return hex((r + m) * 255, (g + m) * 255, (b + m) * 255);
}

export function customPalette(baseColor = '#4A78F0', count = 8) {
  if (!/^#[\da-f]{6}$/i.test(baseColor)) throw new Error('Choose a valid six-digit base color.');
  const size = paletteSize(count);
  const rgb = baseColor.slice(1).match(/.{2}/g).map(value => parseInt(value, 16));
  const base = hsl(...rgb);
  const harmony = [0, 30, -30, 150, 180, 210];
  const tones = [0.34, 0.46, 0.58, 0.7, 0.8, 0.4, 0.62, 0.76];
  return Array.from({ length: size }, (_, i) => {
    const color = i === 0 ? baseColor.toUpperCase() : hslHex(
      (base.hue + harmony[(i - 1) % harmony.length] + Math.floor((i - 1) / harmony.length) * 9 + 360) % 360,
      Math.min(0.9, Math.max(0.42, base.saturation || 0.62)),
      tones[(i - 1) % tones.length],
    );
    const luminance = i === 0 ? base.luminance : tones[(i - 1) % tones.length];
    return { name: `Custom ${i + 1}`, hex: color, population: 0, luminance };
  });
}
