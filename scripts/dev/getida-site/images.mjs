// scripts/dev/getida-site/images.mjs: the IDA logo files as picture slot values.
//
// The Media Library takes PNG, JPEG, WebP and GIF only and stores a PNG
// (LUMEN lib/myBrand/imageStudio.js uploadAsset), so the vector logos cannot go
// through it. The builder's picture slot takes a data:image/svg+xml address
// (Portal src/design/html.ts safeSrc), which keeps them vector and never
// expires. Source: knowledge-base/sales-and-marketing/IDA_brand (or --brand <dir>).
import { readFileSync } from 'node:fs';
import path from 'node:path';

export const DEFAULT_BRAND_DIR = 'C:/Users/brand/OneDrive/Desktop/Claude Code Session Sync/knowledge-base/sales-and-marketing/IDA_brand';

const svg = (dir, rel) => `data:image/svg+xml;base64,${readFileSync(path.join(dir, rel)).toString('base64')}`;

export function loadImages(dir = DEFAULT_BRAND_DIR) {
  return {
    // The menu and footer icon (the mockup's .mark): the approved icon on Midnight.
    mark: { src: svg(dir, 'icons/favicon.svg'), alt: 'IDA AI', width: 32, height: 32, origin: 'url' },
    // The HD hologram logo in the Home hero.
    hero: { src: svg(dir, 'IDA_logo_HD_vector.svg'), alt: 'IDA logo', width: 2048, height: 2048, origin: 'url' },
    // The detailed icon on About ("The logo").
    icon: { src: svg(dir, 'icons/icon-detailed.svg'), alt: 'IDA icon', width: 512, height: 512, origin: 'url' },
  };
}

export default { loadImages, DEFAULT_BRAND_DIR };
