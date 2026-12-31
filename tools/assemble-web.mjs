import { cpSync, readFileSync, writeFileSync, rmSync } from "node:fs"

// Only the isolated desktop build can consume a local owner ticket.
const dir = "web/dist-local"
rmSync(dir, { recursive: true, force: true })
cpSync("web/dist", dir + "/review", { recursive: true })
const page = readFileSync(dir + "/review/index.html", "utf8")
if (!page.includes("<head>")) throw new Error("Missing workspace document")
const local = page.replace("<head>", '<head><meta name="niumark-local" content="1">')
for (const path of ["/index.html", "/review/index.html"]) writeFileSync(dir + path, local)
