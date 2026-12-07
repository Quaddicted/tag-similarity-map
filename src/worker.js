import Graph from "graphology";
import forceAtlas2 from "graphology-layout-forceatlas2";

const jaccard = (a, b) => {
  let shared = 0;
  for (const t of a) if (b.includes(t)) shared++;
  return shared === 0 ? 0 : shared / (a.length + b.length - shared);
};

const positionsArray = (graph, packages) => {
  const positions = new Float64Array(packages.length * 2);
  packages.forEach((pkg, i) => {
    const { x, y } = graph.getNodeAttributes(pkg.id);
    positions[i * 2] = x;
    positions[i * 2 + 1] = y;
  });
  return positions;
};

self.onmessage = (event) => {
  try {
    const { packages, threshold, topK, iterations, batchSize = 10 } = event.data;
    const n = packages.length;
    const topLists = [];

    for (let i = 0; i < n; i++) {
      const top = [];
      for (let j = 0; j < n; j++) {
        if (i === j) continue;
        const score = jaccard(packages[i].tags, packages[j].tags);
        if (score < threshold) continue;
        top.push({ j, score });
      }
      top.sort((a, b) => b.score - a.score);
      topLists.push(top.slice(0, topK));
    }

    const graph = new Graph({ multi: false, type: "directed" });
    for (const pkg of packages) {
      graph.addNode(pkg.id, { x: Math.random() * 100, y: Math.random() * 100 });
    }

    const degrees = {};
    for (let i = 0; i < n; i++) {
      for (const { j, score } of topLists[i]) {
        const source = packages[i].id;
        const target = packages[j].id;
        if (graph.hasEdge(source, target) || graph.hasEdge(target, source)) continue;
        graph.addEdge(source, target, { weight: score });
        degrees[source] = (degrees[source] ?? 0) + 1;
        degrees[target] = (degrees[target] ?? 0) + 1;
      }
    }

    const edges = graph.edges().map((edge) => ({
      source: graph.source(edge),
      target: graph.target(edge),
      weight: graph.getEdgeAttribute(edge, "weight"),
    }));
    self.postMessage({ type: "graph", edges, degrees });

    const settings = {
      barnesHutOptimize: true,
      adjustSizes: true,
      gravity: 0.1,
      scalingRatio: 20,
      slowDown: 4,
      edgeWeightInfluence: 1,
    };

    const BATCH = batchSize ?? 10;
    const MAX_ITERATIONS = iterations;
    const STABILITY_EPSILON = 0.0005;
    let previous = positionsArray(graph, packages);
    let positions = previous;
    let done = 0;
    let stable = false;
    while (done < MAX_ITERATIONS && !stable) {
      forceAtlas2.assign(graph, { iterations: BATCH, settings });
      done += BATCH;
      positions = positionsArray(graph, packages);
      let movementSum = 0;
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (let i = 0; i < positions.length; i += 2) {
        movementSum += Math.hypot(
          positions[i] - previous[i],
          positions[i + 1] - previous[i + 1],
        );
        minX = Math.min(minX, positions[i]);
        maxX = Math.max(maxX, positions[i]);
        minY = Math.min(minY, positions[i + 1]);
        maxY = Math.max(maxY, positions[i + 1]);
      }
      previous = positions;
      const spread = Math.max(maxX - minX, maxY - minY, 1);
      const avgMovement = movementSum / (positions.length / 2) / BATCH;
      stable = avgMovement / spread < STABILITY_EPSILON;
      self.postMessage({
        type: "positions",
        iteration: done,
        stable,
        positions,
      });
    }

    self.postMessage({
      type: "done",
      iterations: done,
      positions,
    });
  } catch (err) {
    self.postMessage({ error: err.message });
  }
};
