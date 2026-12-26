# The blood-rpc website

A landing page and a guide, written as plain files by a Blood program. Run these from the root of the repository:

```sh
blood run site.preview.main   # builds the site and serves it at http://127.0.0.1:4321
blood run site.main           # rebuild dist/, which is committed and deployed as-is
```

- The guide and most code samples come from the repository's [`README.md`](../../README.md), so edit them there. `blood test` fails if the site can't find a sample it needs.
- `templates/` holds the HTML, with `{{name}}` holes that `pages.blood` fills. `public/` is copied as it is.
- Links are relative, so `dist/` works at any address, including a subfolder.
- `dist/` is committed and deployed as-is; CI rebuilds it and fails if the committed copy is stale.
- The fonts keep their own licenses: Atkinson is under the SIL Open Font License, Go Mono under a BSD license. Both are in [`LICENSE.txt`](public/fonts/LICENSE.txt).
- Benchmark numbers and scenario charts come from [`blood-bench/results/latest.json`](../../blood-bench/results/latest.json); edit nothing by hand. The `todos.watch` stream chart appears only when the results include a `stream` scenario.
- Canonical links, Open Graph and Twitter tags, JSON-LD, `robots.txt` and `sitemap.xml` all derive from `ORIGIN` in [`pages.blood`](pages.blood). Update it if the site moves to a custom domain.
- `public/og.png` is the 1200×630 social preview card. Its source is [`og-card.html`](og-card.html), rendered at that size with headless Chrome.
- Each page also has a Markdown twin for agents: `index.md`, `guide/index.md` and `guide.md`. `llms.txt` and `llms-full.txt` index them, HTML links to them with `rel="alternate" type="text/markdown"`, and `_headers` adds the matching headers and canonical/noindex rules for Cloudflare static assets. `preview.blood` also negotiates `Accept: text/markdown` on the HTML page URLs.
