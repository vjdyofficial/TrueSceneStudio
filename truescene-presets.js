// Preset manager and built-in looks (localStorage list + .tsc files through IPC)
import { haldImage, formatCubeTitle } from "./truescene-lut.js";
import { decodePatch } from "./truescene-gcam.js";

const KEY = "truescene.presets";
const isLmcPreset = (preset) =>
  preset?.kind === "lmc-xml-lut" && preset.colorSource === "lut";
const skip =
  /^(points|picks|perspX|perspY|perspZ|crop|redEyes|depthPoints|lensDepthPoints|lensX|lensY|mbX|mbY|gradX1|gradY1|gradX2|gradY2|grad[1-4]X[12]|grad[1-4]Y[12]|gradSelected|dofShowMask|lensShow|maskShow|gradShowMask|subjectMaskShow|grad[1-4]Show)$/i;
const BUILTIN = {
  Vivid: { relightOn: false, vibrance: 0.55, saturation: 0.22, contrast: 0.12 },
  Inverted: {
    relightOn: false,
    duo: 1,
    duoShadow: "#ffffff",
    duoHigh: "#000000",
    duoBal: 0,
    duoCon: 0.15,
  },
};

const ipc = globalThis.require?.("electron").ipcRenderer;
const fs = globalThis.require?.("fs");
const path = globalThis.require?.("path");
const pack = (name, params) =>
  JSON.stringify(
    {
      format: "truescene-preset",
      version: 1,
      name,
      created: new Date().toISOString(),
      params,
    },
    null,
    2,
  );
const unpack = (text) => {
  const data = JSON.parse(text);
  const params =
    data?.params && typeof data.params === "object" ? data.params : data;
  if (!params || typeof params !== "object" || Array.isArray(params))
    throw new Error("not a TrueScene preset");
  return { name: typeof data?.name === "string" ? data.name : "", params };
};
const upgradeGradientParams = (params) => {
  const upgraded = { ...params };
  const legacyGradient = [
    ["gradShape", "grad1Shape"],
    ["gradInvert", "grad1Invert"],
    ["gradExp", "grad1Exp"],
    ["gradCon", "grad1Con"],
    ["gradSat", "grad1Sat"],
    ["gradTemp", "grad1Temp"],
  ];
  if (legacyGradient.some(([oldKey]) => Object.hasOwn(upgraded, oldKey))) {
    upgraded.grad1On ??= true;
    for (const [oldKey, newKey] of legacyGradient)
      if (!Object.hasOwn(upgraded, newKey) && Object.hasOwn(upgraded, oldKey))
        upgraded[newKey] = upgraded[oldKey];
  }
  for (const key of [
    "gradShape",
    "gradInvert",
    "gradExp",
    "gradCon",
    "gradSat",
    "gradTemp",
    "gradShowMask",
    "gradX1",
    "gradY1",
    "gradX2",
    "gradY2",
  ])
    delete upgraded[key];
  return upgraded;
};
const upgradeRelightParams = (params) => {
  const upgraded = { ...params };
  const mode = Math.max(
    1,
    Math.min(4, Math.round(Number(upgraded.relightMode) || 1)),
  );
  const targets =
    mode === 4 ? [4] : Array.from({ length: mode }, (_, index) => index + 1);
  for (const [oldKey, suffix] of [
    ["relight", "Strength"],
    ["relightSize", "Radius"],
    ["relightTransition", "Softness"],
    ["relightWarm", "Warm"],
    ["relightHue", "Hue"],
    ["relightSat", "Sat"],
  ]) {
    for (const target of targets) {
      const newKey = `relight${target}${suffix}`;
      if (!Object.hasOwn(upgraded, newKey) && Object.hasOwn(upgraded, oldKey))
        upgraded[newKey] = upgraded[oldKey];
    }
    delete upgraded[oldKey];
  }
  for (let mode = 1; mode <= 4; mode++) {
    const oldKey = `relight${mode}Transition`,
      newKey = `relight${mode}Softness`;
    if (!Object.hasOwn(upgraded, newKey) && Object.hasOwn(upgraded, oldKey))
      upgraded[newKey] = upgraded[oldKey];
    delete upgraded[oldKey];
  }
  return upgraded;
};
const upgradeParams = (params) => {
  const upgraded = upgradeRelightParams(upgradeGradientParams(params));
  // Older presets may predate the Relight enable switch. Keep Relight enabled
  // unless the preset explicitly records it as bypassed.
  if (!Object.hasOwn(upgraded, "relightOn")) upgraded.relightOn = true;
  return upgraded;
};

