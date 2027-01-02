const {
  app,
  BrowserWindow,
  Menu,
  shell,
  nativeTheme,
  screen,
} = require("electron");

const { ipcMain, dialog } = require("electron");
const path = require("path");
const os = require("os");
const { noDeprecation } = require("process");
const { spawn } = require("child_process");
const { Worker: WorkerThread } = require("worker_threads");
const sharp = require("sharp");
const fs = require("fs");
const fsp = require("fs").promises;
const { PhotoBridge } = require("./photo-bridge-server");

app.setAppUserModelId("app.vjdyofficial.media.truescene");

let consoleWindow;
let consoleVisible = false;
// keep originals
const originalConsole = {
  log: console.log,
  warn: console.warn,
  error: console.error,
  info: console.info,
  debug: console.debug,
  clear: console.clear,
};

let isDarkMode = nativeTheme.shouldUseDarkColors;
let isCrashed = false;

function sendToConsoleWindow(type, args) {
  if (!consoleWindow || consoleWindow.isDestroyed()) return;

  consoleWindow.webContents.send("main-log", {
    event: type,
    msg: args
      .map((a) =>
        typeof a === "object" ? JSON.stringify(a, null, 2) : String(a),
      )
      .join(" "),
    time: new Date().toISOString(),
  });
}

console.log = (...args) => {
  originalConsole.log(...args);
  sendToConsoleWindow("log", args);
};

console.warn = (...args) => {
  originalConsole.warn(...args);
  sendToConsoleWindow("warn", args);
};

console.error = (...args) => {
  originalConsole.error(...args);
  sendToConsoleWindow("error", args);
};

console.info = (...args) => {
  originalConsole.info(...args);
  sendToConsoleWindow("info", args);
};

console.debug = (...args) => {
  originalConsole.debug(...args);
  sendToConsoleWindow("debug", args);
};

console.clear = (...args) => {
  originalConsole.clear(...args);
  sendToConsoleWindow("clear", args);
};

function createConsole() {
  return new Promise((resolve) => {
    consoleWindow = new BrowserWindow({
      title: "Developer Console",
      width: 1000,
      height: 800,
      minWidth: 600,
      minHeight: 400,
      useContentSize: true,
      icon: path.join(__dirname, "icon.png"),
      show: false,
      alwaysOnTop: false,
      skipTaskbar: false,
      resizable: true,
      frame: true,
      titleBarStyle: "hidden",
      titleBarOverlay: {
        color: "#00000000",
        symbolColor: !nativeTheme.shouldUseDarkColors ? "#000000" : "#ffffff",
        height: 32,
      },
      hasShadow: true,
      webPreferences: {
        preload: path.join(__dirname, "preload.js"),
        contextIsolation: false,
        nodeIntegration: true,
        subpixelFontScaling: true,
        devTools: !app.isPackaged,
        backgroundThrottling: false,
        defaultFontFamily: {
          standard: "Segoe UI",
          sansSerif: "Roboto",
          serif: "Noto Serif",
          monospace: "Roboto Mono",
        },
      },
    });
    consoleWindow.loadFile("console.html");
    addListenerWindow(consoleWindow);
    consoleWindow.webContents.setWindowOpenHandler(({ url }) => {
      shell.openExternal(url); // Open in default browser
      return { action: "deny" }; // Prevent Electron from opening it internally
    });
    consoleWindow.webContents.on("will-navigate", (event, url) => {
      if (
        !consoleWindow.isDestroyed &&
        url !== consoleWindow.webContents.getURL()
      ) {
        event.preventDefault();
        shell.openExternal(url);
      }
    });
    consoleWindow.webContents.on("did-start-navigation", (e) => {
      e.preventDefault();
      restartApp();
    });
    consoleWindow.on("close", (e) => {
      e.preventDefault();
      consoleWindow.hide();
    });
    consoleWindow.on("show", () => setConsoleMenuChecked(true));
    consoleWindow.on("hide", () => setConsoleMenuChecked(false));

    const template = [];

    const menu = Menu.buildFromTemplate(template);
    consoleWindow.setMenu(menu);

    consoleWindow.webContents.once("did-finish-load", () => {
      console.log("Console window created. loading workspace...");
      resolve(); // ← THIS is what await waits for
    });
  });
}

function colorSymbol() {
  const baseColor = isDarkMode ? "#FFFFFF" : "#000000";
  return baseColor;
}

function colorSymbolInactive() {
  const baseColor = isDarkMode ? "#FFFFFF80" : "#00000080";
  return baseColor;
}

ipcMain.on("set-pinwindow", (event, bool) => {
  const window = BrowserWindow.fromWebContents(event.sender);
  window.setAlwaysOnTop(bool);
  window.webContents.send("icon-pinwindow", bool);
});

function addListenerWindow(window) {
  window.on("blur", () => {
    window.setTitleBarOverlay({
      color: "#00000000",
      symbolColor: colorSymbolInactive(),
      height: 32,
    });
    if (!isCrashed) window.webContents.send("window_state", "inactive");
  });

  window.on("focus", () => {
    window.setTitleBarOverlay({
      color: "#00000000",
      symbolColor: colorSymbol(),
      height: 32,
    });
    if (!isCrashed) window.webContents.send("window_state", "active");
  });

  // Update on theme change
  nativeTheme.on("updated", () => {
    if (window.isFocused()) {
      window.setTitleBarOverlay({
        color: "#00000000",
        symbolColor: colorSymbol(),
        height: 32,
      });
    } else {
      window.setTitleBarOverlay({
        color: "#00000000",
        symbolColor: colorSymbolInactive(),
        height: 32,
      });
    }
    // optional: skip sending if crashed
    if (!isCrashed) {
      const state = window.isFocused() ? "active" : "inactive";
      window.webContents.send("window_state", state);
    }
  });
}

async function previewPrint() {
  try {
    // Generate PDF
    const pdf = await mainWindow.webContents.printToPDF({
      printBackground: true,
      preferCSSPageSize: true,

      // Only print page 1
      pageRanges: "1",
    });

    // Save temporary PDF
    const pdfPath = path.join(
      app.getPath("temp"),
      `truescene-preview-${Date.now()}.pdf`,
    );

    await fsp.writeFile(pdfPath, pdf);

    // Open using the default PDF viewer
    const error = await shell.openPath(pdfPath);

    if (error) {
      throw new Error(error);
    }

    console.log("Print preview opened:", pdfPath);
  } catch (error) {
    console.error("Print preview failed:", error);
  }
}

let fontPickerProcess = null;
let fontPickerPending = null;
let fontPickerQueue = Promise.resolve();

function startFontPicker(hwnd) {
  if (fontPickerProcess && !fontPickerProcess.killed) {
    return fontPickerProcess;
  }

  const script = path.join(
    __dirname,
    "modules",
    "powershell",
    "font-picker.ps1",
  );

  fontPickerProcess = spawn(
    "powershell.exe",
    [
      "-NoProfile",
      "-STA",
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      script,
      "-OwnerHandle",
      hwnd,
    ],
    {
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
    },
  );

  let buffer = "";

  fontPickerProcess.stdout.on("data", (data) => {
    buffer += data.toString();

    let newline;

    while ((newline = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);

      if (!line) continue;

      try {
        const result = JSON.parse(line);

        if (fontPickerPending) {
          fontPickerPending.resolve(result);
          fontPickerPending = null;
        }
      } catch (error) {
        console.error("[FONT PICKER] Invalid response:", line);
      }
    }
  });

  fontPickerProcess.stderr.on("data", (data) => {
    console.error("[FONT PICKER PS]", data.toString());
  });

  fontPickerProcess.on("error", (error) => {
    console.error("[FONT PICKER] Process error:", error);

    if (fontPickerPending) {
      fontPickerPending.reject(error);
      fontPickerPending = null;
    }

    fontPickerProcess = null;
  });

  fontPickerProcess.on("close", (code) => {
    console.log("[FONT PICKER] PowerShell exited:", code);

    if (fontPickerPending) {
      fontPickerPending.reject(new Error("Font picker process exited."));
      fontPickerPending = null;
    }
    fontPickerProcess = null;
  });

  return fontPickerProcess;
}

function sendFontPickerRequest(options) {
  return new Promise((resolve, reject) => {
    if (!fontPickerProcess || fontPickerProcess.killed) {
      return reject(new Error("Font picker process is not running."));
    }

    fontPickerPending = { resolve, reject };

    const request = JSON.stringify(options) + "\n";

    fontPickerProcess.stdin.write(request, (error) => {
      if (error && fontPickerPending) {
        fontPickerPending.reject(error);
        fontPickerPending = null;
      }
    });
  });
}

ipcMain.handle("FONT_PICKER_OPEN", (event, options = {}) => {
  // Serialize requests to avoid opening two dialogs at once
  fontPickerQueue = fontPickerQueue.then(async () => {
    if (!mainWindow || mainWindow.isDestroyed()) {
      return [];
    }

    const minSize = Number(options.minSize ?? 8);
    const maxSize = Number(options.maxSize ?? 24);

    if (
      !Number.isInteger(minSize) ||
      !Number.isInteger(maxSize) ||
      minSize < 1 ||
      maxSize < minSize ||
      maxSize > 1000
    ) {
      throw new Error("Invalid font size range.");
    }

    const handleBuffer = mainWindow.getNativeWindowHandle();

    const hwnd =
      handleBuffer.length >= 8
        ? handleBuffer.readBigUInt64LE(0).toString()
        : handleBuffer.readUInt32LE(0).toString();

    startFontPicker(hwnd);

    return await sendFontPickerRequest({
      minSize,
      maxSize,
    });
  });

  return fontPickerQueue;
});

const ICC = {
  srgb: "srgb",
  "adobe-rgb": path.join(__dirname, "profiles", "AdobeCompat-v2.icc"),
  "display-p3": "p3",
  rec2020: path.join(__dirname, "profiles", "Rec2020-v2-magic.icc"),
  rec709: path.join(__dirname, "profiles", "Rec709.icc"),
  prophoto: path.join(__dirname, "profiles", "ProPhoto-v2-magic.icc"),
  colormatch: path.join(__dirname, "profiles", "ColorMatchRGB.icc"),
  cmyk: "cmyk",
};

