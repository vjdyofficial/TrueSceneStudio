// TrueScene Studio — AI subject masks for Depth of Field, Subject Mask, and Motion Blur
let segmentWorker;
let requestSequence = 0;
const pendingSegments = new Map();

function getSegmentWorker() {
  if (segmentWorker) return segmentWorker;
  const worker = new Worker(
    new URL("./truescene-dof-worker.js", window.location.href),
  );
  worker.addEventListener("message", ({ data }) => {
    const pending = pendingSegments.get(data.requestId);
    if (!pending) return;
    pendingSegments.delete(data.requestId);
    if (data.error) pending.reject(new Error(data.error));
    else pending.resolve(data.mask);
  });
  worker.addEventListener("error", (event) => {
    segmentWorker = null;
    for (const pending of pendingSegments.values()) pending.reject(event.error || new Error(event.message));
    pendingSegments.clear();
  });
  segmentWorker = worker;
  return worker;
}

export async function segmentSubjectMask(
  bitmap,
  model = "deeplab_v3.tflite",
  { dominant = false } = {},
) {
  if (!/^[\w.-]+\.tflite$/i.test(model))
    throw new Error("Choose a valid model file from ./models.");
  const image = await createImageBitmap(bitmap);
  const requestId = ++requestSequence;
  return new Promise((resolve, reject) => {
    pendingSegments.set(requestId, {
      resolve: (mask) => resolve(mask),
      reject,
    });
    try {
      getSegmentWorker().postMessage(
        { requestId, model, dominant, bitmap: image },
        [image],
      );
    } catch (error) {
      pendingSegments.delete(requestId);
      image.close();
      reject(error);
    }
  });
}

// Asks the render worker for a small copy of the photo, finds the subject, sends the mask back.
export async function detectSubject(worker, model, isCurrent = () => true, returnMask = false) {
  const preview = await new Promise((resolve, reject) => {
    const onMsg = ({ data: message }) => {
      if (message.type === "error") {
        if (message.requestId) return;
        worker.removeEventListener("message", onMsg);
        reject(new Error(message.message || "Subject preview failed."));
        return;
      }
      if (message.type !== "preview") return;
      worker.removeEventListener("message", onMsg);
      if (message.error) {
        reject(new Error(message.error));
        return;
      }
      resolve(message);
    };
    worker.addEventListener("message", onMsg);
    worker.postMessage({ type: "preview", size: 512 });
  });
  if (!isCurrent()) return null;
  const bitmap = await createImageBitmap(
    new ImageData(preview.data, preview.width, preview.height),
  );
  try {
    const mask = await segmentSubjectMask(bitmap, model);
    if (!isCurrent()) return null;
    const returned = returnMask ? mask.data.slice() : null;
    worker.postMessage(
      {
        type: "mask",
        maskKind: "depth",
        width: mask.width,
        height: mask.height,
        data: mask.data,
      },
      [mask.data.buffer],
    );
    return returned
      ? { width: mask.width, height: mask.height, data: returned }
      : null;
  } finally {
    bitmap.close();
  }
}
