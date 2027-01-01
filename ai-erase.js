const ipc = window.require("electron").ipcRenderer;
const $ = (id) => document.getElementById(id);
const originalCanvas = $("originalCanvas");
const maskCanvas = $("maskCanvas");
const resultCanvas = $("resultCanvas");
const originalContext = originalCanvas.getContext("2d", { willReadFrequently: true });
const overlayContext = maskCanvas.getContext("2d", { willReadFrequently: true });
const maskContext = overlayContext;
const progress = $("progress");
const status = $("status");
const modelNotice = $("modelNotice");
const brushSize = $("brushSize");
const maskThreshold = $("maskThreshold");
const imageViewport = $("imageViewport");
const canvasStack = $("canvasStack");
const zoomRange = $("aiZoomRange");
const zoomValue = $("aiZoomValue");

let source = null;
let zoom = 1;
let spaceDown = false;
let panning = false;
let panStartX = 0;
let panStartY = 0;
let panStartScrollLeft = 0;
let panStartScrollTop = 0;
let baseMask = new Uint8Array();
let strokes = [];
let redoStrokes = [];
let activeStroke = null;
let resultPixels = null;
let drawing = false;
let drawMode = "paint";
let processing = false;
let modelPath = "";
let modelName = "";

function updateZoom() {
  zoomRange.value = String(Math.round(zoom * 100));
  zoomValue.textContent = `${Math.round(zoom * 100)}%`;
  if (!source) return;
  const width = Math.max(1, imageViewport.clientWidth - 16);
  const height = Math.max(1, imageViewport.clientHeight - 16);
  const fit = Math.min(1, width / source.width, height / source.height);
  canvasStack.style.width = `${Math.max(1, Math.round(source.width * fit * zoom))}px`;
  canvasStack.style.height = `${Math.max(1, Math.round(source.height * fit * zoom))}px`;
  imageViewport.dataset.canPan = String(zoom > 1);
  imageViewport.classList.toggle("pan-armed", spaceDown && zoom > 1);
}

function setZoom(value) {
  zoom = Math.max(0.25, Math.min(10, value));
  updateZoom();
}

zoomRange.oninput = () => setZoom(Number(zoomRange.value) / 100);
$("aiZoomIn").onclick = () => setZoom(zoom + 0.1);
$("aiZoomOut").onclick = () => setZoom(zoom - 0.1);
$("aiZoomFit").onclick = () => setZoom(1);
if (window.ResizeObserver) new ResizeObserver(updateZoom).observe(imageViewport);
else window.addEventListener("resize", updateZoom);

window.addEventListener("keydown", (event) => {
  if (event.code !== "Space" || event.repeat) return;
  if (event.target instanceof Element && event.target.closest("button, select, textarea, input:not([type='range']), [contenteditable='true']")) return;
  spaceDown = true;
  imageViewport.classList.toggle("pan-armed", zoom > 1 && !!source);
  event.preventDefault();
});
window.addEventListener("keyup", (event) => {
  if (event.code === "Space") {
    spaceDown = false;
    imageViewport.classList.remove("pan-armed");
  }
});

imageViewport.addEventListener("pointerdown", (event) => {
  if (!source || zoom <= 1 || !(event.button === 1 || (event.button === 0 && spaceDown))) return;
  event.preventDefault();
  panning = true;
  panStartX = event.clientX;
  panStartY = event.clientY;
  panStartScrollLeft = imageViewport.scrollLeft;
  panStartScrollTop = imageViewport.scrollTop;
  imageViewport.classList.add("is-panning");
  imageViewport.setPointerCapture(event.pointerId);
});
imageViewport.addEventListener("pointermove", (event) => {
  if (!panning) return;
  const dx = event.clientX - panStartX;
  const dy = event.clientY - panStartY;
  imageViewport.scrollLeft = panStartScrollLeft - dx;
  imageViewport.scrollTop = panStartScrollTop - dy;
});
const finishPan = () => {
  if (!panning) return;
  panning = false;
  imageViewport.classList.remove("is-panning");
};
imageViewport.addEventListener("pointerup", finishPan);
imageViewport.addEventListener("pointercancel", finishPan);
imageViewport.addEventListener("lostpointercapture", finishPan);
window.addEventListener("blur", () => {
  spaceDown = false;
  imageViewport.classList.remove("pan-armed");
  finishPan();
});

