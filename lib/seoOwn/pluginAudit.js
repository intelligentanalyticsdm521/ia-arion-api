// lib/seoOwn/pluginAudit.js — what the website's own IA plugin knows about its
// links and images, called into the site audit (scope section 7, Phase 1).
//
// The plugin has answered two audit questions since 1.4.0 and nothing in arion
// ever asked them (scope section 2):
//   GET /content/links  the internal link graph: pages nothing links to and no
//                       menu reaches (orphans), links to pages that do not
//                       exist, links to pages that were never published
//   GET /media/audit    the media library: images with no alt text, images too
//                       heavy or too wide, files no published page uses
// A crawler sees a site from the outside; these two see it from the inside
// (drafts, the whole library). Each finding becomes one issue in the same
// shape as arion.seo_audit_issue (url, issue_key, category, severity,
// detail_plain), so the crawler's run stores them beside its own findings.
//
// Limits the plugin itself states, repeated on the page so nothing is
// overclaimed: the link graph reads page and post content (menus, footers and
// page-builder headers are not in it) and stops at 500 published items; the
// media scan stops at 2,000 files and says "partial" when it does.

export const ISSUE_TYPES = Object.freeze({
  link_to_missing_page: { category: 'links', severity: 'error', title: 'Links to a page that does not exist' },
  link_to_unpublished_page: { category: 'links', severity: 'warning', title: 'Links to a page that is not published' },
  orphan_page: { category: 'links', severity: 'warning', title: 'No page links here and no menu reaches it' },
  image_missing_alt: { category: 'images', severity: 'warning', title: 'Image has no alt text' },
  image_oversized: { category: 'images', severity: 'notice', title: 'Image is heavier or wider than it needs to be' },
  image_unused: { category: 'images', severity: 'notice', title: 'File is in the library but no published page uses it' },
});

const kb = (bytes) => `${Math.round(Number(bytes || 0) / 1024)} KB`;

function issue(key, url, detail, evidence) {
  const t = ISSUE_TYPES[key];
  return { url: String(url || '').slice(0, 1000), issue_key: key, category: t.category, severity: t.severity, title: t.title, detail_plain: String(detail).slice(0, 1000), evidence: evidence || null };
}

/** Plugin answers -> issue rows. Pure; exported for tests. */
export function pluginAuditIssues(links, media, { siteBase = '' } = {}) {
  const out = [];
  const abs = (path) => (/^https?:\/\//i.test(path) ? path : `${siteBase}${path}`);
  for (const row of links?.rows || []) {
    const where = row.permalink || row.title || `post ${row.post_id}`;
    for (const path of row.to_missing || []) {
      out.push(issue('link_to_missing_page', where, `"${row.title || where}" links to ${abs(path)}, which does not exist. Fix the link or add a redirect.`, { target: path, post_id: row.post_id }));
    }
    for (const path of row.to_unpublished || []) {
      out.push(issue('link_to_unpublished_page', where, `"${row.title || where}" links to ${abs(path)}, which is not published. Publish it or remove the link.`, { target: path, post_id: row.post_id }));
    }
    if (row.is_orphan) {
      out.push(issue('orphan_page', where, `"${row.title || where}" has no links from other pages and is not in a menu, so visitors and Google can only find it by its address.`, { post_id: row.post_id }));
    }
  }
  for (const m of media?.rows || []) {
    const where = m.file ? abs(`/wp-content/uploads/${String(m.file).replace(/^\/+/, '')}`) : (m.title || `file ${m.attachment_id}`);
    if (m.is_image && !m.has_alt && m.referenced) {
      out.push(issue('image_missing_alt', where, `"${m.title || m.file}" is used on the site and has no alt text, so screen readers and Google cannot tell what it shows.`, { attachment_id: m.attachment_id }));
    }
    if (m.oversized && m.referenced) {
      const size = [m.bytes ? kb(m.bytes) : null, m.width ? `${m.width}px wide` : null].filter(Boolean).join(', ');
      out.push(issue('image_oversized', where, `"${m.title || m.file}" is ${size}. A smaller copy loads faster, especially on phones.`, { attachment_id: m.attachment_id, bytes: m.bytes, width: m.width }));
    }
    if (!m.referenced) {
      out.push(issue('image_unused', where, `"${m.title || m.file}" is in the media library but no published page uses it.`, { attachment_id: m.attachment_id }));
    }
  }
  const order = { error: 0, warning: 1, notice: 2 };
  return out.sort((a, b) => order[a.severity] - order[b.severity] || a.issue_key.localeCompare(b.issue_key));
}

const PLUGIN_WORDS = {
  unreachable: 'The website could not be reached, so its plugin was not asked.',
  token_invalid: 'The website refused the connection to its plugin. Reconnect the plugin from Website > Plugin.',
  timeout: 'The website took too long to answer.',
  too_old: 'The plugin on this website is older than the version that answers these checks. Update the IA plugin to see them.',
  error: 'The plugin answered with an error.',
};

function partStatus(r) {
  if (r.ok) return 'ok';
  if (r.status === 404) return 'too_old';
  return ['unreachable', 'token_invalid', 'timeout'].includes(r.pluginStatus) ? r.pluginStatus : 'error';
}

/**
 * Ask the site's plugin both questions and turn the answers into issues.
 * @param {object} site  arion.site row (domain and plugin credentials)
 * @param {{ pluginGet: Function }} deps  lib/pluginClient.js pluginGet (injectable)
 */
export async function readPluginAudit(site, { pluginGet }) {
  const [linksRes, mediaRes] = await Promise.all([
    pluginGet(site, '/content/links', { timeoutMs: 45000 }),
    pluginGet(site, '/media/audit', { timeoutMs: 45000 }),
  ]);
  const linksStatus = partStatus(linksRes);
  const mediaStatus = partStatus(mediaRes);
  const links = linksStatus === 'ok' ? linksRes.data : null;
  const media = mediaStatus === 'ok' ? mediaRes.data : null;
  const siteBase = site?.domain ? `https://${String(site.domain).replace(/^https?:\/\//i, '').replace(/\/+$/, '')}` : '';
  const issues = pluginAuditIssues(links, media, { siteBase });
  const counts = { error: 0, warning: 0, notice: 0 };
  for (const i of issues) counts[i.severity] += 1;
  const status = linksStatus === 'ok' && mediaStatus === 'ok' ? 'ok' : (linksStatus === 'ok' || mediaStatus === 'ok' ? 'partial' : 'unavailable');
  return {
    status,
    source: 'website_plugin',
    links: { status: linksStatus, message: linksStatus === 'ok' ? null : PLUGIN_WORDS[linksStatus], summary: links?.summary || null },
    media: { status: mediaStatus, message: mediaStatus === 'ok' ? null : PLUGIN_WORDS[mediaStatus], summary: media?.summary || null },
    counts,
    issues,
    limits: 'Links are read from page and post content (menus, footers and page-builder headers are not included), up to 500 published pages and posts. Images are read from the media library, up to 2,000 files.',
  };
}
