const { app, BrowserWindow, Menu, shell, nativeTheme } = require("electron");

const { ipcMain, dialog } = require("electron");
const path = require("path");
const { noDeprecation } = require("process");
const { spawn } = require("child_process");
const sharp = require("sharp");
const fs = require("fs");
const fsp = require("fs").promises;

app.setAppUserModelId("app.vjdyofficial.media.truescene");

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
        "font-picker.ps1"
    );

    fontPickerProcess = spawn("powershell.exe", [
        "-NoProfile",
        "-STA",
        "-ExecutionPolicy", "Bypass",
        "-File", script,
        "-OwnerHandle", hwnd
    ], {
        windowsHide: true,
        stdio: ["pipe", "pipe", "pipe"]
    });

    let buffer = "";

    fontPickerProcess.stdout.on("data", data => {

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

    fontPickerProcess.stderr.on("data", data => {
        console.error("[FONT PICKER PS]", data.toString());
    });

    fontPickerProcess.on("error", error => {
        console.error("[FONT PICKER] Process error:", error);

        if (fontPickerPending) {
            fontPickerPending.reject(error);
            fontPickerPending = null;
        }

        fontPickerProcess = null;
    });

    fontPickerProcess.on("close", code => {
        console.log("[FONT PICKER] PowerShell exited:", code);

        if (fontPickerPending) {
            fontPickerPending.reject(
                new Error("Font picker process exited.")
            );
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

        fontPickerProcess.stdin.write(request, error => {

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

        const hwnd = handleBuffer.length >= 8
            ? handleBuffer.readBigUInt64LE(0).toString()
            : handleBuffer.readUInt32LE(0).toString();

        startFontPicker(hwnd);

        return await sendFontPickerRequest({
            minSize,
            maxSize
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
  async (e, { name, ext, data, space, quality, metadata, metadataFields = {}, dir, revealInFolder = false }) => {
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
          ...(metadataFields.description ? { ImageDescription: metadataFields.description } : {}),
          ...(metadataFields.copyright ? { Copyright: metadataFields.copyright } : {}),
          DateTime: exifDate,
          Software: `TrueScene Studio ${appVersion} - WebGL 2.0`,
        },
        IFD2: {
          DateTimeOriginal: exifDate,
          DateTimeDigitized: exifDate,
          ...(metadataFields.comment ? { UserComment: metadataFields.comment } : {}),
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
      const expectedProfile = path.isAbsolute(profile) ? await fsp.readFile(profile) : null;
      if (!outputMetadata.icc?.length || (expectedProfile && !outputMetadata.icc.equals(expectedProfile)))
        throw new Error(`The ${space} ICC profile was not embedded in the exported image.`);
      await fsp.writeFile(filePath, output);
      if (revealInFolder) shell.showItemInFolder(filePath);

      return filePath;
    } catch (error) {
      console.error("Export failed:", error);
      throw error;
    }
  },
);

ipcMain.handle("truescene:choose-export-dir", async (e) => {
  const win = BrowserWindow.fromWebContents(e.sender);

  const result = await dialog.showOpenDialog(win, {
    title: "Choose Export Folder",
    properties: ["openDirectory", "createDirectory"],
  });

  return result.canceled ? null : result.filePaths[0];
});

let mainWindow;
let aboutWindow = [];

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

async function CloseWindowConfirm() {
  const result = await dialog.showMessageBox(mainWindow || null, {
    type: "question",
    buttons: ["Cancel", "Exit only", "Close File and Exit", "Restart"],
    defaultId: 1,
    cancelId: 0,
    title: "TrueScene Studio",
    message: "What are you going to do?",
    detail:
      "Your adjustments will be saved to go back for later and sooner.",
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
}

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
  const safeName = path.basename(String(name || "color-palette.json"))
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

  const menu = Menu.buildFromTemplate([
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
    { label: "Presets", click: run("presets") },
    {
      label: "Settings",
      click: run("settings"),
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
          label: "Lookup Table Format",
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
  ]);

  Menu.setApplicationMenu(menu);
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
  splashWindow.webContents.send("onload", "Loading workspace...");
  mainWindow.loadFile("truescene.html");
  loadWindowBounds();
}

let colorWindow;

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
