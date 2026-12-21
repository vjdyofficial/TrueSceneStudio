importScripts(
  new URL(
    "./node_modules/@mediapipe/tasks-vision/vision_bundle.js",
    self.location.href,
  ).href,
);

let segmenter;
let activeModel;
let queue = Promise.resolve();

async function getSegmenter(model) {
  if (!/^[\w.-]+\.tflite$/i.test(model))
    throw new Error("Choose a valid model file from ./models.");
  const { FilesetResolver, ImageSegmenter } = self.Vision;
  if (segmenter && activeModel !== model) {
    segmenter.close();
    segmenter = null;
  }
  if (!segmenter) {
    const files = await FilesetResolver.forVisionTasks(
      new URL(
        "./node_modules/@mediapipe/tasks-vision/wasm",
        self.location.href,
      ).href,
    );
    segmenter = await ImageSegmenter.createFromOptions(files, {
      baseOptions: {
        modelAssetPath: new URL(`./models/${model}`, self.location.href).href,
      },
      runningMode: "IMAGE",
      outputConfidenceMasks: true,
      outputCategoryMask: false,
    });
    activeModel = model;
  }
  return segmenter;
}

async function segment({ requestId, model, dominant, bitmap }) {
  let result;
  try {
    result = (await getSegmenter(model)).segment(bitmap);
    const masks = result.confidenceMasks;
    if (!masks?.length)
      throw new Error("The selected model did not return a confidence mask.");

    let selectedMask = 0;
    if (dominant && masks.length > 1) {
      let highestConfidence = -1;
      for (let index = 1; index < masks.length; index++) {
        const confidence = masks[index].getAsFloat32Array();
        let score = 0;
        for (const value of confidence) score += value;
        if (score > highestConfidence) {
          highestConfidence = score;
          selectedMask = index;
        }
      }
    }

    const confidence = masks[selectedMask].getAsFloat32Array();
    const data = new Uint8Array(confidence.length);
    const singleSubjectMask = masks.length === 1;
    for (let i = 0; i < data.length; i++)
      data[i] = Math.round(
        (singleSubjectMask || dominant ? confidence[i] : 1 - confidence[i]) *
          255,
      );
    self.postMessage(
      {
        requestId,
        mask: {
          width: masks[selectedMask].width,
          height: masks[selectedMask].height,
          data,
        },
      },
      [data.buffer],
    );
  } catch (error) {
    self.postMessage({ requestId, error: error?.message || String(error) });
  } finally {
    result?.close();
    bitmap?.close();
  }
}

self.onmessage = ({ data }) => {
  queue = queue.then(() => segment(data));
};
