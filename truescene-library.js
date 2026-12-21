// TrueScene Studio — files on disk (Electron nodeIntegration): per-image edits, LUT library, open by path, export folder
const req = globalThis.require, fs = req('fs'), fsp = fs.promises, path = req('path'), os = req('os');
const appData = process.env.APPDATA
  || (process.platform === 'darwin' ? path.join(os.homedir(), 'Library', 'Application Support') : path.join(os.homedir(), '.config'));
export const ROOT = path.join(appData, 'TrueScene Studio'), EDITS = path.join(ROOT, 'edits'), LUTS = path.join(ROOT, 'luts'), BRUSH_MASKS = path.join(ROOT, 'brush-masks'), LMC_CONFIGS = path.join(ROOT, 'lmc-configs');
export const DEFAULT_EXPORT = path.join(os.homedir(), 'Documents', 'VJDY Official', 'Truescene', 'Exported');
for (const d of [EDITS, LUTS, BRUSH_MASKS, LMC_CONFIGS]) fs.mkdirSync(d, { recursive: true });

// Edits: <appData>/TrueScene Studio/edits/<image name>.json — current params + up to 30 earlier versions
const editPath = name => path.join(EDITS, `${name}.json`);
export async function loadEdits(name) {
  try { return JSON.parse(await fsp.readFile(editPath(name), 'utf8')); } catch { return null; }
}
export async function saveEdits(name, params) {
  const prev = await loadEdits(name);
  const history = prev ? [{ time: prev.updated, params: prev.params }, ...(prev.history || [])].slice(0, 30) : [];
  await fsp.writeFile(editPath(name), JSON.stringify({ image: name, updated: new Date().toISOString(), params, history }));
}
export async function rollback(name, steps = 1) { // params from `steps` saves ago, or null
  return (await loadEdits(name))?.history?.[steps - 1]?.params || null;
}

// Mask files use BMSK, uint32 width/height, then one byte per pixel.
const maskExtensions = { brush: '.bmsk', depth: '.bmskd', subject: '.bmsks' };
const brushMaskPath = (name, kind = 'brush') => {
  const extension = maskExtensions[kind];
  if (!extension) throw new Error(`Unknown brush mask type: ${kind}`);
  return path.join(BRUSH_MASKS, `${path.basename(String(name), path.extname(String(name)))}${extension}`);
};
export async function loadBrushMask(name, kind = 'brush') {
  const file = brushMaskPath(name, kind);
  try {
    const data = await fsp.readFile(file);
    if (data.length < 12 || data.toString('ascii', 0, 4) !== 'BMSK') throw new Error('Invalid brush mask header');
    const width = data.readUInt32LE(4), height = data.readUInt32LE(8);
    if (!width || !height || width > 4096 || height > 4096 || data.length !== 12 + width * height)
      throw new Error('Invalid brush mask dimensions');
    return { width, height, alpha: new Uint8ClampedArray(data.buffer, data.byteOffset + 12, width * height).slice() };
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
}
export async function saveBrushMask(name, width, height, alpha, kind = 'brush') {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1
      || width > 4096 || height > 4096 || alpha.length !== width * height)
    throw new Error('Invalid brush mask dimensions or data');
  const file = brushMaskPath(name, kind);
  const data = Buffer.allocUnsafe(12 + alpha.length);
  data.write('BMSK', 0, 'ascii');
  data.writeUInt32LE(width, 4); data.writeUInt32LE(height, 8);
  Buffer.from(alpha.buffer, alpha.byteOffset, alpha.byteLength).copy(data, 12);
  await fsp.writeFile(file, data);
}

// LUT library: imported .cube files are copied to <appData>/TrueScene Studio/luts/
export const listLuts = async () => (await fsp.readdir(LUTS)).filter(f => /\.cube$/i.test(f)).sort();
export async function importLut(file) { await fsp.writeFile(path.join(LUTS, file.name), Buffer.from(await file.arrayBuffer())); return file.name; }
export const readLut = name => fsp.readFile(path.join(LUTS, name), 'utf8');
export const removeLut = name => fsp.unlink(path.join(LUTS, name));

// Keep source XML outside localStorage so large camera configs cannot exhaust browser storage.
const lmcConfigPath = name => {
  const file = path.basename(String(name));
  if (!/^lmc-[\w.-]+\.xml$/i.test(file)) throw new Error('Invalid LMC config file name');
  return path.join(LMC_CONFIGS, file);
};
export async function saveLmcConfig(name, text) {
  if (typeof text !== 'string' || !text.trim()) throw new Error('LMC config XML is empty');
  await fsp.writeFile(lmcConfigPath(name), text, 'utf8');
  return path.basename(name);
}
export const readLmcConfig = name => fsp.readFile(lmcConfigPath(name), 'utf8');
export const removeLmcConfig = name => fsp.unlink(lmcConfigPath(name));

// Open an image straight from a path on disk (keeps the file date for the watermark)
export async function fileFromPath(p) {
  const [buf, st] = await Promise.all([fsp.readFile(p), fsp.stat(p)]);
  return new File([buf], path.basename(p), { lastModified: st.mtimeMs });
}

// Export folder: the chosen one if it exists, otherwise the default (created if missing)
export function resolveDir(dir) {
  const d = dir && fs.existsSync(dir) ? dir : DEFAULT_EXPORT;
  fs.mkdirSync(d, { recursive: true }); return d;
}


// Supported image extensions shared by the library and batch export queue.
export const SUPPORTED_IMAGE_EXTENSIONS = [
  'jpg', 'jpeg', 'png', 'gif', 'bmp', 'heif', 'avif', 'webp', 'apng',
  'dng', 'nef', 'nrw', 'cr2', 'cr3', 'crw', 'arw', 'raf', 'orf',
  'rw2', 'pef', 'srw', 'raw', 'rwl', '3fr', 'iiq'
];
export const isSupportedImage = name =>
  SUPPORTED_IMAGE_EXTENSIONS.includes(path.extname(String(name)).slice(1).toLowerCase());

// Pick a stable display name without directory components.
export const imageBaseName = name => path.basename(String(name), path.extname(String(name)));
