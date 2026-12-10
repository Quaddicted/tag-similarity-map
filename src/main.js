import "./style.css";
import { groupByTagCombination, HullOverlay } from "./hulls.js";

const API_URL = "https://www.quaddicted.com/api/v1/";
const BASE_QUERY = '+tags:"game=quake" +tags:"game_mode=singleplayer"';
const PAGE_SIZE = 500;
const FIELDS = "sha256,tags,description";
const CANONICAL_BASE = "https://www.quaddicted.com/db/v2/maps/";
const IGNORED_TAG_KEYS = [
  "release_date", "startmap", "filename", "title", "link*", "zipbasedir",
  "commandline", "game", "game_mode", "source", "version", "provides",
  "exceeds_quake_limits", "author", "music",
];
const MAX_LAYOUT_ITERATIONS = 2000;

const statusEl = document.getElementById("status");
const searchInput = document.getElementById("search-input");
const thresholdInput = document.getElementById("threshold-input");
const topkInput = document.getElementById("topk-input");
const mintagInput = document.getElementById("mintag-input");
const nodesizeInput = document.getElementById("nodesize-input");
const reloadButton = document.getElementById("reload-button");
const graphContainer = document.getElementById("graph-container");
const tooltipEl = document.getElementById("tooltip");

const PALETTE = [
  "#e6194b", "#3cb44b", "#f58231", "#4363d8", "#911eb4",
  "#46f0f0", "#f032e6", "#bcf60c", "#fabebe", "#008080",
  "#9a6324", "#ffe119",
];

const escapeHtml = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[c]);

function tagValue(tags, key) {
  return tags.filter((t) => t.startsWith(`${key}=`)).map((t) => t.slice(key.length + 1));
}

function tagColor(tags) {
  const theme = tagValue(tags, "theme")[0] ?? "none";
  let hash = 0;
  for (const ch of theme) hash = (hash * 31 + ch.charCodeAt(0)) | 0;
  return PALETTE[Math.abs(hash) % PALETTE.length];
}

let apiFilter = "";

function buildQuery() {
  return apiFilter ? `${BASE_QUERY} ${apiFilter}` : BASE_QUERY;
}

async function fetchPage(start) {
  const url = `${API_URL}?q=${encodeURIComponent(buildQuery())}&fl=${FIELDS}&rows=${PAGE_SIZE}&start=${start}`;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`API returned ${response.status}`);
  return response.json();
}

async function fetchAllPackages() {
  const packages = [];
  let start = 0;
  for (;;) {
    statusEl.textContent = `fetching packages… ${packages.length}`;
    const page = await fetchPage(start);
    if (!Array.isArray(page) || page.length === 0) break;
    packages.push(...page);
    if (page.length < PAGE_SIZE) break;
    start += PAGE_SIZE;
  }
  return packages;
}

function runWorker(packages, threshold, topK, minTags, ignoreKeys, initialPositions, onMessage) {
  let terminate;
  const promise = new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module" });
    terminate = () => {
      worker.terminate();
      resolve(null);
    };
    worker.onmessage = (event) => {
      if (event.data.error) {
        reject(new Error(event.data.error));
        worker.terminate();
        return;
      }
      onMessage(event.data);
    };
    worker.onerror = (event) => {
      reject(new Error(event.message));
      worker.terminate();
    };
    worker.postMessage({
      packages: packages.map((p) => ({ id: p.sha256, tags: p.tags })),
      threshold,
      topK,
      minTags,
      ignoreKeys,
      initialPositions,
    });
  });
  return { promise, terminate };
}

const IMAGE_PROXY =
  "https://images.quaddicted.com/512x,jpeg/https://www.quaddicted.com/files/quaddicted-images/by-sha256";

function packageImage(attrs) {
  const filename = tagValue(attrs.tags, "filename")[0];
  if (!filename) return null;
  const stem = filename.replace(/\.zip$/i, "");
  return `${IMAGE_PROXY}/${attrs.sha256.slice(0, 2)}/${attrs.sha256}/${stem}.jpg`;
}