const packageJson = JSON.parse(
  fs.readFileSync(path.join(__dirname, "package.json")),
);
const electronVersion = process.versions.electron;
const electronBuilderVersion =
  packageJson.devDependencies?.["electron-builder"] || "Not found";
const buildID = 2601251556; // YYMMDDHHMM format
const appVersion = app.getVersion();
const chromiumVersion = process.versions.chrome;
const nodeVersion = process.versions.node;
let splashWindowClose = false;

ipcMain.handle(
  "truescene:export",
  async (
    e,
    {
      name,
      ext,
      data,
      space,
      quality,
      metadata,
      metadataFields = {},
      dir,
      revealInFolder = false,
    },
  ) => {
    try {
      if (space === "cmyk") {
        ext = "jpg";
        name = name.replace(/\.\w+$/, ".jpg");
      }

      const win = BrowserWindow.fromWebContents(e.sender);
      let filePath;

      if (dir) {
        await fsp.mkdir(dir, { recursive: true });

        const safeName = path.basename(name);
        filePath = path.join(dir, safeName);

        // Avoid overwriting existing files
        const parsed = path.parse(filePath);
        let counter = 1;

        while (fs.existsSync(filePath)) {
          filePath = path.join(
            parsed.dir,
            `${parsed.name} (${counter++})${parsed.ext}`,
          );
        }
      } else {
        const result = await dialog.showSaveDialog(win, {
          defaultPath: name,
          filters: [
            {
              name: ext.toUpperCase(),
              extensions: ext === "jpg" ? ["jpg", "jpeg"] : [ext],
            },
          ],
        });

        if (result.canceled) return null;
        filePath = result.filePath;
      }

      let img = sharp(Buffer.from(data));

      if (metadata) img = img.keepExif();
      const acquiredAt = new Date();
      const exifDate = `${acquiredAt.getFullYear()}:${String(acquiredAt.getMonth() + 1).padStart(2, "0")}:${String(acquiredAt.getDate()).padStart(2, "0")} ${String(acquiredAt.getHours()).padStart(2, "0")}:${String(acquiredAt.getMinutes()).padStart(2, "0")}:${String(acquiredAt.getSeconds()).padStart(2, "0")}`;
      const authoredExif = {
        IFD0: {
          ...(metadataFields.author ? { Artist: metadataFields.author } : {}),
          ...(metadataFields.description
            ? { ImageDescription: metadataFields.description }
            : {}),
          ...(metadataFields.copyright
            ? { Copyright: metadataFields.copyright }
            : {}),
          DateTime: exifDate,
          Software: `TrueScene Studio ${appVersion} - WebGL 2.0`,
        },
        IFD2: {
          DateTimeOriginal: exifDate,
          DateTimeDigitized: exifDate,
          ...(metadataFields.comment
            ? { UserComment: metadataFields.comment }
            : {}),
        },
      };
      img = img.withExifMerge(authoredExif);

      const profile = ICC[space];
      if (!profile) throw new Error(`Unsupported ICC profile: ${space}`);
      img = img.withIccProfile(profile, { attach: true });

      img =
        ext === "png"
          ? img.png()
          : img.jpeg({
              quality,
              chromaSubsampling: "4:4:4",
            });

      const output = await img.toBuffer();
      const outputMetadata = await sharp(output).metadata();
      const expectedProfile = path.isAbsolute(profile)
        ? await fsp.readFile(profile)
        : null;
      if (
        !outputMetadata.icc?.length ||
        (expectedProfile && !outputMetadata.icc.equals(expectedProfile))
      )
        throw new Error(
          `The ${space} ICC profile was not embedded in the exported image.`,
        );
      await fsp.writeFile(filePath, output);
      if (revealInFolder) shell.showItemInFolder(filePath);

      return filePath;
    } catch (error) {
      console.error("Export failed:", error);
      throw error;
    }
  },
);

ipcMain.handle("clamp-warning", async (event, size) => {
  console.warn(
    `Render clamped: ${size.sourceWidth}x${size.sourceHeight} -> ${size.width}x${size.height}`,
  );
  const { response } = await dialog.showMessageBox(BrowserWindow.fromWebContents(event.sender), {
    type: "none",
    title: "Render size limited",
    message: "This photo is too large to render at full size.",
    detail:
      `TrueScene Studio has limited the render size to ${size.width} x ${size.height} pixels to prevent excessive memory usage.\n\n` +
      `See the expected estimated memory usage at https://github.com/vjdyofficial/TrueSceneStudio/blob/main/README.md \n\n` +
      `Original: ${size.sourceWidth} x ${size.sourceHeight}\nRender and export: ${size.width} x ${size.height}`,
    buttons: ["OK", "Learn more"],
    defaultId: 0,
    cancelId: 0,
  });
  if (response === 1) {
    await shell.openExternal(
      "https://github.com/vjdyofficial/TrueSceneStudio/blob/main/README.md",
    );
  }
});

ipcMain.handle("truescene:choose-export-dir", async (e) => {
  const win = BrowserWindow.fromWebContents(e.sender);

  const result = await dialog.showOpenDialog(win, {
    title: "Choose Export Folder",
    properties: ["openDirectory", "createDirectory"],
  });

  return result.canceled ? null : result.filePaths[0];
});

let mainWindow;
let mainWindowMenu = null;
let exportQueueWindow = null;
let photoBridgeWindow = null;
const photoBridge = new PhotoBridge();
let settingsWindow = null;
let presetManagerWindow = null;
let settingsWindowSection = "preview";
let aiEraseWindow = null;
let aiEraseSource = null;
let aiEraseReady = false;
let aiEraseWorker = null;
let aiEraseJobOwner = null;
let aiEraseJobReject = null;
let aiEraseJobCancelled = false;
let aiEraseApplySequence = 0;
const pendingAIEraseApplies = new Map();
let aboutWindow = [];

function openExportQueueWindow() {
  if (exportQueueWindow && !exportQueueWindow.isDestroyed()) {
    exportQueueWindow.show();
    exportQueueWindow.focus();
    return;
  }
  const win = new BrowserWindow({
    title: "Export Queue — TrueScene Studio",
    width: 900,
    height: 720,
    minWidth: 680,
    minHeight: 520,
    parent: mainWindow,
    show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#1e2024" : "#e4e4e4",
    icon: path.join(__dirname, "icon.png"),
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: false,
      nodeIntegration: true,
      devTools: !app.isPackaged,
    },
  });
  exportQueueWindow = win;
  win.setMenu(null);
  win.loadFile(path.join(__dirname, "export-queue.html"));
  win.once("ready-to-show", () => {
    if (!win.isDestroyed()) win.show();
  });
  win.on("closed", () => {
    if (exportQueueWindow === win) exportQueueWindow = null;
  });
}

ipcMain.handle("truescene:open-export-queue", (event) => {
  if (event.sender !== mainWindow?.webContents)
    throw new Error("Only the editor can open the export queue.");
  openExportQueueWindow();
  return true;
});

ipcMain.on("truescene:queue-window-ready", (event) => {
  if (event.sender !== exportQueueWindow?.webContents) return;
  mainWindow?.webContents.send("truescene:queue-sync");
});

ipcMain.on("truescene:queue-command", (event, command, payload) => {
  if (event.sender !== exportQueueWindow?.webContents) return;
  mainWindow?.webContents.send("truescene:queue-command", command, payload);
});

ipcMain.on("truescene:queue-state", (event, state) => {
  if (event.sender !== mainWindow?.webContents) return;
  if (exportQueueWindow && !exportQueueWindow.isDestroyed())
    exportQueueWindow.webContents.send("truescene:queue-state", state);
});

function guardUtilityWindow(win) {
  win.setMenu(null);
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (event) => event.preventDefault());
  win.webContents.on("will-redirect", (event) => event.preventDefault());
  win.webContents.on("before-input-event", (event, input) => {
    if (input.type !== "keyDown") return;
    const key = input.key.toLowerCase();
    if (key === "f5" || ((input.control || input.meta) && key === "r"))
      event.preventDefault();
  });
}

function createUtilityWindow({ title, file, width, height, minWidth, minHeight }) {
  const win = new BrowserWindow({
    title,
    width,
    height,
    minWidth,
    minHeight,
    modal: true,
    parent: mainWindow,
    show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#1e2024" : "#e4e4e4",
    icon: path.join(__dirname, "icon.png"),
    autoHideMenuBar: true,
    resizable: false,
    maximizable: false,
    webPreferences: {
      contextIsolation: false,
      nodeIntegration: true,
      devTools: !app.isPackaged,
    },
  });
  guardUtilityWindow(win);
  win.loadFile(path.join(__dirname, file));
  win.once("ready-to-show", () => {
    if (!win.isDestroyed()) win.show();
  });
  return win;
}

function openPhotoBridgeWindow() {
  if (photoBridgeWindow && !photoBridgeWindow.isDestroyed()) {
    photoBridgeWindow.show();
    photoBridgeWindow.focus();
    return;
  }

  const bounds = settings.photoBridgeBounds || {};
  const win = new BrowserWindow({
    title: "Photo Bridge — TrueScene Studio",
    width: bounds.width || 1000,
    height: bounds.height || 640,
    ...visibleBounds(bounds),
    minWidth: 600,
    minHeight: 400,
    parent: mainWindow,
    minimizable: false,
    show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#1e2024" : "#e4e4e4",
    titleBarStyle: "hidden",
    titleBarOverlay: {
      symbolColor: nativeTheme.shouldUseDarkColors ? "#ffffff" : "#000000",
      color: "#00000000",
      height: 34,
    },
    icon: path.join(__dirname, "icon.png"),
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: false,
      nodeIntegration: true,
      devTools: !app.isPackaged,
    },
  });
  photoBridgeWindow = win;
  guardUtilityWindow(win);
  win.loadFile(path.join(__dirname, "photo-bridge.html"));
  win.once("ready-to-show", () => {
    if (!win.isDestroyed()) win.show();
  });
  let saveTimer;
  const saveBounds = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      if (win.isDestroyed() || win.isMaximized()) return;
      settings.photoBridgeBounds = win.getBounds();
      saveSettings(settings);
    }, 300);
  };
  win.on("moved", saveBounds);
  win.on("resized", saveBounds);
  win.on("closed", () => {
    clearTimeout(saveTimer);
    if (photoBridgeWindow === win) photoBridgeWindow = null;
  });
}

