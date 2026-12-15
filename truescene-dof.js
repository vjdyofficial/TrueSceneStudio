// TrueScene Studio — AI subject masks for Depth of Field, Subject Mask, and Motion Blur
// npm install @mediapipe/tasks-vision
// Model: put deeplab_v3.tflite in ./models/ (any subject: people, pets, cars …)
import { FilesetResolver, ImageSegmenter } from './node_modules/@mediapipe/tasks-vision/vision_bundle.mjs';

let segmenter, activeModel;
async function getSegmenter(model = 'deeplab_v3.tflite') {
  if (!/^[\w.-]+\.tflite$/i.test(model)) throw new Error('Choose a valid model file from ./models.');
  if (segmenter && activeModel !== model) {
    segmenter.close();
    segmenter = null;
  }
  if (!segmenter) {
    const files = await FilesetResolver.forVisionTasks('./node_modules/@mediapipe/tasks-vision/wasm');
    segmenter = await ImageSegmenter.createFromOptions(files, {
      baseOptions: { modelAssetPath: `./models/${model}`, delegate: 'GPU' },
      runningMode: 'IMAGE', outputConfidenceMasks: true, outputCategoryMask: false
    });
    activeModel = model;
  }
  return segmenter;
}

// Asks the render worker for a small copy of the photo, finds the subject, sends the mask back.
export async function detectSubject(worker, model, isCurrent = () => true, returnMask = false) {
  const preview = await new Promise((resolve, reject) => {
    const onMsg = ({ data: m }) => {
      if (m.type === 'error') {
        worker.removeEventListener('message', onMsg);
        reject(new Error(m.message || 'Subject preview failed.'));
        return;
      }
      if (m.type !== 'preview') return;
      worker.removeEventListener('message', onMsg);
      if (m.error) { reject(new Error(m.error)); return; }
      resolve(m);
    };
    worker.addEventListener('message', onMsg);
    worker.postMessage({ type: 'preview', size: 512 });
  });
  if (!isCurrent()) return null;
  const bitmap = await createImageBitmap(new ImageData(preview.data, preview.width, preview.height));
  let result;
  try {
    result = (await getSegmenter(model)).segment(bitmap);
    const masks = result.confidenceMasks;
    if (!masks?.length) throw new Error('The selected model did not return a confidence mask.');
    const confidence = masks[0].getAsFloat32Array(), fg = new Uint8Array(confidence.length);
    const singleSubjectMask = masks.length === 1; // Binary selfie models return subject confidence; multiclass masks start with background.
    for (let i = 0; i < fg.length; i++) {
      const subject = singleSubjectMask ? confidence[i] : 1 - confidence[i];
      fg[i] = Math.round(subject * 255);
    }
    if (!isCurrent()) return null;
    const returned = returnMask ? fg.slice() : null;
    worker.postMessage({ type: 'mask', maskKind: 'depth', width: masks[0].width, height: masks[0].height, data: fg }, [fg.buffer]);
    return returned ? { width: masks[0].width, height: masks[0].height, data: returned } : null;
  } finally {
    result?.close();
    bitmap.close();
  }
}
