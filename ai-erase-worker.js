const { parentPort, workerData } = require("node:worker_threads");

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const numericDimension = (value, fallback) =>
  Number.isInteger(value) && value > 0 ? value : fallback;

function gridStarts(length, tile, overlap) {
  const starts = [0];
  const step = tile - overlap * 2;
  while (starts.at(-1) + tile < length) starts.push(starts.at(-1) + step);
  return starts;
}

const tensorMetadata = (metadata, name) =>
  metadata.find((item) => item.name === name) || null;

async function run() {
  const {
    modelPath,
    width,
    height,
    image: imageBuffer,
    mask: maskBuffer,
    normalization,
    outputRange,
    threshold,
  } = workerData;
  const pixels = width * height;
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1 ||
    pixels > 40_000_000 ||
    imageBuffer.byteLength !== pixels * 4 ||
    maskBuffer.byteLength !== pixels
  )
    throw new Error("The image or mask dimensions are invalid or too large.");

  parentPort.postMessage({ type: "progress", progress: 0.02, message: "Loading local ONNX model…" });
  const ort = require("onnxruntime-node");
  const session = await ort.InferenceSession.create(modelPath, {
    executionProviders: ["cpu"],
  });
  const inputNames = session.inputNames || [];
  const inputMetadata = session.inputMetadata || [];
  if (inputNames.length !== 2)
    throw new Error("This model must have exactly two inputs: an RGB image and a removal mask.");

  const maskName = inputNames.find((name) => /mask|hole/i.test(name));
  const imageName = inputNames.find((name) => name !== maskName);
  if (!maskName || !imageName)
    throw new Error("Model inputs must identify one image tensor and one mask tensor.");

  const imageMetadata = tensorMetadata(inputMetadata, imageName);
  const maskMetadata = tensorMetadata(inputMetadata, maskName);
  const imageShape = imageMetadata?.shape;
  const maskShape = maskMetadata?.shape;
  if (
    imageMetadata?.type !== "float32" ||
    maskMetadata?.type !== "float32" ||
    !imageShape ||
    imageShape.length !== 4 ||
    (Number(imageShape[0]) > 0 && Number(imageShape[0]) !== 1) ||
    Number(imageShape[1]) !== 3 ||
    !maskShape ||
    maskShape.length !== 4 ||
    (Number(maskShape[0]) > 0 && Number(maskShape[0]) !== 1) ||
    Number(maskShape[1]) !== 1
  )
    throw new Error("Expected float32 NCHW inputs shaped [1,3,H,W] and [1,1,H,W].");

  const tileHeight = numericDimension(imageShape[2], 512);
  const tileWidth = numericDimension(imageShape[3], 512);
  const maskHeight = numericDimension(maskShape[2], tileHeight);
  const maskWidth = numericDimension(maskShape[3], tileWidth);
  if (
    tileWidth < 32 ||
    tileHeight < 32 ||
    tileWidth !== maskWidth ||
    tileHeight !== maskHeight
  )
    throw new Error("The image and mask inputs must use the same fixed or dynamic spatial dimensions.");

  const outputName = session.outputNames?.[0];
  const outputMetadata = tensorMetadata(session.outputMetadata || [], outputName);
  const outputShape = outputMetadata?.shape;
  if (!outputName || outputMetadata?.type !== "float32" || !outputShape || outputShape.length !== 4)
    throw new Error("The model must return one NCHW RGB image output.");
  if (
    (Number(outputShape[0]) > 0 && Number(outputShape[0]) !== 1) ||
    Number(outputShape[1]) !== 3 ||
    (Number(outputShape[2]) > 0 && Number(outputShape[2]) !== tileHeight) ||
    (Number(outputShape[3]) > 0 && Number(outputShape[3]) !== tileWidth)
  )
    throw new Error("The model output must match the input tile as [1,3,H,W].");

  const image = new Uint8Array(imageBuffer);
  const mask = new Uint8Array(maskBuffer);
  const result = new Uint8ClampedArray(image);
  const thresholdByte = clamp(Number(threshold) || 128, 1, 255);
  let selected = false;
  for (let i = 0; i < mask.length; i++) {
    if (mask[i] >= thresholdByte) {
      selected = true;
      break;
    }
  }
  if (!selected) throw new Error("The removal mask is empty. Detect a subject or paint a selection first.");

  const overlap = Math.min(32, Math.floor(Math.min(tileWidth, tileHeight) / 8));
  const xStarts = gridStarts(width, tileWidth, overlap);
  const yStarts = gridStarts(height, tileHeight, overlap);
  const tiles = xStarts.length * yStarts.length;
  const inputImage = new Float32Array(3 * tileWidth * tileHeight);
  const inputMask = new Float32Array(tileWidth * tileHeight);
  const imageTensorShape = [1, 3, tileHeight, tileWidth];
  const maskTensorShape = [1, 1, tileHeight, tileWidth];
  const useMinusOneToOne = normalization === "minus-one-to-one";
  const outputModes = {
    "zero-one": { min: 0, max: 1, scale: 255, offset: 0 },
    "minus-one-to-one": { min: -1, max: 1, scale: 127.5, offset: 127.5 },
    "zero-255": { min: 0, max: 255, scale: 1, offset: 0 },
  };
  const outputMode = outputModes[outputRange] || outputModes["zero-one"];
  let outputSamples = 0;
  let outputOutOfRange = 0;
  let completed = 0;

  for (const startY of yStarts) {
    for (const startX of xStarts) {
      const localX0 = startX === 0 ? 0 : overlap;
      const localY0 = startY === 0 ? 0 : overlap;
      const localX1 = Math.min(
        tileWidth - (startX + tileWidth < width ? overlap : 0),
        width - startX,
      );
      const localY1 = Math.min(
        tileHeight - (startY + tileHeight < height ? overlap : 0),
        height - startY,
      );

      let tileHasMask = false;
      inputMask.fill(0);
      for (let y = 0; y < tileHeight; y++) {
        const sourceY = clamp(startY + y, 0, height - 1);
        for (let x = 0; x < tileWidth; x++) {
          const sourceX = clamp(startX + x, 0, width - 1);
          const sourcePixel = sourceY * width + sourceX;
          const tilePixel = y * tileWidth + x;
          const maskValue = mask[sourcePixel] >= thresholdByte ? 1 : 0;
          inputMask[tilePixel] = maskValue;
          if (
            maskValue &&
            x >= localX0 &&
            x < localX1 &&
            y >= localY0 &&
            y < localY1
          )
            tileHasMask = true;

          const offset = sourcePixel * 4;
          for (let channel = 0; channel < 3; channel++) {
            const value = image[offset + channel] / 255;
            inputImage[channel * tileWidth * tileHeight + tilePixel] = maskValue
              ? 0
              : useMinusOneToOne
                ? value * 2 - 1
                : value;
          }
        }
      }

      if (tileHasMask) {
        const output = await session.run({
          [imageName]: new ort.Tensor("float32", inputImage, imageTensorShape),
          [maskName]: new ort.Tensor("float32", inputMask, maskTensorShape),
        });
        const tensor = output[outputName];
        if (!tensor || tensor.data.length !== 3 * tileWidth * tileHeight)
          throw new Error("Model output tensor has an unexpected size.");

        const plane = tileWidth * tileHeight;
        for (let y = localY0; y < localY1; y++) {
          const targetY = startY + y;
          for (let x = localX0; x < localX1; x++) {
            const targetX = startX + x;
            const targetPixel = targetY * width + targetX;
            const blend = mask[targetPixel] / 255;
            if (blend < thresholdByte / 255) continue;
            const modelPixel = y * tileWidth + x;
            const imageOffset = targetPixel * 4;
            for (let channel = 0; channel < 3; channel++) {
              const modelValue = tensor.data[channel * plane + modelPixel];
              if (!Number.isFinite(modelValue))
                throw new Error("The inpainting model returned a non-finite pixel value.");
              outputSamples++;
              if (
                modelValue < outputMode.min - 0.05 ||
                modelValue > outputMode.max + 0.05
              )
                outputOutOfRange++;
              const reconstructed = modelValue * outputMode.scale + outputMode.offset;
              result[imageOffset + channel] = Math.round(
                image[targetPixel * 4 + channel] * (1 - blend) +
                  clamp(reconstructed, 0, 255) * blend,
              );
            }
          }
        }
      }

      if (outputSamples && outputOutOfRange / outputSamples > 0.01)
        throw new Error(
          "The model output is outside the selected range. Choose the model's actual output range or select a compatible inpainting model.",
        );

      completed++;
      parentPort.postMessage({
        type: "progress",
        progress: 0.08 + (completed / tiles) * 0.92,
        message: `Reconstructing tile ${completed} of ${tiles}…`,
      });
    }
  }

  await session.release();
  parentPort.postMessage(
    { type: "result", width, height, data: result },
    [result.buffer],
  );
}

run().catch((error) => {
  parentPort.postMessage({
    type: "error",
    message: error?.message || String(error),
  });
});
