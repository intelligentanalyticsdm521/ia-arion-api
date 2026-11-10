// metaGraph.js: the ONE Meta Graph API version for every Graph call (5.7, 10 Nov 2026).
//
// The same file sits in arion-func (src/shared), arion-api (lib) and
// platform-api (lib); test/meta-graph-version.test.mjs in each repo pins that
// every graph.facebook.com / facebook.com dialog URL is built from here.
//
// Setting: META_GRAPH_VERSION (for example "v27.0"). Unset or malformed means
// the default below. Before this the code defaulted to v19.0 (expired 21 May
// 2026; Meta silently serves the oldest live version instead).
//
// Default: v27.0, the latest Graph and Marketing API version (released 4 Nov
// 2026, Meta Graph API changelog, checked 10 Nov 2026). Move it forward when
// Meta's changelog lists a newer one and the calls are re-checked.
export const META_GRAPH_VERSION_DEFAULT = "v27.0";

export function metaGraphVersion(env = process.env) {
  const v = String(env?.META_GRAPH_VERSION || "").trim();
  return /^v\d+\.\d+$/.test(v) ? v : META_GRAPH_VERSION_DEFAULT;
}

/** https://graph.facebook.com/<version> (no trailing slash). */
export function metaGraphBase(env = process.env) {
  return `https://graph.facebook.com/${metaGraphVersion(env)}`;
}

/** https://www.facebook.com/<version> (the OAuth dialog host). */
export function metaDialogBase(env = process.env) {
  return `https://www.facebook.com/${metaGraphVersion(env)}`;
}