export function start({ state, send, loaders, box, parseCube }) {
  // color pickers under Effects
  const picks = [
    ["duoShadow", "Shadows", "#1b1f5e"],
    ["duoHigh", "Highlights", "#ffd27a"],
  ].map(([key, text, def]) => {
    const row = document.createElement("label");
    row.className = "row";
    row.innerHTML = `<span>${text}</span><input type="color" value="${def}">`;
    const input = row.lastChild;
    input.oninput = () => send({ [key]: input.value });
    box["Gradient Map"].append(row);
    loaders.push({ load: (p) => (input.value = p[key] || def) });
    return row;
  });

  let saved = {};
  try {
    saved = JSON.parse(localStorage.getItem(KEY)) || {};
  } catch {}
  const store = () => {
    try {
      const compact = Object.fromEntries(
        Object.entries(saved).map(([name, preset]) => [
          name,
          isLmcPreset(preset) ? { ...preset, xmlText: null } : preset,
        ]),
      );
      localStorage.setItem(KEY, JSON.stringify(compact));
      return true;
    } catch (error) {
      console.error("Could not save preset metadata:", error);
      return false;
    }
  };
  const look = () =>
    JSON.parse(
      JSON.stringify(
        Object.fromEntries(
          Object.entries(state).filter(([k]) => !skip.test(k)),
        ),
      ),
    );
  const apply = (preset) => {
    if (isLmcPreset(preset)) return applyLmcPreset(preset);
    if (!window.applyEdits) return;
    const own = Object.fromEntries(
      Object.entries(state).filter(([k]) => skip.test(k)),
    );
    const next = { ...own, ...upgradeParams(preset) };
    // When enabled, keep the current image's perspective values instead of
    // replacing them with values stored in the selected preset.
    let preservePerspective = window.truesceneSettings?.preservePerspective;
    if (typeof preservePerspective !== "boolean") {
      try {
        preservePerspective =
          JSON.parse(localStorage.getItem("truescene.settings") || "{}")
            .preservePerspective === true;
      } catch {
        preservePerspective = false;
      }
    }
    if (preservePerspective) {
      for (const key of [
        "perspX",
        "perspY",
        "perspZ",
        "vertical",
        "horizontal",
        "rotate",
        "scale",
        "skew",
      ]) {
        if (Object.hasOwn(state, key)) next[key] = state[key];
        else delete next[key];
      }
    }
    window.applyEdits(next);
    window.onEdit?.();
    refreshPresetPanel();
  };

  const saveTsc = async (presetName, params) => {
    const name = (presetName || "Preset").trim() || "Preset";
    try {
      let exportParams = params;
      if (isLmcPreset(params) && !params.xmlText) {
        const lib = await import("./truescene-library.js");
        exportParams = { ...params, xmlText: await lib.readLmcConfig(params.xmlFile) };
      }
      const text = pack(name, exportParams);
      if (ipc) {
        const saved = await ipc.invoke("truescene:save-preset", { name, text });
        if (saved === null)
          window.notify?.("app", "canceled", "Preset save canceled");
        else
          window.notify?.(
            "app",
            "done",
            `Preset saved: ${path.basename(saved)}`,
          );
      } else {
        const a = document.createElement("a");
        a.href = URL.createObjectURL(
          new Blob([text], { type: "application/json" }),
        );
        a.download = `${name}.tsc`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      }
    } catch (err) {
      window.notify?.("app", "error", `Preset save failed: ${err.message}`);
    }
  };
  const importTsc = async (text, fallbackName) => {
    try {
      const { name, params } = unpack(text);
      let n = (name || fallbackName || "Preset").trim() || "Preset";
      for (let i = 2, base = n; saved[n]; i++) n = `${base} ${i}`;
      if (isLmcPreset(params)) await registerLmcPreset(n, params);
      else {
        saved[n] = params;
        if (!store()) throw new Error("Preset storage is unavailable or full.");
      }
      render();
      window.notify?.("app", "done", `Preset imported: ${n}`);
    } catch (err) {
      window.notify?.("app", "error", `Cannot read preset: ${err.message}`);
    }
  };
  const openTsc = async () => {
    if (ipc) {
      try {
        const f = await ipc.invoke("truescene:open-preset");
        if (f) importTsc(f.text, f.name);
      } catch (err) {
        window.notify?.("app", "error", `Cannot open preset: ${err.message}`);
      }
    } else {
      const input = document.createElement("input");
      input.type = "file";
      input.accept = ".tsc";
      input.onchange = async () =>
        input.files[0] &&
        importTsc(
          await input.files[0].text(),
          input.files[0].name.replace(/\.tsc$/i, ""),
        );
      input.click();
    }
  };

  const d = document.createElement("dialog");
  d.className = "ts ts-presets";
  d.innerHTML = `<form method="dialog" class="ts-head"><h3>Preset Manager</h3><button class="transparent_button"><img src="icons/monosource/close.svg" class="tint"></button></form>
    <div class="preset-tabs" role="tablist" aria-label="Preset library">
      <button type="button" class="tab active" id="presetTab" role="tab" aria-selected="true" aria-controls="presetTabPanel">PRESETS</button>
      <button type="button" class="tab" id="lutTab" role="tab" aria-selected="false" aria-controls="lutTabPanel" tabindex="-1">LUTS</button>
    </div>
    <section class="preset-tab-panel" id="presetTabPanel" role="tabpanel" aria-labelledby="presetTab">
      <label class="preset-save-row"><input id="presetName" type="text" placeholder="Preset name"><button type="button" id="presetSaveCurrent">Save current</button></label>
      <div class="preset-files"><button type="button" id="presetSaveFile">Save as file</button><button type="button" id="presetOpenFile">Open from file</button></div>
      <div class="preset-list"></div>
    </section>
    <section class="preset-tab-panel" id="lutTabPanel" role="tabpanel" aria-labelledby="lutTab" hidden>
      <div class="lut-manager"><div id="lutMgrList"></div><button type="button" id="lutMgrAdd">Add LUT…</button></div>
    </section>`;
  document.body.append(d);
  const name = d.querySelector("#presetName"),
    add = d.querySelector("#presetSaveCurrent");
  const list = d.querySelector(".preset-list");
  const presetPanel = d.querySelector("#presetTabPanel");
  const presetPreviewSrc = "images/preview.jpg";
  const tabs = [...d.querySelectorAll('[role="tab"]')];
  const switchTab = (tab) => {
    for (const button of tabs) {
      const active = button === tab;
      button.classList.toggle("active", active);
      button.setAttribute("aria-selected", String(active));
      button.tabIndex = active ? 0 : -1;
      d.querySelector(`#${button.getAttribute("aria-controls")}`).hidden =
        !active;
    }
  };
  for (const [index, tab] of tabs.entries()) {
    tab.onclick = () => switchTab(tab);
    tab.onkeydown = (event) => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      const next =
        tabs[
          (index + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) %
            tabs.length
        ];
      switchTab(next);
      next.focus();
    };
  }
  d.querySelector("#presetSaveFile").onclick = () =>
    saveTsc(name.value.trim() || "Preset", look());
  d.querySelector("#presetOpenFile").onclick = openTsc;
  if (ipc && fs)
    ipc.on("preset-file", async (_e, filePath) => {
      try {
        await importTsc(
          fs.readFileSync(filePath, "utf8"),
          path.basename(filePath, path.extname(filePath)),
        );
      } catch (err) {
        window.notify?.("app", "error", `Cannot read preset: ${err.message}`);
      }
    });
  const button = (text, fn, action) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "icon_button";
    b.innerHTML = `<img src="icons/monosource/${text}.svg" class="tint">`;
    if (action) b.dataset.action = action;
    b.onclick = fn;
    return b;
  };
  const render = () => {
    // The manager is intentionally limited to user-saved presets.
    const entries = Object.entries(saved);
    const rows = entries.map(([n, params]) => {
      const row = document.createElement("div");
      row.className = "preset-item";
      row.dataset.presetName = n;
      const preview = document.createElement("img");
      preview.className = "preset-preview";
      // Keep the fixed source image as a placeholder, then replace it with
      // the same adjustment-rendered preview used by the right-side Preset panel.
      preview.src = presetPreviewSrc;
      preview.alt = `Preview of ${n}`;
      preview.dataset.previewState = "loading";
      if (!presetManagerOpen)
        renderPresetPreview(params)
          .then((url) => {
            if (preview.isConnected) {
              preview.src = url;
              preview.dataset.previewState = "ready";
            }
          })
          .catch((error) => {
            console.warn(`Could not render ${n} preset-manager preview:`, error);
            if (preview.isConnected) preview.dataset.previewState = "fallback";
          });
      const title = document.createElement("input");
      title.value = n;
      title.style.flex = 1;
      row.append(
        preview,
        title,
        button("check", () => apply(params), "apply"),
      );
      row.append(button("save_as", () => saveTsc(n, params), "save"));
      title.onchange = () => {
        const next = title.value.trim();
        if (next && next !== n && !saved[next]) {
          saved[next] = params;
          delete saved[n];
          store();
        }
        render();
        refreshPresetPanel();
      };
      if (!isLmcPreset(params))
        row.append(button("refresh", () => {
          saved[n] = look();
          store();
          render();
          refreshPresetPanel();
        }, "refresh"));
      row.append(button("delete", async () => {
          delete saved[n];
          if (!store()) {
            saved[n] = params;
            window.notify?.("app", "error", "Could not update preset storage.");
            return;
          }
          if (isLmcPreset(params)) {
            try {
              await removeLmcPreset(params);
            } catch (error) {
              window.notify?.("app", "error", `LMC preset cleanup failed: ${error.message}`);
            }
          }
          render();
          refreshPresetPanel();
        }, "delete"));
      return row;
    });
    list.replaceChildren(...rows);
    if (!entries.length) {
      const empty = document.createElement("p");
      empty.className = "preset-empty";
      empty.textContent =
        "No saved presets yet. Save your current adjustments to get started.";
      list.append(empty);
    }
    refreshPresetPanel();
    publishPresetManagerState();
  };

  add.onclick = () => {
    let n = name.value.trim() || "Preset";
    for (let i = 2, base = n; saved[n]; i++) n = `${base} ${i}`;
    saved[n] = look();
    name.value = "";
    store();
    render();
  };

  // Right-panel Preset category: render each look against the fixed preview photo.
  // This uses an isolated WebGL worker so generating thumbnails never changes
  // the currently opened photograph or its live editing state.
  let presetPreviewWorker = null;
  let presetPreviewInit = null;
  let presetPreviewQueue = Promise.resolve();
  let presetPreviewId = 0;
  const presetPreviewCache = new Map();
  const presetPreviewPending = new Map();
  const waitForPreviewMessage = (type, id = null) =>
    new Promise((resolve, reject) => {
      const onMessage = ({ data }) => {
        if (data.type === "error") {
          cleanup();
          reject(new Error(data.message || "Preset preview failed."));
        } else if (data.type === type && (id === null || data.id === id)) {
          cleanup();
          resolve(data);
        }
      };
      const cleanup = () =>
        presetPreviewWorker.removeEventListener("message", onMessage);
      presetPreviewWorker.addEventListener("message", onMessage);
    });
  const ensurePresetPreviewWorker = async () => {
    if (presetPreviewInit) return presetPreviewInit;
    presetPreviewInit = (async () => {
      const source = new Image();
      source.src = presetPreviewSrc;
      await source.decode();
      const bitmap = await createImageBitmap(source);
      presetPreviewWorker = new Worker("truescene-worker.js");
      const canvas = new OffscreenCanvas(256, 256);
      presetPreviewWorker.postMessage({ type: "init", canvas }, [canvas]);
      const rendered = waitForPreviewMessage("rendered");
      presetPreviewWorker.postMessage({ type: "image", bitmap }, [bitmap]);
      await rendered;
    })().catch((error) => {
      presetPreviewWorker?.terminate();
      presetPreviewWorker = null;
      presetPreviewInit = null;
      throw error;
    });
    return presetPreviewInit;
  };
  const renderPresetPreview = (params) => {
    const cacheKey = isLmcPreset(params)
      ? `lmc:${params.lutName}:${params.strength}:${params.lensSuffix}`
      : JSON.stringify(params);
    if (presetPreviewCache.has(cacheKey))
      return Promise.resolve(presetPreviewCache.get(cacheKey));
    if (presetPreviewPending.has(cacheKey))
      return presetPreviewPending.get(cacheKey);
    const task = presetPreviewQueue.then(async () => {
      if (isLmcPreset(params)) {
        const lib = await import("./truescene-library.js");
        const cubeText = await lib.readLut(params.lutName);
        const { img, side } = haldImage(cubeText, 4);
        const source = new OffscreenCanvas(side, side);
        source.getContext("2d").putImageData(img, 0, 0);
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 256;
        const context = canvas.getContext("2d");
        context.imageSmoothingEnabled = false;
        context.drawImage(source, 0, 0, 256, 256);
        const url = canvas.toDataURL("image/png");
        presetPreviewCache.set(cacheKey, url);
        return url;
      }
      await ensurePresetPreviewWorker();
      // Start from worker defaults for every preset; otherwise omitted values
      // would leak from the previously rendered card into this thumbnail.
      let rendered = waitForPreviewMessage("rendered");
      presetPreviewWorker.postMessage({ type: "reset" });
      await rendered;
      rendered = waitForPreviewMessage("rendered");
      presetPreviewWorker.postMessage({
        type: "params",
        params: upgradeParams(params),
      });
      await rendered;
      const id = ++presetPreviewId;
      const snapshot = waitForPreviewMessage("snapshot", id);
      presetPreviewWorker.postMessage({ type: "snapshot", id, size: 256 });
      const result = await snapshot;
      const canvas = document.createElement("canvas");
      canvas.width = result.bitmap.width;
      canvas.height = result.bitmap.height;
      canvas.getContext("2d").drawImage(result.bitmap, 0, 0);
      result.bitmap.close();
      const url = canvas.toDataURL("image/jpeg", 0.9);
      presetPreviewCache.set(cacheKey, url);
      return url;
    });
    presetPreviewQueue = task.catch(() => {});
    presetPreviewPending.set(cacheKey, task);
    task.then(
      () => {
        if (presetPreviewPending.get(cacheKey) === task)
          presetPreviewPending.delete(cacheKey);
      },
      () => {
        if (presetPreviewPending.get(cacheKey) === task)
          presetPreviewPending.delete(cacheKey);
      },
    );
    return task;
  };
  let presetManagerOpen = false;
  let presetManagerRevision = 0;
  const lutManagerPreviewCache = new Map();
  const publishPresetManagerState = async () => {
    if (!ipc || !presetManagerOpen) return;
    const revision = ++presetManagerRevision;
    let luts = [];
    let lutError = "";
    try {
      const lib = await import("./truescene-library.js");
      luts = await lib.listLuts();
    } catch (error) {
      lutError = error.message;
      console.error("Could not load preset manager LUTs:", error);
    }
    const presets = Object.entries(saved).map(([name, params]) => ({
      name,
      isLmc: isLmcPreset(params),
      preview: presetPreviewSrc,
    }));
    const sendState = () =>
      ipc.send("truescene:preset-manager-state", {
        presets,
        luts,
        lutPreviews: {},
        lutError,
      });
    if (revision !== presetManagerRevision) return;
    sendState();
    const presetPreviewTask = Promise.all(
      presets.map(async (preset) => {
        try {
          return await renderPresetPreview(saved[preset.name]);
        } catch (error) {
          console.warn(
            `Could not render ${preset.name} preset manager preview:`,
            error,
          );
          return presetPreviewSrc;
        }
      }),
    );
    const lutPreviewEntries = await Promise.all(
      luts.map(async (name) => {
        try {
          if (!lutManagerPreviewCache.has(name)) {
            const preview = await window.renderLutThumbnail?.(name, 88);
            if (preview?.src) lutManagerPreviewCache.set(name, preview.src);
          }
          return [name, lutManagerPreviewCache.get(name) || ""];
        } catch (error) {
          console.warn(`Could not render ${name} LUT manager preview:`, error);
          return [name, ""];
        }
      }),
    );
    const lutPreviews = Object.fromEntries(lutPreviewEntries);
    if (revision !== presetManagerRevision) return;
    ipc.send("truescene:preset-manager-state", {
      presets,
      luts,
      lutPreviews,
      lutError,
    });
    const previews = await presetPreviewTask;
    if (revision !== presetManagerRevision) return;
    ipc.send("truescene:preset-manager-state", {
      presets: presets.map((preset, index) => ({
        ...preset,
        preview: previews[index],
      })),
      luts,
      lutPreviews,
      lutError,
    });
  };

  const presetDetails = document.createElement("details");
  presetDetails.className = "ts-preset-panel";
  presetDetails.innerHTML =
    '<summary><img src="icons/monosource/presets.svg" class="tint details_icon"><span>Preset</span></summary><div class="preset-panel-list"></div>';
  box.Color.parentNode.after(presetDetails);
  const presetPanelList = presetDetails.querySelector(".preset-panel-list");
  function refreshPresetPanel() {
    if (!presetPanelList) return;
    const entries = [
      ["Default", { relightOn: false }],
      ...Object.entries(BUILTIN),
      ...Object.entries(saved),
    ];
    const cards = entries.map(([presetName, params]) => {
      const card = document.createElement("button");
      card.type = "button";
      card.className = "preset-panel-card";
      card.title = `Apply ${presetName}`;
      const image = document.createElement("img");
      image.src = presetPreviewSrc;
      image.alt = `Preview of ${presetName}`;
      image.dataset.previewState = "loading";
      const label = document.createElement("span");
      label.textContent = presetName;
      card.append(image, label);
      card.onclick = () => apply(params);
      renderPresetPreview(params)
        .then((url) => {
          if (image.isConnected) {
            image.src = url;
            image.dataset.previewState = "ready";
          }
        })
        .catch((error) => {
          console.warn(`Could not render ${presetName} preset preview:`, error);
          image.dataset.previewState = "fallback";
        });
      return card;
    });
    presetPanelList.replaceChildren(...cards);
  }

  // Populate the right-panel Preset category immediately at startup. Previously
  // it was only refreshed when the Preset Manager was opened or a preset changed.
  refreshPresetPanel();

  // ---- LUT manager: add and remove LUT files from inside the presets dialog ----
  const lutMgr = d.querySelector("#lutMgrList");
  let lutRender = 0;
  const confirmRemove = async (message) => {
    const title = "Confirmation";
    try {
      return await globalThis
        .require("electron")
        .ipcRenderer.invoke("truescene:confirm", { title, message });
    } catch {
      return window.confirm(message);
    }
  };
  const renderLuts = async (publish = true) => {
    const revision = ++lutRender;
    try {
      const lib = await import("./truescene-library.js");
      const names = await lib.listLuts();
      if (!names.length) {
        if (revision === lutRender)
          lutMgr.innerHTML =
            '<p style="opacity:.6;margin:6px 0">No LUTs in the library.</p>';
        if (publish) publishPresetManagerState();
        return;
      }
      const rows = await Promise.all(
        names.map(async (n) => {
          const row = document.createElement("div");
          row.className = "lut-library-item";
          row.dataset.lutName = n;
          const preview = await window.renderLutThumbnail?.(n);
          if (preview) {
            preview.className = "lut-library-preview";
            preview.setAttribute("aria-label", `Preview for ${n}`);
            row.append(preview);
          }
          const title = document.createElement("span");
          title.textContent = n.replace(/\.cube$/i, "");
          title.title = n;
          title.className = "lut-library-title";
          const remove = document.createElement("button");
          remove.type = "button";
          remove.className = "icon_button";
          remove.title = `Remove ${title.textContent}`;
          remove.setAttribute("aria-label", `Remove ${title.textContent}`);
          remove.innerHTML =
            '<img src="icons/monosource/delete.svg" class="tint" alt="">';
          remove.onclick = async () => {
            if (
              !(await confirmRemove(
                `Do you want to remove ${title.textContent}? This deletes the file from the LUT library.`,
              ))
            )
              return;
            if (state.lut === n) await window.setLutByName?.(null);
            await lib.removeLut(n);
            lutManagerPreviewCache.delete(n);
            window.refreshLuts?.();
            renderLuts();
          };
          row.append(title, remove);
          return row;
        }),
      );
      if (revision === lutRender) {
        lutMgr.replaceChildren(...rows);
        if (publish) publishPresetManagerState();
      }
    } catch (err) {
      if (revision === lutRender) {
        lutMgr.innerHTML = `<p style="opacity:.6;margin:6px 0">Cannot read the LUT library: ${err.message}</p>`;
        if (publish) publishPresetManagerState();
      }
    }
  };
  d.querySelector("#lutMgrAdd").onclick = () => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".cube";
    input.onchange = async () => {
      const f = input.files[0];
      if (!f) return;
      try {
        const lib = await import("./truescene-library.js");
        const n = await lib.importLut(f);
        lutManagerPreviewCache.delete(n);
        window.refreshLuts?.();
        renderLuts();
        window.notify?.("app", "done", `LUT added: ${n}`);
      } catch (err) {
        window.notify?.("app", "error", `Cannot add LUT: ${err.message}`);
      }
    };
    input.click();
  };
  window.app.presets = () => {
    if (ipc) {
      ipc.invoke("truescene:open-preset-manager").catch((error) => {
        window.notify?.("app", "error", `Could not open Preset Manager: ${error.message}`);
      });
      return;
    }
    document.querySelectorAll("dialog[open]").forEach((x) => x.close());
    d.showModal();
    render();
    renderLuts();
  };
  ipc?.on("truescene:preset-manager-sync", () => {
    presetManagerOpen = true;
    render();
    renderLuts(false);
  });
  ipc?.on("truescene:preset-manager-closed", () => {
    presetManagerOpen = false;
    presetManagerRevision++;
  });
  ipc?.on(
    "truescene:preset-manager-command",
    async (_event, command, payload = {}) => {
      if (command === "save-current") {
        name.value = payload.name || "";
        add.click();
      } else if (command === "save-file") {
        d.querySelector("#presetSaveFile").click();
      } else if (command === "open-file") {
        d.querySelector("#presetOpenFile").click();
      } else if (command === "add-lut") {
        d.querySelector("#lutMgrAdd").click();
      } else if (command === "remove-lut") {
        const row = [...lutMgr.querySelectorAll(".lut-library-item")].find(
          (item) => item.dataset.lutName === payload.name,
        );
        row?.querySelector("button")?.click();
      } else if (
        ["apply", "save", "refresh", "delete", "rename"].includes(command)
      ) {
        const row = [...list.querySelectorAll(".preset-item")].find(
          (item) => item.dataset.presetName === payload.name,
        );
        if (command === "rename") {
          const input = row?.querySelector("input");
          if (!input) return;
          input.value = payload.newName || "";
          input.dispatchEvent(new Event("change"));
        } else {
          row?.querySelector(`[data-action="${command}"]`)?.click();
        }
      }
    },
  );
  const open = document.createElement("button");
  open.innerHTML = '<img src="icons/monosource/presets.svg" class="tint">';
  open.onclick = window.app.presets;
  document.getElementById("tools").append(open);
  open.title = "Manage Presets";

  const LMC_LUT_KEY = "truescene.lmcPreset";
  const floatHexKeys = new Set([
    "lib_red_key",
    "lib_green_key",
    "lib_blue_key",
  ]);

  function lmcClamp(v, min, max) {
    return Math.min(max, Math.max(min, v));
  }

  function lmcHexFloat(hexStr) {
    if (!hexStr || typeof hexStr !== "string") return null;

    const clean = hexStr.trim();
    if (!/^[0-9a-fA-F]{8}$/.test(clean)) return null;
    if (
      [
        "movz-double",
        "movz-int",
        "movz-float",
        "movk-float",
        "movk",
        "fmov",
        "fmov-vec",
      ].includes(decodePatch(clean).kind)
    )
      return null;

    const bytes = new Uint8Array(4);

    for (let i = 0; i < 4; i++) {
      bytes[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
    }

    const value = new DataView(bytes.buffer).getFloat32(0, true);

    if (
      !Number.isFinite(value) ||
      (value !== 0 && Math.abs(value) < 1.1754943508222875e-38) ||
      Math.abs(value) > 100
    ) {
      return null;
    }

    return value;
  }

  function parseLmcXml(xmlText) {
    const entries = new Map();
    const doc = new DOMParser().parseFromString(xmlText, "application/xml");
    if (doc.querySelector("parsererror")) throw new Error("Invalid XML document.");
    for (const element of doc.querySelectorAll("string[name], int[name], long[name], float[name], boolean[name]")) {
      const key = element.getAttribute("name")?.trim();
      const value = element.hasAttribute("value")
        ? element.getAttribute("value").trim()
        : element.textContent.trim();
      if (key) entries.set(key, value);
    }
    return entries;
  }

  function readLmcParam(entries, baseKey, lensSuffix = "", fallback = null) {
    const candidates = [];

    if (lensSuffix) candidates.push(`${baseKey}${lensSuffix}`);
    candidates.push(baseKey);

    for (const key of candidates) {
      const raw = entries.get(key);

      if (raw === undefined || raw === "") continue;

      if (/^[0-9a-fA-F]{8}$/.test(raw)) {
        const base = key.replace(/_(?:2|3|4|5|front)$/, "");
        if (!floatHexKeys.has(base)) continue;
        const value = lmcHexFloat(raw);

        if (value !== null) {
          return { key, raw, value, isHex: true };
        }

        continue;
      }

      const value = Number(raw);

      if (Number.isFinite(value)) {
        return { key, raw, value, isHex: false };
      }
    }

    return fallback !== null
      ? { key: baseKey, raw: null, value: fallback, isHex: false }
      : null;
  }

  function getLmcCurvePresets(entries, lensSuffix = "") {
    const tonePreset = readLmcParam(
      entries,
      "pref_tonecurve_preset_key",
      lensSuffix,
      0,
    );

    const gammaPreset = readLmcParam(
      entries,
      "pref_gammacurve_preset_key",
      lensSuffix,
      0,
    );

    const libCurve = readLmcParam(entries, "lib_curve_key", lensSuffix, 0);

    return {
      tonePreset: tonePreset.value,
      gammaPreset: gammaPreset.value,
      libCurve: libCurve.value,
    };
  }

  function applyLmcToneCurvePreset(r, g, b, presets) {
    const { tonePreset, gammaPreset, libCurve } = presets;

    const applyPresetCurve = (x, presetId) => {
      switch (presetId) {
        case 53: {
          const lifted = x + 0.03 * (1 - x) * (1 - x);
          return lmcClamp(lifted + 0.06 * Math.sin((x - 0.5) * Math.PI), 0, 1);
        }

        case 23:
          return lmcClamp(
            Math.pow(x, 0.96) + 0.02 * Math.sin(x * Math.PI),
            0,
            1,
          );

        default:
          return x;
      }
    };

    let rgb = [r, g, b];

    if (tonePreset !== 0) {
      rgb = rgb.map((v) => applyPresetCurve(v, tonePreset));
    }

    if (gammaPreset !== 0 && gammaPreset !== tonePreset) {
      const scale = gammaPreset === 23 ? 0.98 : 1.0;
      rgb = rgb.map((v) => Math.pow(lmcClamp(v, 0, 1), scale));
    }

    if (libCurve === 1) {
      rgb = rgb.map((v) => v / (1 + 0.12 * v));
    }

    return rgb;
  }

  function extractLmcProfile(entries, lensSuffix = "") {
    const get = (key, fallback) =>
      readLmcParam(entries, key, lensSuffix, fallback).value;

    const red = get("lib_red_key", 1);
    const green = get("lib_green_key", 1);
    const blue = get("lib_blue_key", 1);

    const cctR = get("pref_satCCT_R_key", 1);
    const cctG = get("pref_satCCT_G_key", 1);
    const cctB = get("pref_satCCT_B_key", 1);
    const cctSat = get("pref_satCCT_key", 1);

    const tun1 = get("lib_tuncolsatpar1_key", 1);
    const tun2 = get("lib_tuncolsatpar2_key", 1);
    const tun3 = get("lib_tuncolsatpar3_key", 1);

    const sat = get("lib_saturation_key", 0);
    const con1 = get("lib_contrast_1_key", 0);
    const con2 = get("lib_contrast_2_key", 0);
    const gamma = get("lib_gamma_key", 1);

    const brightness = get("lib_brightnessintensity_key", 0);
    const highlights = get("lib_hightlight2_key", 0);
    const shadows = get("lib_shadowtuning_key", 0);

    const hueGlobal = get("pref_global_hue_key", 0);
    const hueR = get("pref_R_hue_key", 0);
    const hueG = get("pref_G_hue_key", 0);
    const hueB = get("pref_B_hue_key", 0);

    const curvePresets = getLmcCurvePresets(entries, lensSuffix);

    const rgbScale = [
      lmcClamp(red * cctR, 0.5, 1.5),
      lmcClamp(green * cctG, 0.5, 1.5),
      lmcClamp(blue * cctB, 0.5, 1.5),
    ];

    const cg = {};

    for (const [key, value] of entries) {
      const match = key.match(/^lib_cg(10|[1-9])_key(?:_(\d+))?$/);

      if (match) {
        cg[match[1] + (match[2] ? `_${match[2]}` : "")] = value;
      }
    }

    const baseSat =
      lmcClamp(cctSat, 0.2, 2.0) *
      lmcClamp(tun1 > 0.2 && tun1 < 2.5 ? tun1 : 1, 0.5, 1.5) *
      lmcClamp(tun2 > 0.2 && tun2 < 2.5 ? tun2 : 1, 0.5, 1.5) *
      lmcClamp(tun3 > 0.2 && tun3 < 2.5 ? tun3 : 1, 0.5, 1.5);

    return {
      rgbScale,

      cg,

      saturation: lmcClamp(baseSat + sat * 0.1, 0, 2),

      contrastFactor: lmcClamp(1 + (con1 || con2) * 0.1, 0.5, 1.6),

      lift: lmcClamp(shadows * 0.05 + brightness * 0.02, -0.2, 0.2),

      gain: lmcClamp(1 + highlights * 0.05, 0.6, 1.4),

      gammaPower: lmcClamp(gamma > 0.2 && gamma < 4 ? gamma : 1, 0.6, 1.8),

      hueShiftDeg: lmcClamp(
        (hueGlobal + (hueR - hueB) * 0.25 + hueG * 0.1) * 5,
        -30,
        30,
      ),

      curvePresets,
    };
  }

  function applyLmcHueRotation(r, g, b, degrees) {
    if (!degrees) return [r, g, b];

    const rad = (degrees * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);

    return [
      r * (0.213 + cos * 0.787 - sin * 0.213) +
        g * (0.715 - cos * 0.715 - sin * 0.715) +
        b * (0.072 - cos * 0.072 + sin * 0.928),

      r * (0.213 - cos * 0.213 + sin * 0.143) +
        g * (0.715 + cos * 0.285 + sin * 0.14) +
        b * (0.072 - cos * 0.072 - sin * 0.283),

      r * (0.213 - cos * 0.213 - sin * 0.787) +
        g * (0.715 - cos * 0.715 + sin * 0.715) +
        b * (0.072 + cos * 0.928 + sin * 0.072),
    ];
  }

  function applyLmcColorGrading(rgb, cg = {}) {
    if (!cg || typeof cg !== "object") return rgb;

    // CG1–CG10 are preserved as encoded LMC values.
    // Their actual transformation is not yet decoded.
    return rgb;
  }

  function transformLmcRGB(r, g, b, profile) {
    let rgb = applyLmcToneCurvePreset(r, g, b, profile.curvePresets);

    rgb = rgb.map(
      (v) =>
        (v * profile.gain + profile.lift - 0.5) * profile.contrastFactor + 0.5,
    );

    rgb = rgb.map((v, i) => v * profile.rgbScale[i]);

    const luma = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];

    rgb = rgb.map((v) => luma + (v - luma) * profile.saturation);

    rgb = applyLmcHueRotation(...rgb, profile.hueShiftDeg);

    // LMC Color Grading transformation goes here.
    rgb = applyLmcColorGrading(rgb, profile.cg);

    return rgb.map((v) =>
      lmcClamp(Math.pow(lmcClamp(v, 0, 1), 1 / profile.gammaPower), 0, 1),
    );
  }

  function auditLmcLibPatcher(entries, lensSuffix = "") {
    const categories = [
      {
        name: "Set Curves",
        relevance: "High",
        description: "Tone and gamma transfer curves.",
        support: "Converted approximately",
        patterns: [
          /^pref_tonecurve_preset/i,
          /^pref_tone_curve_mode/i,
          /^pref_gammacurve_preset/i,
          /^pref_gamma_curve_mode/i,
          /^lib_curve/i,
          /^lib_gamma/i,
        ],
      },
      {
        name: "Color",
        relevance: "High",
        description: "RGB gains, saturation, and hue adjustments.",
        support: "Converted approximately",
        patterns: [
          /^lib_red/i,
          /^lib_green/i,
          /^lib_blue/i,
          /^lib_saturation/i,
          /^lib_tuncolsatpar[123]/i,
          /^lib_cg(?:[1-9]|10)_key/i,
          /^pref_satCCT/i,
          /^pref_[RGB]_hue/i,
          /^pref_global_hue/i,
        ],
      },
      {
        name: "Exposure",
        relevance: "Medium",
        description: "Overall brightness and exposure compensation.",
        support: "Detected — not yet converted",
        patterns: [
          /^lib_exposure/i,
          /^lib_expocomp/i,
          /^lib_expocor/i,
          /^pref_exposure/i,
        ],
      },
      {
        name: "Light and Shadow",
        relevance: "Medium–High",
        description: "Highlights, shadows, tonal roll-off, and HDR brightness.",
        support: "Partially converted",
        patterns: [
          /^lib_hightlight2/i,
          /^lib_highlight2/i,
          /^lib_shadowtuning/i,
          /^lib_shadow_compensation/i,
          /^lib_darkenlight/i,
          /^lib_dehazedexpo/i,
          /^lib_hdrbrightness/i,
          /^lib_brightnessintensity/i,
        ],
      },
      {
        name: "Sharpness / Sharpness Gain",
        relevance: "Low / Skip",
        description: "Spatial sharpening and edge enhancement.",
        support: "Skipped — not LUT data",
        patterns: [
          /^lib_sharpnessa/i,
          /^lib_sharpnessb/i,
          /^lib_sharpgain/i,
          /^lib_sharpeningedge/i,
        ],
      },
      {
        name: "Sabre / Subtle Sabre",
        relevance: "Low / Skip",
        description: "Demosaic and merge sharpening.",
        support: "Skipped — not LUT data",
        patterns: [/^lib_sabre/i, /^lib_noisereductsabre/i],
      },
      {
        name: "Noise Reduction",
        relevance: "Low / Skip",
        description: "Spatial and temporal denoising.",
        support: "Skipped — not LUT data",
        patterns: [
          /^lib_lumanoise/i,
          /^lib_chromaa/i,
          /^lib_chromab/i,
          /^lib_smoothing/i,
          /^lib_spatial/i,
          /^lib_temporal/i,
        ],
      },
      {
        name: "Processing / Advanced Settings",
        relevance: "Low / Mixed",
        description: "Pipeline, merge, and color-transform settings.",
        support: "Mixed — inspected separately",
        patterns: [
          /^lib_hdreffect/i,
          /^lib_hdrrange/i,
          /^lib_lutnoisefix/i,
          /^lib_user_addr_/i,
          /^pref_color_transform/i,
        ],
      },
    ];

    const matchesLens = (key) => {
      if (!lensSuffix) {
        return !/_(2|3|4|5|front)$/.test(key);
      }

      return key.endsWith(lensSuffix);
    };

    return categories.map((category) => {
      const detected = [];

      for (const [key, rawValue] of entries.entries()) {
        if (!matchesLens(key)) continue;

        if (!category.patterns.some((pattern) => pattern.test(key))) {
          continue;
        }

        detected.push({
          key,
          value: rawValue,
        });
      }

      detected.sort((a, b) => a.key.localeCompare(b.key));

      return {
        ...category,
        detected,
        count: detected.length,
      };
    });
  }

  function lmcXmlToCube(xmlText, options = {}) {
    const size = options.size ?? 33;
    const lensSuffix = options.lensSuffix ?? "";

    const title = (options.title ?? `LMC84${lensSuffix || "_main"}`).replace(
      /["\r\n]/g,
      " ",
    );

    if (!Number.isInteger(size) || size < 2 || size > 128) {
      throw new Error("LUT size must be between 2 and 128.");
    }

    const entries = parseLmcXml(xmlText);

    if (![...entries.keys()].some((key) => key.startsWith("lib_"))) {
      throw new Error("No LibPatcher settings found in this XML.");
    }

    const profile = extractLmcProfile(entries, lensSuffix);
    const audit = auditLmcLibPatcher(entries, lensSuffix);

    const lines = [
      `TITLE "${title}"`,
      `LUT_3D_SIZE ${size}`,
      "DOMAIN_MIN 0.0 0.0 0.0",
      "DOMAIN_MAX 1.0 1.0 1.0",
      "",
    ];

    for (let b = 0; b < size; b++) {
      const bf = b / (size - 1);

      for (let g = 0; g < size; g++) {
        const gf = g / (size - 1);

        for (let r = 0; r < size; r++) {
          const rf = r / (size - 1);

          const rgb = transformLmcRGB(rf, gf, bf, profile);

          lines.push(rgb.map((v) => v.toFixed(6)).join(" "));
        }
      }
    }

    return {
      cubeText: lines.join("\n"),
      profile,
      audit,
    };
  }

  const lensSlots = [
    ["", "Main Camera"],
    ["_2", "Camera 2"],
    ["_3", "Camera 3"],
    ["_4", "Camera 4"],
    ["_5", "Camera 5"],
    ["_front", "Front Camera"],
  ];
  const safeLmcName = (value) =>
    String(value || "LMC84").replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").slice(0, 100);
  const newLmcId = () =>
    `lmc-${globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`}`;
  const uniquePresetName = (name, except = null) => {
    let result = name.trim() || "LMC preset";
    for (let i = 2, base = result; saved[result] && result !== except; i++)
      result = `${base} ${i}`;
    return result;
  };
  async function rebuildLmcPreset(record, lensSuffix = record.lensSuffix) {
    if (!lensSlots.some(([suffix]) => suffix === lensSuffix))
      throw new Error("Unsupported LMC camera slot.");
    const lib = await import("./truescene-library.js");
    const xmlText =
      typeof record.xmlText === "string" && record.xmlText
        ? record.xmlText
        : await lib.readLmcConfig(record.xmlFile);
    const size = [17, 33, 65].includes(Number(record.lutSize))
      ? Number(record.lutSize)
      : 33;
    const { cubeText } = lmcXmlToCube(xmlText, {
      lensSuffix,
      size,
      title: `${record.name || "LMC84"}${lensSuffix || "_main"}`,
    });
    parseCube(cubeText);
    const next = {
      ...record,
      xmlText,
      lensSuffix,
      lutSize: size,
      lutName: `${safeLmcName(record.name)}_${record.id}${lensSuffix || "_main"}.cube`,
      strength: lmcClamp(Number(record.strength ?? 1), 0, 1),
    };
    await lib.importLut(new File([cubeText], next.lutName, { type: "text/plain" }));
    return next;
  }
  async function registerLmcPreset(name, source) {
    const xmlText = source.xmlText;
    if (typeof xmlText !== "string" || !xmlText.trim())
      throw new Error("The LMC preset does not contain its source XML.");
    const lib = await import("./truescene-library.js");
    const id = newLmcId();
    const xmlFile = `${id}.xml`;
    await lib.saveLmcConfig(xmlFile, xmlText);
    let record = {
      ...source,
      id,
      kind: "lmc-xml-lut",
      colorSource: "lut",
      name,
      xmlText,
      xmlFile,
      lutName: `${safeLmcName(name)}_${id}.cube`,
      lensSuffix: lensSlots.some(([suffix]) => suffix === source.lensSuffix)
        ? source.lensSuffix
        : "",
      lutSize: [17, 33, 65].includes(Number(source.lutSize))
        ? Number(source.lutSize)
        : 33,
      strength: lmcClamp(Number(source.strength ?? 1), 0, 1),
    };
    record = await rebuildLmcPreset(record);
    const presetName = uniquePresetName(name);
    saved[presetName] = record;
    if (!store()) {
      delete saved[presetName];
      await lib.removeLmcConfig(xmlFile);
      await lib.removeLut(record.lutName);
      throw new Error("Could not save LMC preset metadata.");
    }
    return presetName;
  }
  async function removeLmcPreset(record) {
    const lib = await import("./truescene-library.js");
    const remaining = Object.values(saved).filter((preset) => preset !== record);
    if (record.lutName && !remaining.some((preset) => preset.lutName === record.lutName)) {
      if (state.lut === record.lutName) await window.setLutByName?.(null);
      if ((await lib.listLuts()).includes(record.lutName))
        await lib.removeLut(record.lutName);
    }
    if (record.xmlFile) await lib.removeLmcConfig(record.xmlFile);
  }
  const applyLmcPreset = async (preset, { rebuild = false } = {}) => {
    try {
      if (typeof window.setLutByName !== "function")
        throw new Error("The LUT loader is not ready.");
      const lib = await import("./truescene-library.js");
      const currentName = Object.entries(saved).find(
        ([, candidate]) => candidate.id === preset.id,
      )?.[0];
      const previousLutName = preset.lutName;
      let record = preset;
      if (!record.xmlText)
        record = { ...record, xmlText: await lib.readLmcConfig(record.xmlFile) };
      if (rebuild || !(await lib.listLuts()).includes(record.lutName))
        record = await rebuildLmcPreset(record);
      if (currentName) saved[currentName] = record;
      if (!store()) throw new Error("Could not save LMC preset metadata.");
      if (!(await window.setLutByName(record.lutName)))
        throw new Error(`Could not load LUT "${record.lutName}".`);
      if (
        previousLutName &&
        previousLutName !== record.lutName &&
        !Object.values(saved).some((candidate) => candidate.lutName === previousLutName) &&
        (await lib.listLuts()).includes(previousLutName)
      )
        await lib.removeLut(previousLutName);
      const strength = lmcClamp(Number(record.strength), 0, 1);
      lmcLoadedName = record.lutName;
      lmcPresetId = record.id;
      send({
        lutAmt: strength,
        saturation: 0,
        vibrance: 0,
        contrast: 0,
        temp: 0,
        tint: 0,
        duo: 0,
      });
      try {
        localStorage.setItem(LMC_LUT_KEY, record.lutName);
      } catch (error) {
        console.warn("Could not remember the active LMC LUT:", error);
      }
      lmcLens.value = record.lensSuffix;
      lmcStrength.value = String(strength);
      lmcStrengthOutput.value = `${Math.round(strength * 100)}%`;
      updateLmcStatus();
      window.onEdit?.();
      render();
      refreshPresetPanel();
    } catch (error) {
      window.notify?.("app", "error", `LMC preset apply failed: ${error.message}`);
    }
  };

  // ---- Right-side LMC Preset category ----

  const lmcPanel = document.createElement("details");
  lmcPanel.className = "ts-preset-panel ts-lmc-panel";

  lmcPanel.innerHTML = `
  <summary>
    <img src="icons/monosource/lmc.svg" class="tint details_icon">
    <span>GCAM LMC</span>
  </summary>

  <div class="lmc-preset-content">
    <button type="button" class="lmc-open-tab">
      Open Advanced Parameters
    </button>

    <small class="lmc-status">Import and edit LibPatcher configs in the GCAM LMC tab.</small>
  </div>
