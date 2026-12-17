/**
 * Site-owner settings shown on the privacy page.
 *
 * TODO(owner, before launch): set CONTACT_EMAIL to the address where players can ask for their
 * account to be deleted, e.g. 'you@example.com'. While it's null, /privacy says "contact the site
 * owner" instead of showing an address.
 */
export const CONTACT_EMAIL: string | null = null;

/**
 * GoatCounter site code (the `xyz` in https://xyz.goatcounter.com), or null for no counting.
 * Page views are counted only on SITE_HOST, so dev servers and test origins never count.
 */
export const GOATCOUNTER_CODE: string | null = 'tictactime';
export const SITE_HOST = 'tictactime.dk';