function message(text, isError = false) {
  status.textContent = text;
  modelNotice.dataset.state = isError ? "error" : "ready";
  if (isError) modelNotice.textContent = text;
}

function setBusy(value) {
  processing = value;
  for (const id of ["detectSubject", "paintMode", "eraseMode", "undo", "redo", "removeObject", "chooseModel"])
    $(id).disabled = value || !source;
  $("cancelProcessing").hidden = !value;
  progress.hidden = !value;
  if (!value) progress.value = 0;
}

function setResultAvailable(available) {
  for (const id of ["showResult", "saveEdited", "saveAs", "apply"])
    $(id).disabled = !available;
}

function updateHistoryButtons() {
  $("undo").disabled = processing || !source || strokes.length === 0;
  $("redo").disabled = processing || !source || redoStrokes.length === 0;
}

function clearResult() {
  resultPixels = null;
  resultCanvas.width = resultCanvas.height = 0;
  setResultAvailable(false);
  showBefore();
}

function drawStroke(context, stroke) {
  if (!stroke.points.length) return;
  context.save();
  context.globalCompositeOperation = stroke.mode === "erase" ? "destination-out" : "source-over";
  context.strokeStyle = "#ee4084";
  context.fillStyle = "#ee4084";
  context.lineWidth = stroke.size;
  context.lineCap = "round";
  context.lineJoin = "round";
  if (stroke.points.length === 1) {
    const [point] = stroke.points;
    context.beginPath();
    context.arc(point.x, point.y, stroke.size / 2, 0, Math.PI * 2);
    context.fill();
  } else {
    context.beginPath();
    context.moveTo(stroke.points[0].x, stroke.points[0].y);
    for (const point of stroke.points.slice(1)) context.lineTo(point.x, point.y);
    context.stroke();
  }
  context.restore();
}

function updateOverlayRect(x, y, width, height) {
  const left = Math.max(0, Math.floor(x));
  const top = Math.max(0, Math.floor(y));
  const right = Math.min(source.width, Math.ceil(x + width));
  const bottom = Math.min(source.height, Math.ceil(y + height));
  if (right <= left || bottom <= top) return;
  const pixels = maskContext.getImageData(left, top, right - left, bottom - top);
  for (let i = 0; i < pixels.data.length; i += 4) {
    pixels.data[i] = 238;
    pixels.data[i + 1] = 64;
    pixels.data[i + 2] = 132;
  }
  overlayContext.putImageData(pixels, left, top);
}

function renderMask() {
  if (!source) return;
  maskContext.clearRect(0, 0, source.width, source.height);
  if (baseMask.length === source.width * source.height) {
    const pixels = maskContext.createImageData(source.width, source.height);
    for (let i = 0; i < baseMask.length; i++) {
      const offset = i * 4;
      pixels.data[offset] = 238;
      pixels.data[offset + 1] = 64;
      pixels.data[offset + 2] = 132;
      pixels.data[offset + 3] = baseMask[i];
    }
    maskContext.putImageData(pixels, 0, 0);
  }
  for (const stroke of strokes) drawStroke(maskContext, stroke);
  updateOverlayRect(0, 0, source.width, source.height);
  $("showMask").checked
    ? (maskCanvas.style.visibility = "visible")
    : (maskCanvas.style.visibility = "hidden");
  clearResult();
  updateHistoryButtons();
}

function showBefore() {
  originalCanvas.hidden = false;
  originalCanvas.style.visibility = "visible";
  maskCanvas.hidden = false;
  resultCanvas.hidden = true;
  $("showOriginal").classList.add("selected");
  $("showResult").classList.remove("selected");
  $("previewLabel").textContent = $("showMask").checked
    ? "Original · mask overlay"
    : "Original";
  $("canvasStack").dataset.mode = drawMode;
  $("maskCanvas").style.visibility = $("showMask").checked ? "visible" : "hidden";
}

