# Third-party notices

GiesChat is based on [LibreChat](https://github.com/LibreChat-AI/LibreChat), which is MIT licensed. See `LICENSE`.

GiesChat also uses many open-source packages. Most are under permissive licenses (MIT, ISC, BSD, Apache-2.0), which ask only that their copyright notices are kept. The full list, with each package's license, is in [docs/licensing/third-party-licenses.md](docs/licensing/third-party-licenses.md). Regenerate it with `node config/license-report.js`.

The packages below have licenses with extra conditions, so they're credited here by name.

## heic-to (LGPL-3.0)

- **What it does:** converts HEIC and HEIF photos, such as iPhone pictures, in the browser when someone uploads one.
- **Source:** https://github.com/hoppergee/heic-to, by Hopper Gee. It builds on [libheif](https://github.com/strukturag/libheif) (LGPL-3.0) and [libde265](https://github.com/strukturag/libde265) (LGPL-3.0).
- **License:** GNU Lesser General Public License v3.0, https://www.gnu.org/licenses/lgpl-3.0.html
- **How we meet the license:** GiesChat uses heic-to unmodified. It's loaded as a separate file (`import('heic-to')` in `client/src/utils/heicConverter.ts`), so it can be replaced with another build of the library. Its source is available at the link above.

## sharp and libvips (Apache-2.0, LGPL-3.0-or-later)

- **What they do:** server-side image processing.
- **Source:** https://github.com/lovell/sharp, by Lovell Fuller (Apache-2.0). Its prebuilt binaries include [libvips](https://github.com/libvips/libvips) (LGPL-3.0-or-later).
- These run only on our server and aren't distributed to users.

## caniuse-lite (CC-BY-4.0)

- **What it does:** browser-support data used at build time to target browsers.
- **Source:** https://github.com/browserslist/caniuse-lite. The data is from [Can I use](https://caniuse.com) by Alexis Deveria.
- **License:** Creative Commons Attribution 4.0, https://creativecommons.org/licenses/by/4.0/

## @codesandbox/nodebox (Sustainable Use License 1.0)

- **What it does:** comes in with the Artifacts preview (`@codesandbox/sandpack-react`), which runs code previews in the browser.
- **Source:** https://github.com/codesandbox/nodebox-runtime, by CodeSandbox.
- **License:** the Sustainable Use License. It's source-available, not open source, and allows use only for internal business purposes, or for non-commercial or personal use. GiesChat is offered free of charge, for teaching and research at the University of Illinois. *Whether that's within the license is pending a decision from the project leads.*