`;

  box.Color.parentNode.after(lmcPanel);
  const lmcStatus = lmcPanel.querySelector(".lmc-status");

  let lmcLoadedName = localStorage.getItem(LMC_LUT_KEY) || "";
  let lmcPresetId =
    Object.values(saved).find((preset) => isLmcPreset(preset) && preset.lutName === lmcLoadedName)?.id || "";
  let lmcLastAudit = [];

  const updateLmcStatus = () => {
    lmcStatus.textContent = lmcLoadedName
      ? `Legacy LUT loaded: ${lmcLoadedName.replace(/\.cube$/i, "")}`
      : "Import and edit LibPatcher configs in the GCAM LMC tab.";
  };

  // ---- Dedicated LibPatcher workspace (#libpatcher) ----

  const lmcWorkspace = document.getElementById("libpatcher");
  const defaultBench = document.getElementById("side");

  if (!lmcWorkspace) {
    throw new Error('Missing required element: <aside id="libpatcher">');
  }

  lmcWorkspace.classList.add("ts", "ts-lmc-workspace");
  lmcWorkspace.style.display = "none";
  lmcWorkspace.setAttribute("aria-label", "LMC LibPatcher workspace");

  lmcWorkspace.innerHTML = `
  <div class="ts-head lmc-workspace-head">
    <button type="button" class="transparent_button lmc-close" aria-label="Close LibPatcher">
      <img src="icons/monosource/arrow_back.svg" class="tint">
    </button>
    <h3>GCAM LMC Parameters</h3>
  </div>

  <div class="lmc-workspace">
    <div class="lmc-legacy-ui" hidden>
    <div class="lmc-workspace-toolbar">
      <label class="row">
        <span>Camera</span>
        <select class="lmc-lens">
          <option value="">Main Camera</option>
          <option value="_2">Camera 2</option>
          <option value="_3">Camera 3</option>
          <option value="_4">Camera 4</option>
          <option value="_5">Camera 5</option>
          <option value="_front">Front Camera</option>
        </select>
      </label>
      <label class="row lmc-strength-row">
        <span>LUT strength</span>
        <input class="lmc-strength" type="range" min="0" max="1" step="0.01" value="1">
        <output class="lmc-strength-output">100%</output>
      </label>

      <div class="preset-files">
        <button type="button" class="lmc-import">Import</button>
        <button type="button" class="lmc-export" disabled>Export</button>
        <button type="button" class="lmc-reset">Reset</button>
      </div>
    </div>

    <div class="lmc-audit-summary">
      <strong>LibPatcher Detection</strong>
      <span class="lmc-audit-count">No XML imported.</span>
    </div>

    <div class="lmc-audit-list">
      <p class="lmc-audit-empty">
        Import an LMC XML configuration to inspect its LibPatcher settings.
      </p>
    </div>
    </div>
    <div class="gcam-host"></div>
  </div>
