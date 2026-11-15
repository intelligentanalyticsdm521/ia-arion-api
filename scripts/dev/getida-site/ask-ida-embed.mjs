// scripts/dev/getida-site/ask-ida-embed.mjs: prints the Ask IDA bubble's code, to paste into
// Website Studio: Portal > Digital Presence > pick the site > Settings > Tracking & scripts >
// "Code before </body>" > Save, then Website > Pages > Publish now. It then shows on every page.
//
//   node scripts/dev/getida-site/ask-ida-embed.mjs [--api https://<lumen host>/api/v1/ida-demo] [--out file]
//
// Default --api is the local review LUMEN (http://localhost:4011/api/v1/ida-demo, design.mjs ASK_IDA_DEV_API). Talk to IDA stays
// off (decided 11 Nov 2026: not shipped until Brandon says switch).

import fs from 'node:fs';
import { askIdaEmbed } from '../../../lib/askIda/askIdaWidget.js';
import { ASK_IDA_DEV_API } from './design.mjs';

const args = process.argv.slice(2);
const flag = (k, d) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; };
// site: LUMEN answers for getida.ai from its own pages (v4 prices included) and the demo business.
const code = askIdaEmbed({ api: flag('api', ASK_IDA_DEV_API), site: 'getida.ai' });
const out = flag('out', null);
if (out) { fs.writeFileSync(out, code); console.log(`${code.length} characters written to ${out}`); } else process.stdout.write(code);