function assertPhotoBridgeWindow(event) {
  if (event.sender !== photoBridgeWindow?.webContents)
    throw new Error("Only the Photo Bridge window can control the server.");
}

ipcMain.handle("photo-bridge:get-status", (event) => {
  assertPhotoBridgeWindow(event);
  return photoBridge.getStatus();
});

ipcMain.handle("photo-bridge:start", (event) => {
  assertPhotoBridgeWindow(event);
  return photoBridge.start();
});

ipcMain.handle("photo-bridge:stop", (event) => {
  assertPhotoBridgeWindow(event);
  return photoBridge.stop();
});

photoBridge.on("photo-received", (transfers) => {
  if (photoBridgeWindow && !photoBridgeWindow.isDestroyed())
    photoBridgeWindow.webContents.send(
      "photo-bridge:transfers-updated",
      transfers,
    );
});

app.on("before-quit", () => {
  photoBridge.stop().catch((error) => {
    console.error("Could not shut down Photo Bridge cleanly:", error);
  });
});

ipcMain.handle("truescene:open-settings-window", (event, section) => {
  if (event.sender !== mainWindow?.webContents)
    throw new Error("Only the editor can open Settings.");
  settingsWindowSection = ["preview", "presets", "monitors"].includes(section)
    ? section
    : "preview";
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.show();
    settingsWindow.focus();
    settingsWindow.webContents.send(
      "truescene:settings-section",
      settingsWindowSection,
    );
    return true;
  }
  settingsWindow = createUtilityWindow({
    title: "Settings — TrueScene Studio",
    file: "settings-window.html",
    width: 720,
    height: 760,
    minWidth: 560,
    minHeight: 520,
  });
  const win = settingsWindow;
  win.webContents.once("did-finish-load", () => {
    if (!win.isDestroyed())
      win.webContents.send("truescene:settings-section", settingsWindowSection);
  });
  win.on("closed", () => {
    if (settingsWindow === win) settingsWindow = null;
  });
  return true;
});

ipcMain.handle("truescene:open-preset-manager", (event) => {
  if (event.sender !== mainWindow?.webContents)
    throw new Error("Only the editor can open Preset Manager.");
  if (presetManagerWindow && !presetManagerWindow.isDestroyed()) {
    presetManagerWindow.show();
    presetManagerWindow.focus();
    mainWindow.webContents.send("truescene:preset-manager-sync");
    return true;
  }
  presetManagerWindow = createUtilityWindow({
    title: "Preset Manager — TrueScene Studio",
    file: "preset-manager.html",
    width: 900,
    height: 760,
    minWidth: 640,
    minHeight: 520,
  });
  const win = presetManagerWindow;
  win.on("closed", () => {
    if (presetManagerWindow === win) {
      presetManagerWindow = null;
      mainWindow?.webContents.send("truescene:preset-manager-closed");
    }
  });
  return true;
});

ipcMain.on("truescene:settings-window-ready", (event) => {
  if (event.sender === settingsWindow?.webContents)
    mainWindow?.webContents.send("truescene:settings-sync");
});

ipcMain.on("truescene:settings-state", (event, state) => {
  if (event.sender !== mainWindow?.webContents) return;
  if (settingsWindow && !settingsWindow.isDestroyed())
    settingsWindow.webContents.send("truescene:settings-state", state);
});

ipcMain.on("truescene:settings-change", (event, change) => {
  if (event.sender !== settingsWindow?.webContents) return;
  mainWindow?.webContents.send("truescene:settings-change", change);
});

ipcMain.on("truescene:preset-manager-window-ready", (event) => {
  if (event.sender === presetManagerWindow?.webContents)
    mainWindow?.webContents.send("truescene:preset-manager-sync");
});

ipcMain.on("truescene:preset-manager-state", (event, state) => {
  if (event.sender !== mainWindow?.webContents) return;
  if (presetManagerWindow && !presetManagerWindow.isDestroyed())
    presetManagerWindow.webContents.send("truescene:preset-manager-state", state);
});

ipcMain.on("truescene:preset-manager-command", (event, command, payload) => {
  if (event.sender !== presetManagerWindow?.webContents) return;
  mainWindow?.webContents.send(
    "truescene:preset-manager-command",
    command,
    payload,
  );
});

const ABOUTAPP = (event) => {
  if (aboutWindow[0]) {
    return;
  }
  // Center the aboutWindow[0] based on mainWindow's position and size
  const mainBounds = mainWindow.getBounds();
  const aboutWidth = 800;
  const aboutHeight = 700;
  const x = mainBounds.x + Math.round((mainBounds.width - aboutWidth) / 2);
  const y = mainBounds.y + Math.round((mainBounds.height - aboutHeight) / 2);

  aboutWindow[0] = new BrowserWindow({
    width: aboutWidth,
    minWidth: aboutWidth,
    maxWidth: aboutWidth,
    height: aboutHeight,
    minHeight: aboutHeight,
    maxHeight: 700,
    x,
    y,
    title: "About",
    icon: path.join(__dirname, "icon.png"),
    parent: mainWindow, // Make it a child of mainWindow
    modal: true, // This blocks interaction with mainWindow
    maximizable: false, // 🚫 no maximize button
    minimizable: false,
    skipTaskbar: false,
    closable: true,
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: false,
      nodeIntegration: true,
      // devTools: !app.isPackaged
    },
  });

  // aboutWindow[0].webContents.openDevTools();

  aboutWindow[0].loadFile("about.html");

  // Cleanup reference when closed
  aboutWindow[0].on("closed", () => {
    aboutWindow[0] = null;
  });

  // aboutWindow[0].webContents.openDevTools({});

  // 🧠 Intercept any attempt to open a new window (target="_blank", etc.)
  aboutWindow[0].webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url); // Open in default browser
    return { action: "deny" }; // Prevent Electron from opening it internally
  });

  // 🚫 Prevent navigation to external sites inside the same window
  aboutWindow[0].webContents.on("will-navigate", (event, url) => {
    if (url !== mainWindow.webContents.getURL()) {
      event.preventDefault();
      shell.openExternal(url);
    }
  });

  aboutWindow[0].webContents.on("before-input-event", (event, input) => {
    if (input.key === "Escape") {
      aboutWindow[0].close();
    }
  });

  aboutWindow[0].webContents.on("did-finish-load", (e) => {
    aboutWindow[0].webContents.send(
      "sendInfo",
      electronBuilderVersion,
      appVersion,
      chromiumVersion,
      electronVersion,
      nodeVersion,
      buildID,
    );
    aboutWindow[0].show();
  });
};

const ABOUTELECTRON = (event) => {
  if (aboutWindow[1]) {
    return;
  }
  // Center the aboutWindow[1] based on mainWindow's position and size
  const mainBounds = mainWindow.getBounds();
  const aboutWidth = 800;
  const aboutHeight = 700;
  const x = mainBounds.x + Math.round((mainBounds.width - aboutWidth) / 2);
  const y = mainBounds.y + Math.round((mainBounds.height - aboutHeight) / 2);

  aboutWindow[1] = new BrowserWindow({
    width: aboutWidth,
    minWidth: aboutWidth,
    maxWidth: aboutWidth,
    height: aboutHeight,
    minHeight: aboutHeight,
    maxHeight: 700,
    x,
    y,
    title: "About",
    icon: path.join(__dirname, "icon.png"),
    parent: mainWindow, // Make it a child of mainWindow
    modal: true, // This blocks interaction with mainWindow
    maximizable: false, // 🚫 no maximize button
    minimizable: false,
    skipTaskbar: false,
    closable: true,
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: false,
      nodeIntegration: true,
      // devTools: !app.isPackaged
    },
  });

  // aboutWindow[1].webContents.openDevTools();

  aboutWindow[1].loadFile("aboutelectron.html");

  // Cleanup reference when closed
  aboutWindow[1].on("closed", () => {
    aboutWindow[1] = null;
  });

  // aboutWindow[1].webContents.openDevTools({});

  // 🧠 Intercept any attempt to open a new window (target="_blank", etc.)
  aboutWindow[1].webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url); // Open in default browser
    return { action: "deny" }; // Prevent Electron from opening it internally
  });

  // 🚫 Prevent navigation to external sites inside the same window
  aboutWindow[1].webContents.on("will-navigate", (event, url) => {
    if (url !== mainWindow.webContents.getURL()) {
      event.preventDefault();
      shell.openExternal(url);
    }
  });

  aboutWindow[1].webContents.on("before-input-event", (event, input) => {
    if (input.key === "Escape") {
      aboutWindow[1].close();
    }
  });

  aboutWindow[1].webContents.on("did-finish-load", (e) => {
    aboutWindow[1].webContents.send(
      "sendInfo",
      electronBuilderVersion,
      appVersion,
      chromiumVersion,
      electronVersion,
      nodeVersion,
      buildID,
    );
    aboutWindow[1].show();
  });
};

async function restartApp() {
  const result = await dialog.showMessageBox(mainWindow || null, {
    type: "question",
    buttons: ["Cancel", "Yes"],
    defaultId: 1,
    cancelId: 0,
    title: "TrueScene Studio",
    message: "Confirmation",
    detail:
      "Are you sure you want to restart the application? your adjustments will be saved.",
  });

  if (result.response === 1) {
    const appPath = process.argv[1]; // usually your main app entry
    app.relaunch({ args: [appPath] }); // relaunch without files
    app.exit(0);
  }
}

ipcMain.handle("choice-dialog", async (event, options) => {
  const result = await dialog.showMessageBox(mainWindow || null, {
    type: "question",
    buttons: ["Cancel", "Yes"],
    defaultId: 1,
    cancelId: 0,
    title: "TrueScene Studio",
    message: options.title,
    detail: options.message,
  });

  return result.response === 1; // true if Confirm
});

ipcMain.handle("truescene:confirm", async (event, options = {}) => {
  const win = BrowserWindow.fromWebContents(event.sender) || mainWindow || null;
  const config = typeof options === "string" ? { message: options } : options;
  const confirmLabel = config.confirmLabel || "Yes";
  const cancelLabel = config.cancelLabel || "Cancel";

  const result = await dialog.showMessageBox(win, {
    type: config.type || "question",
    buttons: [cancelLabel, confirmLabel],
    defaultId: config.defaultId ?? 1,
    cancelId: config.cancelId ?? 0,
    title: "TrueScene Studio",
    message: config.title || "Confirmation",
    detail: config.message || "",
  });

  return result.response === 1;
});

