# The blood-rpc website

A landing page and a guide, written as plain files by a Blood program. Run these from the root of the repository:

```sh
blood run site.preview.main   # builds the site and serves it at http://127.0.0.1:4321
blood run site.main           # only writes dist/, to put on a host
```

- The guide and most code samples come from the repository's [`README.md`](../../README.md), so edit them there. `blood test` fails if the site can't find a sample it needs.
- `templates/` holds the HTML, with `{{name}}` holes that `pages.blood` fills. `public/` is copied as it is.
- Links are relative, so `dist/` works at any address, including a subfolder.
- The fonts are under the [SIL Open Font License](public/fonts/LICENSE.txt).
