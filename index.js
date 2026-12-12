const { ipcRenderer } = require("electron");

// library.js  (Electron renderer, nodeIntegration: true)
(() => {
  const fs = require("fs");
  const path = require("path");
  const os = require("os");

  let SUPPORTED_RAWIMAGEFILES = [
    "dng",
    "nef",
    "nrw",
    "cr2",
    "cr3",
    "crw",
    "arw",
    "raf",
    "orf",
    "rw2",
    "pef",
    "srw",
    "raw",
    "rwl",
    "3fr",
    "iiq",
  ];
  let SUPPORTED_IMAGEFILES = [
    "jpg",
    "jpeg",
    "png",
    "gif",
    "bmp",
    "heif",
    "avif",
    "webp",
    "apng",
  ];

  const PICTURES = path.join(os.homedir(), "Pictures");

  function getType(name) {
    const ext = path.extname(name).slice(1).toLowerCase();
    if (SUPPORTED_RAWIMAGEFILES.includes(ext)) return "raw";
    if (SUPPORTED_IMAGEFILES.includes(ext)) return "image";
    return null;
  }

  // Returns { type:"folder", name, path, children:[...] }
  async function scanFolders(dir = PICTURES, maxDepth = 10) {
    const node = {
      type: "folder",
      name: path.basename(dir) || dir,
      path: dir,
      children: [],
    };

    let entries;
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch (err) {
      console.warn("Cannot read folder:", dir, err.message);
      node.error = err.code;
      return node;
    }

    // folders first, then files, in natural order (img2 before img10)
    entries.sort(
      (a, b) =>
        b.isDirectory() - a.isDirectory() ||
        a.name.localeCompare(b.name, undefined, { numeric: true }),
    );

    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      const fullPath = path.join(dir, entry.name);

      if (entry.isDirectory()) {
        if (maxDepth <= 0) continue;
        const child = await scanFolders(fullPath, maxDepth - 1);
        if (child.children.length) node.children.push(child); // skip empty
      } else if (entry.isFile()) {
        const type = getType(entry.name);
        if (type)
          node.children.push({ type, name: entry.name, path: fullPath });
      }
    }
    return node;
  }

  // ---------- UI ----------
  const svg = (body) =>
    "data:image/svg+xml," +
    encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16">${body}</svg>`,
    );

  const ICONS = {
    folder: svg('<path fill="#e0a84a" d="M1 3h5l2 2h7v8H1z"/>'),
    image: svg(
      '<rect x="1" y="2" width="14" height="12" rx="1" fill="#4a90d9"/><path fill="#fff" d="M3 12l3-4 2 2 2-3 3 5z"/>',
    ),
    raw: svg(
      '<rect x="1" y="2" width="14" height="12" rx="1" fill="#8b6fd1"/><circle cx="8" cy="8" r="3" fill="none" stroke="#fff" stroke-width="1.5"/>',
    ),
  };

  const css = `
    .lib { font: 13px system-ui, sans-serif; user-select: none; overflow: auto; }
    .lib summary, .lib .lib-file {
      display: flex; align-items: center; gap: 6px;
      padding: 3px 6px; cursor: pointer; white-space: nowrap; border-radius: 3px;
    }
    .lib summary::-webkit-details-marker { display: none; }
    .lib summary::before { content: "▸"; width: 10px; }
    .lib details[open] > summary::before { content: "▾"; }
    .lib summary:hover, .lib .lib-file:hover { background: #8883; }
    .lib .lib-file.selected { background: #4a90d955; }
    .lib .lib-children { margin-left: 14px; }
    .lib img { width: 16px; height: 16px; flex: none; }
  `;

  let root = null;
  let onOpen = () => {};
  const lists = new Map(); // folderPath -> <details>

  function label(el, type, text) {
    const img = document.createElement("img");
    img.src = ICONS[type];
    img.alt = "";
    el.append(img, document.createTextNode(text));
    return el;
  }

  function createFile(node) {
    const el = label(document.createElement("div"), node.type, node.name);
    el.className = "lib-file";
    el.title = node.path;
    el.tabIndex = 0;
    const open = () => {
      root.querySelector(".selected")?.classList.remove("selected");
      el.classList.add("selected");
      onOpen(node.path, node);
    };
    el.onclick = open;
    el.onkeydown = (e) => e.key === "Enter" && open();
    return el;
  }

  function createFolder(node, title = node.name) {
    const details = document.createElement("details");
    const summary = label(document.createElement("summary"), "folder", title);
    summary.title = node.path;
    const box = document.createElement("div");
    box.className = "lib-children";
    details.append(summary, box);

    // build children only on first open, so big libraries stay fast
    details.addEventListener("toggle", () => {
      if (!details.open || box.hasChildNodes()) return;
      if (!node.children.length) {
        box.textContent = node.error
          ? "Cannot read this folder"
          : "No photos here";
        return;
      }
      const frag = document.createDocumentFragment();
      for (const child of node.children) {
        frag.append(
          child.type === "folder" ? createFolder(child) : createFile(child),
        );
      }
      box.append(frag);
    });
    return details;
  }

  // Add (or refresh) a dedicated list for one folder
  async function useFoldertoLibrary(folderPath, title) {
    if (!root) throw new Error("Call functionLibrary(container) first");
    const key = path.resolve(folderPath);

    let slot = lists.get(key);
    if (!slot) {
      slot = document.createElement("div");
      slot.textContent = "Scanning…";
      lists.set(key, slot); // reserve now, so double calls don't duplicate
      root.append(slot);
    }

    const tree = await scanFolders(key);
    const details = createFolder(tree, title || tree.name);
    details.open = true;
    slot.replaceChildren(details);
    return tree;
  }

  // Setup the library
  async function functionLibrary(container, options = {}) {
    if (!document.getElementById("lib-style")) {
      const style = document.createElement("style");
      style.id = "lib-style";
      style.textContent = css;
      document.head.append(style);
    }
    root = container;
    root.classList.add("lib");
    root.replaceChildren();
    lists.clear();
    onOpen = options.onOpen || onOpen;
    Object.assign(ICONS, options.icons); // your own icon paths
    return useFoldertoLibrary(PICTURES, "Pictures");
  }

  Object.assign(window, { scanFolders, functionLibrary, useFoldertoLibrary });
})();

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

app["reset"] = () => {
  choice({
    title: "Security Warning",
    message: "Are you sure you want to reset all adjustments?",
    onConfirm: () => {
      document
        .getElementById("side")
        .querySelectorAll("input[type=range]")
        .forEach((id) => {
          id.dispatchEvent(new Event("dbclick"));
        });
    },
  });
};
