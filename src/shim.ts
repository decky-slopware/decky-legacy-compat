import { fakeRenderComponent } from "@decky/ui";

// Internals of Decky v4's Vite module system. None of this is public API.
type Module = Record<string, any>;
type Filter = (value: any, key?: string) => unknown;

interface DFLModules {
  modules: Map<string, Module>;
  moduleScopes: Map<string, Module>;
}

interface LoadedPlugin {
  name: string;
  version?: string;
  loadType?: number;
  content?: { type?: { name?: string } };
}

interface PluginLoader {
  plugins: LoadedPlugin[];
  importPlugin(name: string, version?: string, loadType?: number): Promise<void>;
  importReactPlugin(name: string, version?: string, loadType?: number, timeoutMS?: number): Promise<void>;
}

declare global {
  interface Window {
    DFL: Module;
    DFLModules: DFLModules;
    DeckyPluginLoader: PluginLoader;
    __legacyCompatOriginalDFL?: Module;
  }
}

const SELF = "Legacy Compat";
const PREFIX = "legacy-compat#";

export interface Status {
  shims: Record<string, boolean>;
  fallbackHits: { finder: string; plugin: string }[];
  retried: Record<string, "pending" | "loaded" | "failed">;
}

export const status: Status = { shims: {}, fallbackHits: [], retried: {} };
const listeners = new Set<() => void>();

export function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

function changed() {
  for (const fn of listeners) fn();
}

function log(...args: unknown[]) {
  console.log("[Legacy Compat]", ...args);
}