let closeWindowConfirmActive = false;
async function CloseWindowConfirm() {
  if (closeWindowConfirmActive) return;
  closeWindowConfirmActive = true;
  try {
    const result = await dialog.showMessageBox(mainWindow || null, {
      type: "question",
      buttons: ["Cancel", "Exit only", "Close File and Exit", "Restart"],
      defaultId: 1,
      cancelId: 0,
      title: "TrueScene Studio",
      message: "What are you going to do?",
      detail: "Your adjustments will be saved to go back for later and sooner.",
    });

    if (result.response === 1) {
      app.exit(0);
    } else if (result.response === 2) {
      mainWindow?.webContents.send("removeprevious");
      app.exit(0);
    } else if (result.response === 3) {
      app.relaunch();
      app.exit(0);
    }
  } finally {
    closeWindowConfirmActive = false;
  }
}

ipcMain.handle("CloseWindowConfirm", (event) => {
  if (event.sender !== mainWindow?.webContents)
    throw new Error("Only the main window can request the close confirmation.");
  return CloseWindowConfirm();
});

// App theme: 'system' | 'light' | 'dark'
ipcMain.on("truescene:theme", (_e, theme) => {
  if (["system", "light", "dark"].includes(theme))
    nativeTheme.themeSource = theme;
});

ipcMain.handle("truescene:webgl-fatal", async (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  const { response } = await dialog.showMessageBox(win, {
    type: "error",
    buttons: ["Restart Now", "Later"],
    defaultId: 0,
    cancelId: 1,
    title: "TrueScene Studio",
    message: "WebGL2 could not be restored.",
    detail: "Restart TrueScene Studio to restore image rendering.",
  });
  if (response === 0) {
    app.relaunch();
    app.exit(0);
  }
});

function assertMainPrintWindow(event) {
  if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents)
    throw new Error("Only the editor can access printers.");
}

ipcMain.handle("truescene:printers", async (event) => {
  assertMainPrintWindow(event);
  const printers = await event.sender.getPrintersAsync();
  return printers.map((printer) => ({
    name: printer.name,
    displayName: printer.displayName,
    description: printer.description,
    isDefault:
      printer.options?.["printer-is-default"] === true ||
      printer.options?.["printer-is-default"] === "true",
  }));
});

ipcMain.handle("truescene:print", async (event, settings = {}) => {
  assertMainPrintWindow(event);
  const deviceName =
    typeof settings.deviceName === "string" ? settings.deviceName.trim() : "";
  if (!deviceName) throw new Error("Choose a printer before printing.");
  const printers = await event.sender.getPrintersAsync();
  if (!printers.some((printer) => printer.name === deviceName))
    throw new Error("The selected printer is no longer available.");

  const widthMm = Number(settings.widthMm);
  const heightMm = Number(settings.heightMm);
  const copies = Number(settings.copies);
  const dpi = Number(settings.dpi);
  const duplexMode = settings.duplexMode;
  if (
    !Number.isFinite(widthMm) ||
    !Number.isFinite(heightMm) ||
    widthMm < 50 ||
    widthMm > 2000 ||
    heightMm < 50 ||
    heightMm > 2000
  )
    throw new Error("The selected paper size is invalid.");
  if (!Number.isInteger(copies) || copies < 1 || copies > 99)
    throw new Error("Copies must be between 1 and 99.");
  if (![300, 600, 1200].includes(dpi))
    throw new Error("Choose a supported print resolution.");
  if (!["simplex", "shortEdge", "longEdge"].includes(duplexMode))
    throw new Error("Choose a supported duplex mode.");

  return new Promise((resolve, reject) => {
    event.sender.print(
      {
        silent: true,
        printBackground: true,
        deviceName,
        color: settings.color !== false,
        landscape: settings.landscape === true,
        copies,
        collate: settings.collate !== false,
        duplexMode,
        dpi: { horizontal: dpi, vertical: dpi },
        pageSize: { width: Math.round(widthMm * 1000), height: Math.round(heightMm * 1000) },
        margins: { marginType: "none" },
      },
      (success, failureReason) => {
        if (success) resolve({ sent: true });
        else reject(new Error(failureReason || "The printer rejected the job."));
      },
    );
  });
});

// Export .cube
ipcMain.handle("truescene:export-cube", async (e, { name, text }) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    title: "Export CUBE",
    defaultPath: path.join(app.getPath("documents"), name),
    filters: [{ name: "TrueScene Color LUT Preset", extensions: ["cube"] }],
  });
  if (canceled) return null;
  await fs.promises.writeFile(filePath, text, "utf8");
  return filePath;
});

const resolveLutDirectory = path.join(
  process.env.ProgramData || "C:\\ProgramData",
  "Blackmagic Design",
  "DaVinci Resolve",
  "Support",
  "LUT",
  "TrueScene Studio",
);
const resolveLutRoot = path.dirname(resolveLutDirectory);
const resolveExecutable = path.join(
  process.env.ProgramFiles || "C:\\Program Files",
  "Blackmagic Design",
  "DaVinci Resolve",
  "Resolve.exe",
);

ipcMain.handle("truescene:export-resolve-lut", async (event, { name, text }) => {
  if (event.sender !== mainWindow?.webContents)
    throw new Error("Only the editor can export LUTs to DaVinci Resolve.");
  if (typeof text !== "string" || Buffer.byteLength(text, "utf8") > 16 * 1024 * 1024)
    throw new Error("Invalid LUT data.");

  const sizeMatch = text.match(/^LUT_3D_SIZE\s+(\d+)\s*$/m);
  const size = Number(sizeMatch?.[1]);
  const entries = text.split(/\r?\n/).filter((line) => {
    const values = line.trim().split(/\s+/);
    return values.length === 3 && values.every((value) => Number.isFinite(Number(value)));
  });
  if (size < 2 || size > 128 || entries.length !== size ** 3)
    throw new Error("The exported LUT is incomplete or invalid.");

  try {
    const [directoryInfo, executableInfo] = await Promise.all([
      fs.promises.stat(resolveLutRoot),
      fs.promises.stat(resolveExecutable),
    ]);
    if (!directoryInfo.isDirectory() || !executableInfo.isFile())
      throw Object.assign(new Error("DaVinci Resolve was not found."), {
        code: "ENOENT",
      });
    await fs.promises.mkdir(resolveLutDirectory, { recursive: true });
  } catch (error) {
    if (error.code !== "ENOENT" && error.code !== "ENOTDIR") throw error;
    const message =
      "DaVinci Resolve is not installed on this system. Please download DaVinci Resolve on the official Blackmagic website.";
    const result = await dialog.showMessageBox(mainWindow, {
      type: "warning",
      title: "DaVinci Resolve not found",
      message,
      detail:
        "Install DaVinci Resolve, then export the LUT again. The LUT was not saved.",
      buttons: ["Open Blackmagic website", "OK"],
      defaultId: 1,
      cancelId: 1,
    });
    if (result.response === 0)
      await shell.openExternal(
        "https://www.blackmagicdesign.com/products/davinciresolve",
      );
    return {
      status: "not-installed",
      message,
    };
  }

  const requestedName = path
    .basename(String(name || "TrueScene.cube"))
    .replace(/\.(?:cube|png)$/i, "")
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, "_")
    .replace(/[. ]+$/g, "")
    .trim();
  const stem =
    /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i.test(requestedName)
      ? `LUT-${requestedName}`
      : requestedName || "TrueScene";

  let filePath;
  for (let index = 1; index <= 100; index++) {
    const suffix = index === 1 ? "" : ` (${index})`;
    const candidate = path.join(resolveLutDirectory, `${stem}${suffix}.cube`);
    try {
      await fs.promises.writeFile(candidate, text, {
        encoding: "utf8",
        flag: "wx",
      });
      filePath = candidate;
      break;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
  }
  if (!filePath)
    throw new Error("Could not find an unused filename for this LUT.");

  await dialog.showMessageBox(mainWindow, {
    type: "info",
    title: "LUT exported",
    message: `${path.basename(filePath)} was exported to DaVinci Resolve.`,
    detail: `${filePath}\n\nIn DaVinci Resolve, click Update List to refresh the LUT library.`,
    buttons: ["OK"],
  });
  return { status: "exported", filePath, name: path.basename(filePath) };
});

// Export Hald CLUT PNG (binary)
ipcMain.handle("truescene:export-hald", async (e, { name, data }) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    title: "Export Hald CLUT",
    defaultPath: path.join(app.getPath("documents"), name),
    filters: [{ name: "PNG image", extensions: ["png"] }],
  });
  if (canceled || !filePath) return null;
  await fs.promises.writeFile(filePath, Buffer.from(data));
  return filePath;
});

ipcMain.handle("truescene:export-palette", async (e, { name, text }) => {
  if (typeof text !== "string" || Buffer.byteLength(text, "utf8") > 1024 * 1024)
    throw new Error("Invalid color palette data.");
  JSON.parse(text);
  const win = BrowserWindow.fromWebContents(e.sender);
  const safeName = path
    .basename(String(name || "color-palette.json"))
    .replace(/[\\/:*?"<>|]+/g, "_");
  const defaultName = /\.json$/i.test(safeName) ? safeName : `${safeName}.json`;
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    title: "Export Color Palette",
    defaultPath: path.join(app.getPath("documents"), defaultName),
    filters: [{ name: "JSON palette", extensions: ["json"] }],
  });
  if (canceled || !filePath) return null;
  await fsp.writeFile(filePath, text, "utf8");
  return filePath;
});

// Save / open TrueScene .tsc adjustment presets
ipcMain.handle("truescene:save-preset", async (e, { name, text }) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const safeName = (name || "TrueScene Preset").replace(/[\\/:*?"<>|]+/g, "_");
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    title: "Save TrueScene Preset",
    defaultPath: path.join(
      app.getPath("documents"),
      safeName.endsWith(".tsc") ? safeName : `${safeName}.tsc`,
    ),
    filters: [{ name: "TrueScene Preset", extensions: ["tsc"] }],
  });
  if (canceled || !filePath) return null;
  await fs.promises.writeFile(filePath, text, "utf8");
  return filePath;
});

