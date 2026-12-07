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
      gravity: 0.2,
      scalingRatio: 10,
      slowDown: 4,
      edgeWeightInfluence: 1,
    };

    let done = 0;
    while (done < iterations) {
      const chunk = Math.min(batchSize, iterations - done);
      forceAtlas2.assign(graph, { iterations: chunk, settings });
      done += chunk;
      self.postMessage({
        type: "positions",
        iteration: done,
        positions: positionsArray(graph, packages),
      });
    }

    self.postMessage({
      type: "done",
      positions: positionsArray(graph, packages),
    });
  } catch (err) {
    self.postMessage({ error: err.message });
  }
};
