# Legacy Compat

A [Decky Loader](https://github.com/SteamDeckHomebrew/decky-loader) v4 plugin that keeps some
webpack-era plugins working on the Steam client's Vite UI (the Steam beta from late 2026).

Decky v4 already runs most old plugins. The ones that break usually look up Steam internals by
searching module exports, and under Vite most of those internals are module-local variables.

## What it does

* **Scope fallback:** wraps `window.DFL` so that `findModule`, `findModuleChild`,
  `findModuleByExport`, `findModuleExport` and `findModuleDetailsByExport` retry against the module
  scopes Decky v4 resolves when nothing matches in the exports. Every fallback hit is logged with
  the plugin that made the call.
* **Recreated modules:** registers modules shaped the way common copied snippets expect. Right now
  that's the `().LibraryContextMenu` lookup (SteamGridDB, Decky Metadata, ProtonDB Badges and
  others), backed by Steam's real context menu class.
* **Reloads:** plugins load in parallel, so ones that failed before the shim was in place are
  reloaded once each.

The panel in the Quick Access Menu shows which shims are active, which plugins were reloaded and
which plugins used the fallback.

## Limits

A lookup by a string that no longer exists anywhere in Steam's code can't be fixed by a fallback;
it needs a recreated module or a fix in the plugin. A fallback match comes from a module scope
instead of exports, so a loose filter can match the wrong thing. Check the log if a plugin acts
oddly.

## Building

```sh
pnpm install
pnpm build
```

Copy `dist/`, `main.py`, `plugin.json`, `package.json` and `LICENSE` into
`~/homebrew/plugins/Legacy Compat` and restart Decky.

## License

BSD 3-Clause, see [LICENSE](LICENSE).