ipcMain.handle("truescene:open-preset", async (e) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const { canceled, filePaths } = await dialog.showOpenDialog(win, {
    title: "Open TrueScene Preset",
    properties: ["openFile"],
    filters: [{ name: "TrueScene Preset", extensions: ["tsc"] }],
  });
  if (canceled || !filePaths[0]) return null;
  const filePath = filePaths[0];
  return {
    path: filePath,
    name: path.basename(filePath, path.extname(filePath)),
    text: await fs.promises.readFile(filePath, "utf8"),
  };
});

// ---- Monitor window (histogram) — Settings > Show Monitor ----
let monitorWindow = null;
let lastMonitorData = null;
let monitorSaveTimer = null;

function setMonitorMenuChecked(checked) {
  const item = mainWindowMenu?.getMenuItemById("showMonitor");
  if (item) item.checked = checked;
  if (mainWindow && !mainWindow.isDestroyed() && mainWindowMenu)
    mainWindow.setMenu(mainWindowMenu);
}

function setConsoleMenuChecked(checked) {
  const item = mainWindowMenu?.getMenuItemById("showConsole");
  if (item) item.checked = checked;
  if (mainWindow && !mainWindow.isDestroyed() && mainWindowMenu)
    mainWindow.setMenu(mainWindowMenu);
}

// only reuse saved bounds when they still land on a connected display
function visibleBounds(b) {
  if (!b || !Number.isFinite(b.x) || !Number.isFinite(b.y)) return {};
  const onScreen = screen
    .getAllDisplays()
    .some(
      ({ workArea: w }) =>
        b.x < w.x + w.width - 40 &&
        b.x + b.width > w.x + 40 &&
        b.y < w.y + w.height - 40 &&
        b.y + b.height > w.y + 20,
    );
  return onScreen ? { x: b.x, y: b.y } : {};
}

nativeTheme.on("updated", () => {
  if (monitorWindow && !monitorWindow.isDestroyed()) {
    monitorWindow.setTitleBarOverlay({
      symbolColor: !nativeTheme.shouldUseDarkColors ? "#000000" : "#ffffff",
    });
  }

  if (consoleWindow && !consoleWindow.isDestroyed()) {
    consoleWindow.setTitleBarOverlay({
      symbolColor: !nativeTheme.shouldUseDarkColors ? "#000000" : "#ffffff",
    });
  }
});

function openMonitor() {
  if (monitorWindow && !monitorWindow.isDestroyed()) {
    monitorWindow.show();
    monitorWindow.focus();
    return;
  }

  const b = settings.scopeBounds || {};
  monitorWindow = new BrowserWindow({
    title: "Monitor",
    width: b.width || 1000,
    height: b.height || 640,
    ...visibleBounds(b),
    minWidth: 600,
    minHeight: 400,
    parent: mainWindow, // stays above the editor, but can be dragged to a second screen
    minimizable: false,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: "#000000",
    titleBarStyle: "hidden",
    titleBarOverlay: {
      symbolColor: !nativeTheme.shouldUseDarkColors ? "#000000" : "#ffffff",
      color: "#00000000",
      height: 34,
    },
    icon: path.join(__dirname, "icon.png"),
    webPreferences: {
      contextIsolation: false,
      nodeIntegration: true,
      devTools: !app.isPackaged,
    },
  });

  monitorWindow.setMenu(null);
  monitorWindow.loadFile("monitor.html");

  monitorWindow.webContents.once("did-finish-load", () => {
    if (!monitorWindow || monitorWindow.isDestroyed()) return;
    monitorWindow.webContents.send("truescene:monitor-data", lastMonitorData);
    monitorWindow.show();
  });

  const saveBounds = () => {
    clearTimeout(monitorSaveTimer);
    monitorSaveTimer = setTimeout(() => {
      if (
        !monitorWindow ||
        monitorWindow.isDestroyed() ||
        monitorWindow.isMaximized()
      )
        return;
      settings.scopeBounds = monitorWindow.getBounds();
      saveSettings(settings);
    }, 300);
  };
  monitorWindow.on("moved", saveBounds);
  monitorWindow.on("resized", saveBounds);

  monitorWindow.on("closed", () => {
    clearTimeout(monitorSaveTimer);
    monitorWindow = null;
    settings.monitorOpen = false;
    saveSettings(settings);
    setMonitorMenuChecked(false);
    mainWindow?.webContents.send("truescene:monitor-state", false);
  });

  settings.monitorOpen = true;
  saveSettings(settings);
  setMonitorMenuChecked(true);
  mainWindow?.webContents.send("truescene:monitor-state", true); // the editor only sends scope data while this is open
}

function closeMonitor() {
  if (monitorWindow && !monitorWindow.isDestroyed()) monitorWindow.close();
}

// the editor sends fresh histogram data after every render; relay it to the monitor
ipcMain.on("truescene:monitor-data", (_e, data) => {
  lastMonitorData = data;
  if (monitorWindow && !monitorWindow.isDestroyed()) {
    monitorWindow.webContents.send("truescene:monitor-data", data);
  }
});

function keepAcceleratorsDisplayOnly(items) {
  return items.map((item) => {
    const copy = { ...item };
    if (copy.accelerator) copy.registerAccelerator = false;
    if (Array.isArray(copy.submenu))
      copy.submenu = keepAcceleratorsDisplayOnly(copy.submenu);
    return copy;
  });
}

function acceleratorMatches(accelerator, input) {
  const parts = accelerator.split("+");
  const key = parts.pop().toLowerCase();
  const expected = new Set(
    parts.map((modifier) => {
      const normalized = modifier.toLowerCase();
      if (["cmdorctrl", "commandorcontrol"].includes(normalized))
        return process.platform === "darwin" ? "meta" : "control";
      if (["cmd", "command"].includes(normalized)) return "meta";
      if (["ctrl", "control"].includes(normalized)) return "control";
      if (["alt", "option"].includes(normalized)) return "alt";
      return normalized;
    }),
  );
  const actual = new Set();
  if (input.control) actual.add("control");
  if (input.meta) actual.add("meta");
  if (input.alt) actual.add("alt");
  if (input.shift) actual.add("shift");
  return (
    key === input.key.toLowerCase() &&
    expected.size === actual.size &&
    [...expected].every((modifier) => actual.has(modifier))
  );
}

function findAcceleratorItem(items, input) {
  for (const item of items) {
    if (item.accelerator && acceleratorMatches(item.accelerator, input))
      return item;
    const match = item.submenu?.items
      ? findAcceleratorItem(item.submenu.items, input)
      : null;
    if (match) return match;
  }
  return null;
}

