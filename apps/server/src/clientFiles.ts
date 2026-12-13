import { createReadStream, existsSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import type http from "node:http";
import { extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { gzip as gzipCallback } from "node:zlib";
import { acceptsGzip } from "./acceptEncoding.js";

const gzip = promisify(gzipCallback);

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".mp3": "audio/mpeg",
  ".ogg": "audio/ogg",
  ".wav": "audio/wav",
  ".m4a": "audio/mp4",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".wasm": "application/wasm",
};

const COMPRESSIBLE = new Set([
  ".html", ".js", ".mjs", ".css", ".json", ".map", ".webmanifest", ".txt", ".xml", ".svg", ".wasm",
]);
const MIN_GZIP_BYTES = 1024;

type ClientFile = { path: string; size: number; etag: string; extension: string };

/** The built browser client when this server hosts it: CLIENT_DIR, or the
 *  Docker image's copy beside dist/. Null in development, where Vite serves it. */
export function configuredClientDir(): string | null {
  const dir = resolve(process.env.CLIENT_DIR ?? fileURLToPath(new URL("../public/", import.meta.url)));
  return existsSync(join(dir, "index.html")) ? dir : null;
}

/** Page and asset requests: every GET or HEAD outside /api. */
export function isClientRequest(req: http.IncomingMessage): boolean {
  if (req.method !== "GET" && req.method !== "HEAD") return false;
  const path = (req.url ?? "/").split("?", 1)[0]!;
  return path !== "/api" && !path.startsWith("/api/");
}

/** Serve the client the way a static host would: files as they are, a
 *  folder's index.html, and index.html for any other page route. */
export function createClientFiles(root: string) {
  const base = resolve(root);
  const gzipped = new Map<string, Promise<Buffer>>();

  async function find(relative: string): Promise<ClientFile | null> {
    const path = resolve(base, `.${relative}`);
    if (path !== base && !path.startsWith(base + sep)) return null;
    const info = await stat(path).catch(() => null);
    if (!info?.isFile()) return null;
    return {
      path,
      size: info.size,
      etag: `W/"${info.size.toString(16)}-${Math.trunc(info.mtimeMs).toString(16)}"`,
      extension: extname(path).toLowerCase(),
    };
  }

  async function resolveRequest(pathname: string): Promise<ClientFile | null> {
    if (pathname.endsWith("/")) return find(`${pathname}index.html`);
    const file = await find(pathname) ?? await find(`${pathname}/index.html`);
    if (file) return file;
    // A missing asset or file must 404: index.html in its place would be cached
    // as a script, and a page route never has an extension.
    if (pathname.startsWith("/assets/") || extname(pathname) !== "") return null;
    return find("/index.html");
  }

  function compressed(file: ClientFile): Promise<Buffer> {
    const key = `${file.path}\n${file.etag}`;
    let body = gzipped.get(key);
    if (!body) {
      body = readFile(file.path).then((raw) => gzip(raw));
      gzipped.set(key, body);
      body.catch(() => gzipped.delete(key));
    }
    return body;
  }

  return async function serveClient(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    let pathname: string;
    try {
      pathname = decodeURIComponent(new URL(req.url ?? "/", "http://localhost").pathname);
    } catch {
      res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" }).end("bad request");
      return;
    }
    const file = pathname.includes("\0") ? null : await resolveRequest(pathname);
    res.setHeader("X-Content-Type-Options", "nosniff");
    if (!file) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-cache" }).end("not found");
      return;
    }
    res.setHeader("Content-Type", CONTENT_TYPES[file.extension] ?? "application/octet-stream");
    // Vite fingerprints assets/; everything else is checked on each visit.
    const immutable = pathname.startsWith("/assets/");
    res.setHeader("Cache-Control", immutable ? "public, max-age=31536000, immutable" : "no-cache");
    res.setHeader("ETag", file.etag);
    const gzipBody = COMPRESSIBLE.has(file.extension) && file.size >= MIN_GZIP_BYTES;
    if (gzipBody) res.setHeader("Vary", "Accept-Encoding");
    if (req.headers["if-none-match"] === file.etag) {
      res.writeHead(304).end();
      return;
    }
    if (gzipBody && acceptsGzip(req.headers["accept-encoding"])) {
      const body = await compressed(file);
      res.writeHead(200, { "Content-Encoding": "gzip", "Content-Length": body.length });
      res.end(req.method === "HEAD" ? undefined : body);
      return;
    }
    res.writeHead(200, { "Content-Length": file.size });
    if (req.method === "HEAD") {
      res.end();
      return;
    }
    createReadStream(file.path).on("error", () => res.destroy()).pipe(res);
  };
}
