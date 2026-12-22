const { ipcRenderer } = require("electron");
const $ = (selector, root = document) => root.querySelector(selector);
const controls = [...document.querySelectorAll("[data-k]")];

function renderState(state) {
  const settings = state?.settings;
  if (!settings) return;
  const model = $('[data-k="maskModel"]');
  const models = state.maskModels || [];
  model.replaceChildren(
    ...models.map((name) => new Option(state.maskModelLabels?.[name] || name, name)),
  );
  for (const control of controls) {
    const value = settings[control.dataset.k];
    if (value === undefined) continue;
    control[control.type === "checkbox" ? "checked" : "value"] = value;
  }
}

ipcRenderer.on("truescene:settings-state", (_event, state) => renderState(state));
ipcRenderer.on("truescene:settings-section", (_event, section) => {
  const target = $(`[data-s="${section}"]`);
  target?.scrollIntoView({ behavior: "smooth", block: "start" });
});
ipcRenderer.send("truescene:settings-window-ready");

for (const control of controls) {
  control.addEventListener("change", () => {
    const value = control.type === "checkbox" ? control.checked : control.value;
    ipcRenderer.send("truescene:settings-change", {
      key: control.dataset.k,
      value,
    });
  });
}

$("#factoryResetButton").addEventListener("click", async () => {
  try {
    const confirmed = await ipcRenderer.invoke("truescene:confirm", {
      title: "Factory Reset",
      message:
        "This will permanently erase all data stored by TrueScene Studio. Your original photos and the installed application will not be affected. Continue to the final confirmation?",
      confirmLabel: "Continue",
      cancelLabel: "Cancel",
    });
    if (!confirmed) return;
    const reset = await ipcRenderer.invoke("truescene:factory-reset");
    if (!reset) return;
  } catch (error) {
    $("#settingsStatus").textContent = `Factory reset failed: ${error.message}`;
    console.error("Factory reset failed:", error);
  }
});