function createWindow() {
  mainWindow = new BrowserWindow({
    minWidth: 1280,
    minHeight: 800,
    width: 1400,
    height: 900,
    show: false,
    title: "TrueScene Studio",
    icon: path.join(__dirname, "icon.png"),
    backgroundColor: "#1c1d1f",
    webPreferences: {
      contextIsolation: false,
      noDeprecation: true,
      devTools: !app.isPackaged,
      nodeIntegration: true,
      nodeIntegrationInWorker: true,
      preload: path.join(__dirname, "preload.js"),
    },
  });

  mainWindow.on("close", async (e) => {
    e.preventDefault();
    await CloseWindowConfirm();
  });

  const run = (cmd, arg) => () =>
    mainWindow.webContents.send("truescene:menu", cmd, arg);

  const menuTemplate = [
    {
      label: "File",
      submenu: [
        { label: "Undo", accelerator: "CmdOrCtrl+Z", click: run("undo") },
        { label: "Redo", accelerator: "CmdOrCtrl+Y", click: run("redo") },
        {
          label: "Import Image...",
          accelerator: "CmdOrCtrl+O",
          click: async () => {
            const { canceled, filePaths } = await dialog.showOpenDialog(
              mainWindow,
              {
                title: "Import Image",
                properties: ["openFile"],
                filters: [
                  {
                    name: "Supported Images",
                    extensions: [...SUPPORTED_IMAGEFILES],
                  },
                  {
                    name: "Raw Images",
                    extensions: [...SUPPORTED_RAWIMAGEFILES],
                  },
                ],
              },
            );

            if (!canceled && filePaths[0]) {
              mainWindow.webContents.send("import-image", filePaths[0]);
            }
          },
        },
        {
          label: "Import LUT...",
          click: async () => {
            const { canceled, filePaths } = await dialog.showOpenDialog(
              mainWindow,
              {
                title: "Import LUT",
                properties: ["openFile"],
                filters: [
                  {
                    name: "TrueScene Color LUT Preset",
                    extensions: ["cube"],
                  },
                ],
              },
            );

            if (!canceled && filePaths[0]) {
              mainWindow.webContents.send("cube", filePaths[0]);
            }
          },
        },
        {
          label: "Reset Adjustments",
          accelerator: "CmdOrCtrl+Shift+R",
          click: () => mainWindow.webContents.send("action", "reset"),
        },
        {
          label: "Close File",
          accelerator: "Ctrl+W",
          click: () => {
            mainWindow.webContents.send("closefile");
          },
        },
        {
          label: "Exit App",
          accelerator: "Alt+F4",
          click: () => CloseWindowConfirm(),
        },
      ],
    },
    {
      label: "Tools",
      submenu: [
        {
          label: "AI Erase…",
          click: run("aiErase"),
        },
        {
          label: "Photo Bridge",
          click: () => openPhotoBridgeWindow(),
        },
      ],
    },
    {
      label: "Library",
      submenu: [
        {
          label: "Setup Library",
          click: async () => {
            const { canceled, filePaths } = await dialog.showOpenDialog(
              mainWindow,
              {
                title: "Setup Library",
                properties: ["openDirectory", "createDirectory"],
              },
            );

            if (!canceled && filePaths[0]) {
              const libraryPath = filePaths[0];
              fs.mkdirSync(libraryPath, { recursive: true });
              settings.libraryPath = libraryPath;
              saveSettings(settings);
              mainWindow.webContents.send("library-setup", libraryPath);
            }
          },
        },
        {
          label: "Reset Library",
          click: () => {
            settings.libraryPath = "";
            saveSettings(settings);
            mainWindow.webContents.send("library-setup", "");
          },
        },
      ],
    },
    {
      label: "Export",
      submenu: [
        {
          label: "Export...",
          accelerator: "CmdOrCtrl+Shift+E",
          click: run("settings", "export"),
        },
        {
          label: "Queue",
          submenu: [
            {
              label: "Add to Queue",
              accelerator: "CmdOrCtrl+Q",
              click: () => mainWindow.webContents.send("queueToExport"),
            },
            {
              label: "Queue Export…",
              accelerator: "CmdOrCtrl+Shift+Q",
              click: run("queueExport"),
            },
          ],
        },
        {
          label: "LUT Preset",
          submenu: [
            {
              label: "Quick Export",
              accelerator: "CmdOrCtrl+Shift+F",
              click: () => mainWindow.webContents.send("action", "exportCUBE"),
            },
            { label: "Options...", click: run("settings", "lut") },
          ],
        },
        {
          label: "Print...",
          accelerator: "CmdOrCtrl+P",
          click: run("printPDF"),
        },
      ],
    },
    {
      label: "View",
      submenu: [
        {
          label: "Zoom In",
          accelerator: "CommandOrControl+=",
          click: () => mainWindow.webContents.send("zoom", "in"),
        },
        {
          label: "Zoom Out",
          accelerator: "CommandOrControl+-",
          click: () => mainWindow.webContents.send("zoom", "out"),
        },
        {
          label: "Reset Zoom",
          accelerator: "CommandOrControl+0",
          click: () => mainWindow.webContents.send("zoom", "reset"),
        },
        { type: "separator" },
        {
          id: "showMonitor",
          label: "Show Monitor",
          type: "checkbox",
          checked: !!settings.monitorOpen,
          accelerator: "CmdOrCtrl+Shift+M",
          click: (item) => (item.checked ? openMonitor() : closeMonitor()),
        },
        {
          id: "showConsole",
          label: "Console",
          type: "checkbox",
          checked: !!consoleWindow && !consoleWindow.isDestroyed() && consoleWindow.isVisible(),
          accelerator: "F9",
          click: () => {
            if (!consoleWindow || consoleWindow.isDestroyed()) {
              createConsole()
                .then(() => consoleWindow.show())
                .catch((error) => console.error("Could not open console window:", error));
            } else {
              consoleWindow.isVisible() ? consoleWindow.hide() : consoleWindow.show();
            }
          },
        },
      ],
    },
    {
      label: "Help",
      submenu: [
        {
          label: "DevTools",
          visible: !app.isPackaged,
          accelerator: "Ctrl+Shift+I",
          click: () => mainWindow.webContents.openDevTools(),
        },
        {
          label: "Welcome",
          click: () => createWelcome(),
        },
        {
          label: "Documentation",
          click: () =>
            shell.openExternal("https://vjdyofficial.github.io/docs/truescene"),
        },
        {
          label: "About App",
          click: () => ABOUTAPP(),
        },
        {
          label: "About Electron",
          click: () => ABOUTELECTRON(),
        },
      ],
    },
    {
      label: "Settings",
      submenu: [
        {
          label: "Preferences...",
          accelerator: "CmdOrCtrl+,",
          click: run("settings"),
        },
        { label: "Preset Manager", click: run("presets") },
      ],
    },
  ];
  mainWindowMenu = Menu.buildFromTemplate(
    keepAcceleratorsDisplayOnly(menuTemplate),
  );

  mainWindow.webContents.on("before-input-event", (event, input) => {
    if (input.type !== "keyDown") return;
    const item = findAcceleratorItem(mainWindowMenu.items, input);
    if (!item || typeof item.click !== "function") return;
    event.preventDefault();
    if (item.accelerator === "Alt+F4") {
      mainWindow.webContents.send("CloseWindowConfirm");
      return;
    }
    if (item.type === "checkbox") item.checked = !item.checked;
    item.click(item, mainWindow, input);
  });

  mainWindow.setMenu(mainWindowMenu);
}

function createSplash() {
  console.log("Initiating App... Please wait...");
  return new Promise((resolve) => {
    splashWindow = new BrowserWindow({
      title: "APLoading Screen",
      width: 800,
      height: 400,
      backgroundColor: "#00000000",
      icon: path.join(__dirname, "icon.png"),
      minimizable: false,
      parent: mainWindow,
      modal: true, // start non-modal
      resizable: false,
      show: false,
      titleBarStyle: "hidden",
      titleBarOverlay: {
        color: "#00000000",
        symbolColor: "#ffffff",
        height: 46,
      },
      autoHideMenuBar: true,
      skipTaskbar: false,
      webPreferences: {
        backgroundThrottling: false,
        contextIsolation: false,
        nodeIntegration: true,
        devTools: false,
        preload: path.join(__dirname, "preload.js"),
      },
    });
    splashWindow.loadFile("splash.html");

    splashWindow.on("close", (e) => {
      e.preventDefault();
      if (!splashWindowClose) {
        app.exit(0);
      }
    });

    splashWindow.webContents.once("did-finish-load", () => {
      splashWindow.show();
      createWindows();
      console.log("Initiated.");
      resolve(); // ← THIS is what await waits for
    });
  });
}

let WelcomeWindow;

function createWelcome() {
  WelcomeWindow = new BrowserWindow({
    title: "Welcome",
    useContentSize: true,
    width: 800,
    height: 600,
    backgroundColor: "#00000000",
    icon: path.join(__dirname, "icon.png"),
    parent: mainWindow, // Make it a child of mainWindow
    modal: true, // This blocks interaction with mainWindow
    resizable: false,
    show: false,
    maximizable: false, // 🚫 no maximize button
    minimizable: false,
    titleBarStyle: "hidden",
    titleBarOverlay: {
      color: "#00000000",
      symbolColor: "#ffffff",
      height: 46,
    },
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: false,
      nodeIntegration: true,
      devTools: false,
    },
  });

  WelcomeWindow.loadFile("welcome.html");

  WelcomeWindow.webContents.on("did-finish-load", () => {
    WelcomeWindow.show();
  });

  WelcomeWindow.on("closed", () => {
    settings.firsttime = false;
    saveSettings(settings); // your existing JSON save function
    WelcomeWindow = null;
  });

  ipcMain.on("action_dff9", (event) => {
    if (WelcomeWindow && !WelcomeWindow.isDestroyed()) {
      WelcomeWindow.destroy();
      mainWindow.webContents.send("start-spotlight-tutorial");
    }
  });
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const settingsPath = path.join(
  app.getPath("appData"),
  "TrueScene Studio",
  "settings.json",
);
let forceAcrylicWindow = false;

// ---- Factory Reset ----
const appDataFolder = path.dirname(settingsPath);

ipcMain.handle("truescene:factory-reset", async (event) => {
  if (
    event.sender !== mainWindow?.webContents &&
    event.sender !== settingsWindow?.webContents
  )
    throw new Error("Only the editor can run Factory Reset.");

  try {
    const owner = BrowserWindow.fromWebContents(event.sender) || mainWindow;
    const confirmation = await dialog.showMessageBox(owner, {
      type: "warning",
      buttons: ["Cancel", "Erase App Data"],
      defaultId: 0,
      cancelId: 0,
      title: "Final Factory Reset Confirmation",
      message: "Permanently erase all TrueScene Studio app data?",
      detail:
        "This deletes saved settings, presets, edits, LUTs, masks, and other TrueScene Studio data. Original photos and exported files are not affected.",
    });
    if (confirmation.response !== 1) return false;

    closeMonitor();
    await event.sender.session.clearStorageData({
      storages: ["localstorage"],
    });
    await fsp.rm(appDataFolder, { recursive: true, force: true });
    app.relaunch();
    setTimeout(() => app.exit(0), 100);
    return true;
  } catch (error) {
    console.error("[FACTORY RESET] Failed:", error);
    throw error;
  }
});

// ✅ Load settings
function loadSettings() {
  try {
    return JSON.parse(fs.readFileSync(settingsPath, "utf8"));
  } catch {
    return {
      firsttime: true,
    }; // default
  }
}

// ✅ Save settings
function saveSettings(settings) {
  fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2));
}

// Load settings before app ready
const settings = loadSettings();

const AI_ERASE_MAX_PIXELS = 40_000_000;
const AI_ERASE_EDITED_DIR = path.join(
  os.homedir(),
  "Documents",
  "VJDY Official",
  "TrueScene",
  "Edited",
);
const aiEraseFormats = {
  ".jpg": "jpeg",
  ".jpeg": "jpeg",
  ".png": "png",
  ".webp": "webp",
  ".tif": "tiff",
  ".tiff": "tiff",
  ".avif": "avif",
};

function aiEraseWindowFrom(event) {
  if (
    !aiEraseWindow ||
    aiEraseWindow.isDestroyed() ||
    event.sender !== aiEraseWindow.webContents
  )
    throw new Error("AI Erase window is not available.");
  return aiEraseWindow;
}

function readAIImage(payload, maskRequired = false) {
  const { width, height } = payload || {};
  const pixels = width * height;
  const imageData = payload?.image ?? payload?.data;
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1 ||
    pixels > AI_ERASE_MAX_PIXELS ||
    !ArrayBuffer.isView(imageData) ||
    imageData.byteLength !== pixels * 4
  )
    throw new Error("Image dimensions or pixel data are invalid or too large.");
  if (
    maskRequired &&
    (!ArrayBuffer.isView(payload.mask) || payload.mask.byteLength !== pixels)
  )
    throw new Error("The removal mask does not match the source image.");
  return { width, height, imageData, pixels };
}

function sendAIeraseSource() {
  if (
    !aiEraseReady ||
    !aiEraseSource ||
    !aiEraseWindow ||
    aiEraseWindow.isDestroyed()
  )
    return;
  aiEraseWindow.webContents.send("truescene:ai-erase-source", {
    ...aiEraseSource,
    modelPath:
      settings.aiInpaintModel && fs.existsSync(settings.aiInpaintModel)
        ? settings.aiInpaintModel
        : "",
    modelName: settings.aiInpaintModel
      ? path.basename(settings.aiInpaintModel)
      : "",
  });
  aiEraseSource = null;
}

