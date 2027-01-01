const { parentPort, workerData } = require("node:worker_threads");
const path = require("node:path");

const MODEL_PATH = path.join(
  __dirname,
  "models",
  "rtmdet-ins_s_ligero_fp32.onnx",
);
const MODEL_SIZE = 640;
const MASK_THRESHOLD = 0.5;

async function run() {
  const { width, height, image: imageBuffer } = workerData;
  const pixels = width * height;
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1 ||
    pixels > 40_000_000 ||
    imageBuffer.byteLength !== pixels * 4
  )
    throw new Error("The image dimensions or pixel data are invalid.");

  const scale = Math.min(MODEL_SIZE / width, MODEL_SIZE / height);
  const resizedWidth = Math.max(1, Math.round(width * scale));
  const resizedHeight = Math.max(1, Math.round(height * scale));
  const left = Math.floor((MODEL_SIZE - resizedWidth) / 2);
  const top = Math.floor((MODEL_SIZE - resizedHeight) / 2);
  const right = MODEL_SIZE - resizedWidth - left;
  const bottom = MODEL_SIZE - resizedHeight - top;
  const sharp = require("sharp");
  const ort = require("onnxruntime-node");
  const inputImage = await sharp(Buffer.from(imageBuffer), {
    raw: { width, height, channels: 4 },
  })
    .resize(resizedWidth, resizedHeight)
    .extend({
      top,
      bottom,
      left,
      right,
      background: { r: 114, g: 114, b: 114, alpha: 255 },
    })
    .removeAlpha()
    .raw()
    .toBuffer();

  const input = new Float32Array(3 * MODEL_SIZE * MODEL_SIZE);
  const planeSize = MODEL_SIZE * MODEL_SIZE;
  for (let pixel = 0; pixel < planeSize; pixel++) {
    const offset = pixel * 3;
    input[pixel] = inputImage[offset] / 255;
    input[planeSize + pixel] = inputImage[offset + 1] / 255;
    input[planeSize * 2 + pixel] = inputImage[offset + 2] / 255;
  }

  parentPort.postMessage({
    type: "progress",
    message: "Detecting subject with the bundled ONNX model…",
  });
  const session = await ort.InferenceSession.create(MODEL_PATH, {
    executionProviders: ["cpu"],
  });
  try {
    const inputName = session.inputNames?.[0];
    const inputMetadata = session.inputMetadata?.find(
      (item) => item.name === inputName,
    );
    if (
      session.inputNames?.length !== 1 ||
      inputMetadata?.type !== "float32" ||
      inputMetadata.shape?.join(",") !== "1,3,640,640"
    )
      throw new Error("The bundled subject model has an unsupported input format.");

    const outputs = await session.run({
      [inputName]: new ort.Tensor("float32", input, [
        1,
        3,
        MODEL_SIZE,
        MODEL_SIZE,
      ]),
    });
    const detections = outputs.dets;
    const masks = outputs.masks;
    const detectionLabels = outputs.labels;
    if (
      !detections ||
      !masks ||
      !detectionLabels ||
      detections.dims.length !== 3 ||
      detections.dims[0] !== 1 ||
      detections.dims[2] !== 5 ||
      masks.dims.length !== 4 ||
      masks.dims[0] !== 1 ||
      masks.dims[1] !== detections.dims[1] ||
      detectionLabels.data.length !== detections.dims[1]
    )
      throw new Error("The bundled subject model returned an unsupported output format.");

    const count = detections.dims[1];
    const maskHeight = masks.dims[2];
    const maskWidth = masks.dims[3];
    let selected = -1;
    let highestScore = 0;
    for (let index = 0; index < count; index++) {
      const offset = index * 5;
      const x0 = detections.data[offset];
      const y0 = detections.data[offset + 1];
      const x1 = detections.data[offset + 2];
      const y1 = detections.data[offset + 3];
      const score = detections.data[offset + 4];
      if (
        !Number.isFinite(score) ||
        score <= highestScore ||
        !Number.isFinite(x0) ||
        !Number.isFinite(y0) ||
        !Number.isFinite(x1) ||
        !Number.isFinite(y1) ||
        x1 <= x0 ||
        y1 <= y0
      )
        continue;
      selected = index;
      highestScore = score;
    }
    if (selected < 0)
      throw new Error("The ONNX model did not detect a subject in this image.");

    const mask = new Uint8Array(maskWidth * maskHeight);
    const maskOffset = selected * mask.length;
    for (let index = 0; index < mask.length; index++) {
      const logit = Math.max(-16, Math.min(16, masks.data[maskOffset + index]));
      const probability = 1 / (1 + Math.exp(-logit));
      mask[index] = probability >= MASK_THRESHOLD
        ? Math.round(probability * 255)
        : 0;
    }

    const modelMask = await sharp(Buffer.from(mask), {
      raw: { width: maskWidth, height: maskHeight, channels: 1 },
    })
      .resize(MODEL_SIZE, MODEL_SIZE)
      .greyscale()
      .raw()
      .toBuffer();
    const scaledMask = await sharp(modelMask, {
      raw: { width: MODEL_SIZE, height: MODEL_SIZE, channels: 1 },
    })
      .extract({ left, top, width: resizedWidth, height: resizedHeight })
      .resize(width, height)
      .greyscale()
      .raw()
      .toBuffer();
    const result = Uint8Array.from(scaledMask);
    parentPort.postMessage(
      { type: "result", width, height, data: result },
      [result.buffer],
    );
  } finally {
    await session.release();
  }
}

run()
  .catch((error) => {
    parentPort.postMessage({
      type: "error",
      message: error?.message || String(error),
    });
  })
  .finally(() => parentPort.close());
