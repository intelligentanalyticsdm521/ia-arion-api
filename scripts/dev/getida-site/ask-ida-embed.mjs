// scripts/dev/getida-site/ask-ida-embed.mjs: prints the Ask IDA bubble's code, to paste into
// Website Studio: Portal > Digital Presence > pick the site > Settings > Tracking & scripts >
// "Code before </body>" > Save, then Website > Pages > Publish now. It then shows on every page.
//
//   node scripts/dev/getida-site/ask-ida-embed.mjs [--api https://<lumen host>/api/v1/ida-demo] [--out file]
//
// Default --api is the local dev LUMEN (http://localhost:4111/api/v1/ida-demo). Talk to IDA stays
// off (decided 11 Nov 2026: not shipped until Brandon says switch).

import fs from 'node:fs';
import { askIdaEmbed } from '../../../lib/askIda/askIdaWidget.js';

const args = process.argv.slice(2);
const flag = (k, d) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; };
// site: LUMEN answers for getida.ai from its own pages (v4 prices included) and the demo business.
const code = askIdaEmbed({ api: flag('api', 'http://localhost:4111/api/v1/ida-demo'), site: 'getida.ai' });
const out = flag('out', null);
if (out) { fs.writeFileSync(out, code); console.log(`${code.length} characters written to ${out}`); } else process.stdout.write(code);