function createAIEraseWindow() {
  if (aiEraseWindow && !aiEraseWindow.isDestroyed()) {
    aiEraseWindow.show();
    aiEraseWindow.focus();
    sendAIeraseSource();
    return;
  }
  aiEraseReady = false;
  const window = new BrowserWindow({
    title: "AI Erase — TrueScene Studio",
    width: 1180,
    height: 900,
    minWidth: 760,
    minHeight: 560,
    parent: mainWindow,
    modal: true,
    minimizable: false,
    show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#1e2024" : "#e4e4e4",
    icon: path.join(__dirname, "icon.png"),
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: false,
      nodeIntegration: true,
      nodeIntegrationInWorker: true,
      devTools: !app.isPackaged,
    },
  });
  aiEraseWindow = window;
  const owner = window.webContents;
  window.setMenu(null);
  window.loadFile("ai-erase.html");
  window.once("ready-to-show", () => {
    if (!window.isDestroyed()) window.show();
  });
  window.on("closed", () => {
    if (aiEraseJobOwner === owner) cancelAIEraseJob();
    for (const [requestId, pending] of pendingAIEraseApplies) {
      if (pending.owner !== owner) continue;
      pendingAIEraseApplies.delete(requestId);
      clearTimeout(pending.timer);
      pending.reject(new Error("AI Erase closed before Apply completed."));
    }
    if (aiEraseWindow === window) {
      aiEraseWindow = null;
      aiEraseReady = false;
      aiEraseSource = null;
    }
  });
}

function cancelAIEraseJob() {
  if (!aiEraseWorker) return;
  const worker = aiEraseWorker;
  const reject = aiEraseJobReject;
  aiEraseJobCancelled = true;
  aiEraseWorker = null;
  aiEraseJobOwner = null;
  aiEraseJobReject = null;
  reject?.(new Error("Inpainting was canceled."));
  worker.terminate().catch((error) => console.warn("Could not stop AI Erase worker:", error));
}

function uniqueAIExportPath(directory, stem, extension) {
  return (async () => {
    for (let index = 1; index < 10_000; index++) {
      const suffix = index === 1 ? "" : ` (${index})`;
      const candidate = path.join(directory, `${stem}${suffix}${extension}`);
      try {
        await fsp.access(candidate);
      } catch (error) {
        if (error.code === "ENOENT") return candidate;
        throw error;
      }
    }
    throw new Error("Could not find an unused export filename.");
  })();
}

function prepareAIExport(payload) {
  const { width, height, imageData } = readAIImage(payload);
  const sourceName = path.basename(String(payload.sourceName || "image"));
  const sourceExtension = path.extname(sourceName).toLowerCase();
  const extension = aiEraseFormats[sourceExtension] ? sourceExtension : ".png";
  const format = aiEraseFormats[extension];
  const source = Buffer.from(imageData.buffer, imageData.byteOffset, imageData.byteLength);
  let pipeline = sharp(source, { raw: { width, height, channels: 4 } });
  if (format === "jpeg")
    pipeline = pipeline.flatten({ background: "#ffffff" }).jpeg({ quality: 95 });
  else if (format === "png") pipeline = pipeline.png();
  else if (format === "webp") pipeline = pipeline.webp({ quality: 95 });
  else if (format === "tiff") pipeline = pipeline.tiff({ quality: 95 });
  else if (format === "avif") pipeline = pipeline.avif({ quality: 90 });
  return {
    sourceName,
    stem: path
      .basename(sourceName, path.extname(sourceName))
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, "_")
      .slice(0, 120) || "image",
    extension,
    format,
    buffer: pipeline.toBuffer(),
  };
}

ipcMain.handle("truescene:ai-erase-open", async (event, payload) => {
  if (event.sender !== mainWindow?.webContents)
    throw new Error("Only the editor can open AI Erase.");
  const { width, height, imageData } = readAIImage(payload);
  aiEraseSource = {
    width,
    height,
    name: path.basename(String(payload.name || "image")),
    mimeType: String(payload.mimeType || ""),
    data: Uint8Array.from(imageData),
  };
  createAIEraseWindow();
  return true;
});

ipcMain.on("truescene:ai-erase-ready", (event) => {
  if (event.sender !== aiEraseWindow?.webContents) return;
  aiEraseReady = true;
  sendAIeraseSource();
});

ipcMain.on("truescene:ai-erase-close", (event) => {
  const win = aiEraseWindowFrom(event);
  win.close();
});

ipcMain.handle("truescene:ai-erase-model-info", (event) => {
  aiEraseWindowFrom(event);
  const modelPath = settings.aiInpaintModel || "";
  return {
    path: modelPath && fs.existsSync(modelPath) ? modelPath : "",
    name: modelPath ? path.basename(modelPath) : "",
  };
});

ipcMain.handle("truescene:ai-erase-detect-subject", (event, payload) => {
  aiEraseWindowFrom(event);
  const { width, height, imageData } = readAIImage(payload);
  const image = Uint8Array.from(imageData);
  const worker = new WorkerThread(
    path.join(__dirname, "ai-erase-detect-worker.js"),
    {
      workerData: {
        width,
        height,
        image: image.buffer,
      },
      transferList: [image.buffer],
    },
  );
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error, result) => {
      if (settled) return;
      settled = true;
      if (error) reject(error);
      else resolve(result);
    };
    worker.on("message", (message) => {
      if (message.type === "progress") {
        const win = aiEraseWindow;
        if (win && !win.isDestroyed())
          win.webContents.send("truescene:ai-erase-detect-progress", message);
      } else if (message.type === "result") {
        finish(null, message);
      } else if (message.type === "error") {
        finish(new Error(message.message || "Subject detection failed."));
      }
    });
    worker.once("error", (error) => finish(error));
    worker.once("exit", (code) => {
      if (!settled)
        finish(
          new Error(
            `Subject detection worker stopped unexpectedly (exit ${code}).`,
          ),
        );
    });
  });
});

ipcMain.handle("truescene:ai-erase-select-model", async (event) => {
  const win = aiEraseWindowFrom(event);
  const { canceled, filePaths } = await dialog.showOpenDialog(win, {
    title: "Choose an ONNX Inpainting Model",
    properties: ["openFile"],
    filters: [{ name: "ONNX model", extensions: ["onnx"] }],
  });
  if (canceled || !filePaths[0]) return null;
  const info = await fsp.stat(filePaths[0]);
  if (!info.isFile() || path.extname(filePaths[0]).toLowerCase() !== ".onnx")
    throw new Error("Choose a valid .onnx model file.");
  settings.aiInpaintModel = filePaths[0];
  saveSettings(settings);
  return { path: filePaths[0], name: path.basename(filePaths[0]) };
});

ipcMain.handle("truescene:ai-erase-process", (event, payload) => {
  const win = aiEraseWindowFrom(event);
  if (aiEraseWorker) throw new Error("An inpainting job is already running.");
  const { width, height, pixels } = readAIImage(payload, true);
  const modelPath = settings.aiInpaintModel;
  if (!modelPath || !fs.existsSync(modelPath))
    throw new Error("No local ONNX inpainting model is selected. Choose a compatible model first.");
  const image = Uint8Array.from(payload.image);
  const mask = Uint8Array.from(payload.mask);
  const worker = new WorkerThread(path.join(__dirname, "ai-erase-worker.js"), {
    workerData: {
      modelPath,
      width,
      height,
      image: image.buffer,
      mask: mask.buffer,
      normalization: payload.normalization === "minus-one-to-one" ? "minus-one-to-one" : "zero-one",
      outputRange: ["zero-one", "minus-one-to-one", "zero-255"].includes(payload.outputRange)
        ? payload.outputRange
        : "zero-one",
      threshold: Number(payload.threshold),
    },
    transferList: [image.buffer, mask.buffer],
  });
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      if (aiEraseWorker === worker) {
        aiEraseWorker = null;
        aiEraseJobOwner = null;
        aiEraseJobReject = null;
        aiEraseJobCancelled = false;
      }
      if (error) reject(error);
      else resolve(value);
    };
    aiEraseWorker = worker;
    aiEraseJobOwner = win.webContents;
    aiEraseJobCancelled = false;
    aiEraseJobReject = (error) => finish(error);
    worker.on("message", (message) => {
      if (message.type === "progress") {
        if (!win.isDestroyed())
          win.webContents.send("truescene:ai-erase-progress", message);
      } else if (message.type === "result") {
        finish(null, message);
      } else if (message.type === "error") {
        finish(new Error(message.message || "ONNX inpainting failed."));
      }
    });
    worker.once("error", (error) => finish(error));
    worker.once("exit", (code) => {
      if (!settled)
        finish(
          new Error(
            aiEraseJobCancelled
              ? "Inpainting was canceled."
              : `Inpainting worker stopped unexpectedly (exit ${code}).`,
          ),
        );
    });
  });
});

ipcMain.on("truescene:ai-erase-cancel", (event) => {
  if (event.sender === aiEraseJobOwner) cancelAIEraseJob();
});

ipcMain.handle("truescene:ai-erase-save", async (event, payload) => {
  const win = aiEraseWindowFrom(event);
  const { sourceName, stem, extension, buffer } = prepareAIExport(payload);
  const encoded = await buffer;
  await fsp.mkdir(AI_ERASE_EDITED_DIR, { recursive: true });
  let filePath;
  if (payload.saveAs) {
    const initialPath = await uniqueAIExportPath(
      AI_ERASE_EDITED_DIR,
      `${stem}-AI-Erased`,
      extension,
    );
    const { canceled, filePath: chosenPath } = await dialog.showSaveDialog(win, {
      title: "Save AI Erase Result",
      defaultPath: initialPath,
      filters: [{
        name: "Reconstructed image",
        extensions: Object.keys(aiEraseFormats).map((value) => value.slice(1)),
      }],
    });
    if (canceled || !chosenPath) return null;
    filePath = chosenPath;
    if (!path.extname(filePath)) filePath += extension;
    const selectedFormat = aiEraseFormats[path.extname(filePath).toLowerCase()];
    if (!selectedFormat)
      throw new Error("Choose a supported JPEG, PNG, WebP, TIFF, or AVIF destination.");
    if (selectedFormat !== (aiEraseFormats[path.extname(sourceName).toLowerCase()] || "png"))
      throw new Error("Save As must use the source image format to preserve its supported format.");
    try {
      await fsp.access(filePath);
      const { response } = await dialog.showMessageBox(win, {
        type: "warning",
        title: "Overwrite image?",
        message: `“${path.basename(filePath)}” already exists.`,
        detail: "Do you want to replace this file?",
        buttons: ["Cancel", "Overwrite"],
        defaultId: 0,
        cancelId: 0,
      });
      if (response !== 1) return null;
      await fsp.writeFile(filePath, encoded);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      await fsp.writeFile(filePath, encoded, { flag: "wx" });
    }
  } else {
    filePath = await uniqueAIExportPath(
      AI_ERASE_EDITED_DIR,
      `${stem}-AI-Erased`,
      extension,
    );
    await fsp.writeFile(filePath, encoded, { flag: "wx" });
  }
  return filePath;
});

