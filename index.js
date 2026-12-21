const { ipcRenderer } = require("electron");

ipcRenderer.on("action", (event, action) => {
  app[action]();
});

ipcRenderer.on("import-image", (event, src) => {
  app.open(src);
});

async function choice({ title, message, onConfirm }) {
  const confirmed = await ipcRenderer.invoke("choice-dialog", {
    title,
    message,
  });

  if (confirmed && typeof onConfirm === "function") {
    onConfirm();
  }
}

ipcRenderer.on("library-setup", (event, filePath) => {
  if (!filePath || filePath == null || filePath === "") {
    const os = require("os");
    const path = require("path");
    const fs = require("fs");
    const filePath = path.join(
      os.homedir(),
      "Documents",
      "VJDY Official",
      "TrueScene",
    );

    if (!fs.existsSync(filePath)) {
      fs.mkdirSync(filePath, { recursive: true });
    }
    functionLibrary(
      document.getElementById("librarydata"),
      {
        onOpen: (filePath) => openImage(filePath),
        // icons: { folder: "./icons/folder.png", image: "./icons/img.png", raw: "./icons/raw.png" }
      },
      filePath,
      "TrueScene Studio Data Files",
    );
  } else {
    functionLibrary(
      document.getElementById("librarydata"),
      {
        onOpen: (filePath) => openImage(filePath), // your existing function
        // icons: { folder: "./icons/folder.png", image: "./icons/img.png", raw: "./icons/raw.png" }
      },
      filePath,
    );
  }
});

ipcRenderer.on("truescene:library-changed", (event, root) => {
  window.refreshLibrary?.(root);
});

ipcRenderer.on("openprevious", (event) => {
  const src = localStorage.getItem("SRC_PREVIOUS");
  if (src) {
    window.openImage(src);
  }
});

ipcRenderer.on("removeprevious", (event) => {
  localStorage.removeItem("SRC_PREVIOUS");
});

ipcRenderer.on("closefile", (event) => {
  app.unloadFile();
});

ipcRenderer.on("queueToExport", (event) => {
  window.addtoQueue([window.SRC_THISONE]);
  alert("Photo was added to queue export.");
});

ipcRenderer.on("cube", (event, filePath) => {
  app.loadLUT(filePath);
  alert("LUT Imported");
});

const scopeObserver = new MutationObserver((records) => {
  try {
    const rgb = document.body.dataset.rgb ? JSON.parse(document.body.dataset.rgb) : null;
    const cmyk = document.body.dataset.cmyk ? JSON.parse(document.body.dataset.cmyk) : null;
    document.dispatchEvent(new CustomEvent("truescene:average-color", { detail: { rgb, cmyk } }));
    const vectorText = document.body.dataset.vector;
    if (!vectorText || vectorText === "undefined") return;
    const vector = JSON.parse(vectorText);
    if (!vector || typeof vector !== "object") return;
    const status = document.body.dataset.status;

    document.dispatchEvent(
      new CustomEvent("truescene:vector", {
        detail: vector,
      }),
    );

    const rgbAverage = ((rgb.r / 255) + (rgb.g / 255) + (rgb.b / 255)) / 3 * 100;
    const cmykAverage = (cmyk.c + cmyk.m + cmyk.y + cmyk.k) / 4;

    document.title =
      "TrueScene Studio" +
      " - Y: " +
      Number(vector.y).toFixed(8) +
      ", CB: " +
      Number(vector.cb).toFixed(8) +
      ", CR: " +
      Number(vector.cr).toFixed(8) +
      ", Samples: " +
      Number(vector.samples).toFixed(0) + 
      " - RGB: " +
      Number(rgbAverage).toFixed(0) + "%" + 
      ", CMYK: " +
      Number(cmykAverage).toFixed(0) + "%"
  } catch (err) {
    console.warn("TrueScene: Invalid vector data", err);
  }
});

scopeObserver.observe(document.body, {
  attributes: true,
  attributeFilter: ["data-vector", "data-status", "data-rgb", "data-cmyk"],
});

let activeInput = null;

function setupColorInput(inp) {
  if (inp.dataset.truesceneColorSetup === "true") return;

  inp.dataset.truesceneColorSetup = "true";
  inp.addEventListener("click", (e) => {
    e.preventDefault();
    activeInput = inp;
    ipcRenderer.send("open-color-dialog", inp.value);
  });
}

document.querySelectorAll("input[type=color]").forEach(setupColorInput);

const colorInputObserver = new MutationObserver((records) => {
  for (const record of records) {
    for (const node of record.addedNodes) {
      if (!(node instanceof Element)) continue;

      if (node.matches("input[type=color]")) {
        setupColorInput(node);
      }

      node.querySelectorAll("input[type=color]").forEach(setupColorInput);
    }
  }
});

colorInputObserver.observe(document.body, {
  childList: true,
  subtree: true,
});

ipcRenderer.on("apply-color", (event, color) => {
  if (activeInput) {
    activeInput.value = color;
    activeInput.dispatchEvent(new Event("input", { bubbles: true }));
    activeInput.dispatchEvent(new Event("change", { bubbles: true }));
  }
});

document.getElementById('undo').onclick = () => { app.undo(); }
document.getElementById('redo').onclick = () => { app.redo(); }

ipcRenderer.on("zoom", (event, action) => {
  switch (action) {
    case "in":
      document.getElementById("zoomIn").click();
      break;
    case "out":
      document.getElementById("zoomOut").click();
      break;
    default:
      document.getElementById("zoomFit").click();
      break;
  }
})