function showAfter() {
  if (!resultPixels) return;
  originalCanvas.hidden = false;
  originalCanvas.style.visibility = "hidden";
  maskCanvas.hidden = true;
  resultCanvas.hidden = false;
  $("showOriginal").classList.remove("selected");
  $("showResult").classList.add("selected");
  $("previewLabel").textContent = "Reconstructed result";
  $("canvasStack").dataset.mode = "view";
}

function resetMask() {
  if (!source) return;
  baseMask = new Uint8Array(source.width * source.height);
  strokes = [];
  redoStrokes = [];
  renderMask();
}

function applySubjectMask(mask) {
  const scaled = document.createElement("canvas");
  scaled.width = mask.width;
  scaled.height = mask.height;
  const context = scaled.getContext("2d", { willReadFrequently: true });
  const pixels = context.createImageData(mask.width, mask.height);
  for (let i = 0; i < mask.data.length; i++) {
    const offset = i * 4;
    pixels.data[offset] = pixels.data[offset + 1] = pixels.data[offset + 2] = 255;
    pixels.data[offset + 3] = mask.data[i];
  }
  context.putImageData(pixels, 0, 0);
  maskContext.clearRect(0, 0, source.width, source.height);
  maskContext.imageSmoothingEnabled = true;
  maskContext.drawImage(scaled, 0, 0, source.width, source.height);
  const alpha = maskContext.getImageData(0, 0, source.width, source.height).data;
  baseMask = new Uint8Array(source.width * source.height);
  for (let i = 0; i < baseMask.length; i++) baseMask[i] = alpha[i * 4 + 3];
  strokes = [];
  redoStrokes = [];
  renderMask();
}

function setMode(mode) {
  drawMode = mode;
  $("paintMode").setAttribute("aria-pressed", String(mode === "paint"));
  $("eraseMode").setAttribute("aria-pressed", String(mode === "erase"));
  $("canvasStack").dataset.mode = mode;
}

function eventPoint(event) {
  const bounds = originalCanvas.getBoundingClientRect();
  return {
    x: Math.max(0, Math.min(source.width - 1, (event.clientX - bounds.left) * source.width / bounds.width)),
    y: Math.max(0, Math.min(source.height - 1, (event.clientY - bounds.top) * source.height / bounds.height)),
  };
}

function paintPoint(point) {
  const previous = activeStroke.points.at(-1);
  activeStroke.points.push(point);
  drawStroke(maskContext, {
    mode: activeStroke.mode,
    size: activeStroke.size,
    points: previous ? [previous, point] : [point],
  });
  const radius = activeStroke.size / 2 + 2;
  updateOverlayRect(
    Math.min(point.x, previous?.x ?? point.x) - radius,
    Math.min(point.y, previous?.y ?? point.y) - radius,
    Math.abs(point.x - (previous?.x ?? point.x)) + radius * 2,
    Math.abs(point.y - (previous?.y ?? point.y)) + radius * 2,
  );
  clearResult();
}

function maskBytes() {
  const alpha = maskContext.getImageData(0, 0, source.width, source.height).data;
  const mask = new Uint8Array(source.width * source.height);
  for (let i = 0; i < mask.length; i++) mask[i] = alpha[i * 4 + 3];
  return mask;
}

function updateModelNotice() {
  if (modelPath) {
    $("modelPath").textContent = modelPath;
    modelNotice.dataset.state = "ready";
    modelNotice.textContent = `Inpainting model selected: ${modelName}. Removal requires a compatible local ONNX model.`;
  } else {
    $("modelPath").textContent = "No model selected";
    modelNotice.dataset.state = "error";
    modelNotice.textContent =
      "No ONNX inpainting model is bundled. Choose a compatible local model to enable removal; mask preview and refinement remain available.";
  }
}

