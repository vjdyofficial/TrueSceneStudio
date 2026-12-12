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
  functionLibrary(document.getElementById("librarycustom"), {
    onOpen: (filePath) => openImage(filePath), // your existing function
    // icons: { folder: "./icons/folder.png", image: "./icons/img.png", raw: "./icons/raw.png" }
  }, filePath);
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