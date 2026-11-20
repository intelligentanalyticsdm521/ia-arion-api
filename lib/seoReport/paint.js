// lib/seoReport/paint.js — the SEO report MODEL (lib/seoReport/build.js)
// painted two ways: a white-label PDF and the scheduled email. Neither decides
// a word or a number; both read the model and nothing else.
//
// THE PDF PATH IS THE ONE WE ALREADY HAVE. The Insights review email carries no
// PDF; the platform's white-label PDF is the website check's
// (lib/audit/report.js): pdfkit, Helvetica, Letter paper, no browser (the
// production App Service has none), the agency's colours through its
// brandColours() (anything not plain hex becomes neutral), the agency's name in
// the file's own Author / Creator / Producer fields so the file never signs
// itself with a tool's name, and only an already-embedded PNG or JPEG logo.
// This file reuses those helpers rather than writing a second set.
//
// THE EMAIL is sent as the Insights review is sent (lib/seoReport/send.js):
// the agency's name on the From line and at the top, the period's changes in
// plain sentences, and one button to the Reports page in the portal where the
// PDF is downloaded by the person who presses it. The email carries no file.

import PDFDocument from 'pdfkit';
import { brandColours, escapeHtml } from '../audit/report.js';
import { dayWordsIn } from '../businessTimeZone.js';

const MARGIN = 44;
const RULE = '#e5e7eb';

const signed = (n, unit = '') => (n == null ? '' : n > 0 ? `up ${n}${unit}` : n < 0 ? `down ${-n}${unit}` : 'no change');
const show = (v, dash = '—') => (v == null ? dash : String(v));
const prepared = (m) => m.agency?.name || '';

/**
 * New and lost linking websites in words. A count the link check could not
 * know (no earlier check to compare, or a list cut short) is said so, never
 * printed as 0.
 */
export function linkMoves(l) {
  const parts = [
    l.newDomains == null ? 'new ones not known yet (no earlier check to compare)' : `${l.newDomains} new`,
    l.lostDomains == null ? 'lost ones not known' : `${l.lostDomains} lost`,
  ];
  return parts.join(', ');
}

/** The rows of the report's number table, decided once for both painters. */
export function reportRows(m) {
  const rows = [];
  const r = m.rankings;
  if (r.available) {
    rows.push({ label: r.label, value: show(r.visibility), note: signed(r.visibilityChange, ' points') });
    rows.push({ label: 'Average position', value: show(r.avgPosition), note: r.avgPositionChange == null ? '' : r.avgPositionChange > 0 ? `up ${r.avgPositionChange}` : r.avgPositionChange < 0 ? `down ${-r.avgPositionChange}` : 'no change' });
    rows.push({ label: 'Keywords on page one', value: `${show(r.top10, '0')} of ${show(r.tracked, '0')}`, note: signed(r.top10Change) });
  } else rows.push({ label: r.label, value: '—', note: r.words });
  const a = m.audit;
  if (a.available) rows.push({ label: a.label, value: show(a.score), note: [signed(a.scoreChange, ' points'), `${a.errors} errors, ${a.warnings} warnings`].filter(Boolean).join(' · ') });
  else rows.push({ label: a.label, value: '—', note: a.words });
  const l = m.links;
  if (l.available) {
    rows.push({ label: l.label, value: show(l.strength), note: l.strengthWords || signed(l.strengthChange, ' points') });
    if (l.referringDomains != null) rows.push({ label: 'Websites linking to yours', value: show(l.referringDomains), note: linkMoves(l) });
  } else rows.push({ label: l.label, value: '—', note: l.words });
  const ai = m.ai;
  if (ai.available) {
    rows.push({ label: ai.label, value: show(ai.overall), note: `named in ${ai.mentions} of ${ai.answers} answers` });
    for (const e of ai.engines) rows.push({ label: `  ${e.label}`, value: show(e.visibility), note: [`named in ${e.mentions} of ${e.answers}`, signed(e.visibilityChange, ' points')].filter(Boolean).join(' · ') });
  } else rows.push({ label: ai.label, value: '—', note: ai.words });
  return rows;
}

const moverLine = (k) => `${k.keyword}: ${k.from == null ? 'not ranked' : k.from} to ${k.to == null ? 'not ranked' : k.to}`;

// ── the email ───────────────────────────────────────────────────────────────

/**
 * The scheduled email. `reportsUrl` is the portal's Reports page for the site
 * (null when no portal address is configured: the email then says where to go
 * in words instead of a button).
 * @returns {{ subject: string, html: string, text: string }}
 */
/** The day the report was made, on the business's clock ("19 November 2026"; D-DATE-UTC-ARION-SEO-REPORT). PURE. */
export function madeDayWords(m, now = new Date()) {
  return dayWordsIn(m?.madeAt || now, m?.timeZone || undefined, 'dmy');
}

