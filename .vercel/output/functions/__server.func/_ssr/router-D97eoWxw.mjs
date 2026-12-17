import { o as __toESM } from "../_runtime.mjs";
import { Wt as require_react, _ as createRootRoute, d as HeadContent, g as createFileRoute, h as lazyRouteComponent, m as Outlet, p as createRouter, u as Scripts, v as useRouter, y as require_jsx_runtime } from "../_libs/@tanstack/react-router+[...].mjs";
import { a as TriangleAlert } from "../_libs/lucide-react.mjs";
import { a as number, c as union, i as literal, l as unknown, n as _enum, o as object, r as discriminatedUnion, s as string, t as number$1 } from "../_libs/zod.mjs";
import { readFile, stat } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
// node_modules/.nitro/vite/services/ssr/assets/router-D97eoWxw.js
var import_jsx_runtime = require_jsx_runtime();
var import_react = /* @__PURE__ */ __toESM(require_react());
var FALLBACK_MESSAGE = "An unexpected error occurred. Try reloading the page.";
function errorMessage(error) {
	if (error instanceof Error && error.message) return error.message;
	if (typeof error === "string" && error) return error;
	return FALLBACK_MESSAGE;
}
function AppErrorComponent({ error }) {
	return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("main", {
		className: "flex min-h-screen flex-col items-center justify-center gap-3 px-6 text-center bg-zinc-50 text-zinc-900 dark:bg-zinc-950 dark:text-zinc-50",
		children: [
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
				className: "text-red-500",
				"aria-hidden": "true",
				children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(TriangleAlert, {
					className: "size-10",
					strokeWidth: 2
				})
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)("h1", {
				className: "text-lg font-semibold",
				children: "Something went wrong"
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
				className: "max-w-md text-sm break-words text-zinc-500 dark:text-zinc-400",
				children: errorMessage(error)
			})
		]
	});
}
/**
* Path-based preview hosts serve the dev server under `/{port_id}/` and strip
* that prefix before forwarding, so SSR sees `/` while the browser URL keeps the
* prefix. TanStack Start resets `basepath` on hydration, so a `rewrite` keeps
* client routing and generated links aligned with the public URL.
*/
var PATH_BASED_PREVIEW_HOSTS = /* @__PURE__ */ new Set([
	"preview.grok.genai.mil",
	"preview.grok.mil",
	"preview.grokgsac.com"
]);
var PORT_ID_PREFIX = /^\/hds-[a-z0-9]+-\d+-[a-z0-9]+(?=\/|$)/i;
function previewPathPrefix(hostname, pathname) {
	if (!PATH_BASED_PREVIEW_HOSTS.has(hostname.toLowerCase())) return void 0;
	return PORT_ID_PREFIX.exec(pathname)?.[0];
}
function prefixRewrite(prefix) {
	return {
		input: ({ url }) => {
			if (url.pathname === prefix) url.pathname = "/";
			else if (url.pathname.startsWith(`${prefix}/`)) url.pathname = url.pathname.slice(prefix.length);
			return url;
		},
		output: ({ url }) => {
			url.pathname = `${prefix}${url.pathname}`;
			return url;
		}
	};
}
function previewPathRewrite() {
	if (typeof window === "undefined") return void 0;
	const prefix = previewPathPrefix(window.location.hostname, window.location.pathname);
	return prefix ? prefixRewrite(prefix) : void 0;
}
/**
* App-wide client provider mounted once near the root (in `src/routes/__root.tsx`):
*
*   <AuthProvider><Outlet /></AuthProvider>
*
* Better Auth's React client (`@/lib/auth/client`) needs NO context provider —
* its `useSession()` works standalone — so this is a passthrough today. It's
* kept as the single, stable mount point for any future client-side providers
* (e.g. a toast or theme provider) without churning the root shell.
*/
function AuthProvider({ children }) {
	return /* @__PURE__ */ (0, import_jsx_runtime.jsx)(import_jsx_runtime.Fragment, { children });
}
var CONNECTOR_TOKEN_READY_EVENT = "grok:connector-token-ready";
function isGrokEmbedderOrigin(origin) {
	try {
		const url = new URL(origin);
		if (url.protocol !== "https:" && url.protocol !== "http:") return false;
		const host = url.hostname.toLowerCase();
		if (host === "grok.com" || host.endsWith(".grok.com")) return true;
		if (host === "localhost" || host === "127.0.0.1" || host === "[::1]") return true;
		return false;
	} catch {
		return false;
	}
}
function isSandboxPreviewGuestHost(hostname) {
	const host = hostname.toLowerCase();
	return host === "grok-sandbox.com" || host.endsWith(".grok-sandbox.com");
}
function isRemintPreviewPair(guestHost, parentHost) {
	const guest = guestHost.toLowerCase();
	const parent = parentHost.toLowerCase();
	const i = guest.indexOf(".preview.");
	if (i <= 0) return false;
	const label = guest.slice(0, i);
	const rest = guest.slice(i + 9);
	if (label.includes(".") || !rest.includes(".")) return false;
	return parent === rest || parent === `grok.${rest}`;
}
function resolveParentEmbedderOrigin(parentIsSelf, referrer, ancestorOrigin, guestHostname = "") {
	if (parentIsSelf) return null;
	for (const candidate of [referrer, ancestorOrigin ?? ""].filter(Boolean)) try {
		const url = new URL(candidate.includes("://") ? candidate : `https://${candidate}`);
		if (url.protocol !== "https:" && url.protocol !== "http:") continue;
		if (isGrokEmbedderOrigin(url.origin)) return url.origin;
		if (isSandboxPreviewGuestHost(guestHostname) || isRemintPreviewPair(guestHostname, url.hostname)) return url.origin;
	} catch {}
	return null;
}
/**
* Guest side of the grok-web ↔ sandbox preview postMessage bridge.
*
* Activates only when this page is framed by an allowlisted Grok embedder.
* Top-level runs (download/export, local `npm run dev`, deployed sites) noop.
*/
var PREVIEW_BRIDGE_CHANNEL = "grok-preview-bridge";
var EnvelopeSchema = object({
	channel: literal(PREVIEW_BRIDGE_CHANNEL),
	version: number().int().positive(),
	type: string().min(1)
});
var HelloSchema = EnvelopeSchema.extend({ type: literal("hello") });
var NavigateSchema = EnvelopeSchema.extend({
	type: literal("navigate"),
	path: string().min(1)
});
var HistorySchema = EnvelopeSchema.extend({
	type: literal("history"),
	delta: union([literal(-1), literal(1)])
});
var ConnectorTokenReadySchema = EnvelopeSchema.extend({ type: literal("connector-token-ready") });
function isSafeBridgePath(path) {
	if (!path.startsWith("/") || path.startsWith("//") || path.includes("\\")) return false;
	try {
		return new URL(path, "https://preview.invalid").origin === "https://preview.invalid";
	} catch {
		return false;
	}
}
/**
* Origin of the Grok embedder framing this page, or null when the page runs
* top-level (download/export, local `npm run dev`, deployed sites) or under a
* non-Grok parent. Client-only; null during SSR.
*/
function resolveCurrentEmbedderOrigin() {
	if (typeof window === "undefined") return null;
	const ancestorOrigin = typeof location.ancestorOrigins !== "undefined" && location.ancestorOrigins.length > 0 ? location.ancestorOrigins[0] : null;
	return resolveParentEmbedderOrigin(window.parent === window, document.referrer, ancestorOrigin, window.location.hostname);
}
/**
* Install host↔guest messaging. Returns a dispose function.
* Noops (returns a no-op dispose) when not embedded under a Grok parent.
*/
function installPreviewHostBridge(options = {}) {
	const parentOrigin = resolveCurrentEmbedderOrigin();
	if (parentOrigin === null) return () => {};
	const ROOT_STATE_KEY = "__grokPreviewBridgeRoot";
	const originalPushState = window.history.pushState.bind(window.history);
	const originalReplaceState = window.history.replaceState.bind(window.history);
	const isAtHistoryRoot = () => {
		const state = window.history.state;
		return Boolean(state && typeof state === "object" && state[ROOT_STATE_KEY] === true);
	};
	try {
		const current = window.history.state;
		if (!(current !== null && typeof current === "object" && Object.prototype.hasOwnProperty.call(current, ROOT_STATE_KEY))) {
			const isRoot = window.history.length <= 1;
			originalReplaceState(current && typeof current === "object" ? {
				...current,
				[ROOT_STATE_KEY]: isRoot
			} : { [ROOT_STATE_KEY]: isRoot }, "", window.location.href);
		}
	} catch {}
	const post = (message) => {
		window.parent.postMessage(message, parentOrigin);
	};
	const reportLocation = () => {
		post({
			channel: PREVIEW_BRIDGE_CHANNEL,
			version: 1,
			type: "location",
			path: window.location.pathname || "/",
			search: window.location.search,
			hash: window.location.hash
		});
	};
	const reportRoutes = () => {
		const paths = options.getRoutePaths?.() ?? [];
		post({
			channel: PREVIEW_BRIDGE_CHANNEL,
			version: 1,
			type: "routes",
			paths
		});
	};
	const defaultNavigate = (path) => {
		if (!isSafeBridgePath(path)) return;
		try {
			const url = new URL(path, window.location.origin);
			if (url.origin !== window.location.origin) return;
			const next = `${url.pathname}${url.search}${url.hash}`;
			window.history.pushState(window.history.state, "", next);
			window.dispatchEvent(new PopStateEvent("popstate", { state: window.history.state }));
		} catch {}
	};
	const navigate = (path) => {
		if (!isSafeBridgePath(path)) return;
		if (options.navigate) {
			options.navigate(path);
			return;
		}
		defaultNavigate(path);
	};
	const announce = () => {
		reportLocation();
		reportRoutes();
		post({
			channel: PREVIEW_BRIDGE_CHANNEL,
			version: 1,
			type: "ready"
		});
	};
	const onHello = (data) => {
		if (!HelloSchema.safeParse(data).success) return;
		announce();
	};
	const onNavigate = (data) => {
		const parsed = NavigateSchema.safeParse(data);
		if (!parsed.success) return;
		navigate(parsed.data.path);
		queueMicrotask(reportLocation);
	};
	const onHistory = (data) => {
		const parsed = HistorySchema.safeParse(data);
		if (!parsed.success) return;
		if (parsed.data.delta === -1 && isAtHistoryRoot()) return;
		window.history.go(parsed.data.delta);
	};
	const onConnectorTokenReady = (data) => {
		if (!ConnectorTokenReadySchema.safeParse(data).success) return;
		window.dispatchEvent(new Event(CONNECTOR_TOKEN_READY_EVENT));
	};
	const hostMessageHandlers = /* @__PURE__ */ new Map([
		["hello", onHello],
		["navigate", onNavigate],
		["history", onHistory],
		["connector-token-ready", onConnectorTokenReady]
	]);
	const onMessage = (event) => {
		if (event.source !== window.parent) return;
		if (event.origin !== parentOrigin) return;
		const envelope = EnvelopeSchema.safeParse(event.data);
		if (!envelope.success || envelope.data.version !== 1) return;
		hostMessageHandlers.get(envelope.data.type)?.(event.data);
	};
	const onPopState = () => {
		reportLocation();
	};
	const onHashChange = () => {
		reportLocation();
	};
	window.history.pushState = (data, unused, url) => {
		const next = data && typeof data === "object" ? {
			...data,
			[ROOT_STATE_KEY]: false
		} : data;
		originalPushState(next, unused, url);
		reportLocation();
	};
	window.history.replaceState = (data, unused, url) => {
		const next = isAtHistoryRoot() ? {
			...data && typeof data === "object" ? data : {},
			[ROOT_STATE_KEY]: true
		} : data;
		originalReplaceState(next, unused, url);
		reportLocation();
	};
	window.addEventListener("message", onMessage);
	window.addEventListener("popstate", onPopState);
	window.addEventListener("hashchange", onHashChange);
	announce();
	return () => {
		window.removeEventListener("message", onMessage);
		window.removeEventListener("popstate", onPopState);
		window.removeEventListener("hashchange", onHashChange);
		window.history.pushState = originalPushState;
		window.history.replaceState = originalReplaceState;
	};
}
/** Collect static path patterns from a TanStack route tree (best-effort). */
function collectRoutePathsFromTree(routeTree) {
	const paths = /* @__PURE__ */ new Set();
	const walk = (node) => {
		if (!node || typeof node !== "object") return;
		const record = node;
		const full = typeof record.fullPath === "string" ? record.fullPath : typeof record.path === "string" ? record.path : null;
		if (full !== null && full !== "") paths.add(full.startsWith("/") ? full : `/${full}`);
		else if (full === "") paths.add("/");
		const children = record.children;
		if (Array.isArray(children)) for (const child of children) walk(child);
		else if (children && typeof children === "object") for (const child of Object.values(children)) walk(child);
	};
	walk(routeTree);
	return [...paths];
}
/**
* Mount once in `__root.tsx` so the Grok preview chrome can drive navigation
* (and later receive registered routes). Noops when the app is not embedded.
*/
function PreviewHostBridge() {
	const router = useRouter();
	(0, import_react.useEffect)(() => {
		return installPreviewHostBridge({
			navigate: (path) => {
				router.history.push(path);
			},
			getRoutePaths: () => collectRoutePathsFromTree(router.routeTree)
		});
	}, [router]);
	return null;
}
var styles_default = "/assets/styles-CtqJ72pK.css";
var APP_NAME = "Nock";
var Route$4 = createRootRoute({
	head: () => ({
		meta: [
			{ charSet: "utf-8" },
			{
				name: "viewport",
				content: "width=device-width, initial-scale=1, viewport-fit=cover"
			},
			{ title: APP_NAME },
			{
				name: "description",
				content: "Private messages, voice, and video. No phone number — a username, a device key, and a permanent 4-digit code."
			},
			{
				name: "theme-color",
				content: "#121412"
			}
		],
		links: [
			{
				rel: "icon",
				type: "image/svg+xml",
				href: "/favicon.svg"
			},
			{
				rel: "preconnect",
				href: "https://fonts.googleapis.com"
			},
			{
				rel: "preconnect",
				href: "https://fonts.gstatic.com",
				crossOrigin: "anonymous"
			},
			{
				rel: "stylesheet",
				href: "https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,500;9..144,560&family=Outfit:wght@400;500;600&display=swap"
			},
			{
				rel: "stylesheet",
				href: styles_default
			},
			{
				rel: "manifest",
				href: "/__grok/manifest.webmanifest"
			},
			{
				rel: "apple-touch-icon",
				href: "/__grok/icon-180.png"
			}
		]
	}),
	component: () => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("html", {
		lang: "en",
		suppressHydrationWarning: true,
		children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("head", { children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(HeadContent, {}) }), /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("body", { children: [
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)("script", { dangerouslySetInnerHTML: { __html: `if(/NockAndroid\\//.test(navigator.userAgent))document.documentElement.dataset.nockApp="1"` } }),
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)(PreviewHostBridge, {}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)(AuthProvider, { children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Outlet, {}) }),
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Scripts, {})
		] })]
	})
});
var $$splitComponentImporter = () => import("./routes-BppYtZa2.mjs");
var Route$3 = createFileRoute("/")({ component: lazyRouteComponent($$splitComponentImporter, "component") });
var root = existsSync("/workspace/android") ? "/workspace" : path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
var template = path.join(root, "artifacts/Nock.apk");
var fallback = path.join(root, "public/nock.apk");
var buildTools = "/opt/android-sdk/build-tools/35.0.1";
var keystore = path.join(root, "android/keystore/nock-release.jks");
var propsPath = path.join(root, "android/keystore/keystore.properties");
function header(headers, name) {
	if (!headers) return "";
	if (typeof headers.get === "function") return String(headers.get(name) ?? "");
	const value = headers[name] ?? headers[name.toLowerCase()];
	if (Array.isArray(value)) return String(value[0] ?? "");
	return String(value ?? "");
}
function parseOrigin(value) {
	try {
		const url = new URL(String(value || ""));
		if (url.protocol !== "https:" && url.protocol !== "http:") return "";
		if (url.username || url.password) return "";
		const name = url.hostname.toLowerCase();
		if (!/^[a-z0-9.-]+$/.test(name) || !name.includes(".")) return "";
		if (name === "localhost" || name.endsWith(".local") || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(name)) return "";
		return url.origin;
	} catch {
		return "";
	}
}
function previewOrigin() {
	const env = process.env.NOCK_SITE_ORIGIN || process.env.VITE_PUBLIC_HOSTNAME || "";
	const fromEnv = parseOrigin(env.startsWith("http") ? env : env ? `https://${env}` : "");
	if (fromEnv) return fromEnv;
	if (process.env.VERCEL_ENV === "production" || process.env.NOCK_PUBLISH === "1") return "https://nockmsg.grok.me";
	try {
		const host = [...readFileSync("/tmp/preview-proxy.log", "utf8").matchAll(/Host: ([a-z0-9.-]+\.grok-sandbox\.com)/g)].at(-1)?.[1] ?? "";
		return host ? `https://${host}` : "";
	} catch {
		return "";
	}
}
function originFromRequest(url, headers) {
	const query = String(url ?? "").split("?")[1] ?? "";
	const fromSite = parseOrigin(new URLSearchParams(query).get("site"));
	if (fromSite) return fromSite;
	const referer = parseOrigin(header(headers, "referer"));
	if (referer) return referer;
	return requestOrigin(headers) || previewOrigin();
}
function requestOrigin(headers) {
	const host = (header(headers, "x-forwarded-host") || header(headers, "host")).split(",")[0].trim().toLowerCase();
	const proto = header(headers, "x-forwarded-proto").split(",")[0].trim().toLowerCase() === "http" ? "http" : "https";
	if (!/^[a-z0-9.-]+(?::\d{2,5})?$/.test(host)) return "";
	const name = host.split(":")[0] ?? "";
	if (!name.includes(".") || name === "localhost" || name.endsWith(".local")) return "";
	if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(name)) return "";
	return `${proto}://${host}`;
}
function templateApk() {
	if (existsSync(template)) return template;
	if (existsSync(fallback)) return fallback;
	return "";
}
function apkForOrigin(origin) {
	const base = templateApk();
	if (!base) return "";
	if (!origin || !existsSync(path.join(buildTools, "apksigner")) || !existsSync(keystore)) return fallback || base;
	const stamp = `${origin}:${statSync(base).mtimeMs}`;
	const id = createHash("sha256").update(stamp).digest("hex").slice(0, 16);
	const out = path.join(tmpdir(), `nock-${id}.apk`);
	if (existsSync(out)) return out;
	if (!stampApk(base, out, origin)) return fallback || base;
	return out;
}
function stampApk(base, out, origin) {
	const work = path.join(tmpdir(), `nock-stamp-${idSafe(origin)}`);
	mkdirSync(work, { recursive: true });
	const unpacked = path.join(work, "unaligned.apk");
	const aligned = path.join(work, "aligned.apk");
	if (spawnSync("python3", [
		"-c",
		`
import zipfile, sys
src, dest, origin = sys.argv[1:]
with zipfile.ZipFile(src) as zin, zipfile.ZipFile(dest, "w") as zout:
    for item in zin.infolist():
        if item.filename.startswith("META-INF/"):
            continue
        data = zin.read(item.filename)
        if item.filename == "assets/www/index.html":
            data = data.decode("utf-8").replace("NOCK_SITE_ORIGIN", origin).encode("utf-8")
        zout.writestr(item, data)
`,
		base,
		unpacked,
		origin
	], { encoding: "utf8" }).status !== 0) return false;
	if (spawnSync(path.join(buildTools, "zipalign"), [
		"-f",
		"-P",
		"16",
		"4",
		unpacked,
		aligned
	]).status !== 0) return false;
	const props = readFileSync(propsPath, "utf8");
	const storePass = props.match(/^storePassword=(.*)$/m)?.[1] ?? "";
	const keyPass = props.match(/^keyPassword=(.*)$/m)?.[1] ?? "";
	return spawnSync(path.join(buildTools, "apksigner"), [
		"sign",
		"--ks",
		keystore,
		"--ks-key-alias",
		"nock",
		"--ks-pass",
		`pass:${storePass}`,
		"--key-pass",
		`pass:${keyPass}`,
		"--out",
		out,
		aligned
	]).status === 0 && existsSync(out);
}
function idSafe(value) {
	return value.replace(/[^a-z0-9]+/gi, "").slice(0, 24) || "site";
}
async function readApk(request) {
	const stamped = apkForOrigin(originFromRequest(request.url, request.headers));
	const paths = stamped ? [
		stamped,
		"public/nock.apk",
		"nock.apk"
	] : ["public/nock.apk", "nock.apk"];
	for (const path of paths) try {
		const info = await stat(path);
		if (!info.isFile() || info.size < 1e3) continue;
		return await readFile(path);
	} catch {
		continue;
	}
	return null;
}
var Route$2 = createFileRoute("/api/android")({ server: { handlers: { GET: async ({ request }) => {
	const bytes = await readApk(request);
	if (!bytes) return new Response("Nock.apk is not on this site yet.", { status: 404 });
	const copy = new Uint8Array(bytes.byteLength);
	copy.set(bytes);
	return new Response(copy.buffer, { headers: {
		"content-type": "application/octet-stream",
		"content-disposition": "attachment; filename=\"Nock.apk\"",
		"content-length": String(bytes.byteLength),
		"cache-control": "no-store",
		"x-content-type-options": "nosniff"
	} });
} } } });
/**
* Migration bookkeeping shared by the two appliers — `scripts/migrate.mjs`
* (deploy, `readdir`) and `src/lib/db.ts` (PGLite preview, `import.meta.glob`).
*
* Applied files are keyed by BASENAME, so the same file applies once no matter
* which directory it is globbed from. That is what makes the auth schema safe to
* copy from `migrations/auth/` into `migrations/` when an app turns sign-in on:
* a database that already has `0001_auth.sql` will not re-run it.
*
* Neither applier descends into subdirectories, so `migrations/auth/*.sql` is
* out of scope for both until it is copied up.
*/
/**
* The `_migrations` key for a migration path (or bare filename).
* @param {string} path
* @returns {string}
*/
function migrationName(path) {
	return path.split("/").pop() ?? path;
}
/**
* @param {string} path
* @returns {boolean}
*/
function isMigrationFile(path) {
	return path.endsWith(".sql");
}
/**
* Migrations in `paths` that are not yet in `applied`, in apply order.
* Non-`.sql` entries (a `readdir` also yields `migrations/auth/`) are dropped.
* @param {Iterable<string>} paths
* @param {Iterable<string>} applied
* @returns {Array<{ name: string, path: string }>}
*/
function pendingMigrations(paths, applied) {
	const done = new Set(applied);
	return [...paths].filter(isMigrationFile).map((path) => ({
		name: migrationName(path),
		path
	})).sort((a, b) => a.name.localeCompare(b.name)).filter(({ name }) => !done.has(name));
}
var rawDatabaseUrl = typeof process !== "undefined" ? process.env.DATABASE_URL : void 0;
var databaseUrl = rawDatabaseUrl && rawDatabaseUrl.trim() ? rawDatabaseUrl : void 0;
/**
* Active backend: real **Neon** when `DATABASE_URL` is set (deployed / configured
* sandbox), otherwise a local embedded **PGLite** (Postgres compiled to WASM) so
* the app has a working database even with nothing configured — the live preview
* included. Swap in Neon later by just setting `DATABASE_URL`; no code changes.
*/
var dbSource = databaseUrl ? "neon" : "pglite";
/**
* Init state lives on globalThis as promises: dev HMR creates new instances of
* this module, and two instances racing module-level state would open a second
* pool or run two concurrent PGLite migration passes (whose duplicate
* `_migrations` insert rejects — and would get memoized, poisoning every later
* `getSql()`). A failed init clears its slot so the next call retries.
*/
var globalRef$2 = globalThis;
/**
* Result-type parity: Postgres sends every value as text plus a type OID — the
* JS value is the DRIVER's parsing choice, and pg and PGLite disagree (pg:
* int8 -> string, date -> local-midnight Date; PGLite: int8 -> BigInt, which
* JSON.stringify rejects, date -> UTC Date). Normalize both so preview and
* production return identical, JSON-safe shapes:
*   int8/bigint (incl. count(*)) -> number (past 2^53 loses precision — cast
*                                   `::text` if you ever need huge integers)
*   date                         -> 'YYYY-MM-DD' string
*   interval                     -> Postgres interval text
* numeric already comes back as a string on both (arbitrary precision).
*/
var OID_INT8 = 20;
var OID_DATE = 1082;
var OID_INTERVAL = 1186;
var identity = (v) => v;
/** Wrap a query runner in the tagged-template + `.query()` `Sql` surface. */
function toSql(run) {
	const sql = (async (strings, ...values) => {
		let text = strings[0];
		for (let i = 0; i < values.length; i += 1) text += `$${i + 1}${strings[i + 1]}`;
		return run(text, values);
	});
	sql.query = (text, params = []) => run(text, params);
	return sql;
}
function createNeonSql() {
	globalRef$2.__pgSqlPromise__ ??= (async () => {
		const { Pool, types } = await import("../_libs/pg.mjs");
		types.setTypeParser(OID_INT8, Number);
		types.setTypeParser(OID_DATE, identity);
		types.setTypeParser(OID_INTERVAL, identity);
		const pool = new Pool({ connectionString: databaseUrl });
		return toSql(async (text, params) => {
			return (await pool.query(text, params)).rows;
		});
	})().catch((err) => {
		globalRef$2.__pgSqlPromise__ = void 0;
		throw err;
	});
	return globalRef$2.__pgSqlPromise__;
}
async function createPgliteSql() {
	globalRef$2.__pgliteInstance__ ??= (async () => {
		const { PGlite } = await import("../_libs/electric-sql__pglite.mjs").then((n) => n.t);
		const pg = new PGlite({ parsers: {
			[OID_INT8]: Number,
			[OID_DATE]: identity,
			[OID_INTERVAL]: identity
		} });
		await pg.waitReady;
		await pg.exec("create table if not exists _migrations (name text primary key, applied_at timestamptz not null default now())");
		return pg;
	})().catch((err) => {
		globalRef$2.__pgliteInstance__ = void 0;
		throw err;
	});
	const pg = await globalRef$2.__pgliteInstance__;
	const migrate = async () => {
		const migrations = /* #__PURE__ */ Object.assign({});
		const done = (await pg.query("select name from _migrations")).rows.map((r) => r.name);
		for (const { name, path } of pendingMigrations(Object.keys(migrations), done)) await pg.transaction(async (tx) => {
			await tx.exec(migrations[path]);
			await tx.query("insert into _migrations (name) values ($1)", [name]);
		});
	};
	const pass = (globalRef$2.__pgliteMigrateChain__ ?? Promise.resolve()).catch(() => void 0).then(migrate);
	globalRef$2.__pgliteMigrateChain__ = pass;
	await pass;
	return toSql(async (text, params) => {
		return (await pg.query(text, params)).rows;
	});
}
var sqlPromise = null;
async function createSql() {
	if (typeof window !== "undefined") throw new Error("@/lib/db is server-only — call getSql() from a createServerFn handler or a server route loader, never from client code.");
	return dbSource === "neon" ? createNeonSql() : createPgliteSql();
}
/**
* Get the shared, **server-only** SQL client. Neon when `DATABASE_URL` is set,
* otherwise the local PGLite fallback. Memoized — safe to call per request.
*
* Schema comes from `migrations/*.sql`, auto-applied before the first query on
* both backends — define tables there, never inline in server functions.
*/
function getSql() {
	sqlPromise ??= createSql().catch((err) => {
		sqlPromise = null;
		throw err;
	});
	return sqlPromise;
}
/**
* Finish DB bootstrap before the server handles traffic.
*
* - **PGLite** (preview / no `DATABASE_URL`): open the in-memory DB and apply
*   `migrations/*.sql`. Idempotent — concurrent callers share one promise.
* - **Neon**: no-op (pool is created lazily on first query).
*
* Vite `configureServer` awaits this at dev startup; production imports of this
* module kick it off immediately (see bottom of file).
*/
function ensureDbReady() {
	if (dbSource !== "pglite") return Promise.resolve();
	return getSql().then(() => void 0);
}
var globalBoot = globalThis;
if (typeof window === "undefined" && dbSource === "pglite") globalBoot.__pgBootstrapPromise__ ??= ensureDbReady().catch((err) => {
	globalBoot.__pgBootstrapPromise__ = void 0;
	console.error("[db] PGLite bootstrap failed:", err);
	throw err;
});
var RELAY = "https://kvs.ix.workers.dev/nock-mesh-7f3c9a2e1b";
var LINK_MS = 9e5;
var MAIL_MS = 6048e5;
var RTC_MS = 6e4;
async function relayFetch(key, init) {
	try {
		return await fetch(`${RELAY}/${encodeURIComponent(key)}`, {
			...init,
			headers: {
				"user-agent": "NockSite/2.1.1",
				...init?.headers ?? {}
			}
		});
	} catch {
		return null;
	}
}
async function relayGet(key) {
	const res = await relayFetch(key);
	if (!res?.ok) return null;
	const text = await res.text();
	return text.length > 0 ? text : null;
}
async function relayPut(key, value) {
	return (await relayFetch(key, {
		method: "PUT",
		body: value
	}))?.ok === true;
}
async function relayReadDirectory(code) {
	const raw = await relayGet(`who-${code}`);
	if (!raw) return null;
	try {
		const row = JSON.parse(raw);
		if (!row?.username || !row.deviceId || !row.publicJwk?.x || !row.signJwk?.x) return null;
		return row;
	} catch {
		return null;
	}
}
async function relayWriteDirectory(code, row) {
	const existing = await relayReadDirectory(code);
	if (existing && existing.deviceId !== row.deviceId) return;
	await relayPut(`who-${code}`, JSON.stringify(row));
}
async function relayWriteLink(link, payload) {
	const raw = await relayGet(`link-${link}`);
	if (raw) try {
		const row = JSON.parse(raw);
		if (typeof row.exp === "number" && row.exp > Date.now() && row.payload !== payload) return false;
	} catch {
		return false;
	}
	return relayPut(`link-${link}`, JSON.stringify({
		exp: Date.now() + LINK_MS,
		payload
	}));
}
async function relayReadLink(link) {
	const raw = await relayGet(`link-${link}`);
	if (!raw) return null;
	try {
		const row = JSON.parse(raw);
		if (typeof row.exp !== "number" || row.exp <= Date.now() || typeof row.payload !== "string") return null;
		return row.payload;
	} catch {
		return null;
	}
}
async function relayWriteMail(toCode, envelope) {
	const raw = await relayGet(`box-${toCode}`);
	let rows = [];
	if (raw) try {
		const parsed = JSON.parse(raw);
		if (Array.isArray(parsed)) rows = parsed.filter((row) => row?.exp > Date.now() && row.envelope?.id);
	} catch {
		rows = [];
	}
	if (!rows.some((row) => row.envelope.id === envelope.id)) rows.push({
		exp: Date.now() + MAIL_MS,
		envelope
	});
	if (rows.length > 40) rows = rows.slice(-40);
	return relayPut(`box-${toCode}`, JSON.stringify(rows));
}
async function readRoom(room) {
	const raw = await relayGet(`rtc-${room}`);
	if (!raw) return {
		peers: [],
		signals: [],
		nextId: 1,
		rev: ""
	};
	try {
		const parsed = JSON.parse(raw);
		const now = Date.now();
		return {
			peers: Array.isArray(parsed.peers) ? parsed.peers.filter((peer) => peer?.id && peer.seen > now - 3e4) : [],
			signals: Array.isArray(parsed.signals) ? parsed.signals.filter((signal) => signal?.at > now - RTC_MS) : [],
			nextId: Number(parsed.nextId) > 0 ? Number(parsed.nextId) : 1,
			rev: typeof parsed.rev === "string" ? parsed.rev : ""
		};
	} catch {
		return {
			peers: [],
			signals: [],
			nextId: 1,
			rev: ""
		};
	}
}
async function writeRoom(room, state) {
	await relayPut(`rtc-${room}`, JSON.stringify(state));
}
async function updateRoom(room, mutate) {
	let latest = await readRoom(room);
	for (let attempt = 0; attempt < 6; attempt += 1) {
		const state = await readRoom(room);
		mutate(state);
		state.rev = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
		await writeRoom(room, state);
		latest = await readRoom(room);
		if (latest.rev === state.rev) return latest;
	}
	return latest;
}
async function relayTouchPeer(room, peer, name) {
	return updateRoom(room, (state) => {
		const now = Date.now();
		const existing = state.peers.find((row) => row.id === peer);
		if (existing) {
			existing.name = name;
			existing.seen = now;
		} else state.peers.push({
			id: peer,
			name,
			seen: now
		});
	});
}
async function relayLeavePeer(room, peer) {
	await updateRoom(room, (state) => {
		state.peers = state.peers.filter((row) => row.id !== peer);
	});
}
async function relayAddSignal(room, from, to, kind, payload) {
	await updateRoom(room, (state) => {
		const id = state.nextId;
		state.signals.push({
			id,
			from,
			to,
			kind,
			payload,
			at: Date.now()
		});
		state.nextId += 1;
		if (state.signals.length > 200) state.signals = state.signals.slice(-200);
	});
}
var CODE = string().regex(/^\d{4}$/);
var DEVICE = string().regex(/^[a-zA-Z0-9_-]{8,64}$/);
var USER = string().regex(/^[a-z0-9._]{3,18}$/);
var pubSchema = object({
	kty: literal("EC"),
	crv: literal("P-256"),
	x: string().min(8).max(128),
	y: string().min(8).max(128)
});
var registerSchema = object({
	op: literal("register"),
	code: CODE,
	username: USER,
	deviceId: DEVICE,
	publicJwk: pubSchema,
	signJwk: pubSchema
});
var touchSchema = object({
	op: literal("touch"),
	code: CODE,
	deviceId: DEVICE
});
var sendSchema = object({
	op: literal("send"),
	fromCode: CODE,
	deviceId: DEVICE,
	toCode: CODE,
	envelope: object({
		t: literal("msg"),
		id: string().regex(/^[a-zA-Z0-9_-]{6,40}$/),
		iv: string().min(8).max(64),
		ct: string().min(8).max(12e3),
		fromCode: CODE,
		fromName: string().min(1).max(32),
		fromPub: pubSchema,
		signPub: pubSchema,
		ts: number().int(),
		v: literal(2),
		sig: string().min(8).max(256)
	}).refine((env) => JSON.stringify(env).length <= 16e3, { message: "too large" })
});
var LINK_CODE = string().regex(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/);
var linkSchema = object({
	op: literal("link"),
	code: CODE,
	deviceId: DEVICE,
	id: string().regex(/^[a-f0-9]{32}$/),
	link: LINK_CODE,
	payload: string().min(20).max(5e5)
});
var installSchema = object({
	op: literal("install"),
	code: CODE,
	deviceId: DEVICE,
	installId: string().regex(/^[a-f0-9]{16}$/),
	name: string().min(1).max(32)
});
var forgetSchema = object({
	op: literal("forget"),
	code: CODE,
	deviceId: DEVICE,
	installId: string().regex(/^[a-f0-9]{16}$/)
});
var wipedSchema = object({
	op: literal("wiped"),
	code: CODE,
	deviceId: DEVICE,
	installId: string().regex(/^[a-f0-9]{16}$/)
});
var postSchema$1 = discriminatedUnion("op", [
	registerSchema,
	touchSchema,
	sendSchema,
	linkSchema,
	installSchema,
	forgetSchema,
	wipedSchema
]);
var globalRef$1 = globalThis;
function ensureSchema$1(sql) {
	globalRef$1.__nockSchemaPromise__ ??= (async () => {
		await sql.query(`CREATE TABLE IF NOT EXISTS nock_directory (
         code TEXT PRIMARY KEY,
         username TEXT NOT NULL UNIQUE,
         device_id TEXT NOT NULL,
         public_jwk TEXT NOT NULL,
         created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
         last_seen TIMESTAMPTZ NOT NULL DEFAULT now()
       )`);
		await sql.query(`CREATE TABLE IF NOT EXISTS nock_mail (
         id BIGSERIAL PRIMARY KEY,
         to_code TEXT NOT NULL,
         from_code TEXT NOT NULL,
         payload TEXT NOT NULL,
         created_at TIMESTAMPTZ NOT NULL DEFAULT now()
       )`);
		await sql.query(`CREATE INDEX IF NOT EXISTS nock_mail_inbox ON nock_mail (to_code, id)`);
		await sql.query(`CREATE TABLE IF NOT EXISTS nock_link (
         id TEXT PRIMARY KEY,
         payload TEXT NOT NULL,
         expires_at TIMESTAMPTZ NOT NULL
       )`);
		await sql.query(`CREATE TABLE IF NOT EXISTS nock_link_code (
         code TEXT PRIMARY KEY,
         link_id TEXT NOT NULL UNIQUE,
         created_at TIMESTAMPTZ NOT NULL DEFAULT now()
       )`);
		await sql.query(`CREATE TABLE IF NOT EXISTS nock_install (
         code TEXT NOT NULL,
         install_id TEXT NOT NULL,
         name TEXT NOT NULL,
         last_seen TIMESTAMPTZ NOT NULL DEFAULT now(),
         PRIMARY KEY (code, install_id)
       )`);
		await sql.query(`CREATE TABLE IF NOT EXISTS nock_revoke (
         code TEXT NOT NULL,
         install_id TEXT NOT NULL,
         revoked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
         PRIMARY KEY (code, install_id)
       )`);
		await sql.query(`CREATE TABLE IF NOT EXISTS nock_meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)`);
		if ((await sql.query(`SELECT v FROM nock_meta WHERE k = 'reset'`))[0]?.v !== "3") {
			await sql.query(`DELETE FROM nock_mail`);
			await sql.query(`DELETE FROM nock_link`);
			await sql.query(`DELETE FROM nock_directory`);
			await sql.query(`INSERT INTO nock_meta (k, v) VALUES ('reset', '3') ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v`);
		}
	})().catch((err) => {
		globalRef$1.__nockSchemaPromise__ = void 0;
		throw err;
	});
	return globalRef$1.__nockSchemaPromise__;
}
function json$1(body, status = 200) {
	return new Response(JSON.stringify(body), {
		status,
		headers: {
			"content-type": "application/json",
			"cache-control": "no-store",
			"access-control-allow-origin": "*",
			"access-control-allow-headers": "content-type",
			"access-control-allow-methods": "GET, POST, OPTIONS"
		}
	});
}
function duplicate(error) {
	const message = error instanceof Error ? error.message : String(error);
	return /duplicate|unique/i.test(message);
}
async function handleRegister(sql, msg) {
	const rows = await sql.query(`SELECT code, username, device_id FROM nock_directory WHERE code = $1 OR username = $2`, [msg.code, msg.username]);
	for (const row of rows) {
		if (row.code === msg.code && row.device_id === msg.deviceId) {
			await sql.query(`UPDATE nock_directory SET last_seen = now(), public_jwk = $2 WHERE code = $1`, [msg.code, JSON.stringify({
				enc: msg.publicJwk,
				sig: msg.signJwk
			})]);
			await relayWriteDirectory(msg.code, {
				username: msg.username,
				deviceId: msg.deviceId,
				publicJwk: msg.publicJwk,
				signJwk: msg.signJwk
			});
			return json$1({ ok: true });
		}
		if (row.code === msg.code) return json$1({ error: "code" }, 409);
		if (row.username === msg.username) return json$1({ error: "username" }, 409);
	}
	try {
		await sql.query(`INSERT INTO nock_directory (code, username, device_id, public_jwk)
       VALUES ($1, $2, $3, $4)`, [
			msg.code,
			msg.username,
			msg.deviceId,
			JSON.stringify({
				enc: msg.publicJwk,
				sig: msg.signJwk
			})
		]);
	} catch (error) {
		if (duplicate(error)) return json$1({ error: "username" }, 409);
		throw error;
	}
	await relayWriteDirectory(msg.code, {
		username: msg.username,
		deviceId: msg.deviceId,
		publicJwk: msg.publicJwk,
		signJwk: msg.signJwk
	});
	return json$1({ ok: true });
}
async function owns(sql, code, deviceId) {
	if ((await sql.query(`SELECT device_id FROM nock_directory WHERE code = $1`, [code]))[0]?.device_id === deviceId) return true;
	return (await relayReadDirectory(code))?.deviceId === deviceId;
}
async function handleGet$1(url) {
	const op = url.searchParams.get("op");
	const sql = await getSql();
	await ensureSchema$1(sql);
	if (op === "lookup") {
		const code = CODE.safeParse(url.searchParams.get("code"));
		if (!code.success) return json$1({ error: "invalid" }, 400);
		const row = (await sql.query(`SELECT username, public_jwk FROM nock_directory WHERE code = $1`, [code.data]))[0];
		if (!row) {
			const relay = await relayReadDirectory(code.data);
			if (!relay) return json$1({ error: "missing" }, 404);
			return json$1({
				code: code.data,
				username: relay.username,
				publicJwk: relay.publicJwk,
				signJwk: relay.signJwk
			});
		}
		await sql.query(`UPDATE nock_directory SET last_seen = now() WHERE code = $1`, [code.data]);
		let publicJwk = null;
		let signJwk = null;
		try {
			const parsed = JSON.parse(row.public_jwk);
			if (parsed && typeof parsed === "object" && parsed.enc && parsed.sig) {
				publicJwk = parsed.enc;
				signJwk = parsed.sig;
			} else if (parsed?.x) publicJwk = parsed;
		} catch {
			return json$1({ error: "missing" }, 404);
		}
		if (!publicJwk) return json$1({ error: "missing" }, 404);
		return json$1({
			code: code.data,
			username: row.username,
			publicJwk,
			signJwk
		});
	}
	if (op === "inbox") {
		const code = CODE.safeParse(url.searchParams.get("code"));
		const deviceId = DEVICE.safeParse(url.searchParams.get("device"));
		const since = number$1().int().min(0).safeParse(url.searchParams.get("since") ?? "0");
		if (!code.success || !deviceId.success || !since.success) return json$1({ error: "invalid" }, 400);
		if (!await owns(sql, code.data, deviceId.data)) return json$1({ error: "forbidden" }, 403);
		if (Math.random() < .05) await sql.query(`DELETE FROM nock_mail WHERE created_at < now() - interval '7 days'`);
		return json$1({ messages: (await sql.query(`SELECT id, payload FROM nock_mail WHERE to_code = $1 AND id > $2 ORDER BY id LIMIT 50`, [code.data, since.data])).flatMap((row) => {
			try {
				return [{
					id: Number(row.id),
					envelope: JSON.parse(row.payload)
				}];
			} catch {
				return [];
			}
		}) });
	}
	if (op === "link") {
		const link = LINK_CODE.safeParse(url.searchParams.get("link"));
		const id = string().regex(/^[a-f0-9]{32}$/).safeParse(url.searchParams.get("id"));
		if (!link.success && !id.success) return json$1({ error: "invalid" }, 400);
		await sql.query(`DELETE FROM nock_link WHERE expires_at < now()`);
		const row = (link.success ? await sql.query(`SELECT l.payload FROM nock_link_code c
           JOIN nock_link l ON l.id = c.link_id
           WHERE c.code = $1 AND l.expires_at > now()`, [link.data]) : await sql.query(`SELECT payload FROM nock_link WHERE id = $1 AND expires_at > now()`, [id.data]))[0];
		if (!row) {
			if (!link.success) return json$1({ error: "missing" }, 404);
			const payload = await relayReadLink(link.data);
			if (!payload) return json$1({ error: "missing" }, 404);
			return json$1({ payload });
		}
		return json$1({ payload: row.payload });
	}
	if (op === "devices") {
		const code = CODE.safeParse(url.searchParams.get("code"));
		const deviceId = DEVICE.safeParse(url.searchParams.get("device"));
		if (!code.success || !deviceId.success) return json$1({ error: "invalid" }, 400);
		if (!await owns(sql, code.data, deviceId.data)) return json$1({ error: "forbidden" }, 403);
		return json$1({ devices: (await sql.query(`SELECT install_id, name, EXTRACT(EPOCH FROM last_seen) * 1000 AS seen
       FROM nock_install WHERE code = $1 ORDER BY last_seen DESC`, [code.data])).map((row) => ({
			id: row.install_id,
			name: row.name,
			seen: Number(row.seen) || Date.now()
		})) });
	}
	if (op === "revoke") {
		const code = CODE.safeParse(url.searchParams.get("code"));
		const deviceId = DEVICE.safeParse(url.searchParams.get("device"));
		const installId = string().regex(/^[a-f0-9]{16}$/).safeParse(url.searchParams.get("install"));
		if (!code.success || !deviceId.success || !installId.success) return json$1({ error: "invalid" }, 400);
		if (!await owns(sql, code.data, deviceId.data)) return json$1({ error: "forbidden" }, 403);
		return json$1({ revoked: (await sql.query(`SELECT install_id FROM nock_revoke WHERE code = $1 AND install_id = $2`, [code.data, installId.data])).length > 0 });
	}
	return json$1({ error: "invalid" }, 400);
}
async function handlePost$1(request) {
	let body;
	try {
		body = await request.json();
	} catch {
		return json$1({ error: "invalid" }, 400);
	}
	const parsed = postSchema$1.safeParse(body);
	if (!parsed.success) return json$1({ error: "invalid" }, 400);
	const sql = await getSql();
	await ensureSchema$1(sql);
	const msg = parsed.data;
	if (msg.op === "register") return handleRegister(sql, msg);
	if (msg.op === "touch") {
		if (!await owns(sql, msg.code, msg.deviceId)) return json$1({ error: "forbidden" }, 403);
		await sql.query(`UPDATE nock_directory SET last_seen = now() WHERE code = $1`, [msg.code]);
		return json$1({ ok: true });
	}
	if (msg.op === "link") {
		await sql.query(`DELETE FROM nock_link WHERE expires_at < now()`);
		try {
			await sql.query(`INSERT INTO nock_link_code (code, link_id) VALUES ($1, $2)`, [msg.link, msg.id]);
		} catch (error) {
			if (duplicate(error)) return json$1({ error: "code" }, 409);
			throw error;
		}
		await sql.query(`INSERT INTO nock_link (id, payload, expires_at) VALUES ($1, $2, now() + interval '15 minutes')
       ON CONFLICT (id) DO UPDATE SET payload = EXCLUDED.payload, expires_at = EXCLUDED.expires_at`, [msg.id, msg.payload]);
		await relayWriteLink(msg.link, msg.payload);
		return json$1({ ok: true });
	}
	if (msg.op === "install") {
		if (!await owns(sql, msg.code, msg.deviceId)) return json$1({ error: "forbidden" }, 403);
		if ((await sql.query(`SELECT install_id FROM nock_revoke WHERE code = $1 AND install_id = $2`, [msg.code, msg.installId])).length > 0) return json$1({ error: "revoked" }, 403);
		await sql.query(`INSERT INTO nock_install (code, install_id, name, last_seen) VALUES ($1, $2, $3, now())
       ON CONFLICT (code, install_id) DO UPDATE SET name = EXCLUDED.name, last_seen = now()`, [
			msg.code,
			msg.installId,
			msg.name
		]);
		return json$1({ ok: true });
	}
	if (msg.op === "forget") {
		if (!await owns(sql, msg.code, msg.deviceId)) return json$1({ error: "forbidden" }, 403);
		await sql.query(`INSERT INTO nock_revoke (code, install_id) VALUES ($1, $2)
       ON CONFLICT (code, install_id) DO UPDATE SET revoked_at = now()`, [msg.code, msg.installId]);
		await sql.query(`DELETE FROM nock_install WHERE code = $1 AND install_id = $2`, [msg.code, msg.installId]);
		return json$1({ ok: true });
	}
	if (msg.op === "wiped") {
		if (!await owns(sql, msg.code, msg.deviceId)) return json$1({ error: "forbidden" }, 403);
		await sql.query(`DELETE FROM nock_revoke WHERE code = $1 AND install_id = $2`, [msg.code, msg.installId]);
		return json$1({ ok: true });
	}
	if (!await owns(sql, msg.fromCode, msg.deviceId)) return json$1({ error: "forbidden" }, 403);
	if (msg.fromCode === msg.toCode) return json$1({ error: "invalid" }, 400);
	if (msg.envelope.fromCode !== msg.fromCode) return json$1({ error: "invalid" }, 400);
	await sql.query(`INSERT INTO nock_mail (to_code, from_code, payload) VALUES ($1, $2, $3)`, [
		msg.toCode,
		msg.fromCode,
		JSON.stringify(msg.envelope)
	]);
	await relayWriteMail(msg.toCode, msg.envelope);
	return json$1({ ok: true });
}
async function handleMesh(request) {
	try {
		if (request.method === "OPTIONS") return new Response(null, {
			status: 204,
			headers: {
				"access-control-allow-origin": "*",
				"access-control-allow-headers": "content-type",
				"access-control-allow-methods": "GET, POST, OPTIONS",
				"access-control-max-age": "86400"
			}
		});
		if (request.method === "GET") return await handleGet$1(new URL(request.url));
		if (request.method === "POST") return await handlePost$1(request);
		return json$1({ error: "method not allowed" }, 405);
	} catch (error) {
		console.error("[nock] mesh error:", error);
		return json$1({ error: "mesh failed" }, 500);
	}
}
var handle$1 = ({ request }) => handleMesh(request);
var Route$1 = createFileRoute("/api/mesh")({ server: { handlers: {
	GET: handle$1,
	POST: handle$1
} } });
/**
* WebRTC signaling over the app database (Neon deployed, PGLite in preview).
* Only rendezvous traffic passes through here — roster + SDP/ICE relay while a
* mesh forms; message bytes then flow peer-to-peer or as ciphertext via /api/mesh.
*/
var ID = string().regex(/^[a-zA-Z0-9_-]{1,64}$/);
var signalSchema = object({
	op: literal("signal"),
	room: ID,
	from: ID,
	to: ID,
	kind: _enum([
		"offer",
		"answer",
		"ice"
	]),
	payload: unknown().refine((v) => v !== void 0 && JSON.stringify(v).length <= 32768, { message: "payload too large" })
});
var leaveSchema = object({
	op: literal("leave"),
	room: ID,
	peer: ID
});
var postSchema = discriminatedUnion("op", [signalSchema, leaveSchema]);
var PEER_TTL_SECONDS = 30;
var SIGNAL_TTL_SECONDS = 60;
var globalRef = globalThis;
function ensureSchema(sql) {
	globalRef.__rtcSchemaPromise__ ??= (async () => {
		await sql.query(`CREATE TABLE IF NOT EXISTS webrtc_peers (
         room TEXT NOT NULL,
         peer_id TEXT NOT NULL,
         name TEXT NOT NULL DEFAULT '',
         last_seen TIMESTAMPTZ NOT NULL DEFAULT now(),
         PRIMARY KEY (room, peer_id)
       )`);
		await sql.query(`CREATE TABLE IF NOT EXISTS webrtc_signals (
         id BIGSERIAL PRIMARY KEY,
         room TEXT NOT NULL,
         to_peer TEXT NOT NULL,
         from_peer TEXT NOT NULL,
         kind TEXT NOT NULL,
         payload JSONB NOT NULL,
         created_at TIMESTAMPTZ NOT NULL DEFAULT now()
       )`);
		await sql.query(`CREATE INDEX IF NOT EXISTS webrtc_signals_inbox
         ON webrtc_signals (room, to_peer, id)`);
	})().catch((err) => {
		globalRef.__rtcSchemaPromise__ = void 0;
		throw err;
	});
	return globalRef.__rtcSchemaPromise__;
}
async function roster(sql, room) {
	return (await sql.query(`SELECT peer_id, name FROM webrtc_peers
     WHERE room = $1 AND last_seen > now() - make_interval(secs => $2)
     ORDER BY peer_id LIMIT 32`, [room, PEER_TTL_SECONDS])).map((r) => ({
		id: r.peer_id,
		name: r.name
	}));
}
async function touchPeer(sql, room, peer, name) {
	await sql.query(`INSERT INTO webrtc_peers (room, peer_id, name, last_seen)
     VALUES ($1, $2, $3, now())
     ON CONFLICT (room, peer_id)
     DO UPDATE SET last_seen = now(), name = EXCLUDED.name`, [
		room,
		peer,
		name
	]);
}
async function prune(sql) {
	await Promise.all([sql.query(`DELETE FROM webrtc_signals WHERE created_at < now() - make_interval(secs => $1)`, [SIGNAL_TTL_SECONDS]), sql.query(`DELETE FROM webrtc_peers WHERE last_seen < now() - make_interval(secs => $1)`, [PEER_TTL_SECONDS])]);
}
function json(body, status = 200) {
	return new Response(JSON.stringify(body), {
		status,
		headers: {
			"content-type": "application/json",
			"cache-control": "no-store"
		}
	});
}
async function handleGet(url) {
	const parsed = object({
		room: ID,
		peer: ID,
		name: string().max(64).default(""),
		since: number$1().int().min(0).default(0)
	}).safeParse({
		room: url.searchParams.get("room"),
		peer: url.searchParams.get("peer"),
		name: url.searchParams.get("name") ?? "",
		since: url.searchParams.get("since") ?? 0
	});
	if (!parsed.success) return json({ error: "invalid query" }, 400);
	const { room, peer, name, since } = parsed.data;
	const sql = await getSql();
	await ensureSchema(sql);
	if (since === 0 || Math.random() < .02) await prune(sql);
	await touchPeer(sql, room, peer, name);
	const relay = await relayTouchPeer(room, peer, name);
	if (relay.peers.some((row) => row.id === peer)) return json({
		peers: relay.peers.map((row) => ({
			id: row.id,
			name: row.name
		})),
		signals: relay.signals.filter((row) => row.to === peer && row.id > since).map((row) => ({
			id: row.id,
			from: row.from,
			kind: row.kind,
			payload: row.payload
		}))
	});
	const rows = await sql.query(`SELECT id, from_peer, kind, payload FROM webrtc_signals
     WHERE room = $1 AND to_peer = $2 AND id > $3
     ORDER BY id LIMIT 200`, [
		room,
		peer,
		since
	]);
	return json({
		peers: await roster(sql, room),
		signals: rows.map((r) => ({
			id: Number(r.id),
			from: r.from_peer,
			kind: r.kind,
			payload: r.payload
		}))
	});
}
async function handlePost(request) {
	let body;
	try {
		body = await request.json();
	} catch {
		return json({ error: "invalid JSON" }, 400);
	}
	const parsed = postSchema.safeParse(body);
	if (!parsed.success) return json({ error: "invalid request" }, 400);
	const msg = parsed.data;
	const sql = await getSql();
	await ensureSchema(sql);
	if (msg.op === "signal") {
		await sql.query(`INSERT INTO webrtc_signals (room, to_peer, from_peer, kind, payload)
       VALUES ($1, $2, $3, $4, $5::jsonb)`, [
			msg.room,
			msg.to,
			msg.from,
			msg.kind,
			JSON.stringify(msg.payload)
		]);
		await relayAddSignal(msg.room, msg.from, msg.to, msg.kind, msg.payload);
	} else {
		await sql.query(`DELETE FROM webrtc_peers WHERE room = $1 AND peer_id = $2`, [msg.room, msg.peer]);
		await relayLeavePeer(msg.room, msg.peer);
	}
	return json({ ok: true });
}
async function handleSignaling(request) {
	try {
		if (request.method === "GET") return await handleGet(new URL(request.url));
		if (request.method === "POST") return await handlePost(request);
		return json({ error: "method not allowed" }, 405);
	} catch (error) {
		console.error("[rtc] signaling error:", error);
		return json({ error: "signaling failed" }, 500);
	}
}
var handle = ({ request }) => handleSignaling(request);
var Route = createFileRoute("/api/rtc")({ server: { handlers: {
	GET: handle,
	POST: handle
} } });
var rootRouteChildren = {
	IndexRoute: Route$3.update({
		id: "/",
		path: "/",
		getParentRoute: () => Route$4
	}),
	ApiAndroidRoute: Route$2.update({
		id: "/api/android",
		path: "/api/android",
		getParentRoute: () => Route$4
	}),
	ApiMeshRoute: Route$1.update({
		id: "/api/mesh",
		path: "/api/mesh",
		getParentRoute: () => Route$4
	}),
	ApiRtcRoute: Route.update({
		id: "/api/rtc",
		path: "/api/rtc",
		getParentRoute: () => Route$4
	})
};
var routeTree = Route$4._addFileChildren(rootRouteChildren)._addFileTypes();
function getRouter() {
	return createRouter({
		routeTree,
		rewrite: previewPathRewrite(),
		defaultErrorComponent: AppErrorComponent
	});
}
export { getRouter };
