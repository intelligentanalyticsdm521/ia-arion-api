// The email on the WordPress administrator account made for a client site.
// Explicit deployment setting (IA_STAFF_ADMIN_EMAIL) first, else the site
// owner's own email. Never a platform/IA contact address baked into code.
export function wpAdminEmailFor(ownerEmail, env = process.env) {
  const staff = String(env.IA_STAFF_ADMIN_EMAIL || '').trim();
  if (staff) return staff;
  const owner = String(ownerEmail || '').trim();
  if (owner) return owner;
  throw Object.assign(new Error('No email for the WordPress administrator account: the site owner has no email and IA_STAFF_ADMIN_EMAIL is not set.'), { code: 'NO_ADMIN_EMAIL' });
}
export default { wpAdminEmailFor };