function callerPlugin(): string {
  const stack = new Error().stack ?? "";
  for (const m of stack.matchAll(/\/plugins\/([^/]+)\/dist\/|legacy_plugin\/([^/]+)\//g)) {
    const name = decodeURIComponent(m[1] ?? m[2]);
    if (name !== SELF) return name;
  }
  return "unknown";
}

// filters written for webpack exports throw on half the scope vars, keep quiet
function tryFilter(filter: Filter, value: unknown, key?: string) {
  try {
    return filter(value, key);
  } catch {
    return undefined;
  }
}

function scopeDetailsByVar(filter: Filter, minVars?: number): [Module?, any?, string?, string?] {
  for (const [id, scope] of window.DFLModules.moduleScopes) {
    if (!scope || (minVars && Object.keys(scope).length < minVars)) continue;
    for (const key in scope) {
      const value = scope[key];
      if (value && tryFilter(filter, value, key)) return [scope, value, key, id];
    }
  }
  return [undefined, undefined, undefined, undefined];
}

function noteFallback(finder: string) {
  const plugin = callerPlugin();
  log(`${finder} missed in exports, matched a module scope (from ${plugin})`);
  status.fallbackHits.push({ finder, plugin });
  changed();
}

// Legacy finders only look at exports. Under Vite most internals are module
// locals, so on a miss retry against the module scopes Decky resolved.
function makeShimDFL(original: Module): Module {
  const detailsByExport = (filter: Filter, minExports?: number) => {
    const res = original.findModuleDetailsByExport(filter, minExports);
    if (res?.[0]) return res;
    const scoped = scopeDetailsByVar(filter, minExports);
    if (scoped[0]) noteFallback("findModuleByExport");
    return scoped;
  };

  const overrides: Module = {
    findModuleDetailsByExport: detailsByExport,
    findModuleByExport: (filter: Filter, minExports?: number) => detailsByExport(filter, minExports)[0],
    findModuleExport: (filter: Filter, minExports?: number) => detailsByExport(filter, minExports)[1],
    findModule: (filter: Filter) => {
      const res = original.findModule(filter);
      if (res) return res;
      for (const scope of window.DFLModules.moduleScopes.values()) {
        if (scope && tryFilter(filter, scope)) {
          noteFallback("findModule");
          return scope;
        }
      }
      return undefined;
    },
    findModuleChild: (filter: Filter) => {
      const res = original.findModuleChild(filter);
      if (res) return res;
      for (const scope of window.DFLModules.moduleScopes.values()) {
        const hit = scope && tryFilter(filter, scope);
        if (hit) {
          noteFallback("findModuleChild");
          return hit;
        }
      }
      return undefined;
    },
  };

  const shim: Module = Object.create(null);
  for (const key of Object.keys(original)) {
    const desc = key in overrides ? { value: overrides[key] } : { get: () => original[key] };
    Object.defineProperty(shim, key, { enumerable: true, ...desc });
  }
  Object.defineProperty(shim, Symbol.toStringTag, { value: "Module" });
  return shim;
}

interface LegacyShim {
  id: string;
  resolve(): Module | undefined;
}

// Modules that webpack-era lookups expect to find but that no longer exist
// as exports. Each one recreates the shape the copied snippets index into.
const legacyShims: LegacyShim[] = [
  {
    // findModuleByExport(e => e.toString().includes("().LibraryContextMenu")), then the
    // sibling export mentioning "navigator:" is fake-rendered to get the class.
    // Copied into SteamGridDB, Decky Metadata, ProtonDB Badges and others.
    id: "LibraryContextMenu",
    resolve() {
      const [scope, menuClass] = scopeDetailsByVar(
        (v) => v?.prototype?.BuildManageSubmenu && v.prototype.GetTargetApps,
      );
      if (!scope || !menuClass?.name) return undefined;
      const wrapper = Object.values(scope).find((v) => {
        if (typeof v !== "function" || v.prototype?.render) return false;
        const src = Function.prototype.toString.call(v);
        return src.length < 400 && src.includes("navigator:") && src.includes(`(${menuClass.name},`);
      });
      if (!wrapper || fakeRenderComponent(wrapper)?.type !== menuClass) return undefined;
      const lookup = () => undefined;
      lookup.toString = () => "()=>(0,legacyCompat.A)().LibraryContextMenu";
      return { LibraryContextMenuLookup: lookup, LibraryContextMenu: wrapper };
    },
  },
];

function applyShims() {
  for (const shim of legacyShims) {
    let mod: Module | undefined;
    try {
      mod = shim.resolve();
    } catch (e) {
      log(`resolving ${shim.id} threw`, e);
    }
    status.shims[shim.id] = !!mod;
    if (mod) {
      window.DFLModules.modules.set(PREFIX + shim.id, mod);
      log(`registered legacy module ${shim.id}`);
    } else {
      log(`no Vite equivalent found for ${shim.id}`);
    }
  }
}

const isFailed = (p: LoadedPlugin) => p.content?.type?.name === "TheError";
const findPlugin = (name: string) => window.DeckyPluginLoader.plugins.find((p) => p.name === name);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let retryChain = Promise.resolve();

// one at a time: importPlugin returns early, before loading, when Decky's reload lock is held
function retry(p: LoadedPlugin) {
  if (p.name === SELF || p.name in status.retried) return;
  status.retried[p.name] = "pending";
  changed();
  retryChain = retryChain.then(async () => {
    log(`reloading ${p.name}, it failed before the shims were in place`);
    try {
      await window.DeckyPluginLoader.importPlugin(p.name, p.version, p.loadType);
    } catch (e) {
      log(`reload of ${p.name} threw`, e);
    }
    for (let i = 0; i < 100 && findPlugin(p.name) === p; i++) await sleep(100);
    const now = findPlugin(p.name);
    status.retried[p.name] = now && now !== p && !isFailed(now) ? "loaded" : "failed";
    changed();
  });
}

let originalImportReact: PluginLoader["importReactPlugin"] | undefined;

export function install() {
  if (!window.DFLModules?.moduleScopes) {
    log("not a Vite Decky frontend, nothing to do");
    return;
  }
  // a debug hot reload runs install() again on top of the previous shim
  const original = (window.__legacyCompatOriginalDFL ??= window.DFL);
  applyShims();
  window.DFL = makeShimDFL(original);
  changed();

  // plugins load in parallel with this one, so catch the ones still in flight too
  const loader = window.DeckyPluginLoader;
  originalImportReact = loader.importReactPlugin;
  loader.importReactPlugin = async function (name, ...rest) {
    await originalImportReact!.call(this, name, ...rest);
    const p = this.plugins.find((q) => q.name === name);
    if (p && isFailed(p)) retry(p);
  };
  for (const p of [...loader.plugins]) if (isFailed(p)) retry(p);
}

export function uninstall() {
  if (originalImportReact) window.DeckyPluginLoader.importReactPlugin = originalImportReact;
  if (window.__legacyCompatOriginalDFL) {
    window.DFL = window.__legacyCompatOriginalDFL;
    delete window.__legacyCompatOriginalDFL;
  }
  for (const shim of legacyShims) window.DFLModules?.modules.delete(PREFIX + shim.id);
}