ipcMain.handle("truescene:ai-erase-apply", (event, payload) => {
  const win = aiEraseWindowFrom(event);
  const { width, height } = readAIImage(payload);
  if (!mainWindow || mainWindow.isDestroyed())
    throw new Error("The TrueScene editor window is not available.");
  const requestId = `ai-erase-${Date.now()}-${++aiEraseApplySequence}`;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pendingAIEraseApplies.delete(requestId);
      reject(new Error("The editor did not respond to Apply."));
    }, 120_000);
    pendingAIEraseApplies.set(requestId, {
      resolve,
      reject,
      timer,
      owner: win.webContents,
    });
    mainWindow.webContents.send("truescene:ai-erase-apply", {
      requestId,
      payload: {
        width,
        height,
        data: Uint8Array.from(payload.data),
        sourceName: path.basename(String(payload.sourceName || "image")),
      },
    });
  });
});

ipcMain.on("truescene:ai-erase-apply-result", (event, result) => {
  if (event.sender !== mainWindow?.webContents) return;
  const pending = pendingAIEraseApplies.get(result?.requestId);
  if (!pending) return;
  pendingAIEraseApplies.delete(result.requestId);
  clearTimeout(pending.timer);
  if (result.ok) pending.resolve(true);
  else pending.reject(new Error(result.error || "Could not apply AI Erase result."));
});

function loadWindowBounds() {
  // Load window bounds from settings if available
  if (settings.windowBounds) {
    mainWindow.setBounds(settings.windowBounds);
  }

  if (settings.windowMaximized) {
    mainWindow.maximize();
  } else {
    mainWindow.show();
  }

  function saveWindowBounds() {
    if (!mainWindow.isMaximized()) {
      settings.windowBounds = mainWindow.getBounds();
      saveSettings(settings);
    }
  }

  mainWindow.on("moved", saveWindowBounds);
  mainWindow.on("resized", saveWindowBounds);

  mainWindow.on("maximize", () => {
    settings.windowMaximized = true;
    saveSettings(settings);
  });

  mainWindow.on("unmaximize", () => {
    settings.windowMaximized = false;
    settings.windowBounds = mainWindow.getBounds();
    saveSettings(settings);
  });
}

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

// ---- Library folder watcher (VS Code-style refresh) ----
let libraryWatcher = null;
let libraryWatchTimer = null;
let libraryWatchPath = "";

function handleFile(filePath) {
  if (typeof filePath !== "string" || !detectFileSupport(filePath)) return;

  if (filePath.includes(".cube")) {
    mainWindow.webContents.send("cube", filePath);
  } else if (filePath.toLowerCase().endsWith(".tsc")) {
    mainWindow.webContents.send("preset-file", filePath);
  } else {
    mainWindow.webContents.send("import-image", filePath);
  }
}

function detectFileSupport(arg) {
  if (typeof arg !== "string") return false;
  const ext = path.extname(arg).slice(1).toLowerCase();
  return (
    SUPPORTED_IMAGEFILES.includes(ext) ||
    SUPPORTED_RAWIMAGEFILES.includes(ext) ||
    ext === "cube" ||
    ext === "tsc"
  );
}

function fileExecute(listArg) {
  const file = listArg.find(
    (arg) => typeof arg === "string" && detectFileSupport(arg),
  );
  if (file) {
    handleFile(file);
  }
}

async function createWindows() {
  await delay(1000);
  splashWindow.webContents.send("onload", "Loading widgets...");
  await createConsole();
  splashWindow.webContents.send("onload", "Loading workspace...");
  mainWindow.loadFile("truescene.html");
  loadWindowBounds();
}

let colorWindow;

ipcMain.on("renderer-log", (event, payload) => {
  if (consoleWindow && !consoleWindow.isDestroyed()) {
    consoleWindow.webContents.send("renderer-log", payload);
  }

  if (payload.event == "clear") {
    console.clear();
  }
});

function createColorWindow() {
  return new Promise((resolve) => {
    colorWindow = new BrowserWindow({
      title: "Dialogs - Color Picker",
      width: 640,
      minWidth: 640,
      maxWidth: 640,
      height: 480,
      minHeight: 480,
      maxHeight: 480,
      parent: mainWindow, // Make it a child of mainWindow
      modal: true, // This blocks interaction with mainWindow
      show: false,
      alwaysOnTop: false,
      resizable: true, // ✅ can resize
      maximizable: false, // 🚫 no maximize button
      minimizable: false,
      skipTaskbar: false,
      closable: true,
      icon: path.join(__dirname, "icon.png"),
      skipTaskbar: true,
      autoHideMenuBar: true, // 🪄 This hides the menu bar!

      webPreferences: {
        preload: path.join(__dirname, "preload.js"),
        nodeIntegration: true,
        contextIsolation: false,
        devTools: !app.isPackaged,
      },
    });
    ["maximize"].forEach((evt) => {
      colorWindow.on(evt, (e) => {
        e.preventDefault();
      });
    });

    colorWindow.webContents.on("render-process-gone", (event, details) => {
      console.error("⚠️ Renderer process gone!", details);
      colorWindow.destroy(); // Destroy the main window to prevent further issues
      colorWindow = null;
    });

    colorWindow.on("close", (e) => {
      e.preventDefault();
      colorWindow.destroy(); // Destroy the main window to prevent further issues
      colorWindow = null;
    });

    colorWindow.loadFile("colorpicker.html");
    colorWindow.webContents.once("did-finish-load", () => {
      colorWindow.show();
      resolve();
    });
  });
}

ipcMain.on("color-selected", (event, color) => {
  colorWindow.destroy();
  colorWindow = null;
  mainWindow.webContents.send("apply-color", color);
});

ipcMain.on("colorpicker-close", (event) => {
  colorWindow.destroy();
  colorWindow = null;
});

ipcMain.on("open-color-dialog", async (event, currentColor) => {
  await createColorWindow();
  colorWindow.webContents.send("current-color", currentColor);
});

const gotTheLock = app.requestSingleInstanceLock();

if (!gotTheLock) {
  app.quit(); // Another instance is already running
} else {
  let firstFile;

  app.on("ready", () => {
    // First instance
    const listArg = process.argv.slice(1); // argv for first instance
    console.log(listArg);
    firstFile = listArg;
  });

  app.on("second-instance", (event, argv, workingDirectory) => {
    const listArg = Array.isArray(argv) ? argv.slice(1) : [argv];
    fileExecute(listArg);

    if (!mainWindow) return;

    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus(); // sets focus
  });

  app.whenReady().then(async () => {
    createWindow();

    mainWindow.webContents.setWindowOpenHandler(({ url }) => {
      // 🟢 FILE LINK
      if (url.startsWith("file://")) {
        const filePath = fileURLToPath(url);
        handleFile(filePath); // sync trigger is OK
        return { action: "deny" };
      }

      // 🟡 HTTP / HTTPS LINK
      if (url.startsWith("http://") || url.startsWith("https://")) {
        // Run async logic AFTER denying the popup
        setImmediate(async () => {
          shell.openExternal(url);
        });
        return { action: "deny" };
      }

      return { action: "deny" };
    });

    mainWindow.webContents.once("did-finish-load", async () => {
      splashWindowClose = true;

      // restore the user's custom library on launch
      if (settings.libraryPath && fs.existsSync(settings.libraryPath)) {
        mainWindow.webContents.send("library-setup", settings.libraryPath);
      } else {
        mainWindow.webContents.send("library-setup");
      }

      setTimeout(() => {
        splashWindow.destroy();

        if (settings.monitorOpen) openMonitor();

        const file = firstFile.find(
          (arg) => typeof arg === "string" && detectFileSupport(arg),
        );

        if (file) {
          handleFile(file);
        } else {
          mainWindow.webContents.send("openprevious");
        }

        if (settings.firsttime) {
          createWelcome();
        }
      }, 3500);

      const gpuInfo = await app.getGPUInfo("basic");
      const hasGPU =
        gpuInfo && gpuInfo.auxAttributes && gpuInfo.auxAttributes.glRenderer;

      // Send status to renderer
      mainWindow.webContents.send("gpu-acceleration-support", !!hasGPU);
    });

    await createSplash();
  });
}

app.on("window-all-closed", () => {
  stopLibraryWatcher();
  if (process.platform !== "darwin") app.quit();
});
app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});

// Library right-click menu
ipcMain.handle("truescene:file-menu", async (e, { file }) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const info = await fsp.stat(file);
  if (!info.isFile()) return null;
  return new Promise((resolve, reject) => {
    let chosen = false;
    const item = (label, action) => ({
      label,
      click: () => {
        chosen = true;
        Promise.resolve().then(action).then(resolve, reject);
      },
    });
    Menu.buildFromTemplate([
      item("Open in external app", async () => {
        const problem = await shell.openPath(file);
        if (problem) throw new Error(problem);
      }),
      item("Reveal in file explorer", () => shell.showItemInFolder(file)),
      { type: "separator" },
      item("Move to Recycle Bin", async () => {
        await shell.trashItem(path.normalize(file));
        return "removed";
      }),
      item("Delete permanently…", async () => {
        const { response } = await dialog.showMessageBox(win, {
          type: "warning",
          message: `Delete "${path.basename(file)}" permanently?`,
          detail: "This cannot be undone.",
          buttons: ["Cancel", "Delete"],
          defaultId: 0,
          cancelId: 0,
        });
        if (response !== 1) return null;
        await fsp.unlink(file);
        return "removed";
      }),
    ]).popup({
      window: win,
      callback: () => setTimeout(() => chosen || resolve(null), 100),
    });
  });
});