function buildTooltip(attrs) {
  const imageSrc = packageImage(attrs);
  const image = imageSrc
    ? `<img class="pkg-image" loading="lazy" src="${imageSrc}" onerror="this.remove()" alt="">`
    : "";
  const rows = [
    ["Title", tagValue(attrs.tags, "title")[0]],
    ["Filename", tagValue(attrs.tags, "filename")[0]],
    ["Author(s)", tagValue(attrs.tags, "author").join(", ")],
    ["Release date", tagValue(attrs.tags, "release_date")[0]],
    ["Tags", attrs.contentTags.join(", ")],
  ];
  let html = rows
    .filter(([, v]) => v)
    .map(([k, v]) => `<tr><th>${k}</th><td>${escapeHtml(v)}</td></tr>`)
    .join("");
  if (attrs.description) {
    html += `<tr><th>Description</th><td>${escapeHtml(attrs.description)}</td></tr>`;
  }
  return `${image}<table>${html}</table>`;
}

let renderer = null;
let graph = null;
let nodeIds = [];
let currentSearch = "";
let cachedPackages = null;
let activeRun = null;
let lastPositions = null;
let pinnedNodes = new Set();
let dragStartPositions = new Map();
let dragPrimary = null;
const NEIGHBOR_DRAG_FACTOR = 0.3;
let nodeDegrees = {};
let nodeSizeScale = 1;

function applySearch() {
  if (!renderer) return;
  renderer.refresh();
}

// Sigma v4 applies reducers from constructor options; this one reads the
// live search state on every reduce pass.
const searchNodeReducer = (node, data, attrs) => {
  const q = currentSearch.trim().toLowerCase();
  if (!q) return data;
  if (!attrs.searchText.includes(q)) {
    return { ...data, color: "#e8e8e8", label: "", zIndex: 0 };
  }
  return { ...data, zIndex: 1 };
};

async function waitForContainerHeight() {
  for (let i = 0; i < 60 && graphContainer.offsetHeight === 0; i++) {
    await new Promise((resolve) => requestAnimationFrame(resolve));
  }
}

const isIgnoredTag = (() => {
  const exact = new Set(IGNORED_TAG_KEYS.filter((k) => !k.endsWith("*")));
  const prefixes = IGNORED_TAG_KEYS
    .filter((k) => k.endsWith("*"))
    .map((k) => k.slice(0, -1));
  return (tag) => {
    const key = tag.split("=")[0];
    return exact.has(key) || prefixes.some((p) => key.startsWith(p));
  };
})();

let hullsEnabled = false;
let hullOverlay = null;

function refreshHulls() {
  if (hullOverlay) {
    hullOverlay.kill();
    hullOverlay = null;
  }
  if (!hullsEnabled || !renderer || !graph) return;
  const entries = groupByTagCombination(nodeIds, (id) =>
    graph.getNodeAttribute(id, "contentTags"),
  );
  if (entries.length === 0) return;
  hullOverlay = new HullOverlay(graphContainer, () => renderer, entries);
  const redraw = () => hullOverlay?.redraw();
  renderer.on("afterRender", redraw);
  renderer.on("resize", redraw);
  redraw();
}

const nodeSize = (id) =>
  (4 + (nodeDegrees[id] ?? 0) * 0.15) * nodeSizeScale;

