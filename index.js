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
      "TrueScene"
    );

    if (!fs.existsSync(filePath)) {
      fs.mkdirSync(filePath, { recursive: true });
    }
    functionLibrary(document.getElementById("librarydata"), {
      onOpen: (filePath) => openImage(filePath),
      // icons: { folder: "./icons/folder.png", image: "./icons/img.png", raw: "./icons/raw.png" }
    }, filePath, "TrueScene Studio Data Files");
  } else {
    functionLibrary(document.getElementById("librarydata"), {
      onOpen: (filePath) => openImage(filePath), // your existing function
      // icons: { folder: "./icons/folder.png", image: "./icons/img.png", raw: "./icons/raw.png" }
    }, filePath);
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
  localStorage.clear("SRC_PREVIOUS");
});

ipcRenderer.on("queueToExport", (event) => {
  window.addtoQueue([window.SRC_THISONE]);
});

ipcRenderer.on("cube", (event, filePath) => {
  app.loadLUT(filePath);
});