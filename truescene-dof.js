// TrueScene Studio — AI subject mask for Depth of Field (MediaPipe Image Segmenter)
// npm install @mediapipe/tasks-vision
// Model: put deeplab_v3.tflite in ./models/ (any subject: people, pets, cars …)
import { FilesetResolver, ImageSegmenter } from './node_modules/@mediapipe/tasks-vision/vision_bundle.mjs';

let segmenter;
async function getSegmenter() {
  if (!segmenter) {
    const files = await FilesetResolver.forVisionTasks('./node_modules/@mediapipe/tasks-vision/wasm');
    segmenter = await ImageSegmenter.createFromOptions(files, {
      baseOptions: { modelAssetPath: './models/deeplab_v3.tflite', delegate: 'GPU' },
      runningMode: 'IMAGE', outputConfidenceMasks: true, outputCategoryMask: false
    });
  }
  return segmenter;
}

// Asks the render worker for a small copy of the photo, finds the subject, sends the mask back.
export async function detectSubject(worker) {
  const preview = await new Promise(resolve => {
    const onMsg = ({ data: m }) => { if (m.type === 'preview') { worker.removeEventListener('message', onMsg); resolve(m); } };
    worker.addEventListener('message', onMsg);
    worker.postMessage({ type: 'preview', size: 512 });
  });
  const bitmap = await createImageBitmap(new ImageData(preview.data, preview.width, preview.height));
  const result = (await getSegmenter()).segment(bitmap);
  const mask = result.confidenceMasks[0]; // category 0 = background
  const bg = mask.getAsFloat32Array(), fg = new Float32Array(bg.length);
  for (let i = 0; i < bg.length; i++) fg[i] = 1 - bg[i];
  worker.postMessage({ type: 'mask', width: mask.width, height: mask.height, data: fg }, [fg.buffer]);
  result.close(); bitmap.close();
}
