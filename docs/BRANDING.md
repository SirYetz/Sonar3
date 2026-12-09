# Branding: name, logo and credit

The tool name, logo, tagline, credit, version and disclaimer shown on the opening screen (splash) and in **About** all come from one object:
`BRAND` in `src/ui/branding.js`. Change them there and rebuild (`node build.mjs --all`); nothing else needs editing.

```js
export const BRAND = {
  name: 'SONAR TDA',                       // placeholder until the final name is chosen
  tagline: 'Sonar tactical decision aid',
  credit: 'Created by Laurence Covell',
  logo: null,                              // null = the built-in placeholder (an original sonar-ping motif)
  version: 'v62',
  disclaimer: 'All platform, sonar and weapon numbers are generic placeholders ...',
};
```

## Using your own logo

The page must stay offline (it opens from `file://` on locked-down machines), so the logo is embedded, never a web address. Set `logo` to either:

- **an inline SVG string**: paste the file's text, for example `logo: '<svg viewBox="0 0 120 120">...</svg>'`. Use `currentColor` for strokes and fills if the logo should follow the theme (teal accent in light and dark).
- **a data URL of a PNG or SVG**: for example `logo: 'data:image/png;base64,iVBORw0...'`. To make one from a file: `node -e "console.log('data:image/png;base64,' + require('fs').readFileSync('logo.png').toString('base64'))"`.

The logo is shown 120 x 120 px and scaled to fit (keep it square, transparent background; under about 50 KB keeps the page small). Leave out `xmlns="http://www.w3.org/2000/svg"` in an inline SVG: it is not needed inside HTML, and the build warns about any web address it finds in the offline page.

## What else is automatic

- The build date is filled in by `build.mjs` (`BRAND_BUILD_DATE`).
- The Section-only page shows "Section edition" after the tagline.
- The splash closes on a click, any key or after about 3 s; **About** in the header shows it again until dismissed.
- The classification bar (separate from branding) is set by clicking the bar itself; see the guide chapter "Classification and display".
