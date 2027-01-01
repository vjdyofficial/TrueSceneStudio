const { ipcRenderer } = require("electron");

const statusIndicator = document.getElementById("statusIndicator");
const statusLabel = document.getElementById("statusLabel");
const statusDetail = document.getElementById("statusDetail");
const uploadCount = document.getElementById("uploadCount");
const deviceCounts = document.getElementById("deviceCounts");
const deviceTotal = document.getElementById("deviceTotal");
const devicesEmpty = document.getElementById("devicesEmpty");
const portNumber = document.getElementById("portNumber");
const networkList = document.getElementById("networkList");
const networkCount = document.getElementById("networkCount");
const networkHint = document.getElementById("networkHint");
const storagePath = document.getElementById("storagePath");
const errorMessage = document.getElementById("errorMessage");
const startButton = document.getElementById("startButton");
const stopButton = document.getElementById("stopButton");

function renderStatus(status) {
  statusIndicator.classList.toggle("running", status.running);
  statusLabel.textContent = status.running
    ? "Photo Bridge is running"
    : "Photo Bridge is stopped";
  statusDetail.textContent = status.running
    ? `Ready to receive photos on port ${status.port}.`
    : "Start the bridge to receive photos from your phone.";
  uploadCount.textContent = String(status.uploads);
  renderDeviceCounts(status.devices);
  portNumber.textContent = String(status.port);
  storagePath.textContent = status.storagePath;
  startButton.disabled = status.running;
  stopButton.disabled = !status.running;

  networkList.replaceChildren();
  networkCount.textContent = status.networks.length
    ? `${status.networks.length} address${status.networks.length === 1 ? "" : "es"}`
    : "";
  networkHint.textContent = status.networks.length
    ? "Use the matching address and port on the same Wi-Fi or Ethernet network."
    : "Connect this computer to Wi-Fi or Ethernet to find its local IP address.";

  for (const network of status.networks) {
    const row = document.createElement("div");
    row.className = "network-row";

    const type = document.createElement("span");
    type.className = "network-type";
    type.textContent = network.type;

    const name = document.createElement("span");
    name.className = "network-name";
    name.textContent = network.name;

    const address = document.createElement("span");
    address.className = "network-address";
    address.textContent = network.address;

    const endpoint = document.createElement("span");
    endpoint.className = "endpoint";
    endpoint.textContent = `http://${network.address}:${status.port}/upload`;

    row.append(type, name, address, endpoint);
    networkList.append(row);
  }
}

function renderDeviceCounts(devices) {
  deviceCounts.replaceChildren();
  deviceTotal.textContent = `${devices.length} device${devices.length === 1 ? "" : "s"}`;
  devicesEmpty.hidden = devices.length > 0;

  for (const device of devices) {
    const row = document.createElement("div");
    row.className = "device-row";

    const name = document.createElement("span");
    name.className = "device-name";
    name.textContent = device.name;

    const count = document.createElement("strong");
    count.className = "device-photo-count";
    count.textContent = String(device.count);

    row.append(name, count);
    deviceCounts.append(row);
  }
}

async function refreshStatus() {
  try {
    renderStatus(await ipcRenderer.invoke("photo-bridge:get-status"));
  } catch (error) {
    errorMessage.textContent = error.message;
  }
}

async function runAction(action) {
  errorMessage.textContent = "";
  startButton.disabled = true;
  stopButton.disabled = true;
  try {
    renderStatus(await ipcRenderer.invoke(`photo-bridge:${action}`));
  } catch (error) {
    errorMessage.textContent = error.message;
    await refreshStatus();
  }
}

startButton.addEventListener("click", () => runAction("start"));
stopButton.addEventListener("click", () => runAction("stop"));

ipcRenderer.on("photo-bridge:transfers-updated", (_event, transfers) => {
  uploadCount.textContent = String(transfers.uploads);
  renderDeviceCounts(transfers.devices);
});

refreshStatus();
