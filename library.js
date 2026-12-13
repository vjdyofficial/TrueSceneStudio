
// TrueScene Studio — Library Manager
// Electron renderer (nodeIntegration: true)

(() => {
    const fs = require("fs");
    const path = require("path");
    const os = require("os");
    const { pathToFileURL } = require("url");

    // --------------------------------------------------
    // FILESYSTEM WATCHERS
    // --------------------------------------------------

    const watchers = new Map();
    const refreshTimers = new Map();

    const WATCH_DEBOUNCE = 300;

    function stopWatcher(folderPath) {
        const key = path.resolve(folderPath);

        const watcher = watchers.get(key);

        if (watcher) {
            watcher.close();
            watchers.delete(key);
        }

        const timer = refreshTimers.get(key);

        if (timer) {
            clearTimeout(timer);
            refreshTimers.delete(key);
        }
    }

    function stopAllWatchers() {
        for (const watcher of watchers.values()) {
            watcher.close();
        }

        watchers.clear();

        for (const timer of refreshTimers.values()) {
            clearTimeout(timer);
        }

        refreshTimers.clear();
    }

    function watchLibrary(folderPath, title) {
        const key = path.resolve(folderPath);

        // Prevent duplicate watchers.
        if (watchers.has(key)) return;

        try {
            const watcher = fs.watch(
                key,
                { persistent: true },
                (eventType, filename) => {
                    const previous = refreshTimers.get(key);

                    if (previous) {
                        clearTimeout(previous);
                    }

                    const timer = setTimeout(async () => {
                        refreshTimers.delete(key);

                        try {
                            await refreshLibrary(key, title);
                        } catch (err) {
                            console.error(
                                "Library refresh failed:",
                                err
                            );
                        }
                    }, WATCH_DEBOUNCE);

                    refreshTimers.set(key, timer);
                }
            );

            watcher.on("error", (err) => {
                console.error(
                    "Library watcher error:",
                    key,
                    err
                );

                // Only close the watcher that encountered the error.
                if (watchers.get(key) === watcher) {
                    watchers.delete(key);
                    watcher.close();
                }

                // Attempt to restore the watcher.
                setTimeout(() => {
                    if (lists.has(key) && !watchers.has(key)) {
                        watchLibrary(key, title);
                    }
                }, 1500);
            });

            watchers.set(key, watcher);

        } catch (err) {
            console.error(
                "Cannot watch library:",
                key,
                err.message
            );
        }
    }

    // --------------------------------------------------
    // SUPPORTED FILE TYPES
    // --------------------------------------------------

    const SUPPORTED_RAWIMAGEFILES = [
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

    const SUPPORTED_IMAGEFILES = [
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

    // --------------------------------------------------
    // FILE TYPE
    // --------------------------------------------------

    function getType(name) {
        const ext = path.extname(name).slice(1).toLowerCase();

        if (SUPPORTED_RAWIMAGEFILES.includes(ext)) return "raw";
        if (SUPPORTED_IMAGEFILES.includes(ext)) return "image";

        return null;
    }

    // --------------------------------------------------
    // DIRECTORY SCANNER
    // --------------------------------------------------

    async function scanFolders(dir = PICTURES, maxDepth = 10) {
        const node = {
            type: "folder",
            name: path.basename(dir) || dir,
            path: dir,
            children: [],
        };

        let entries;

        try {
            entries = await fs.promises.readdir(dir, {
                withFileTypes: true,
            });
        } catch (err) {
            console.warn(
                "Cannot read folder:",
                dir,
                err.message
            );

            node.error = err.code;
            return node;
        }

        entries.sort(
            (a, b) =>
                Number(b.isDirectory()) - Number(a.isDirectory()) ||
                a.name.localeCompare(b.name, undefined, {
                    numeric: true,
                    sensitivity: "base",
                })
        );

        const folders = [];
        const files = [];

        for (const entry of entries) {
            if (entry.name.startsWith(".")) continue;

            const fullPath = path.join(dir, entry.name);

            if (entry.isDirectory()) {
                if (maxDepth > 0) {
                    folders.push(fullPath);
                }
            } else if (entry.isFile()) {
                const type = getType(entry.name);

                if (type) {
                    files.push({
                        type,
                        name: entry.name,
                        path: fullPath,
                    });
                }
            }
        }

        // Scan subdirectories concurrently.
        const children = await Promise.all(
            folders.map((folder) =>
                scanFolders(folder, maxDepth - 1)
            )
        );

        node.children.push(
            ...children.filter(
                (child) =>
                    child.children.length > 0 || child.error
            ),
            ...files
        );

        return node;
    }

    // --------------------------------------------------
    // ICONS
    // --------------------------------------------------

    const svg = (body) =>
        "data:image/svg+xml," +
        encodeURIComponent(
            `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16">${body}</svg>`
        );

    const ICONS = {
        folder: svg(
            '<path fill="#e0a84a" d="M1 3h5l2 2h7v8H1z"/>'
        ),

        image: svg(
            '<rect x="1" y="2" width="14" height="12" rx="1" fill="#4a90d9"/><path fill="#fff" d="M3 12l3-4 2 2 2-3 3 5z"/>'
        ),

        raw: svg(
            '<rect x="1" y="2" width="14" height="12" rx="1" fill="#8b6fd1"/><circle cx="8" cy="8" r="3" fill="none" stroke="#fff" stroke-width="1.5"/>'
        ),
    };

    // --------------------------------------------------
    // STATE
    // --------------------------------------------------

    let root = null;
    let onOpen = () => {};

    let custom = null;

    // Folder path -> library container.
    const lists = new Map();

    // Folder path -> in-progress scan promise.
    const scans = new Map();

    // Element -> latest filesystem node.
    const NODE_BY_ELEMENT = new WeakMap();

    // --------------------------------------------------
    // FILE HOVER PREVIEW
    // --------------------------------------------------

    let previewTimer = null;
    let previewElement = null;
    let previewToken = 0;

    const PREVIEW_DELAY = 1000;

    function formatFileSize(bytes) {
        if (bytes < 1024) {
            return `${bytes} B`;
        }

        if (bytes < 1024 * 1024) {
            return `${(bytes / 1024).toFixed(1)} KB`;
        }

        if (bytes < 1024 * 1024 * 1024) {
            return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
        }

        return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
    }

    function hideFilePreview() {
        clearTimeout(previewTimer);

        previewTimer = null;
        previewToken++;

        if (previewElement) {
            previewElement.remove();
            previewElement = null;
        }
    }

    async function showFilePreview(el, token) {
        const node = NODE_BY_ELEMENT.get(el);

        if (!node || !el.isConnected) return;
        if (token !== previewToken) return;

        let stats;

        try {
            stats = await fs.promises.stat(node.path);
        } catch (err) {
            return;
        }

        // Ignore stale asynchronous results.
        if (token !== previewToken) return;
        if (!el.isConnected) return;

        const preview = document.createElement("div");

        preview.className = "lib-hover-preview";

        preview.style.cssText = `
            position: fixed;
            z-index: 99999;
            width: 280px;
            padding: 10px;
            background: var(--md-surface, #252525);
            color: var(--md-on-surface, #ffffff);
            border: 1px solid var(--md-outline, #555);
            border-radius: 8px;
            box-shadow: 0 6px 24px rgba(0,0,0,.35);
            pointer-events: none;
            font-size: 12px;
            overflow: hidden;
            box-sizing: border-box;
        `;

        // Image preview container.
        const imageContainer = document.createElement("div");

        imageContainer.style.cssText = `
            width: 100%;
            height: 160px;
            display: flex;
            align-items: center;
            justify-content: center;
            overflow: hidden;
            background: rgba(127,127,127,.12);
            border-radius: 5px;
            margin-bottom: 9px;
        `;

        // Preview image.
        const image = document.createElement("img");

        image.style.cssText = `
            width: 100%;
            height: 100%;
            object-fit: contain;
        `;

        const placeholder = document.createElement("span");

        placeholder.textContent = "Preview unavailable";

        placeholder.style.cssText = `
            opacity: .65;
            font-size: 11px;
        `;

        if (node.type === "image") {
            image.onload = () => {
                if (token !== previewToken) {
                    image.src = "";
                    return;
                }
            };

            image.onerror = () => {
                image.remove();

                if (token === previewToken) {
                    imageContainer.appendChild(placeholder);
                }
            };

            imageContainer.appendChild(image);

            image.src = pathToFileURL(node.path).href;

        } else {
            imageContainer.appendChild(placeholder);
        }

        // Filename.
        const filename = document.createElement("div");

        filename.textContent = node.name;

        filename.style.cssText = `
            font-weight: 600;
            overflow-wrap: anywhere;
            margin-bottom: 5px;
        `;

        // File size.
        const size = document.createElement("div");

        size.textContent = formatFileSize(stats.size);

        size.style.cssText = `
            opacity: .7;
            font-size: 11px;
        `;

        preview.append(
            imageContainer,
            filename,
            size
        );

        document.body.appendChild(preview);

        // Position beside the hovered file.
        const rect = el.getBoundingClientRect();

        const width = preview.offsetWidth;
        const height = preview.offsetHeight;

        let left = rect.right + 12;
        let top = rect.top;

        // Show on the left if there is insufficient space.
        if (left + width > window.innerWidth - 10) {
            left = rect.left - width - 12;
        }

        // Keep preview inside the viewport.
        if (left < 10) {
            left = Math.max(
                10,
                window.innerWidth - width - 10
            );
        }

        if (top + height > window.innerHeight - 10) {
            top = window.innerHeight - height - 10;
        }

        top = Math.max(10, top);

        preview.style.left = `${left}px`;
        preview.style.top = `${top}px`;

        // Do not display an outdated preview.
        if (token !== previewToken) {
            preview.remove();
            return;
        }

        previewElement = preview;
    }

    function attachFilePreview(el) {
        el.addEventListener("mouseenter", () => {
            hideFilePreview();

            const token = previewToken;

            previewTimer = setTimeout(() => {
                previewTimer = null;
                showFilePreview(el, token);
            }, PREVIEW_DELAY);
        });

        el.addEventListener("mouseleave", () => {
            hideFilePreview();
        });
    }

    // --------------------------------------------------
    // DOM HELPERS
    // --------------------------------------------------

    function label(el, type, text) {
        const img = document.createElement("img");

        img.src = ICONS[type] || ICONS.image;
        img.alt = "";

        el.replaceChildren(
            img,
            document.createTextNode(text)
        );

        return el;
    }

    function getOpenFolders(container) {
        return new Set(
            [
                ...container.querySelectorAll(
                    "details[open] > summary"
                ),
            ].map((summary) => summary.title)
        );
    }

    function getSelectedPath(container) {
        return (
            container.querySelector(
                ".lib-file.selected"
            )?.dataset.path || ""
        );
    }

    // --------------------------------------------------
    // FILE ELEMENT
    // --------------------------------------------------

    function createFile(node) {
        const el = document.createElement("div");

        el.className = "lib-file";
        el.tabIndex = 0;

        updateFile(el, node);

        const open = () => {
            const currentNode = NODE_BY_ELEMENT.get(el);

            if (!currentNode) return;

            root.querySelectorAll(
                ".lib-file.selected"
            ).forEach((item) => {
                item.classList.remove("selected");
            });

            el.classList.add("selected");

            onOpen(currentNode.path, currentNode);
        };

        el.addEventListener("click", open);

        el.addEventListener("keydown", (event) => {
            if (event.key === "Enter") {
                event.preventDefault();
                open();
            }
        });

        // Attach 1-second hover preview.
        attachFilePreview(el);

        return el;
    }

    function updateFile(el, node) {
        NODE_BY_ELEMENT.set(el, node);
        el.dataset.path = node.path;
        el.dataset.type = node.type;
        label(el, node.type, node.name);
    }

    // --------------------------------------------------
    // FOLDER ELEMENT
    // --------------------------------------------------

    function createFolder(node, ctx = {}) {
        const details = document.createElement("details");

        const summary = document.createElement("summary");
        const box = document.createElement("div");

        box.className = "lib-children";

        details.dataset.path = node.path;
        details.dataset.type = "folder";

        details.append(summary, box);

        updateFolder(details, node);

        details.addEventListener("toggle", () => {
            if (!details.open) return;

            const currentNode = NODE_BY_ELEMENT.get(details);

            if (!currentNode) return;

            reconcileChildren(
                box,
                currentNode.children,
                ctx
            );
        });

        details.open = !!ctx.open?.has(node.path);

        return details;
    }

    function updateFolder(el, node) {
        NODE_BY_ELEMENT.set(el, node);

        el.dataset.path = node.path;
        el.dataset.type = "folder";

        const summary = el.querySelector(":scope > summary");

        summary.title = node.path;

        label(summary, "folder", node.name);
    }

    // --------------------------------------------------
    // DOM RECONCILIATION
    // --------------------------------------------------

    function reconcileChildren(container, nodes, ctx = {}) {
        const existing = new Map();

        // Index existing direct children.
        for (const el of [...container.children]) {
            if (el.dataset.path) {
                existing.set(el.dataset.path, el);
            }
        }

        const validPaths = new Set();

        // Match, update, create and reorder.
        for (const node of nodes) {
            validPaths.add(node.path);

            let el = existing.get(node.path);

            const isFolder = node.type === "folder";

            // Replace only if the entry type changed.
            if (el) {
                const oldIsFolder = el.dataset.type === "folder";

                if (oldIsFolder !== isFolder) {
                    el.remove();
                    el = null;
                }
            }

            if (!el) {
                el = isFolder
                    ? createFolder(node, ctx)
                    : createFile(node);

            } else if (isFolder) {
                updateFolder(el, node);

                // Only reconcile expanded folders.
                if (el.open) {
                    const box = el.querySelector(
                        ":scope > .lib-children"
                    );

                    reconcileChildren(
                        box,
                        node.children,
                        ctx
                    );
                }

            } else {
                updateFile(el, node);
            }

            // Append moves existing elements without recreating them.
            container.appendChild(el);
        }

        // Remove deleted entries.
        for (const [entryPath, el] of existing) {
            if (!validPaths.has(entryPath)) {
                el.remove();
            }
        }

        // Update empty/error state for folder containers.
        // Use a separate placeholder so it cannot block reconciliation.
        let emptyState = container.querySelector(
            ":scope > .lib-empty-state"
        );

        if (!nodes.length) {
            const node = container.closest("details")
                ? NODE_BY_ELEMENT.get(
                    container.closest("details")
                )
                : null;

            if (!emptyState) {
                emptyState = document.createElement("div");
                emptyState.className = "lib-empty-state";
            }

            emptyState.textContent = node?.error
                ? "Cannot read this folder"
                : "No photos here";

            container.appendChild(emptyState);

        } else if (emptyState) {
            emptyState.remove();
        }
    }

    // --------------------------------------------------
    // LIBRARY SLOT
    // --------------------------------------------------

    function createLibrarySlot(folderPath, title) {
        const slot = document.createElement("div");

        slot.className = "lib-library";
        slot.dataset.path = folderPath;

        const placeholder = document.createElement("div");

        placeholder.className = "lib-loading";
        placeholder.textContent = "Scanning…";

        slot.appendChild(placeholder);

        root.appendChild(slot);

        lists.set(folderPath, slot);

        return slot;
    }

    // --------------------------------------------------
    // SCAN MANAGEMENT
    // --------------------------------------------------

    function getScan(folderPath) {
        const previous = scans.get(folderPath);

        if (previous) return previous;

        const scan = scanFolders(folderPath).finally(() => {
            if (scans.get(folderPath) === scan) {
                scans.delete(folderPath);
            }
        });

        scans.set(folderPath, scan);

        return scan;
    }

    // --------------------------------------------------
    // LIBRARY REFRESH
    // --------------------------------------------------

    async function useFoldertoLibrary(folderPath, title) {
        if (!root) {
            throw new Error(
                "Call functionLibrary(container) first"
            );
        }

        const key = path.resolve(folderPath);

        let slot = lists.get(key);

        if (!slot) {
            slot = createLibrarySlot(key, title);
        }

        // Preserve the current DOM state.
        const ctx = {
            open: getOpenFolders(slot),
            selected: getSelectedPath(slot),
        };

        const scroll = root.scrollTop;

        const tree = await getScan(key);

        // Ignore results if the library was reinitialized.
        if (lists.get(key) !== slot || !slot.isConnected) {
            return tree;
        }

        // Preserve the root folder title.
        tree.name = title || tree.name;

        let details = slot.querySelector(
            ":scope > details"
        );

        if (!details) {
            details = createFolder(tree, {
                open: new Set([key]),
            });

            slot.replaceChildren(details);
            details.open = true;

            // Initial rendering.
            reconcileChildren(
                details.querySelector(
                    ":scope > .lib-children"
                ),
                tree.children,
                ctx
            );

        } else {
            updateFolder(details, tree);

            // Root is always expanded.
            details.open = true;

            reconcileChildren(
                details.querySelector(
                    ":scope > .lib-children"
                ),
                tree.children,
                ctx
            );
        }

        // Restore selected file if it still exists.
        if (ctx.selected) {
            const selected = slot.querySelector(
                `.lib-file[data-path="${CSS.escape(ctx.selected)}"]`
            );

            if (selected) {
                selected.classList.add("selected");
            }
        }

        root.scrollTop = scroll;

        return tree;
    }

    // --------------------------------------------------
    // REFRESH API
    // --------------------------------------------------

    async function refreshLibrary(folderPath, title) {
        if (folderPath) {
            return useFoldertoLibrary(
                folderPath,
                title || custom?.title || "Custom Library"
            );
        }

        // Refresh all registered library roots.
        return Promise.all(
            [...lists.keys()].map((key) =>
                useFoldertoLibrary(
                    key,
                    key === path.resolve(PICTURES)
                        ? "Pictures"
                        : custom?.title || "Custom Library"
                )
            )
        );
    }

    // --------------------------------------------------
    // LIBRARY INITIALIZATION
    // --------------------------------------------------

    async function functionLibrary(
        container,
        options = {},
        filePath = "",
        title = "Custom Library"
    ) {
        stopAllWatchers();

        hideFilePreview();

        root = container;

        root.classList.add("lib");
        root.replaceChildren();

        lists.clear();
        scans.clear();

        onOpen = options.onOpen || (() => {});

        Object.assign(ICONS, options.icons || {});

        custom = filePath
            ? {
                path: path.resolve(filePath),
                title: title,
            }
            : null;

        const folders = [
            {
                path: PICTURES,
                title: "Pictures",
            },
        ];

        // Add custom library alongside Pictures.
        if (
            custom &&
            custom.path !== path.resolve(PICTURES)
        ) {
            folders.push(custom);
        }

        // Start one watcher for each library root.
        for (const folder of folders) {
            watchLibrary(folder.path, folder.title);
        }

        // Initialize both libraries concurrently.
        return Promise.all(
            folders.map((folder) =>
                useFoldertoLibrary(
                    folder.path,
                    folder.title
                )
            )
        );
    }

    // --------------------------------------------------
    // PUBLIC API
    // --------------------------------------------------

    Object.assign(window, {
        scanFolders,
        functionLibrary,
        useFoldertoLibrary,
        refreshLibrary,
        watchLibrary,
        stopWatcher,
        stopAllWatchers,
    });

})();
