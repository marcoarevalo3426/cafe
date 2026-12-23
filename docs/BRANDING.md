# My Local Cafe branding

The selected app logo is option 03, Corner Cafe, with bold CAFE lettering.

- `src/brand.ts`: product name, loading text and Admin name.
- `public/design/my-local-cafe-logo.svg`: original outlined vector artwork.
- `public/design/my-local-cafe-logo.png`: transparent 512px rendering.
- `public/design/my-local-cafe-touch-icon.png`: white-backed browser touch icon.
- `src/brand-logo.ts`: portable PNG data URI for web/native displays and the
  default-logo resolver.
- `public/index.html` and `webpack.config.cjs`: initial loading screen, browser
  titles, application metadata and favicon.
- `app.config.ts`: app display name.

The Corner Cafe logo is the built-in default for guests, customers and Admin.
Cafe owners keep their own uploaded cafe logo. Legacy app-logo settings remain
stored but do not override this rebrand. An Admin can save a different default
logo under App logo; the branding action records the current brand identity so
that override applies to all audiences. Removing the override restores the
built-in Corner Cafe logo. Subscription settings are preserved.

When replacing the vector artwork, regenerate the PNGs and embedded data URI
together. Keep the native-compatible data URI so app logos do not depend on a
web-only asset path.