function receiveSource(payload) {
  if (!payload || !Number.isInteger(payload.width) || !Number.isInteger(payload.height))
    throw new Error("The editor sent an invalid image.");
  const pixels = payload.width * payload.height;
  if (pixels < 1 || pixels > 40_000_000 || payload.data?.byteLength !== pixels * 4)
    throw new Error("The source image is unsupported or too large for AI Erase.");

  source = {
    width: payload.width,
    height: payload.height,
    name: payload.name || "image",
    mimeType: payload.mimeType || "",
  };
  originalCanvas.width = maskCanvas.width = source.width;
  originalCanvas.height = maskCanvas.height = source.height;
  resultCanvas.width = source.width;
  resultCanvas.height = source.height;
  originalContext.putImageData(
    new ImageData(new Uint8ClampedArray(payload.data), source.width, source.height),
    0,
    0,
  );
  $("imageName").textContent = `${source.name} · ${source.width} × ${source.height}`;
  $("emptyState").hidden = true;
  canvasStack.style.display = "block";
  zoom = 1;
  for (const id of ["aiZoomRange", "aiZoomIn", "aiZoomOut", "aiZoomFit"])
    $(id).disabled = false;
  updateZoom();
  $("brushSize").disabled = false;
  $("maskThreshold").disabled = false;
  $("showOriginal").disabled = false;
  $("showMask").disabled = false;
  $("detectSubject").disabled = false;
  $("paintMode").disabled = false;
  $("eraseMode").disabled = false;
  $("removeObject").disabled = false;
  resetMask();
  setBusy(false);
  message("Image ready. Detect a subject with the bundled ONNX model or paint an area to remove.");
}

$("brushSize").oninput = () => {
  $("brushValue").value = `${brushSize.value} px`;
};
$("maskThreshold").oninput = () => {
  $("thresholdValue").value = `${maskThreshold.value}%`;
};
$("showMask").onchange = () => {
  maskCanvas.style.visibility = $("showMask").checked ? "visible" : "hidden";
  $("previewLabel").textContent = $("showMask").checked
    ? "Original · mask overlay"
    : "Original";
};
$("paintMode").onclick = () => setMode("paint");
$("eraseMode").onclick = () => setMode("erase");
$("showOriginal").onclick = showBefore;
$("showResult").onclick = showAfter;

$("canvasStack").addEventListener("pointerdown", (event) => {
  if (!source || processing || resultCanvas.hidden === false) return;
  if (event.button !== 0 || spaceDown) return;
  drawing = true;
  $("canvasStack").setPointerCapture(event.pointerId);
  activeStroke = {
    mode: drawMode,
    size: Number(brushSize.value),
    points: [],
  };
  paintPoint(eventPoint(event));
});
$("canvasStack").addEventListener("pointermove", (event) => {
  if (drawing && activeStroke) paintPoint(eventPoint(event));
});
const finishStroke = () => {
  if (!drawing || !activeStroke) return;
  drawing = false;
  if (activeStroke.points.length) {
    strokes.push(activeStroke);
    redoStrokes = [];
  }
  activeStroke = null;
  updateHistoryButtons();
};
$("canvasStack").addEventListener("pointerup", finishStroke);
$("canvasStack").addEventListener("pointercancel", finishStroke);

$("undo").onclick = () => {
  if (!strokes.length) return;
  redoStrokes.push(strokes.pop());
  renderMask();
};
$("redo").onclick = () => {
  if (!redoStrokes.length) return;
  strokes.push(redoStrokes.pop());
  renderMask();
};

$("detectSubject").onclick = async () => {
  if (!source || processing) return;
  $("detectSubject").disabled = true;
  try {
    const pixels = originalContext.getImageData(
      0,
      0,
      source.width,
      source.height,
    ).data;
    const mask = await ipc.invoke("truescene:ai-erase-detect-subject", {
      width: source.width,
      height: source.height,
      image: pixels,
    });
    if (mask.width !== source.width || mask.height !== source.height)
      throw new Error("The subject model returned a mask with invalid dimensions.");
    applySubjectMask(mask);
    message("Subject mask ready. Refine it with Brush or Erase Mask before removal.");
  } catch (error) {
    message(`ONNX subject detection failed: ${error.message}`, true);
  } finally {
    $("detectSubject").disabled = !source || processing;
  }
};

