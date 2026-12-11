// Branding (v62): the tool name, logo and credit shown on the opening splash and the About box. Change them here only (docs/BRANDING.md).
// logo: null uses the built-in placeholder (BRAND_LOGO_SVG, an original sonar-ping motif). To use your own, set logo to an inline SVG string
// ('<svg ...>...</svg>') or a data: URL of a PNG/SVG ('data:image/png;base64,...'); the page must stay offline, so never a web address.
export const BRAND = {
  name: 'SONAR TDA',
  tagline: 'Sonar tactical decision aid',
  credit: 'Created by Laurence Covell',
  logo: null,
  version: 'v87',
  disclaimer: 'All platform, sonar and weapon numbers are generic placeholders for study and experiment, not operational predictions.',
};
// Filled in by build.mjs (the day the page was built); '' when run unbundled.
export const BRAND_BUILD_DATE = '__BUILD_DATE__';
export const BRAND_LOGO_SVG = `<svg viewBox="0 0 120 120" role="img" aria-label="Placeholder logo: sonar ping">
<circle cx="60" cy="60" r="56" fill="none" stroke="currentColor" stroke-width="3" opacity=".35"/>
<path d="M60 60 L60 6 A54 54 0 0 1 106.8 33 Z" fill="currentColor" opacity=".16"/>
<circle cx="60" cy="60" r="38" fill="none" stroke="currentColor" stroke-width="2" opacity=".3"/>
<circle cx="60" cy="60" r="20" fill="none" stroke="currentColor" stroke-width="2" opacity=".3"/>
<path d="M30 92 Q60 72 90 92" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" opacity=".55"/>
<path d="M20 104 Q60 78 100 104" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" opacity=".3"/>
<line x1="60" y1="60" x2="96" y2="24" stroke="currentColor" stroke-width="3" stroke-linecap="round"/>
<circle cx="84" cy="40" r="5" fill="currentColor"/>
<circle cx="60" cy="60" r="5" fill="currentColor"/>
</svg>`;
export const brandBuildText = () => (/^\d{4}-\d\d-\d\d$/.test(BRAND_BUILD_DATE) ? `built ${BRAND_BUILD_DATE}` : 'development build');
export function brandLogoHtml() {
  const L = BRAND.logo;
  if (typeof L === 'string' && /^\s*<svg[\s>]/i.test(L)) return L;
  if (typeof L === 'string' && /^data:image\/(png|svg\+xml|jpeg|webp)[;,]/i.test(L)) return `<img src="${L.replace(/"/g, '%22')}" alt="Logo">`;
  return BRAND_LOGO_SVG;
}
