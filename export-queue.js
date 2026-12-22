const { ipcRenderer, webUtils } = require("electron");
const { pathToFileURL } = require("url");
const sharp = require("sharp");
const fs = require("fs");

const $ = (id) => document.getElementById(id);
let queueState = {
  items: [],
  dir: "",
  running: false,
  progress: 0,
  status: "Ready",
  adjustment: "saved",
  presets: [],
};

function command(name, payload = {}) {
  ipcRenderer.send("truescene:queue-command", name, payload);
}

function render() {
  const { items, dir, running, progress, status, adjustment, presets } =
    queueState;
  $("queueCount").textContent =
    `${items.length} image${items.length === 1 ? "" : "s"}`;
  $("queuePath").textContent = dir || "Choose destination folder";
  $("queuePath").title = dir || "";
  $("queueProgress").value = progress;
  $("queueProgress").hidden = !running;
  $("queueStatus").textContent = status;
  $("queueClear").disabled = running;
  $("queueStop").disabled = !running;
  $("queueStart").disabled =
    running || !items.some((item) => item.status !== "Done");
  $("queueAdjustment").disabled = running;

  const select = $("queueAdjustment");
  const previous = adjustment;
  select.replaceChildren(
    new Option("Own Edits", "saved"),
    new Option("None (original)", "none"),
    ...presets.map((name) => new Option(`Preset: ${name}`, `preset:${name}`)),
  );
  select.value = [...select.options].some((option) => option.value === previous)
    ? previous
    : "saved";

  const list = $("queueList");
  list.classList.toggle("is-empty", items.length === 0);
  if (!items.length) {
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent = "No images queued.";
    list.replaceChildren(empty);
    return;
  }
  list.querySelector(".empty")?.remove();
  const existing = new Map(
    [...list.querySelectorAll(".queue-item")].map((row) => [
      row.dataset.key,
      row,
    ]),
  );
  items.forEach((item, index) => {
    const key = item.id || item.path || item.name;
    let row = existing.get(key);
    if (row) existing.delete(key);
    else {
      row = document.createElement("article");
      row.className = "queue-item";
      row.dataset.key = key;
      const fallback = document.createElement("div");
      fallback.className = "thumb-fallback";
      fallback.textContent = (
        item.name.split(".").pop() || "IMG"
      ).toUpperCase();
      if (item.path) {
        const image = document.createElement("img");
        image.className = "thumb";
        image.alt = "";
        image.loading = "lazy";
        image.decoding = "async";
        image.fetchPriority = "low";

        row.append(image);

        sharp(item.path)
          .resize({
            width: 300,
            withoutEnlargement: true,
          })
          .jpeg({ quality: 85 })
          .toBuffer()
          .then((buffer) => {
            image.src = `data:image/jpeg;base64,${buffer.toString("base64")}`;
          })
          .catch(() => {
            image.replaceWith(fallback);
          });
      } else {
        row.append(fallback);
      }
      const name = document.createElement("span");
      name.className = "file-name";
      row.append(name);
      const state = document.createElement("span");
      state.className = "file-state";
      row.append(state);
    }
    const name = row.querySelector(".file-name");
    name.textContent = item.name;
    name.title = item.path || item.name;
    row.querySelector(".file-state").textContent = item.status || "Waiting";
    let remove = row.querySelector(".remove");
    if (!running && item.status !== "Done") {
      if (!remove) {
        remove = document.createElement("button");
        remove.type = "button";
        remove.className = "icon_button remove";
        remove.innerHTML =
          '<img src="icons/monosource/close.svg" class="tint" alt="">';
        row.append(remove);
      }
      remove.title = `Remove ${item.name}`;
      remove.setAttribute("aria-label", `Remove ${item.name} from queue`);
      remove.onclick = () => command("remove", { index });
    } else {
      remove?.remove();
    }
    const position = list.children[index];
    if (position !== row) list.insertBefore(row, position || null);
  });
  existing.forEach((row) => row.remove());
}

$("queueAdd").onclick = () => $("queueFiles").click();
$("queueFiles").onchange = (event) => {
  const paths = [...event.target.files]
    .map((file) => {
      try {
        return webUtils.getPathForFile(file);
      } catch (error) {
        console.error(`Could not resolve path for ${file.name}:`, error);
        queueState.status = `Could not add ${file.name}: ${error.message}`;
        return "";
      }
    })
    .filter(Boolean);
  if (paths.length) command("add", { paths });
  else render();
  event.target.value = "";
};
$("queueClear").onclick = () => command("clear");
$("queueBrowse").onclick = async () => {
  try {
    const dir = await ipcRenderer.invoke("truescene:choose-export-dir");
    if (dir) command("directory", { dir });
  } catch (error) {
    queueState.status = `Could not choose export folder: ${error.message}`;
    render();
  }
};
$("queueAdjustment").onchange = (event) =>
  command("adjustment", { value: event.target.value });
$("queueStart").onclick = () => command("start");
$("queueStop").onclick = () => command("stop");

ipcRenderer.on("truescene:queue-state", (_event, state) => {
  if (!state || !Array.isArray(state.items)) return;
  queueState = { ...queueState, ...state };
  render();
});
ipcRenderer.send("truescene:queue-window-ready");
