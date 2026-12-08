# tag-similarity-map

A 2D map of relationships between Quake packages on
[Quaddicted.com](https://www.quaddicted.com/), built from the
[Quaddicted API v1](https://www.quaddicted.com/api/v1/).

Every singleplayer Quake package with enough comparable content tags is a node,
labeled with its filename. Similarity is the Jaccard index over each package's
content tags (after an on-page ignore list of non-content keys such as `filename`,
`title`, `author` or `release_date`). An edge is kept when the similarity is at
or above a threshold and the nodes are among each other's top-k most similar
neighbors; packages with fewer tags than a configurable minimum are excluded
entirely. The layout is computed in the browser with ForceAtlas2 and animates
live until stopped; the graph is rendered with
[sigma.js](https://www.sigmajs.org/) (the rendering library behind Gephi Lite).

- Hover a node for title, author(s), themes and description.
- Click a node to open the package's canonical page at Quaddicted.com.
- Type in the search box to highlight packages by filename or title.
- Tune similarity threshold, top-k, minimum tag count and node size live, with
  the layout re-running from cached data — no refetch.
- "Reload data" re-fetches the current data from the API.

Data is fetched on demand directly from the API in the visitor's browser; the
site itself is fully static. Data and API by
[Quaddicted.com](https://www.quaddicted.com/), licensed under a
[Creative Commons Attribution-NonCommercial-ShareAlike 4.0 International License](https://creativecommons.org/licenses/by-nc-sa/4.0/).

## Development

```sh
npm install
npm run dev
npm run build
```

The production build lands in `dist/` and can be served by any static file
server, e.g. Caddy (see `Caddyfile`).