async function initGraph({ ids, edges, degrees }) {
  const [{ default: Sigma }, { Graph }] = await Promise.all([
    import("sigma"),
    import("graphology"),
  ]);

  graph = new Graph({ multi: false, type: "directed" });
  nodeIds = ids;
  nodeDegrees = degrees;
  const byId = new Map(cachedPackages.map((p) => [p.sha256, p]));
  for (const id of ids) {
    const pkg = byId.get(id);
    graph.addNode(id, {
      label: tagValue(pkg.tags, "filename")[0] ?? id.slice(0, 8),
      x: 0,
      y: 0,
      size: nodeSize(id),
      color: tagColor(pkg.tags),
      tags: pkg.tags,
      contentTags: pkg.tags.filter((tag) => !isIgnoredTag(tag)),
      sha256: id,
      description: pkg.description ?? "",
      page: CANONICAL_BASE + id,
      searchText: `${tagValue(pkg.tags, "filename")[0] ?? ""} ${tagValue(pkg.tags, "title")[0] ?? ""}`.toLowerCase(),
    });
  }
  for (const edge of edges) {
    graph.addEdge(edge.source, edge.target, { weight: edge.weight });
  }

  if (renderer) renderer.kill();
  renderer = new Sigma(graph, graphContainer, {
    settings: {
      enableNodeDrag: true,
      // Dragging a node also moves its immediate neighbors, but damped:
      getDraggedNodes: (node) => [node, ...graph.neighbors(node)],
      dragPositionToAttributes: (position, node) => {
        const start = dragStartPositions.get(node);
        if (!start) return { x: position.x, y: position.y };
        const factor = node === dragPrimary ? 1 : NEIGHBOR_DRAG_FACTOR;
        return {
          x: start.x + (position.x - start.x) * factor,
          y: start.y + (position.y - start.y) * factor,
        };
      },
    },
    nodeReducer: searchNodeReducer,
  });

  renderer.on("enterNode", ({ node }) => {
    const display = renderer.getNodeDisplayData(node);
    if (!display) return;
    const pos = renderer.framedGraphToViewport({ x: display.x, y: display.y });
    const graphRect = graphContainer.getBoundingClientRect();
    tooltipEl.innerHTML = buildTooltip(graph.getNodeAttributes(node));
    tooltipEl.hidden = false;
    const tooltipRect = tooltipEl.getBoundingClientRect();
    const left = Math.min(
      graphRect.left + pos.x - tooltipRect.width / 2,
      window.innerWidth - tooltipRect.width - 8,
    );
    tooltipEl.style.left = `${Math.max(8, left)}px`;
    tooltipEl.style.top = `${graphRect.top + pos.y - tooltipRect.height - 12}px`;
    graphContainer.style.cursor = "pointer";
  });
  renderer.on("leaveNode", () => {
    tooltipEl.hidden = true;
    graphContainer.style.cursor = "";
  });
  renderer.on("clickNode", ({ node }) => {
    window.open(graph.getNodeAttribute(node, "page"), "_blank", "noopener");
  });
  renderer.on("nodeDragStart", ({ node, allDraggedNodes }) => {
    dragPrimary = node;
    dragStartPositions = new Map(
      allDraggedNodes.map((n) => [
        n,
        { x: graph.getNodeAttribute(n, "x"), y: graph.getNodeAttribute(n, "y") },
      ]),
    );
    for (const n of allDraggedNodes) pinnedNodes.add(n);
    tooltipEl.hidden = true;
    // Freeze the coordinate frame so the dragged node visibly moves even if
    // the layout is still running (autoRescale would re-fit around it).
    renderer.setSetting("autoRescale", "once");
  });
  renderer.on("nodeDragEnd", ({ allDraggedNodes }) => {
    // Dragged nodes rejoin the layout from their new positions:
    for (const n of allDraggedNodes) pinnedNodes.delete(n);
    dragStartPositions = new Map();
    dragPrimary = null;
  });
  pinnedNodes = new Set();

  applySearch();
  refreshHulls();
}

function updatePositions(positions) {
  if (!renderer || !graph) return;
  for (let i = 0; i < nodeIds.length; i++) {
    if (pinnedNodes.has(nodeIds[i])) continue;
    graph.setNodeAttribute(nodeIds[i], "x", positions[i * 2]);
    graph.setNodeAttribute(nodeIds[i], "y", positions[i * 2 + 1]);
  }
  renderer.refresh();
}