`;

  const lmcLens = lmcWorkspace.querySelector(".lmc-lens");
  const lmcExport = lmcWorkspace.querySelector(".lmc-export");
  const lmcStrength = lmcWorkspace.querySelector(".lmc-strength");
  const lmcStrengthOutput = lmcWorkspace.querySelector(".lmc-strength-output");
  const lmcAuditList = lmcWorkspace.querySelector(".lmc-audit-list");
  const lmcAuditCount = lmcWorkspace.querySelector(".lmc-audit-count");
  window.addEventListener("truescene:lut-amount", ({ detail }) => {
    const strength = lmcClamp(Number(detail?.value), 0, 1);
    lmcStrength.value = String(strength);
    lmcStrengthOutput.value = `${Math.round(strength * 100)}%`;
    const active = Object.entries(saved).find(
      ([, preset]) => preset.id === lmcPresetId && preset.lutName === state.lut,
    );
    if (!active || Number(active[1].strength) === strength) return;
    const [name, preset] = active;
    saved[name] = { ...preset, strength };
    if (!store()) window.notify?.("app", "error", "Could not save LMC preset strength.");
  });

  const rightTabBars = [defaultBench, lmcWorkspace].map((aside, index) => {
    const tabs = document.createElement("div");
    tabs.className = "right-panel-tabs";
    tabs.setAttribute("role", "tablist");
    tabs.setAttribute("aria-label", "Right panel");
    for (const [id, label, tab, iconName, panel] of [
      ["truescene", "TrueScene", "properties", "image.svg", defaultBench],
      ["gcam-lmc", "GCam LMC", "gcam-lmc", "gcam.svg", lmcWorkspace],
    ]) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "tab";
      button.setAttribute("role", "tab");
      button.setAttribute("aria-selected", "false");
      button.setAttribute("aria-controls", panel.id);
      button.tabIndex = -1;
      button.dataset.panelTab = tab;
      button.id = `right-panel-${id}-${index}`;
      const icon = document.createElement("img");
      icon.src = `icons/monosource/${iconName}`;
      icon.className = "tint";
      icon.alt = "";
      const text = document.createElement("span");
      text.textContent = label;
      button.append(icon, text);
      button.onclick = () => setRightPanel(tab);
      tabs.append(button);
    }
    aside.prepend(tabs);
    return tabs;
  });
  defaultBench.setAttribute("role", "tabpanel");
  lmcWorkspace.setAttribute("role", "tabpanel");
  function setRightPanel(tab) {
    const lmc = tab === "gcam-lmc";
    defaultBench.style.display = lmc ? "none" : "block";
    lmcWorkspace.style.display = lmc ? "block" : "none";
    defaultBench.setAttribute("aria-hidden", String(lmc));
    lmcWorkspace.setAttribute("aria-hidden", String(!lmc));
    for (const tabs of rightTabBars) {
      for (const button of tabs.querySelectorAll("[role=tab]")) {
        const selected = button.dataset.panelTab === tab;
        button.classList.toggle("active", selected);
        button.setAttribute("aria-selected", String(selected));
        button.tabIndex = selected ? 0 : -1;
      }
    }
    const activeTab = rightTabBars[lmc ? 1 : 0].querySelector(`[data-panel-tab="${tab}"]`);
    (lmc ? lmcWorkspace : defaultBench).setAttribute("aria-labelledby", activeTab.id);
  }
  const openLmcWorkspace = () => {
    setRightPanel("gcam-lmc");
  };

  const closeLmcWorkspace = () => {
    setRightPanel("properties");
  };

  setRightPanel("properties");
  lmcPanel.querySelector(".lmc-open-tab").onclick = openLmcWorkspace;
  lmcWorkspace.querySelector(".lmc-close").onclick = closeLmcWorkspace;

  // ---- LibPatcher audit renderer ----

  const lmcRenderAudit = (audit) => {
    lmcLastAudit = audit;

    const total = audit.reduce((sum, category) => sum + category.count, 0);

    const detectedCategories = audit.filter(
      (category) => category.count > 0,
    ).length;

    lmcAuditCount.textContent = `${total} parameters detected · ${detectedCategories} categories`;

    const cards = audit.map((category) => {
      const card = document.createElement("details");
      card.className = "lmc-audit-category";

      const summary = document.createElement("summary");

      const heading = document.createElement("strong");
      heading.textContent = category.name;

      const count = document.createElement("span");
      count.className = "lmc-audit-badge";
      count.textContent = category.count;

      summary.append(heading, count);

      const body = document.createElement("div");
      body.className = "lmc-audit-body";

      const description = document.createElement("p");
      description.textContent = category.description;

      const relevance = document.createElement("p");
      relevance.className = "lmc-audit-relevance";
      relevance.textContent = `LUT relevance: ${category.relevance}`;

      const support = document.createElement("p");
      support.className = "lmc-audit-support";
      support.textContent = category.support;

      body.append(description, relevance, support);

      if (category.detected.length) {
        const table = document.createElement("div");
        table.className = "lmc-audit-parameters";

        for (const item of category.detected) {
          const row = document.createElement("div");
          row.className = "lmc-audit-parameter";

          const key = document.createElement("code");
          key.textContent = item.key;

          const value = document.createElement("code");
          value.textContent = item.value;

          row.append(key, value);
          table.append(row);
        }

        body.append(table);
      } else {
        const empty = document.createElement("p");
        empty.className = "lmc-audit-empty";
        empty.textContent = "No matching parameters detected.";

        body.append(empty);
      }

      card.append(summary, body);
      return card;
    });

    lmcAuditList.replaceChildren(...cards);
  };

  // Keep the retired LUT importer inaccessible; use the LibPatcher editor instead.

  lmcWorkspace.querySelector(".lmc-import").onclick = openLmcWorkspace;

  let lmcLensRevision = 0;
  let lmcLensBuildQueue = Promise.resolve();
  lmcLens.onchange = () => {
    const revision = ++lmcLensRevision;
    const lensSuffix = lmcLens.value;
    lmcLensBuildQueue = lmcLensBuildQueue.then(async () => {
      if (revision !== lmcLensRevision) return;
      const active = Object.entries(saved).find(([, preset]) => preset.id === lmcPresetId);
      if (!active) return;
      try {
        const [, preset] = active;
        const lib = await import("./truescene-library.js");
        const xmlText = preset.xmlText || await lib.readLmcConfig(preset.xmlFile);
        const { audit } = lmcXmlToCube(xmlText, {
          lensSuffix,
          size: preset.lutSize,
          title: preset.name,
        });
        if (revision !== lmcLensRevision) return;
        lmcRenderAudit(audit);
        await applyLmcPreset({ ...preset, xmlText, lensSuffix }, { rebuild: true });
      } catch (error) {
        window.notify?.("app", "error", `LMC camera rebuild failed: ${error.message}`);
      }
    });
  };
  lmcStrength.oninput = () => {
    const strength = lmcClamp(Number(lmcStrength.value), 0, 1);
    send({ lutAmt: strength });
  };

  // ---- Export generated CUBE ----

  lmcExport.onclick = async () => {
    if (!lmcLoadedName) return;

    try {
      const lib = await import("./truescene-library.js");
      const cubeText = await lib.readLut(lmcLoadedName);
      const activePreset = Object.values(saved).find(
        (preset) => preset.id === lmcPresetId,
      );
      const title = activePreset
        ? `${activePreset.name}${activePreset.lensSuffix || "_main"}`
        : lmcLoadedName.replace(/\.cube$/i, "");
      if (window.exportCubeText) {
        await window.exportCubeText(cubeText, {
          name: lmcLoadedName,
          title,
        });
      } else {
        const text = formatCubeTitle(cubeText, title);
        const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
        const a = document.createElement("a");
        a.href = url;
        a.download = lmcLoadedName;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 2000);
      }
    } catch (err) {
      window.notify?.("app", "error", `LMC export failed: ${err.message}`);
    }
  };

  // ---- Reset LMC-generated LUT ----

  lmcWorkspace.querySelector(".lmc-reset").onclick = async () => {
    try {
      const active = Object.entries(saved).find(([, preset]) => preset.id === lmcPresetId);
      if (active) {
        const [name, preset] = active;
        delete saved[name];
        if (!store()) {
          saved[name] = preset;
          throw new Error("Could not save preset metadata.");
        }
        await removeLmcPreset(preset);
      } else if (lmcLoadedName) {
        const lib = await import("./truescene-library.js");
        if (state.lut === lmcLoadedName) await window.setLutByName?.(null);
        if ((await lib.listLuts()).includes(lmcLoadedName))
          await lib.removeLut(lmcLoadedName);
      }

      lmcLoadedName = "";
      lmcPresetId = "";
      localStorage.removeItem(LMC_LUT_KEY);

      lmcExport.disabled = true;

      updateLmcStatus();
      window.refreshLuts?.();
      render();

      window.notify?.("app", "done", "LMC Preset reset.");
    } catch (err) {
      window.notify?.("app", "error", `LMC reset failed: ${err.message}`);
    }
  };

  updateLmcStatus();
  lmcExport.disabled = !lmcLoadedName;

  const hydrateLmcPresets = async () => {
    const lib = await import("./truescene-library.js");
    const lutNames = new Set(await lib.listLuts());
    let changed = false;
    for (const [name, preset] of Object.entries(saved)) {
      if (!isLmcPreset(preset)) continue;
      try {
        const record = { ...preset };
        if (typeof record.xmlText === "string" && record.xmlText) {
          record.id ||= newLmcId();
          record.xmlFile ||= `${record.id}.xml`;
          await lib.saveLmcConfig(record.xmlFile, record.xmlText);
        } else {
          record.xmlText = await lib.readLmcConfig(record.xmlFile);
        }
        if (!record.lutName || !lutNames.has(record.lutName)) {
          Object.assign(record, await rebuildLmcPreset(record));
          lutNames.add(record.lutName);
        }
        saved[name] = record;
        changed = true;
      } catch (error) {
        console.error(`Could not restore LMC preset "${name}":`, error);
      }
    }
    if (changed && !store())
      throw new Error("Could not compact stored LMC preset metadata.");
    const active = Object.entries(saved).find(
      ([, preset]) => isLmcPreset(preset) && preset.lutName === lmcLoadedName,
    );
    if (active) {
      lmcPresetId = active[1].id;
      lmcLens.value = active[1].lensSuffix;
      lmcStrength.value = String(active[1].strength);
      lmcStrengthOutput.value = `${Math.round(active[1].strength * 100)}%`;
      lmcExport.disabled = false;
      updateLmcStatus();
    }
    render();
    refreshPresetPanel();
  };
  hydrateLmcPresets().catch((error) => {
    console.error("Could not restore LMC presets:", error);
    window.notify?.("app", "error", `LMC preset restore failed: ${error.message}`);
  });
}
