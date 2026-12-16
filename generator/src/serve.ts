// Serves a content folder over HTTP with CORS so the app can load packs locally.
//   npm run serve            -> serves ../content on port 8090
//   npm run serve -- --dry   -> serves .dry-run (packs from `npm run generate:dry`)

import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const dir = process.argv.includes("--dry")
  ? path.resolve(here, "..", ".dry-run")
  : path.resolve(here, "..", "..", "content");
const port = Number(process.env.PORT ?? 8090);

http
  .createServer((req, res) => {
    const urlPath = decodeURIComponent((req.url ?? "/").split("?")[0]);
    const file = path.join(dir, path.normalize(urlPath).replace(/^([/\\])+/, ""));
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Headers", "*");
    if (req.method === "OPTIONS") return void res.writeHead(204).end();
    if (!file.startsWith(dir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      return void res.writeHead(404).end("not found");
    }
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    fs.createReadStream(file).pipe(res);
  })
  .listen(port, () => console.log(`Serving ${dir} on http://localhost:${port}`));
