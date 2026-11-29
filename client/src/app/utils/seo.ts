export const SITE_NAME = "Exchango";
export const SITE_URL = "https://Exchango.vercel.app";
export const SITE_DEFAULT_TITLE =  "Exchango - Student Skill Exchange Platform";
export const SITE_DESCRIPTION =
  "Exchango is a peer-to-peer skill exchange platform where students can teach skills, learn from others, exchange knowledge, and connect through live sessions."
export const SITE_DEFAULT_IMAGE = `${SITE_URL}/og-image.png`;
export const SITE_LOCALE = "en_US";
export const SITE_TWITTER_HANDLE = "@Exchango";

export function siteTitle(title: string): string {
  return title ? `${title} | ${SITE_NAME}` : SITE_DEFAULT_TITLE;
}

export function absoluteUrl(path: string): string {
  if (/^https?:\/\//.test(path)) return path;
  const normalized = path.startsWith("/") ? path : `/${path}`;
  return `${SITE_URL}${normalized}`;
}
