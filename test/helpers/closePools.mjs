// test/helpers/closePools.mjs - lets a test file that reached the real (local) database EXIT on its own.
//
// Why (22 Nov 2026, D-PORTAL-TESTS-NEVER-EXIT / D-TESTS-RED-ON-MAIN-1122): with the repo's .env present, a test that calls code which
// asks db/servicesPool.js or db/platformPool.js for a pool opens a real mssql pool; nothing closes it, so the file finished its tests
// and never exited. Import this file first in such a test; it closes both held pools when the file's tests are done (through the
// pools' own test hooks, _servicesHolder and _platformHolder; no application code changed).
import { after } from "node:test";

after(async () => {
  for (const file of ["../../db/servicesPool.js", "../../db/platformPool.js"]) {
    try {
      const m = await import(file);
      for (const name of ["_servicesHolder", "_platformHolder"]) {
        const holder = m[name];
        if (!holder) continue;
        const held = holder._held();
        holder.invalidate();
        if (held) { try { await (await held).close(); } catch { /* already closed */ } }
      }
    } catch { /* the module never loaded here */ }
  }
});
