import Graph from "graphology";
import forceAtlas2 from "graphology-layout-forceatlas2";

const jaccard = (a, b) => {
  let shared = 0;
  for (const t of a) if (b.includes(t)) shared++;
  return shared === 0 ? 0 : shared / (a.length + b.length - shared);
};

const positionsArray = (graph, includedPackages) => {
  const positions = new Float64Array(includedPackages.length * 2);
  includedPackages.forEach((entry, i) => {
    const { x, y } = graph.getNodeAttributes(entry.pkg.id);
    positions[i * 2] = x;
    positions[i * 2 + 1] = y;
  });
  return positions;
};

self.onmessage = (event) => {
  try {
    const { packages, threshold, topK, minTags, ignoreKeys, initialPositions, batchSize = 10 } = event.data;

    const isIgnored = (() => {
      const exact = new Set(ignoreKeys.filter((k) => !k.endsWith("*")));
      const prefixes = ignoreKeys
        .filter((k) => k.endsWith("*"))
        .map((k) => k.slice(0, -1));
      return (tag) => {
        const key = tag.split("=")[0];
        return exact.has(key) || prefixes.some((p) => key.startsWith(p));
      };
    })();

    const contentTags = packages.map((pkg) =>
      pkg.tags.filter((tag) => !isIgnored(tag)),
    );
    const includedPackages = packages
      .map((pkg, i) => ({ pkg, tags: contentTags[i] }))
      .filter((entry) => entry.tags.length >= minTags);
    const n = includedPackages.length;
    const tagSets = includedPackages.map((entry) => entry.tags);

    const topLists = [];
    for (let i = 0; i < n; i++) {
      const top = [];
      for (let j = 0; j < n; j++) {
        if (i === j) continue;
        const score = jaccard(tagSets[i], tagSets[j]);
        if (score < threshold) continue;
        top.push({ j, score });
      }
      top.sort((a, b) => b.score - a.score);
      topLists.push(top.slice(0, topK));
    }

    const graph = new Graph({ multi: false, type: "directed" });
    includedPackages.forEach((entry, i) => {
      const seed = initialPositions
        ? { x: initialPositions[i * 2], y: initialPositions[i * 2 + 1] }
        : { x: Math.random() * 100, y: Math.random() * 100 };
      graph.addNode(entry.pkg.id, seed);
    });

    const degrees = {};
    for (let i = 0; i < n; i++) {
      for (const { j, score } of topLists[i]) {
        const source = includedPackages[i].pkg.id;
        const target = includedPackages[j].pkg.id;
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
    self.postMessage({
      type: "graph",
      ids: includedPackages.map((entry) => entry.pkg.id),
      edges,
      degrees,
    });

    const settings = {
      barnesHutOptimize: true,
      adjustSizes: true,
      gravity: 0.1,
      scalingRatio: 20,
      slowDown: 4,
      edgeWeightInfluence: 1,
    };

    let done = 0;
    for (;;) {
      forceAtlas2.assign(graph, { iterations: batchSize, settings });
      done += batchSize;
      self.postMessage({
        type: "positions",
        iteration: done,
        positions: positionsArray(graph, includedPackages),
      });
    }
  } catch (err) {
    self.postMessage({ error: err.message });
  }
};
