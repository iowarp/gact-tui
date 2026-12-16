# Product branding

GACT supplies a product-neutral workspace. The embedding agent supplies the
product identity and scientific-domain language:

```text
GACT workspace + agent service + product brand = product
```

The tracked [`brand.config.json`](../brand.config.json) selects the neutral
`branding/gact` profile. A gitignored `brand.config.local.json` beside it may
select a profile owned by another repository:

```json
{
  "profile": "clio",
  "brandingRoot": "../clio-agent/branding"
}
```

`brandingRoot` is resolved relative to the config file unless it is absolute.
Selection happens at build time; it is not an environment-variable theme toggle.

## Web brand fields

Only `name` is required. The workspace currently consumes:

| Field                   | Purpose                                                                                                                                        |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`                  | Document title, accessible product name, and product-facing copy                                                                               |
| `wordmark`              | Short chrome label; defaults to `name`                                                                                                         |
| `tagline`               | Optional short product phrase; the left pocket links it to `homeUrl`                                                                           |
| `homeUrl`               | Optional product site, opened by the tagline and the desktop window's mark                                                                     |
| `markGlyph`             | One-character fallback when no logo exists                                                                                                     |
| `logoSvg`               | SVG asset path relative to the profile directory; inlined at build time                                                                        |
| `logoImage`             | Raster mark relative to the profile directory; emitted as a production asset                                                                   |
| `wordmarkImage`         | Optional full logo used on the desktop startup screen                                                                                          |
| `iconSvg`               | Optional monochrome SVG used in navigation, title bar, welcome and connection chrome; inherits the theme color                                 |
| `faviconSvg`            | Optional browser favicon; defaults to `logoSvg`                                                                                                |
| `webIcons`              | Optional directory containing `icon.ico`, `apple-touch-icon.png` (180px), `icon-192.png` and `icon-512.png` for browser and home screen use    |
| `trayTemplate`          | Optional macOS menu-bar PNG (about 44×44, black mark on transparency) relative to the profile directory; without it the tray uses the app icon |
| `accent`                | Action accent override for the Light and Dark themes; must hold AA on both                                                                     |
| `themeTokens`           | CSS custom-property overrides for the Light and Dark themes, applied before first paint; Debug keeps its own                                   |
| `landing.eyebrow`       | Short domain/product category on the connection screen                                                                                         |
| `landing.headline`      | Primary product promise on the connection screen                                                                                               |
| `landing.description`   | Supporting product description on the connection screen                                                                                        |
| `workspace.greeting`    | Welcome line on the new-conversation screen                                                                                                    |
| `workspace.placeholder` | Optional welcome composer invitation; `{agent}` is replaced by the chosen agent's name                                                         |

| `locales` | Optional copy in other interface languages, keyed by locale: `wordmark`, `tagline`, `agentName`, `agentNameType`, `workspaceNoun`, `landing.*`, `workspace.greeting`, `workspace.placeholder` |

The landing fields are deliberately product-owned. Transport versions, replay
cursors, process topology, and similar implementation details do not belong in
them.

The interface itself is translated (see [docs/i18n.md](../docs/i18n.md)), but a
brand's own words are the brand's. `locales` gives them in other languages;
fields a locale leaves out stay in the base language. A product name such as
CLIO stays the same in every language. Translate `wordmark` only when it is a
generic noun, as in the neutral profile's "Workspace".

`agentNameType` says how a language reads `agentName` inside a sentence. It is
`proper` (the default) for a product name read bare, as in "CLIO está
conectado", and `common` when the name is that language's ordinary word for an
agent, which takes an article: the neutral profile's Spanish "El agente está
conectado" and "reinicia el agente". Catalogs choose the wording with
`{agentNameType, select, common {…} other {…}}`; the `common` branch writes the
word itself, so set `common` only when `agentName` is the plain word for agent.
The neutral profile sets it for English, Spanish and Greek. A language set to
`common` always loads its catalog, English included, because the source text
cannot carry that grammar.

For example:

```json
"locales": {
  "es": {
    "landing": { "headline": "De la pregunta científica al resultado defendible." },
    "workspace": { "greeting": "¿Qué investigamos?" }
  }
}
```

The Vite plugin exposes a typed virtual `@brand` module. Application components
must read product identity from that module rather than hard-code CLIO or any
other embedding product.

Use `BrandIcon` for compact product marks. It renders `iconSvg` as a CSS mask,
preserving its shape while matching light and dark themes. Existing profiles
without that field keep their image or glyph fallback. Assets are paths relative
to the selected profile; missing files fail the build with their exact path.

## Build examples

```sh
pnpm --dir web build
pnpm --dir web dev
```

Both commands resolve `brand.config.local.json` first when it exists. The desktop
webview bundles the same branded web build. Native desktop packaging fields and
managed-service configuration are documented in [`INTEGRATION.md`](./INTEGRATION.md).

## Release notes for an embedding product

If the native app uses the embedding product's release version, pass its
`CHANGELOG.md` path as `CLIO_DESKTOP_CHANGELOG` when building the webview. Vite
bundles those notes offline. The app's version selects that product's notes;
the stamped workspace package version independently selects this repository's
interface notes. An unreadable supplied path fails the build.

Without a product changelog, the dialog uses interface notes and the UI build
version. It never compares an unrelated native product version with UI releases.
First installations remain quiet; updates show the newest changes and retain
older skipped releases in expandable rows. These are notes for the shipped
application, not a probe of a separately connected agent's installed version.
