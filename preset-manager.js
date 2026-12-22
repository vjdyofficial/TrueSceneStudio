const { ipcRenderer } = require("electron");
const $ = (selector, root = document) => root.querySelector(selector);
const tabs = [...document.querySelectorAll('[role="tab"]')];
const presetList = $(".preset-list");
const lutList = $("#lutMgrList");
let managerState = { presets: [], luts: [], lutError: "" };

function command(name, payload = {}) {
  ipcRenderer.send("truescene:preset-manager-command", name, payload);
}

function switchTab(tab) {
  for (const button of tabs) {
    const active = button === tab;
    button.classList.toggle("active", active);
    button.setAttribute("aria-selected", String(active));
    button.tabIndex = active ? 0 : -1;
    $(`#${button.getAttribute("aria-controls")}`).hidden = !active;
  }
}

function iconButton(icon, title, action, payload, confirmation) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "icon_button";
  button.title = title;
  button.setAttribute("aria-label", title);
  button.innerHTML = `<img src="icons/monosource/${icon}.svg" class="tint" alt="">`;
  button.onclick = async () => {
    if (confirmation) {
      try {
        const confirmed = await ipcRenderer.invoke(
          "truescene:confirm",
          confirmation,
        );
        if (!confirmed) return;
      } catch (error) {
        console.error(`Could not confirm ${action}:`, error);
        window.alert(`Could not confirm ${action}: ${error.message}`);
        return;
      }
    }
    command(action, payload);
  };
  return button;
}

function render() {
  const currentName = $("#presetName").value;
  presetList.replaceChildren();
  if (!managerState.presets.length) {
    const empty = document.createElement("p");
    empty.className = "preset-empty";
    empty.textContent = "No saved presets yet. Save your current adjustments to get started.";
    presetList.append(empty);
  } else {
    for (const preset of managerState.presets) {
      const row = document.createElement("div");
      row.className = "preset-item";
      const preview = document.createElement("img");
      preview.className = "preset-preview";
      preview.src = preset.preview || "images/preview.jpg";
      preview.alt = `Preview of ${preset.name}`;
      const name = document.createElement("input");
      name.value = preset.name;
      name.setAttribute("aria-label", `Preset name: ${preset.name}`);
      name.onchange = () =>
        command("rename", { name: preset.name, newName: name.value });
      row.append(preview, name);
      row.append(iconButton("save_as", `Save ${preset.name} as a file`, "save", { name: preset.name }));
      if (!preset.isLmc)
        row.append(
          iconButton(
            "refresh",
            `Update ${preset.name}`,
            "refresh",
            { name: preset.name },
            {
              title: "Update Preset",
              message: `Replace "${preset.name}" with the current adjustments?`,
              confirmLabel: "Update",
              cancelLabel: "Cancel",
            },
          ),
        );
      row.append(
        iconButton(
          "delete",
          `Delete ${preset.name}`,
          "delete",
          { name: preset.name },
          {
            type: "warning",
            title: "Delete Preset",
            message: `Permanently delete "${preset.name}"?`,
            confirmLabel: "Delete",
            cancelLabel: "Cancel",
          },
        ),
      );
      presetList.append(row);
    }
  }
  $("#presetName").value = currentName;

  lutList.replaceChildren();
  if (managerState.lutError) {
    const error = document.createElement("p");
    error.className = "lut-empty";
    error.textContent = `Cannot read the LUT library: ${managerState.lutError}`;
    lutList.append(error);
  } else if (!managerState.luts.length) {
    const empty = document.createElement("p");
    empty.className = "lut-empty";
    empty.textContent = "No LUTs in the library.";
    lutList.append(empty);
  } else {
    for (const lut of managerState.luts) {
      const row = document.createElement("div");
      row.className = "lut-library-item";
      const preview = document.createElement("img");
      preview.className = "lut-library-preview";
      preview.src =
        managerState.lutPreviews?.[lut] || "icons/monosource/luts.svg";
      preview.alt = `Preview of ${lut.replace(/\.cube$/i, "")}`;
      const name = document.createElement("span");
      name.className = "lut-library-title";
      name.textContent = lut.replace(/\.cube$/i, "");
      name.title = lut;
      row.append(preview, name);
      row.append(iconButton("delete", `Remove ${name.textContent}`, "remove-lut", { name: lut }));
      lutList.append(row);
    }
  }
}

for (const [index, tab] of tabs.entries()) {
  tab.onclick = () => switchTab(tab);
  tab.onkeydown = (event) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const next = tabs[(index + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length];
    switchTab(next);
    next.focus();
  };
}

$("#presetSaveCurrent").onclick = () => {
  command("save-current", { name: $("#presetName").value });
  $("#presetName").value = "";
};
$("#presetSaveFile").onclick = () => command("save-file");
$("#presetOpenFile").onclick = () => command("open-file");
$("#lutMgrAdd").onclick = () => command("add-lut");

ipcRenderer.on("truescene:preset-manager-state", (_event, state) => {
  if (!state || !Array.isArray(state.presets) || !Array.isArray(state.luts)) return;
  managerState = { ...managerState, ...state };
  render();
});
ipcRenderer.send("truescene:preset-manager-window-ready");