export function renderSeoReportEmail(m, { reportsUrl = null } = {}) {
  const c = brandColours(m.agency?.colours);
  const agency = prepared(m);
  const subject = `${m.title}, ${m.period.label}`;
  const rows = reportRows(m);
  const tableRows = rows.map((r) => `
      <tr>
        <td style="padding:6px 8px;border-bottom:1px solid ${RULE};font-weight:600;">${escapeHtml(r.label)}</td>
        <td style="padding:6px 8px;border-bottom:1px solid ${RULE};text-align:right;font-weight:700;">${escapeHtml(r.value)}</td>
        <td style="padding:6px 8px;border-bottom:1px solid ${RULE};color:${c.secondary};">${escapeHtml(r.note)}</td>
      </tr>`).join('');
  const changes = m.changes.map((s) => `<li style="margin-bottom:6px;">${escapeHtml(s)}</li>`).join('');
  const button = reportsUrl
    ? `<p style="margin:20px 0;"><a href="${escapeHtml(reportsUrl)}" style="background:${c.primary};color:#ffffff;padding:10px 18px;border-radius:6px;text-decoration:none;font-weight:600;">Open the full report</a></p>`
    : '<p style="margin:20px 0;">The full report and its PDF are on the Reports page under SEO in your portal.</p>';
  const html = `<!doctype html><html><body style="margin:0;background:${c.background};font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:${c.text};">
  <div style="max-width:620px;margin:0 auto;padding:24px;">
    <div style="font-size:18px;font-weight:700;color:${c.primary};border-bottom:3px solid ${c.primary};padding-bottom:10px;">${escapeHtml(agency)}</div>
    <h1 style="font-size:20px;margin:18px 0 2px;">${escapeHtml(m.title)}</h1>
    <p style="margin:0 0 16px;color:${c.secondary};">${escapeHtml(m.site.domain || '')} · ${escapeHtml(m.period.label)}</p>
    <h2 style="font-size:15px;color:${c.primary};margin:12px 0 6px;">What changed</h2>
    <ul style="margin:0 0 14px 18px;padding:0;">${changes}</ul>
    <table style="width:100%;border-collapse:collapse;font-size:14px;">${tableRows}</table>
    ${button}
    <p style="color:${c.secondary};font-size:12px;border-top:1px solid ${RULE};padding-top:10px;">Prepared by <strong style="color:${c.primary};">${escapeHtml(agency)}</strong>${m.agency?.phone ? ` · ${escapeHtml(m.agency.phone)}` : ''}</p>
  </div></body></html>`;
  const text = [
    agency, '', m.title, `${m.site.domain || ''} · ${m.period.label}`, '', 'What changed:',
    ...m.changes.map((s) => `- ${s}`), '',
    ...rows.map((r) => `${r.label.trim()}: ${r.value}${r.note ? ` (${r.note})` : ''}`), '',
    reportsUrl ? `Open the full report: ${reportsUrl}` : 'The full report and its PDF are on the Reports page under SEO in your portal.',
    '', `Prepared by ${agency}`,
  ].join('\n');
  return { subject, html, text };
}

// ── the PDF ─────────────────────────────────────────────────────────────────

function ensureRoom(pdf, needed) {
  if (pdf.y + needed > pdf.page.height - pdf.page.margins.bottom) pdf.addPage();
}

function logoImage(pdf, dataUri) {
  if (!dataUri || !/^data:image\/(?:png|jpeg);base64,/.test(dataUri)) return null;
  try { return pdf.openImage(Buffer.from(dataUri.slice(dataUri.indexOf(',') + 1), 'base64')); } catch { return null; }
}

/**
 * The report as a white-label Letter PDF.
 * @param {object} m           the model (buildSeoReport)
 * @param {object} [opts]      { logoDataUri, now }
 * @returns {Promise<Buffer>}
 */
