// TrueScene Studio — menu commands, Settings dialog, Export dialog, stage monitors
import { exports, snapshot } from "./truescene-export.js";
const ipc = window.require?.("electron").ipcRenderer;
const $ = (id) => document.getElementById(id);
const KEY = "truescene.settings";
const S = {
  previewMax: 512,
  interval: 500,
  theme: "system",
  navigator: true,
  scopes: true,
  cie: "auto",
  info: true,
  rgb: true,
  cmyk: true,
  maskModel: "deeplab_v3.tflite",
  imageRendering: "auto",
  preservePerspective: false,
  export: {},
};
try {
  Object.assign(S, JSON.parse(localStorage.getItem(KEY)));
} catch {}
const bundledMaskModels = [
  "deeplab_v3.tflite",
  "selfie_multiclass_256x256.tflite",
  "selfie_segmenter.tflite",
];
const maskModels = (() => {
  try {
    return globalThis
      .require("fs")
      .readdirSync("./models")
      .filter((name) => /^\w[\w.-]*\.tflite$/i.test(name));
  } catch {
    return [...bundledMaskModels];
  }
})();
const maskModelLabels = {
  "deeplab_v3.tflite": "DeepLab v3",
  "selfie_multiclass_256x256.tflite": "Selfie Multiclass",
  "selfie_segmenter.tflite": "Selfie Segmenter",
};
if (!maskModels.length) maskModels.push("deeplab_v3.tflite");
if (!maskModels.includes(S.maskModel)) S.maskModel = maskModels[0];
if (
  !["auto", "smooth", "high-quality", "pixelated", "crisp-edges"].includes(
    S.imageRendering,
  )
)
  S.imageRendering = "auto";
const save = () => {
  try {
    localStorage.setItem(KEY, JSON.stringify(S));
  } catch {}
};

