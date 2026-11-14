#!/usr/bin/env node
// scripts/getida-site/orb-stage.mjs: write the IDA orb stage (lib/askIda/orbStage.js) to a file, for
// the video recorder or a look in a browser. No network, nothing uploaded.
//
//   node scripts/getida-site/orb-stage.mjs                       # %TEMP%\ida-orb\orb-stage.html
//   node scripts/getida-site/orb-stage.mjs --out C:\path\orb.html
//   node scripts/getida-site/orb-stage.mjs --bare --out C:\path\orb-bare.html   # the orb alone
//
// Open it (file:///...), then drive it with window.IDAOrb (lib/askIda/orb-stage.browser.js).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { orbStagePage } from '../../lib/askIda/orbStage.js';

export function readArgs(argv) {
  const o = { out: path.join(os.tmpdir(), 'ida-orb', 'orb-stage.html'), bare: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--out') o.out = path.resolve(argv[++i] || '');
    else if (argv[i] === '--bare') o.bare = true;
    else throw new Error(`unknown option ${argv[i]} (use --out <file> and --bare)`);
  }
  return o;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const o = readArgs(process.argv.slice(2));
  fs.mkdirSync(path.dirname(o.out), { recursive: true });
  fs.writeFileSync(o.out, orbStagePage({ bare: o.bare }), 'utf8');
  console.log(`IDA orb stage written: ${o.out}\nOpen: ${pathToFileURL(o.out).href}${o.bare ? '' : '  (add ?bare=1 for the orb alone)'}`);
}