export async function renderSeoReportPdf(m, { logoDataUri = null, now = new Date() } = {}) {
  if (!m || typeof m !== 'object' || !m.period) throw new TypeError('renderSeoReportPdf paints the report model (buildSeoReport)');
  const c = brandColours(m.agency?.colours);
  const agency = prepared(m);
  const maker = agency || 'SEO report';
  const pdf = new PDFDocument({ size: 'LETTER', margin: MARGIN, info: { Title: m.title, Author: maker, Creator: maker, Producer: maker } });
  const chunks = [];
  pdf.on('data', (b) => chunks.push(b));
  const done = new Promise((resolve, reject) => { pdf.on('end', () => resolve(Buffer.concat(chunks))); pdf.on('error', reject); });
  const x = MARGIN;
  const W = pdf.page.width - MARGIN * 2;

  // Header: the agency's logo and name over a rule in its primary colour.
  const img = logoImage(pdf, logoDataUri);
  let nameX = x;
  let headH = 16;
  if (img) {
    const scale = Math.min(1, 160 / img.width, 48 / img.height);
    pdf.image(img, x, MARGIN, { width: img.width * scale, height: img.height * scale });
    nameX = x + img.width * scale + 14;
    headH = Math.max(headH, img.height * scale);
  }
  if (agency) pdf.font('Helvetica-Bold').fontSize(16).fillColor(c.primary).text(agency, nameX, MARGIN + Math.max(0, (headH - 16) / 2), { width: x + W - nameX });
  const ruleY = MARGIN + headH + 12;
  pdf.moveTo(x, ruleY).lineTo(x + W, ruleY).lineWidth(3).strokeColor(c.primary).stroke();

  pdf.font('Helvetica-Bold').fontSize(20).fillColor(c.text).text(m.title, x, ruleY + 18, { width: W });
  pdf.moveDown(0.15);
  pdf.font('Helvetica').fontSize(11).fillColor(c.secondary).text(`${m.site.domain || ''} · ${m.period.label} · made ${madeDayWords(m, now)}`, x, pdf.y, { width: W });
  pdf.y += 14;

  const heading = (t) => {
    ensureRoom(pdf, 40);
    pdf.font('Helvetica-Bold').fontSize(13).fillColor(c.primary).text(t, x, pdf.y, { width: W });
    pdf.moveDown(0.3);
  };
  const bullet = (t) => {
    pdf.font('Helvetica').fontSize(11);
    const h = pdf.heightOfString(t, { width: W - 18 });
    ensureRoom(pdf, h + 6);
    const y = pdf.y;
    pdf.fillColor(c.text).text('•', x + 4, y, { width: 12, lineBreak: false });
    pdf.text(t, x + 18, y, { width: W - 18 });
    pdf.y = y + h + 5;
  };

  heading('What changed');
  for (const s of m.changes) bullet(s);
  pdf.y += 8;

  heading('The numbers');
  const col = { label: W * 0.38, value: W * 0.14 };
  for (const r of reportRows(m)) {
    pdf.font('Helvetica').fontSize(10);
    const nh = pdf.heightOfString(r.note || ' ', { width: W - col.label - col.value - 12 });
    const h = Math.max(nh, 12) + 10;
    ensureRoom(pdf, h);
    const y = pdf.y;
    pdf.font('Helvetica-Bold').fontSize(11).fillColor(c.text).text(r.label.trim(), x + (r.label.startsWith('  ') ? 12 : 0), y + 5, { width: col.label - 12 });
    pdf.text(r.value, x + col.label, y + 5, { width: col.value, align: 'right', lineBreak: false });
    pdf.font('Helvetica').fontSize(10).fillColor(c.secondary).text(r.note || '', x + col.label + col.value + 12, y + 5, { width: W - col.label - col.value - 12 });
    pdf.moveTo(x, y + h).lineTo(x + W, y + h).lineWidth(1).strokeColor(RULE).stroke();
    pdf.y = y + h;
  }
  pdf.y += 12;
  if (m.rankings.available) {
    pdf.font('Helvetica-Oblique').fontSize(9).fillColor(c.secondary).text(m.rankings.formula, x, pdf.y, { width: W });
    pdf.y += 10;
  }

  if (m.movers.up.length || m.movers.down.length) {
    heading('Keywords that moved most');
    for (const k of m.movers.up) bullet(`Up ${k.change}: ${moverLine(k)}`);
    for (const k of m.movers.down) bullet(`Down ${-k.change}: ${moverLine(k)}`);
    pdf.y += 8;
  }

  if (m.audit.available && m.audit.topIssues.length) {
    heading('What the site audit found');
    for (const t of m.audit.topIssues) bullet(`${t.name} (${t.severity}, ${t.pages} ${t.pages === 1 ? 'page' : 'pages'})`);
    pdf.y += 8;
  }

  ensureRoom(pdf, 40);
  pdf.y += 6;
  pdf.moveTo(x, pdf.y).lineTo(x + W, pdf.y).lineWidth(1).strokeColor(RULE).stroke();
  pdf.y += 10;
  const contact = [m.agency?.phone, m.agency?.website ? String(m.agency.website).replace(/^https?:\/\//i, '').replace(/\/$/, '') : null].filter(Boolean);
  pdf.font('Helvetica').fontSize(11).fillColor(c.secondary).text('Prepared by ', x, pdf.y, { width: W, continued: true });
  pdf.font('Helvetica-Bold').fillColor(c.primary).text(agency || 'your agency', { continued: contact.length > 0 });
  if (contact.length) pdf.font('Helvetica').fillColor(c.secondary).text(` · ${contact.join(' · ')}`);

  pdf.end();
  return done;
}

export default { renderSeoReportPdf, renderSeoReportEmail, reportRows, linkMoves, madeDayWords };