export function start(worker) {
  // the small preview became the default: move older saved settings over once
  if (!S.small) {
    S.small = true;
    S.previewMax = 512;
    save();
  }
  // full quality waits until the control is released
  for (const id of ["side", "viewport"])
    document
      .getElementById(id)
      ?.addEventListener(
        "pointerdown",
        () => worker.postMessage({ type: "hold", on: true }),
        true,
      );
  const release = () => worker.postMessage({ type: "hold", on: false });
  for (const type of ["pointerup", "pointercancel"])
    window.addEventListener(type, release, true);
  window.addEventListener("blur", release); // only when the window itself loses focus
  document.head.insertAdjacentHTML(
    "beforeend",
    `<style>
  #side .bar{display:none}
  dialog.ts{width:auto;max-height:85vh;overflow:auto;border:1px solid var(--line);border-radius:8px;background:var(--panel);color:var(--text)}
  dialog.ts::backdrop{background:#0000} dialog.ts summary{display:none}
  dialog.ts{padding-top:0!important}
  dialog.ts.ts-export{width:min(920px,94vw);max-width:min(920px,94vw)}
  dialog.ts.ts-queue-dialog{width:min(620px,94vw);max-width:min(620px,94vw)}
  dialog.ts .ts-head{position:sticky;top:0;z-index:5;display:flex;justify-content:space-between;align-items:center;margin:0 -16px 8px;padding:8px 16px;background:var(--panel);border-bottom:1px solid var(--line)}
  dialog.ts .ts-head h3{margin:0;font-size:15px}
  dialog.ts label{display:flex;justify-content:space-between;gap:8px;margin:6px 0}
  .ts-queue{min-width:0}
  .ts-queue-head,.ts-queue-actions{display:flex;align-items:center;justify-content:space-between;gap:8px}
  .ts-queue-head .ts-queue-hint{color:var(--muted);font-size:12px;min-width:0}
  .ts-queue #queueStart{background:var(--accent);border-color:transparent;color:var(--panel)}
  .ts-queue #queueStart:disabled{opacity:.55}
  .ts-queue-list{display:grid;gap:6px;max-height:190px;overflow:auto;margin:10px 0}
  .ts-queue-item{display:flex;align-items:center;gap:8px;padding:7px 9px;border:1px solid var(--line);border-radius:6px}
  .ts-queue-item .name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .ts-queue-item .state{font-size:12px;opacity:.75}
  .ts-queue progress{width:100%;height:8px}
  .ts-queue-path{display:flex;gap:6px;align-items:center}
  .ts-queue-path input{flex:1;min-width:0}
  </style>`,
  );
  const dialog = (title) => {
    const d = document.createElement("dialog");
    d.className = "ts";
    d.innerHTML = `<form method="dialog" class="ts-head"><h3>${title}</h3><button class="transparent_button"><img src="icons/monosource/close.svg" class="tint"></button></form>`;
    document.body.append(d);
    return d;
  };
  const show = (d) => {
    const openDialog = document.querySelector("dialog.ts[open]");
    // Allow Queue Export to open over the Export dialog; keep blocking every other dialog pair.
    if (
      openDialog &&
      !(
        d.classList.contains("ts-queue-dialog") &&
        openDialog.classList.contains("ts-export")
      )
    )
      return false;
    d.showModal();
    return true;
  };

  // ---- Export dialog: reuses the existing export panel ----
  const ex = $("exSave").closest("details"),
    exDlg = dialog("Export");
  exDlg.classList.add("ts-export");
  exDlg.append(ex);
  // ---- Batch export queue: its own dialog, reusing the current export settings ----
  const queueSection = document.createElement("section");
  queueSection.className = "ts-queue";
  queueSection.innerHTML = `
    <div class="ts-queue-head">
      <span class="ts-queue-hint">Each image is opened with its saved edits, then exported with the current settings.</span>
      <span id="queueCount">0 files</span>
    </div>
    <input id="queueFiles" type="file" multiple hidden
      accept="image/*,.dng,.nef,.nrw,.cr2,.cr3,.crw,.arw,.raf,.orf,.rw2,.pef,.srw,.raw,.rwl,.3fr,.iiq">
    <div class="ts-queue-actions">
      <button type="button" id="queueAdd">Add Images</button>
      <button type="button" id="queueClear">Clear Queue</button>
    </div>
    <div id="queueList" class="ts-queue-list"><span class="state">No images queued.</span></div>
    <label class="ts-queue-path">
      <span>Save to</span>
      <input id="queuePath" type="text" readonly placeholder="Choose destination folder">
      <button type="button" id="queueBrowse">Browse</button>
    </label>
    <progress id="queueProgress" value="0" max="100"></progress>
    <div class="ts-queue-actions">
      <span id="queueStatus" aria-live="polite">Ready</span>
      <div>
        <button type="button" id="queueStart">Start Export</button>
        <button type="button" id="queueStop" disabled>Stop</button>
      </div>
    </div>`;
  const queueDlg = dialog("Queue Export");
  queueDlg.classList.add("ts-queue-dialog");
  queueDlg.append(queueSection);
  // which adjustments the queued photos get
  const adjustRow = document.createElement("label"),
    adjust = document.createElement("select");
  adjustRow.append("Adjustments", adjust);
  queueSection.prepend(adjustRow);
  const fillAdjust = () => {
    const picked = adjust.value;
    let names = [];
    try {
      names = Object.keys(
        JSON.parse(localStorage.getItem("truescene.presets")) || {},
      );
    } catch {}
    adjust.replaceChildren(
      new Option("Own Edits", "saved"),
      new Option("None (original)", "none"),
      ...names.map((n) => new Option(`Preset: ${n}`, `preset:${n}`)),
    );
    if ([...adjust.options].some((o) => o.value === picked))
      adjust.value = picked;
  };

  const queue = [];
  let queueDir = "",
    queueRunning = false,
    queuePauseRequested = false;
  const q = (id) => queueSection.querySelector(`#${id}`);
  const renderQueue = () => {
    q("queueCount").textContent =
      `${queue.length} file${queue.length === 1 ? "" : "s"}`;
    q("queueList").replaceChildren();
    if (!queue.length) {
      const empty = document.createElement("span");
      empty.className = "state";
      empty.textContent = "No images queued.";
      q("queueList").append(empty);
      return;
    }
    queue.forEach((item, index) => {
      const row = document.createElement("div");
      row.className = "ts-queue-item";
      const name = document.createElement("span");
      name.className = "name";
      name.textContent = item.file.name;
      const state = document.createElement("span");
      state.className = "state";
      state.textContent = item.status || "Waiting";
      row.append(name, state);
      if (!queueRunning && item.status !== "Done") {
        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "icon_button";
        remove.innerHTML =
          '<img src="icons/monosource/close.svg" class="tint">';
        remove.title = "Remove from queue";
        remove.onclick = () => {
          queue.splice(index, 1);
          renderQueue();
        };
        row.append(remove);
      }
      q("queueList").append(row);
    });
  };
  q("queueAdd").onclick = () => q("queueFiles").click();
  window.addtoQueue = (files) => {
    const input = files?.target?.files || files;
    for (let file of input || []) {
      if (
        typeof file === "string" ||
        (file && !file.arrayBuffer && (file.fullPath || file.path))
      ) {
        try {
          const fs = window.require("fs"),
            path = window.require("path");
          const source =
            typeof file === "string"
              ? file
              : file.fullPath ||
                (file.name ? path.join(file.path, file.name) : file.path);
          const stat = fs.statSync(source);
          file = new File([fs.readFileSync(source)], path.basename(source), {
            lastModified: stat.mtimeMs,
          });
        } catch {
          continue;
        }
      }
      if (!file?.name) continue;
      if (
        !/\.(jpe?g|png|gif|bmp|heif|avif|webp|apng|dng|nef|nrw|cr2|cr3|crw|arw|raf|orf|rw2|pef|srw|raw|rwl|3fr|iiq)$/i.test(
          file.name,
        )
      )
        continue;
      if (
        !queue.some(
          (item) =>
            item.file.name === file.name &&
            item.file.size === file.size &&
            item.file.lastModified === file.lastModified,
        )
      ) {
        queue.push({ file, status: "Waiting" });
      }
    }
    renderQueue();
  };
  q("queueFiles").onchange = (event) => {
    window.addtoQueue(event.target.files);
    event.target.value = "";
  };
  q("queueClear").onclick = () => {
    if (queueRunning) return;
    queue.splice(0, queue.length);
    q("queueProgress").value = 0;
    q("queueStatus").textContent = "Queue cleared";
    renderQueue();
  };
  q("queueBrowse").onclick = async () => {
    if (!ipc) {
      q("queueStatus").textContent = "Folder picker requires Electron";
      return;
    }
    try {
      const selected = await ipc.invoke("truescene:choose-export-dir");
      if (selected) {
        queueDir = selected;
        q("queuePath").value = selected;
      }
    } catch (error) {
      q("queueStatus").textContent = error.message;
    }
  };
  q("queueStop").onclick = () => {
    if (!queueRunning) return;
    queuePauseRequested = true;
    q("queueStatus").textContent = "Stopping after current image…";
    q("queueStop").disabled = true;
  };
  q("queueStart").onclick = async () => {
    if (queueRunning) return;
    if (!queueDir) {
      q("queueStatus").textContent = "Choose a destination folder first";
      return;
    }
    const pending = queue.filter((item) => item.status !== "Done");
    if (!pending.length) {
      q("queueStatus").textContent = "Nothing to export";
      return;
    }
    queueRunning = true;
    queuePauseRequested = false;
    q("queueStart").disabled = true;
    q("queueStop").disabled = false;
    q("queueClear").disabled = true;
    const total = pending.length,
      completedBefore = queue.filter((item) => item.status === "Done").length;
    let completed = 0;
    let background;
    try {
      const { createBackground } = await import("./truescene-background.js");
      background = await createBackground(exports);
      for (const item of pending) {
        if (queuePauseRequested) break;
        item.status = "Opening";
        renderQueue();
        item.status = "Exporting";
        renderQueue();
        await background.export(item.file, queueDir, adjust.value);
        item.status = "Done";
        completed++;
        q("queueProgress").value = Math.round(
          ((completedBefore + completed) / queue.length) * 100,
        );
        q("queueStatus").textContent =
          `Exported ${completedBefore + completed} of ${queue.length}`;
        renderQueue();
      }
    } catch (error) {
      const active = queue.find(
        (item) => item.status === "Exporting" || item.status === "Opening",
      );
      if (active) active.status = `Failed: ${error.message}`;
      q("queueStatus").textContent = `Export stopped: ${error.message}`;
    } finally {
      background?.close();
      queueRunning = false;
      queuePauseRequested = false;
      q("queueStart").disabled = false;
      q("queueStop").disabled = true;
      q("queueClear").disabled = false;
      if (queue.every((item) => item.status === "Done"))
        q("queueStatus").textContent = "Queue completed";
      else if (queue.some((item) => item.status === "Done"))
        q("queueStatus").textContent = "Paused — Start Export to resume";
      renderQueue();
    }
  };
  renderQueue();
  const queueExport = () => {
    if (show(queueDlg)) fillAdjust();
  };
  $("exQueue").onclick = queueExport;

  const fields = [
    ...ex.querySelectorAll("input[id]:not([type=file]), select[id]"),
  ];
  for (const f of fields)
    if (f.id in S.export)
      f[f.type === "checkbox" ? "checked" : "value"] = S.export[f.id];
  ex.dispatchEvent(new Event("change"));
  ex.addEventListener("change", () => {
    for (const f of fields)
      S.export[f.id] = f.type === "checkbox" ? f.checked : f.value;
    save();
  });
  exDlg.addEventListener("close", () => (ex.open = false));
  const exportCopy = () => {
    if (show(exDlg)) ex.open = true;
  };

  // ---- Settings dialog ----
  const set = dialog("Settings");
  const pick = (k, label, opts) =>
    `<label>${label}<select data-k="${k}">${opts.map(([v, t]) => `<option value="${v}">${t}</option>`).join("")}</select></label>`;
  const check = (k, label) =>
    `<label>${label}<input type="checkbox" data-k="${k}"></label>`;
  set.insertAdjacentHTML(
    "beforeend",
    `
    <section data-s="preview"><h3>Preview</h3>
      ${pick("previewMax", "Render size while editing", [
        [512, "512 px"],
        [800, "800 px"],
        [1000, "1000 px"],
        [1600, "1600 px"],
        [2400, "2400 px"],
        [100000, "Full"],
      ])}
      ${pick("interval", "Full-size blur render interval", [
        [100, "100 ms"],
        [250, "250 ms"],
        [500, "500 ms"],
        [1000, "1 second"],
      ])}
      ${pick(
        "maskModel",
        "Masking model",
        maskModels.map((name) => [name, maskModelLabels[name] || name]),
      )}
      ${pick("imageRendering", "Image rendering style", [
        ["auto", "Auto"],
        ["smooth", "Smooth"],
        ["high-quality", "High quality"],
        ["pixelated", "Pixelated"],
        ["crisp-edges", "Crisp edges"],
      ])}
      ${pick("theme", "App theme", [
        ["system", "System"],
        ["light", "Light"],
        ["dark", "Dark"],
      ])}
      ${check("navigator", "Zoom navigator")}</section>

    <section data-s="presets"><h3>Presets</h3>
      ${check("preservePerspective", "Apply Preset without overwriting Perspective")}</section>

    <section data-s="monitors"><h3>Monitors</h3>
      ${check("info", "Photo properties")}${check("rgb", "RGB bars")}${check("cmyk", "CMYK bars")}${check("scopes", "Histogram and color scopes")}${pick(
        "cie",
        "CIE chart color space",
        [
          ["auto", "Auto (follows proof)"],
          ["srgb", "sRGB"],
          ["adobe", "Adobe RGB"],
          ["p3", "Display P3"],
          ["prophoto", "ProPhoto RGB"],
        ],
      )}</section>`,
  );
  const settings = (section = "preview") => {
    if (section === "export") return exportCopy();
    if (section === "print") return window.app.printPDF();
    if (section === "lut") return window.app.lutSettings();
    show(set); // preview and monitors share one dialog
  };

  const cieSelect = set.querySelector('[data-k="cie"]');
  window.setCieSpace = (space) => {
    if (!["auto", "srgb", "adobe", "p3", "prophoto"].includes(space)) return;
    S.cie = space;
    cieSelect.value = space;
    save();
    apply();
  };

  // Factory Reset — dedicated section at the bottom of Settings.
  const resetPanel = document.createElement("div");
  resetPanel.className = "ts-factory-reset";
  resetPanel.innerHTML = `
  <h3>Factory Reset</h3>
  <p>Erase all TrueScene Studio app data, including saved settings,
  presets, masks, and other data stored in the app's AppData folder.
  The application itself and your original photos will not be deleted.
  TrueScene Studio will restart with default settings.</p>
  <button type="button" id="factoryResetButton">Factory Reset…</button>
`;

  set.append(resetPanel);

  resetPanel
    .querySelector("#factoryResetButton")
    .addEventListener("click", async () => {
      if (!ipc) {
        alert("Factory Reset requires Electron.");
        return;
      }

      const confirmed = await ipc.invoke("truescene:confirm", {
        title: "Factory Reset",
        message:
          "This will permanently erase all data stored by TrueScene Studio. Your original photos and the installed application will not be affected. Continue to the final confirmation?",
        confirmLabel: "Continue",
        cancelLabel: "Cancel",
      });

      if (!confirmed) return;

      await ipc.invoke("truescene:factory-reset");
      localStorage.clear();
    });

  // ---- Stage monitors ----
  const info = document.createElement("div");
  info.id = "info";
  info.hidden = true;
  info.innerHTML =
    '<div id="mProps"><b id="mName"></b><div id="mCam"></div><div id="mSize"></div></div><div id="mRgb"></div><div id="mCmyk"></div>';
  $("stage").append(info);
  let file = null;
  const apply = () => {
    window.cieSpace = S.cie;
    worker.postMessage({ type: "params", params: {} }); // redraw the scopes
    worker.postMessage({
      type: "settings",
      previewMax: +S.previewMax,
      interval: +S.interval,
    });
    ipc?.send("truescene:theme", S.theme);
    document.documentElement.style.setProperty(
      "--truescene-image-rendering",
      S.imageRendering,
    );
    window.truesceneSettings = S;
    exports.o.maskModel = S.maskModel;
    $("nav").style.display = S.navigator ? "" : "none";
    $("scopes").style.display = S.scopes ? "" : "none";
    $("mProps").hidden = !S.info;
    $("mRgb").hidden = !S.rgb;
    $("mCmyk").hidden = !S.cmyk;
    info.hidden = !file || !(S.info || S.rgb || S.cmyk);
  };
  set.querySelectorAll("[data-k]").forEach((el) => {
    const k = el.dataset.k,
      box = el.type === "checkbox";
    el[box ? "checked" : "value"] = S[k];
    el.onchange = () => {
      S[k] = box ? el.checked : el.value;
      save();
      apply();
      if (k === "cie") window.app?.proof?.(S.cie);
      if (
        k === "maskModel" &&
        file &&
        document.body.dataset.fileOpen === "true"
      )
        window.detectSubjectMask?.();
    };
  });

  const source = exports.source;
  exports.source = function (f) {
    file = f || null;
    $("mName").textContent = f?.name || "";
    $("mCam").textContent = "";
    apply();
    if (!f) return source.call(this, null);
    camera(f)
      .then((t) => {
        if (file === f) $("mCam").innerText = t;
      })
      .catch(() => {});
    return source.call(this, f);
  };
  const bars = (el, list) =>
    (el.innerHTML = list
      .map(
        ([n, v, c]) =>
          `<div class="mbar"><span>${n}</span><span><i style="display:block;width:${v}%;background:${c}"></i></span><span>${Math.round(v)}</span></div>`,
      )
      .join(""));
  let timer;
  worker.addEventListener("message", ({ data: m }) => {
    if (m.type !== "rendered" || !file) return;
    clearTimeout(timer);
    if (m.previewScale < 1) return;
    const renderedFile = file;
    timer = setTimeout(async () => {
      try {
        const { bitmap, fullW, fullH } = await snapshot(64);
        if (file !== renderedFile) {
          bitmap.close();
          return;
        }
        const g = new OffscreenCanvas(bitmap.width, bitmap.height).getContext(
          "2d",
        );
        g.drawImage(bitmap, 0, 0);
        bitmap.close();
        const d = g.getImageData(0, 0, g.canvas.width, g.canvas.height).data,
          sum = [0, 0, 0, 0, 0, 0, 0];
        for (let i = 0; i < d.length; i += 4) {
          // RGB and (uncalibrated) CMYK averages
          const rgb = [d[i] / 255, d[i + 1] / 255, d[i + 2] / 255],
            k = 1 - Math.max(...rgb);
          [
            ...rgb,
            ...rgb.map((v) => (k < 1 ? (1 - v - k) / (1 - k) : 0)),
            k,
          ].forEach((v, j) => (sum[j] += v));
        }
        const a = sum.map((v) => (v / (d.length / 4)) * 100);
        document.body.dataset.rgb = JSON.stringify({
          r: a[0],
          g: a[1],
          b: a[2],
        });
        document.body.dataset.cmyk = JSON.stringify({
          c: a[3],
          m: a[4],
          y: a[5],
          k: a[6],
        });
        $("mSize").textContent =
          `${fullW} × ${fullH} · ${((fullW * fullH) / 1e6).toFixed(1)} MP · ${(file.size / 1048576).toFixed(1)} MB`;
        bars($("mRgb"), [
          ["R", a[0], "#f55"],
          ["G", a[1], "#5c5"],
          ["B", a[2], "#59f"],
        ]);
        bars($("mCmyk"), [
          ["C", a[3], "#0cd"],
          ["M", a[4], "#e3a"],
          ["Y", a[5], "#ed3"],
          ["K", a[6], "#999"],
        ]);
      } catch (error) {
        if (file === renderedFile)
          console.error("Color average calculation failed:", error);
      }
    }, 200);
  });

  // ---- Commands (menu bar in main.js, or DevTools: app.exportCopy()) ----
  const app = {
    open: (path) => path && window.openImage(path),
    aiErase: async () => {
      if (!file) {
        window.notify?.("app", "error", "Open a photo before starting AI Erase.");
        return;
      }
      if (!ipc) {
        window.notify?.("app", "error", "AI Erase requires the Electron app.");
        return;
      }
      try {
        let source;
        const rawExtensions = /\.(dng|nef|nrw|cr2|cr3|crw|arw|raf|orf|rw2|pef|srw|raw|rwl|3fr|iiq)$/i;
        if (!rawExtensions.test(file.name)) {
          const bitmap = await createImageBitmap(file);
          try {
            const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
            const context = canvas.getContext("2d", { willReadFrequently: true });
            context.drawImage(bitmap, 0, 0);
            source = {
              type: "aiEraseSource",
              width: bitmap.width,
              height: bitmap.height,
              data: context.getImageData(0, 0, bitmap.width, bitmap.height).data,
            };
          } finally {
            bitmap.close();
          }
        } else {
          const requestId = `ai-erase-source-${Date.now()}-${Math.random()}`;
          source = await new Promise((resolve, reject) => {
            const timeout = setTimeout(() => {
              worker.removeEventListener("message", onMessage);
              reject(new Error("Timed out while preparing the original image."));
            }, 60_000);
            const onMessage = ({ data: message }) => {
              if (message.requestId !== requestId) return;
              clearTimeout(timeout);
              worker.removeEventListener("message", onMessage);
              if (message.type === "error")
                reject(new Error(message.message || "Could not read the original image."));
              else resolve(message);
            };
            worker.addEventListener("message", onMessage);
            worker.postMessage({ type: "aiEraseSource", requestId });
          });
        }
        await ipc.invoke("truescene:ai-erase-open", {
          ...source,
          name: file.name,
          mimeType: file.type,
          maskModel: window.truesceneSettings?.maskModel,
        });
      } catch (error) {
        window.notify?.("app", "error", `Could not open AI Erase: ${error.message}`);
      }
    },
    unloadFile: () => window.unloadFile?.(),
    loadLUT: (path) => {
      if (!path) return;
      const fs = window.require("fs"),
        name = window.require("path").basename(path);
      $("cubeIn").onchange({
        target: { files: [new File([fs.readFileSync(path)], name)] },
      });
    },
    exportCUBE: () =>
      file && worker.postMessage({ type: "exportCube", size: 33 }),
    exportCopy,
    queueExport,
    settings,
  };
  window.app = app;
  import("./truescene-print.js").then((m) => m.start({ dialog, show }));
  window.lutWorker = worker;
  import("./truescene-lut.js").then((m) => m.start({ dialog, show }));
  window.saveCube = async (text) => {
    const name = `${(file?.name || "truescene").replace(/\.[^.]+$/, "")}.cube`;
    try {
      await ipc.invoke("truescene:export-cube", { name, text });
    } catch {
      // until main.js has the handler: normal download
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([text]));
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    }
  };
  ipc?.on("truescene:menu", (_e, cmd, arg) => app[cmd]?.(arg));

  // ---- Monitor window (Settings > Show Monitor): CIE, waveform, vectorscope and histogram share one rendered snapshot ----
  // sendMonitor() sends a fresh snapshot while the window is open; sendMonitor(null) clears it
  let monitorOpen = false,
    monitorRev = 0;
  window.sendMonitor = async (clear) => {
    const rev = ++monitorRev;
    if (clear === null) {
      ipc?.send("truescene:monitor-data", null);
      return;
    }
    if (!ipc || !monitorOpen || document.body.dataset.fileOpen !== "true")
      return;
    let bitmap;
    try {
      ({ bitmap } = await snapshot(512));
      if (rev !== monitorRev || document.body.dataset.fileOpen !== "true")
        return;
      const { width: w, height: h } = bitmap,
        g = new OffscreenCanvas(w, h).getContext("2d", {
          willReadFrequently: true,
        });
      g.drawImage(bitmap, 0, 0);
      let space = window.cieSpace || "auto"; // same primaries as the on-stage CIE chart
      if (space === "auto") {
        const proof = $("proofSelect")?.value;
        space = proof && proof !== "auto" ? proof.split(":").pop() : "srgb";
      }
      ipc.send("truescene:monitor-data", {
        w,
        h,
        pixels: g.getImageData(0, 0, w, h).data,
        space,
      });
    } catch (error) {
      console.error("Monitor refresh failed:", error);
    } finally {
      bitmap?.close();
    }
  };
  ipc?.on("truescene:monitor-state", (_e, open) => {
    monitorOpen = !!open;
    if (monitorOpen) window.sendMonitor();
  });

  app["reset"] = () => {
    choice({
      title: "Security Warning",
      message: "Are you sure you want to reset all adjustments?",
      onConfirm: () => {
        applyEdits({ duo: 0, duoShadow: "#1b1f5e", duoHigh: "#ffd27a" });
      },
    });
  };

  apply();
}

