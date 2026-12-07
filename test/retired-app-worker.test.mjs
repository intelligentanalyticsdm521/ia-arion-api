// lifeiq.idasites.com served the Life·IQ app until Brandon moved it to app.lifeiq.idasites.com (7 Dec 2026)
// so the Life IQ website could take lifeiq. Installed copies only re-check /service-worker.js, so the
// website's publish carries a kill-switch there, served no-cache.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { retiredWorkerFiles, killSwitchScript, RETIRED_APP_WORKERS } from "../lib/freeSites/retiredAppWorkers.js";
import { htaccess, withStaticHostFiles } from "../lib/sitePublish/transforms.js";

test("lifeiq gets the kill-switch at /service-worker.js, nothing for other labels", () => {
  const r = retiredWorkerFiles("lifeiq", new Map([["index.html", Buffer.from("<html></html>")]]));
  assert.deepEqual([...r.files.keys()], ["service-worker.js"]);
  assert.deepEqual(r.noCache, ["service-worker.js"]);
  const js = r.files.get("service-worker.js").toString("utf8");
  for (const must of ["skipWaiting()", "caches.keys()", "caches.delete", "registration.unregister()", "matchAll({ type: 'window' })", "c.navigate(c.url)", '["tiq-"]']) assert.ok(js.includes(must), must);
  assert.equal(retiredWorkerFiles("gamelab", new Map()).files.size, 0);
  assert.equal(retiredWorkerFiles(null, new Map()).files.size, 0);
  assert.equal(RETIRED_APP_WORKERS.lifeiq.path, "service-worker.js");
});

test("a site that publishes its own service-worker.js keeps it", () => {
  const r = retiredWorkerFiles("LifeIQ", new Map([["service-worker.js", Buffer.from("// mine")]]));
  assert.equal(r.files.size, 0);
  assert.deepEqual(r.noCache, []);
});

test("the kill-switch script parses as JavaScript", () => {
  assert.doesNotThrow(() => new Function(killSwitchScript(["tiq-"]).replace(/self\./g, "globalThis.__s.")));
});

test(".htaccess serves the kill-switch with Cache-Control no-cache, only when asked", () => {
  const h = htaccess({ noCacheFiles: ["service-worker.js"] });
  assert.match(h, /<Files "service-worker\.js">\n\s+Header set Cache-Control "no-cache"\n\s+<\/Files>/);
  assert.doesNotMatch(htaccess({}), /service-worker/);
  const out = withStaticHostFiles(new Map([["index.html", Buffer.from("x")]]), { noCacheFiles: ["service-worker.js"] });
  assert.match(out.get(".htaccess").toString("utf8"), /service-worker\.js/);
});

test("the publisher adds the files for a static host before writing .htaccess", () => {
  const src = readFileSync(new URL("../lib/sitePublish/publisher.js", import.meta.url), "utf8");
  const a = src.indexOf("retiredWorkerFiles(site.free_address, out)");
  const b = src.indexOf("T.withStaticHostFiles(out, { redirects, staging: env === 'staging', noCacheFiles })");
  assert.ok(a > 0 && b > a);
});