$("chooseModel").onclick = async () => {
  try {
    const selected = await ipc.invoke("truescene:ai-erase-select-model");
    if (!selected) return;
    modelPath = selected.path;
    modelName = selected.name;
    updateModelNotice();
  } catch (error) {
    message(`Could not select the ONNX model: ${error.message}`, true);
  }
};

$("removeObject").onclick = async () => {
  if (!source || processing) return;
  const mask = maskBytes();
  const threshold = Math.max(1, Math.round(Number(maskThreshold.value) * 2.55));
  if (!mask.some((value) => value >= threshold)) {
    message("The mask is empty. Detect a subject or paint a selection first.", true);
    return;
  }
  if (!modelPath) {
    message("No ONNX inpainting model selected. Choose a compatible local model first.", true);
    return;
  }

  setBusy(true);
  setResultAvailable(false);
  message("Preparing local inpainting…");
  try {
    const reconstructed = await ipc.invoke("truescene:ai-erase-process", {
      width: source.width,
      height: source.height,
      image: originalContext.getImageData(0, 0, source.width, source.height).data,
      mask,
      threshold,
      normalization: $("normalization").value,
      outputRange: $("outputRange").value,
    });
    resultPixels = new Uint8ClampedArray(reconstructed.data);
    resultCanvas.width = source.width;
    resultCanvas.height = source.height;
    resultCanvas.getContext("2d").putImageData(
      new ImageData(resultPixels, source.width, source.height),
      0,
      0,
    );
    setResultAvailable(true);
    showAfter();
    message("Inpainting complete. Review the result, then Apply or Save.");
  } catch (error) {
    message(`AI removal failed: ${error.message}`, true);
  } finally {
    setBusy(false);
    updateHistoryButtons();
  }
};

$("cancelProcessing").onclick = () => {
  if (!processing) return;
  ipc.send("truescene:ai-erase-cancel");
  message("Canceling inpainting…");
};

async function saveResult(saveAs) {
  if (!resultPixels || !source) return;
  try {
    const saved = await ipc.invoke("truescene:ai-erase-save", {
      width: source.width,
      height: source.height,
      data: resultPixels,
      sourceName: source.name,
      saveAs,
    });
    if (saved) message(`Saved reconstructed image: ${saved}`);
  } catch (error) {
    message(`Could not save the reconstructed image: ${error.message}`, true);
  }
}
$("saveEdited").onclick = () => saveResult(false);
$("saveAs").onclick = () => saveResult(true);

$("apply").onclick = async () => {
  if (!resultPixels || !source) return;
  $("apply").disabled = true;
  try {
    await ipc.invoke("truescene:ai-erase-apply", {
      width: source.width,
      height: source.height,
      data: resultPixels,
      sourceName: source.name,
    });
    message("Applied to the editor.");
    ipc.send("truescene:ai-erase-close");
  } catch (error) {
    message(`Could not apply the result: ${error.message}`, true);
    $("apply").disabled = false;
  }
};
$("cancel").onclick = () => ipc.send("truescene:ai-erase-close");

ipc.on("truescene:ai-erase-source", (_event, payload) => {
  try {
    modelPath = payload.modelPath || "";
    modelName = payload.modelName || (modelPath ? modelPath.split(/[\\/]/).at(-1) : "");
    updateModelNotice();
    receiveSource(payload);
  } catch (error) {
    message(`Could not load the source image: ${error.message}`, true);
  }
});
ipc.on("truescene:ai-erase-progress", (_event, update) => {
  if (!processing) return;
  progress.value = Math.max(0, Math.min(100, Math.round(update.progress * 100)));
  message(update.message || "Inpainting…");
});
ipc.on("truescene:ai-erase-detect-progress", (_event, update) => {
  if (!source || processing) return;
  message(update.message || "Detecting subject…");
});
ipc.send("truescene:ai-erase-ready");
ipc.invoke("truescene:ai-erase-model-info").then((model) => {
  if (!modelPath) {
    modelPath = model.path || "";
    modelName = model.name || "";
    updateModelNotice();
  }
}).catch((error) => {
  message(`Could not read inpainting model settings: ${error.message}`, true);
});