async function camera(f) {
  const v = new DataView(await f.slice(0, 1 << 20).arrayBuffer()),
    txt = (o, n) =>
      String.fromCharCode(...new Uint8Array(v.buffer, o, n))
        .replace(/\0.*$/, "")
        .trim();
  let base = 0;
  if (v.getUint16(0) === 0xffd8) {
    // JPEG: find the Exif header
    while (
      base < Math.min(v.byteLength - 4, 65536) &&
      v.getUint32(base) !== 0x45786966
    )
      base++;
    base += 6;
  }
  const le = v.getUint16(base) === 0x4949;
  if (!le && v.getUint16(base) !== 0x4d4d) return "No camera data";
  const u16 = (o) => v.getUint16(o, le),
    u32 = (o) => v.getUint32(o, le),
    t = {};
  const read = (dir) => {
    for (let i = 0, n = u16(dir); i < n; i++) {
      const e = dir + 2 + i * 12,
        tag = u16(e),
        type = u16(e + 2),
        len = u32(e + 4);
      const at =
        len * ([0, 1, 1, 2, 4, 8][type] || 1) > 4 ? base + u32(e + 8) : e + 8;
      try {
        t[tag] =
          type === 2
            ? txt(at, len)
            : type === 5
              ? u32(at) / u32(at + 4)
              : type === 3
                ? u16(at)
                : u32(at);
      } catch {}
    }
  };
  read(base + u32(base + 4));
  if (t[0x8769]) read(base + t[0x8769]);
  const s = t[0x829a];
  return (
    [
      [t[0x10f], t[0x110]].filter(Boolean).join(" "),
      t[0xa434],
      [
        s && (s < 1 ? `1/${Math.round(1 / s)} s` : `${s} s`),
        t[0x829d] && `f/${+t[0x829d].toFixed(1)}`,
        t[0x8827] && `ISO ${t[0x8827]}`,
        t[0x920a] && `${Math.round(t[0x920a])} mm`,
      ]
        .filter(Boolean)
        .join("  "),
      t[0x9003],
    ]
      .filter(Boolean)
      .join("\n") || "No camera data"
  );
}
