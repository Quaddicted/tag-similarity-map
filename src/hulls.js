// Convex hulls (Andrew's monotone chain) drawn on a canvas overlay above sigma,
// one hull per group of packages sharing an identical set of non-ignored tags.

const cross = (o, a, b) =>
  (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

export function convexHull(points) {
  if (points.length < 3) return points;
  const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  const lower = [];
  for (const p of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }
  const upper = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

// Group node ids by identical sorted content-tag sets; returns [key, ids]
// entries, keeping only groups with at least two members.
export function groupByTagCombination(nodeIds, contentTagsOf) {
  const groups = new Map();
  for (const id of nodeIds) {
    const key = [...contentTagsOf(id)].sort().join("\n");
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(id);
  }
  return [...groups.entries()].filter(([, ids]) => ids.length >= 3);
}

// Hash a group key to a stable hue around the color wheel.
const groupColor = (key) => {
  let hash = 0;
  for (const ch of key) hash = (hash * 31 + ch.charCodeAt(0)) | 0;
  return Math.abs(hash) % 360;
};

export class HullOverlay {
  constructor(container, getRenderer, groupEntries) {
    this.getRenderer = getRenderer;
    this.groups = groupEntries.map(([, ids]) => ids);
    this.groupKeys = groupEntries.map(([key]) => key);
    this.canvas = document.createElement("canvas");
    this.canvas.className = "hull-overlay";
    container.appendChild(this.canvas);
    this.ctx = this.canvas.getContext("2d");
  }

  redraw() {
    const renderer = this.getRenderer();
    if (!renderer) return;
    const { width, height } = renderer.getDimensions();
    const { canvas, ctx } = this;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    } else {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }

    this.groups.forEach((ids, groupIndex) => {
      const points = [];
      for (const id of ids) {
        const pos = renderer.getNodeDisplayData(id);
        if (pos) {
          const vp = renderer.framedGraphToViewport({ x: pos.x, y: pos.y });
          points.push({ x: vp.x, y: vp.y });
        }
      }
      if (points.length < 2) return;
      const hull = convexHull(points);
      const hue = groupColor(this.groupKeys[groupIndex]);
      ctx.beginPath();
      ctx.moveTo(hull[0].x, hull[0].y);
      for (let i = 1; i < hull.length; i++) ctx.lineTo(hull[i].x, hull[i].y);
      ctx.closePath();
      ctx.fillStyle = `hsla(${hue}, 70%, 50%, 0.13)`;
      ctx.strokeStyle = `hsla(${hue}, 70%, 50%, 0.45)`;
      ctx.lineWidth = 1.5;
      ctx.fill();
      ctx.stroke();

      const lines = this.groupKeys[groupIndex].split("\n");
      let cx = 0;
      let cy = 0;
      for (const p of hull) {
        cx += p.x;
        cy += p.y;
      }
      cx /= hull.length;
      cy /= hull.length;
      ctx.font = "11px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const lineHeight = 14;
      const firstY = cy - ((lines.length - 1) * lineHeight) / 2;
      lines.forEach((line, i) => {
        ctx.lineWidth = 3;
        ctx.strokeStyle = "rgba(255, 255, 255, 0.7)";
        ctx.strokeText(line, cx, firstY + i * lineHeight);
        ctx.fillStyle = `hsla(${hue}, 70%, 30%, 0.9)`;
        ctx.fillText(line, cx, firstY + i * lineHeight);
      });
    });
  }

  kill() {
    this.canvas.remove();
  }
}
