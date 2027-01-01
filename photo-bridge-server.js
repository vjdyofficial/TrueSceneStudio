const { randomUUID } = require("crypto");
const { EventEmitter } = require("events");
const { execFile } = require("child_process");
const fs = require("fs");
const http = require("http");
const path = require("path");
const { pipeline } = require("stream");
const { promisify } = require("util");

const execFileAsync = promisify(execFile);
const PORT = 8765;
const TOKEN = "VJDY-PHOTO-2027";
const BASE_DIR = path.join(
  process.env.USERPROFILE || process.env.HOME,
  "Documents",
  "VJDY Official",
  "TrueScene",
  "Phone Imports",
);

async function getNetworks() {
  const script = `
    Get-NetIPConfiguration |
    Where-Object {
      $_.IPv4DefaultGateway -ne $null -and
      $_.NetAdapter.Status -eq 'Up' -and
      $_.IPv4Address -ne $null
    } |
    ForEach-Object {
      [PSCustomObject]@{
        name = $_.InterfaceAlias
        gateway = $_.IPv4DefaultGateway.NextHop
        addresses = @($_.IPv4Address | ForEach-Object { $_.IPAddress })
      }
    } |
    ConvertTo-Json -Compress
  `;
  const { stdout } = await execFileAsync(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-Command", script],
    { windowsHide: true, timeout: 30000, maxBuffer: 1024 * 1024 },
  );
  if (!stdout.trim()) return [];

  const results = JSON.parse(stdout);
  const adapters = Array.isArray(results) ? results : [results];
  return adapters.flatMap((adapter) => {
    if (!adapter.gateway || !adapter.name) return [];
    const addresses = Array.isArray(adapter.addresses)
      ? adapter.addresses
      : [adapter.addresses];
    return addresses
      .filter((address) => typeof address === "string" && address.length > 0)
      .map((address) => ({
        name: adapter.name,
        type: /wi-?fi|wlan|wireless/i.test(adapter.name)
          ? "Wi-Fi"
          : /ethernet/i.test(adapter.name)
            ? "Ethernet"
            : "Network",
        address,
      }));
  });
}

class PhotoBridge extends EventEmitter {
  constructor() {
    super();
    this.server = null;
    this.networks = [];
    this.uploadCount = 0;
    this.deviceCounts = new Map();
  }

  getDeviceCounts() {
    return Array.from(this.deviceCounts, ([name, count]) => ({ name, count }));
  }

  recordPhoto(deviceName) {
    this.uploadCount += 1;
    this.deviceCounts.set(
      deviceName,
      (this.deviceCounts.get(deviceName) || 0) + 1,
    );
    return {
      uploads: this.uploadCount,
      devices: this.getDeviceCounts(),
    };
  }

  async getStatus() {
    return {
      running: Boolean(this.server?.listening),
      port: PORT,
      uploads: this.uploadCount,
      devices: this.getDeviceCounts(),
      networks: this.server?.listening ? this.networks : await getNetworks(),
      storagePath: BASE_DIR,
    };
  }

  async start() {
    if (this.server?.listening) return this.getStatus();

    await fs.promises.mkdir(BASE_DIR, { recursive: true });
    this.networks = await getNetworks();
    const server = http.createServer((request, response) =>
      this.handleRequest(request, response),
    );
    server.on("error", (error) => {
      console.error("Photo Bridge server error:", error);
    });
    this.server = server;

    await new Promise((resolve, reject) => {
      const onError = (error) => {
        server.removeListener("listening", onListening);
        this.server = null;
        reject(error);
      };
      const onListening = () => {
        server.removeListener("error", onError);
        resolve();
      };

      server.once("error", onError);
      server.once("listening", onListening);
      server.listen(PORT, "0.0.0.0");
    });

    return this.getStatus();
  }

  async stop() {
    const server = this.server;
    if (!server?.listening) {
      this.server = null;
      return this.getStatus();
    }

    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
    this.server = null;
    return this.getStatus();
  }

  handleRequest(request, response) {
    if (request.method === "GET" && request.url === "/health") {
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(
        JSON.stringify({
          service: "VJDY Photo Bridge",
          status: "ready",
          version: "1.0",
          networks: this.networks,
          uploads: this.uploadCount,
          devices: this.getDeviceCounts(),
        }),
      );
      return;
    }

    if (request.method !== "POST" || request.url !== "/upload") {
      response.writeHead(404);
      response.end("Not found");
      return;
    }

    if (request.headers["x-bridge-token"] !== TOKEN) {
      response.writeHead(403);
      response.end("Unauthorized");
      return;
    }

    let name;
    try {
      name = path.basename(
        decodeURIComponent(request.headers["x-file-name"] || "photo.jpg"),
      );
    } catch {
      response.writeHead(400);
      response.end("Invalid filename");
      return;
    }

    if (!/\.(jpg|jpeg|png|webp|heic)$/i.test(name)) {
      response.writeHead(400);
      response.end("Unsupported image");
      return;
    }

    const deviceName = String(
      request.headers["device-name"] || "Unknown Device",
    )
      .replace(/[^a-zA-Z0-9 _-]/g, "_")
      .slice(0, 80);
    const saveDir = path.join(BASE_DIR, deviceName);
    const destination = path.join(
      saveDir,
      `${Date.now()}-${randomUUID()}-${name}`,
    );

    fs.mkdir(saveDir, { recursive: true }, (directoryError) => {
      if (directoryError) {
        console.error(
          "Photo Bridge could not create upload folder:",
          directoryError,
        );
        response.writeHead(500);
        response.end("Upload failed");
        return;
      }

      const output = fs.createWriteStream(destination, { flags: "wx" });
      pipeline(request, output, (error) => {
        if (error) {
          console.error("Photo Bridge upload failed:", error);
          fs.promises.unlink(destination).catch((cleanupError) => {
            if (cleanupError.code !== "ENOENT")
              console.error(
                "Photo Bridge could not remove partial upload:",
                cleanupError,
              );
          });
          if (!response.destroyed && !response.headersSent) {
            response.writeHead(500);
            response.end("Upload failed");
          }
          return;
        }

        this.emit("photo-received", this.recordPhoto(deviceName));
        console.log("Photo Bridge received:", destination);
        if (!response.destroyed) {
          response.writeHead(200, { "Content-Type": "text/plain" });
          response.end("Photo received!");
        }
      });
    });
  }
}

module.exports = { PhotoBridge };
