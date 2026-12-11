// TrueScene Studio — RAW loader (DNG, NEF, CR3, CR2, ARW, RAF, ORF, RW2 …)
// npm install libraw-wasm   (LibRaw compiled to WebAssembly; decodes in its own Web Worker)
// Without a bundler, point this import at the package's built file inside node_modules.
import LibRaw from './node_modules/libraw-wasm/dist/index.js';

export const RAW_EXT = ['dng', 'nef', 'nrw', 'cr2', 'cr3', 'crw', 'arw', 'raf', 'orf', 'rw2', 'pef', 'srw', 'raw', 'rwl', '3fr', 'iiq'];
export const isRaw = name => RAW_EXT.includes(name.split('.').pop().toLowerCase());

// Decodes a RAW file and sends 16-bit pixels to the render worker (keeps highlight headroom).
export async function loadRaw(file, worker) {
  const raw = new LibRaw();
  // Setting names follow the libraw-wasm readme; check them against the version you install.
  await raw.open(new Uint8Array(await file.arrayBuffer()), { outputBps: 16, useCameraWb: true, noAutoBright: true });
  const meta = await raw.metadata();
  const img = await raw.imageData();
  const width = img.width ?? meta.width, height = img.height ?? meta.height;
  let data = img.data ?? img;
  let channels = data.length / (width * height);
  if (channels === 6 || channels === 8) { // 16-bit samples delivered as bytes
    data = new Uint16Array(data.buffer, data.byteOffset, data.length / 2); channels /= 2; }
  const max = data instanceof Uint16Array ? 65535 : 255;
  worker.postMessage({ type: 'imageRaw', width, height, channels, max, data }, [data.buffer]);
  return meta; // camera, lens, ISO, etc. for an info panel
}