async function computeAndRender(resume = false) {
  if (!cachedPackages) return;
  if (activeRun) activeRun.terminate();
  const stopButton = document.getElementById("stop-button");
  const resumeButton = document.getElementById("resume-button");
  stopButton.hidden = false;
  resumeButton.hidden = true;
  reloadButton.disabled = true;
  try {
    const threshold = Math.min(Math.max(Number(thresholdInput.value) || 0, 0), 1);
    const topK = Math.min(Math.max(Number(topkInput.value) || 1, 1), 20);
    const minTags = Math.min(Math.max(Number(mintagInput.value) || 1, 1), 100);
    statusEl.textContent = "computing similarity…";
    await waitForContainerHeight();
    let edgeCount = 0;
    let iteration = 0;
    const run = runWorker(
      cachedPackages,
      threshold,
      topK,
      minTags,
      IGNORED_TAG_KEYS,
      resume ? lastPositions : null,
      async (message) => {
        if (message.type === "graph") {
          edgeCount = message.edges.length;
          await initGraph(message);
        } else if (message.type === "positions") {
          iteration = message.iteration;
          lastPositions = message.positions;
          statusEl.textContent = `layout: ${iteration} iterations…`;
          updatePositions(message.positions);
        }
      },
    );
    activeRun = run;
    statusEl.textContent = resume ? "resuming layout…" : "computing similarity…";
    await run.promise;
    if (activeRun !== run) return;
    activeRun = null;
    stopButton.hidden = true;
    resumeButton.hidden = !lastPositions;
    // Freeze the viewport frame so dragged nodes visibly move
    // instead of being visually cancelled by auto-rescaling.
    if (renderer) renderer.setSetting("autoRescale", "once");
    statusEl.textContent =
      `${nodeIds.length} packages, ${edgeCount} edges (stopped after ${iteration} iterations)`;
  } catch (err) {
    statusEl.textContent = `error: ${err.message}`;
    stopButton.hidden = true;
    activeRun = null;
  } finally {
    reloadButton.disabled = false;
  }
}

async function load() {
  searchInput.value = "";
  currentSearch = "";
  lastPositions = null;
  reloadButton.disabled = true;
  statusEl.textContent = "loading…";
  try {
    const packages = await fetchAllPackages();
    if (packages.length === 0) {
      statusEl.textContent = "no packages found";
      return;
    }
    cachedPackages = packages;
    await computeAndRender();
  } catch (err) {
    statusEl.textContent = `error: ${err.message}`;
    reloadButton.disabled = false;
  }
}

searchInput.addEventListener("input", () => {
  currentSearch = searchInput.value;
  applySearch();
});

const recomputeDebounced = (() => {
  let timer = null;
  return () => {
    clearTimeout(timer);
    timer = setTimeout(computeAndRender, 300);
  };
})();

thresholdInput.addEventListener("input", recomputeDebounced);
topkInput.addEventListener("input", recomputeDebounced);
mintagInput.addEventListener("input", recomputeDebounced);

nodesizeInput.addEventListener("input", () => {
  nodeSizeScale = Number(nodesizeInput.value) || 1;
  if (!renderer || !graph) return;
  for (const id of nodeIds) graph.setNodeAttribute(id, "size", nodeSize(id));
  renderer.refresh();
});

document.getElementById("stop-button").addEventListener("click", () => {
  if (activeRun) activeRun.terminate();
});

document.getElementById("resume-button").addEventListener("click", () => {
  computeAndRender(true);
});

document.getElementById("hulls-checkbox").addEventListener("change", (event) => {
  hullsEnabled = event.target.checked;
  refreshHulls();
});

document.getElementById("relayout-button").addEventListener("click", () => {
  computeAndRender();
});

document.getElementById("reset-button").addEventListener("click", () => {
  if (renderer) renderer.getCamera().reset();
});

document.getElementById("filter-form").addEventListener("submit", (event) => {
  event.preventDefault();
  apiFilter = document.getElementById("filter-input").value.trim();
  load();
});

reloadButton.addEventListener("click", load);

document.getElementById("ignored-keys").innerHTML = IGNORED_TAG_KEYS
  .map((key) => `<li><code>${escapeHtml(key)}</code></li>`)
  .join("");

load();
