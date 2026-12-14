#!/usr/bin/env node
// Copies the notes published with the Obsidian Digital Garden plugin (`dg-publish: true`)
// and every file they embed from an Obsidian vault into `content/`, translating DG
// frontmatter so pages keep their DG URLs.
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import YAML from "yaml"

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const contentDir = path.join(repoRoot, "content")
const defaultVault = "/Users/fabbi/Documents/obsidian-pkm"

const frontmatterRe = /^---\r?\n([\s\S]*?)\r?\n---(\r?\n|$)/
const wikilinkRe = /(!?)\[\[([^\]|#^]+)(?:[#^][^\]|]*)?(?:\\?\|[^\]]*)?\]\]/g
const mdLinkRe = /(!?)\[[^\]]*\]\(\s*<?([^)>\s]+(?:\([^)\s]*\)[^)>\s]*)*)>?(?:\s+"[^"]*")?\s*\)/g
const schemeRe = /^[a-z][a-z0-9+.-]*:/i
const headingRe = /^(#{1,6}) +(.+?)(?: +#+)?[ \t]*\r?$/
const fenceRe = /^\s*(```|~~~)/

/**
 * The note's first heading, outside code blocks, if it is an H1: it becomes the page title that
 * Quartz renders above the date. Returns the title and the body without that line.
 */
function takeTitleH1(body) {
  const lines = body.split("\n")
  let fence = null
  for (let i = 0; i < lines.length; i++) {
    const f = fenceRe.exec(lines[i])
    if (f) {
      if (fence === null) fence = f[1]
      else if (f[1] === fence) fence = null
      continue
    }
    if (fence !== null) continue
    const h = headingRe.exec(lines[i])
    if (!h) continue
    if (h[1] !== "#") return undefined
    lines.splice(i, 1)
    // Titles are plain text: `[[target|alias]]` → alias, `[[target]]` → target.
    const title = h[2].replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, t, a) => a ?? t)
    return { title, body: lines.join("\n") }
  }
  return undefined
}

/** Reproduces the slug DG (@sindresorhus/slugify) builds for one path segment. */
function dgSlugSegment(seg) {
  let s = seg
    .replace(/([A-Z]{2,})(\d+)/g, "$1 $2")
    .replace(/([a-z\d]+)([A-Z]{2,})/g, "$1 $2")
    .replace(/([a-z\d])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-rt-z\d]+)/g, "$1 $2")
  s = s.normalize("NFKD").replace(/\p{M}/gu, "").replace(/&/g, " and ").toLowerCase()
  return s.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")
}

/** DG permalink for a vault path without extension, e.g. `A/B c` → `/a/b-c/`. */
function dgPermalink(p) {
  return "/" + p.split("/").map(dgSlugSegment).join("/") + "/"
}

const key = (s) => s.normalize("NFC").toLowerCase()

function walk(dir, rel, out) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".") || entry.name === "node_modules") {
      if (entry.isDirectory()) continue
    }
    const relPath = rel ? `${rel}/${entry.name}` : entry.name
    if (entry.isDirectory()) walk(path.join(dir, entry.name), relPath, out)
    else if (entry.isFile()) out.push(relPath)
  }
  return out
}

function isTrue(v) {
  return v === true || v === "true"
}

function main() {
  const vault = path.resolve(process.argv[2] ?? process.env.VAULT_PATH ?? defaultVault)
  const warnings = []
  const warn = (msg) => {
    warnings.push(msg)
    console.warn(`warning: ${msg}`)
  }

  // 1. Index the vault.
  const files = walk(vault, "", [])
  const byBasename = new Map()
  const byPath = new Map()
  for (const rel of files) {
    byPath.set(key(rel), rel)
    const b = key(path.posix.basename(rel))
    const list = byBasename.get(b)
    if (list) list.push(rel)
    else byBasename.set(b, [rel])
  }

  // 2. Select published notes.
  const published = []
  for (const rel of files) {
    if (!rel.endsWith(".md") || rel.endsWith(".excalidraw.md")) continue
    const text = fs.readFileSync(path.join(vault, rel), "utf8")
    const m = frontmatterRe.exec(text)
    if (!m) continue
    const doc = YAML.parseDocument(m[1])
    if (doc.errors.length > 0) {
      warn(`Skipping ${rel}: invalid frontmatter`)
      continue
    }
    if (!isTrue(doc.get("dg-publish"))) continue
    published.push({ rel, doc, body: text.slice(m[0].length), home: isTrue(doc.get("dg-home")) })
  }

  // 3. Home note.
  const homes = published.filter((n) => n.home)
  if (homes.length === 0) {
    console.error("No published note has dg-home: true")
    process.exit(1)
  }
  if (homes.length > 1) {
    console.error(
      `Several published notes have dg-home: true:\n${homes.map((n) => `  ${n.rel}`).join("\n")}`,
    )
    process.exit(1)
  }
  const home = homes[0]

  // Output paths: folders get the slug DG uses in note URLs (`🕹️ Projects` → `projects`), so
  // folder pages have clean URLs that match their notes'; file names stay as in the vault.
  const slugDirs = new Map() // output dir → vault dir, to catch two folders with the same slug
  const outDirOf = (dir) => {
    if (dir === ".") return ""
    const out = dir
      .split("/")
      .map((seg) => dgSlugSegment(seg) || seg)
      .join("/")
    const prev = slugDirs.get(out)
    if (prev !== undefined && prev !== dir) {
      console.error(`Folders "${prev}" and "${dir}" would both be published as "${out}"`)
      process.exit(1)
    }
    slugDirs.set(out, dir)
    return out
  }
  const joinOut = (dir, name) => (dir ? `${dir}/${name}` : name)
  // A note named like its folder (compared as slugs, so `🔖 Quotes/Quotes.md` counts) is the
  // folder's page, as Quartz treats it anyway.
  const isFolderNote = (rel) => {
    const dir = path.posix.dirname(rel)
    if (dir === ".") return false
    const slug = dgSlugSegment(path.posix.basename(rel, ".md"))
    return slug !== "" && slug === dgSlugSegment(path.posix.basename(dir))
  }
  const outPathOf = (rel) => {
    if (rel === home.rel) return "index.md"
    const outDir = outDirOf(path.posix.dirname(rel))
    return joinOut(outDir, isFolderNote(rel) ? "index.md" : path.posix.basename(rel))
  }

  const resolve = (target, noteRel) => {
    const noteDir = path.posix.dirname(noteRel)
    for (const t of [target, target + ".md"]) {
      if (t.includes("/")) {
        const hit = byPath.get(key(t)) ?? byPath.get(key(path.posix.normalize(`${noteDir}/${t}`)))
        if (hit) return hit
      } else {
        const hits = byBasename.get(key(t))
        if (!hits) continue
        if (hits.length === 1) return hits[0]
        return (
          hits.find((h) => path.posix.dirname(h) === noteDir) ??
          [...hits].sort((a, b) => a.length - b.length)[0]
        )
      }
    }
    return undefined
  }

  // 4. Wipe output.
  fs.rmSync(contentDir, { recursive: true, force: true })
  fs.mkdirSync(contentDir, { recursive: true })

  const copyWithTimes = (srcRel, outRel, data) => {
    const src = path.join(vault, srcRel)
    const out = path.join(contentDir, outRel)
    fs.mkdirSync(path.dirname(out), { recursive: true })
    if (data === undefined) fs.copyFileSync(src, out)
    else fs.writeFileSync(out, data)
    const st = fs.statSync(src)
    fs.utimesSync(out, st.atime, st.mtime)
  }

  // 5. Write notes.
  const folderDates = new Map() // vault dir → newest { created, modified } of the notes below it
  const folderNoteDirs = new Set()
  for (const note of published) {
    const { doc } = note
    const dgPerma = doc.get("dg-permalink")
    for (const item of [...doc.contents.items]) {
      const k = String(item.key?.value ?? item.key)
      if (k.startsWith("dg-")) doc.delete(item.key)
    }
    // Dates from the vault file, as DG did: they survive copying and deploying (git checkouts
    // and copies don't keep the file's creation time). Explicit frontmatter dates win.
    const srcStat = fs.statSync(path.join(vault, note.rel))
    if (!doc.has("created") && !doc.has("date")) doc.set("created", srcStat.birthtime.toISOString())
    if (!["modified", "updated", "lastmod"].some((k) => doc.has(k))) {
      doc.set("modified", srcStat.mtime.toISOString())
    }
    if (!note.home) {
      const created = new Date(doc.get("created") ?? doc.get("date") ?? srcStat.birthtime)
      const modifiedRaw = ["modified", "updated", "lastmod"].map((k) => doc.get(k)).find(Boolean)
      const modified = new Date(modifiedRaw ?? srcStat.mtime)
      for (let dir = path.posix.dirname(note.rel); dir !== "."; dir = path.posix.dirname(dir)) {
        const d = folderDates.get(dir)
        if (!d) folderDates.set(dir, { created, modified })
        else {
          if (created > d.created) d.created = created
          if (modified > d.modified) d.modified = modified
        }
      }
    }
    const noExt = note.rel.replace(/\.md$/, "")
    if (note.home) {
      doc.delete("permalink")
      const name = path.posix.basename(noExt)
      if (!doc.has("title")) doc.set("title", name)
      let aliases = doc.get("aliases")
      if (!YAML.isSeq(aliases)) {
        const prev = aliases == null ? [] : [aliases]
        doc.set("aliases", doc.createNode(prev))
        aliases = doc.get("aliases")
      }
      if (!aliases.items.some((i) => String(i.value ?? i) === name)) aliases.add(name)
    } else if (isFolderNote(note.rel)) {
      // Published at its folder's URL; netlify.toml redirects the old DG URLs of these.
      doc.delete("permalink")
      folderNoteDirs.add(path.posix.dirname(note.rel))
      // The folder page shows the note alone, without the folder listing (custom.scss).
      let classes = doc.get("cssclasses")
      if (!YAML.isSeq(classes)) {
        doc.set("cssclasses", doc.createNode(classes == null ? [] : [classes]))
        classes = doc.get("cssclasses")
      }
      if (!classes.items.some((i) => String(i.value ?? i) === "folder-note")) {
        classes.add("folder-note")
      }
    } else if (!doc.has("permalink")) {
      doc.set("permalink", dgPerma != null ? String(dgPerma) : dgPermalink(noExt))
    }
    // Quartz shows the title (then the date) above the content, so the note's own H1 moves
    // into `title` instead of being rendered a second time below them.
    let body = note.body
    // A folder note is its folder's page: titled like the folder (emoji included), as the
    // generated folder pages are, unless the vault sets a title.
    if (isFolderNote(note.rel) && !doc.has("title")) {
      doc.set("title", path.posix.basename(path.posix.dirname(note.rel)))
    }
    const h1 = takeTitleH1(body)
    if (h1) {
      if (!doc.has("title")) doc.set("title", h1.title)
      body = h1.body
    }
    // Wikilinks written with a vault path point at the renamed folders now.
    body = body.replace(wikilinkRe, (link, _bang, target) => {
      if (!target.includes("/")) return link
      const hit = resolve(target.trim(), note.rel)
      if (!hit) return link
      return link.replace(target, outPathOf(hit).replace(/\.md$/, ""))
    })
    copyWithTimes(note.rel, outPathOf(note.rel), `---\n${String(doc)}---\n` + body)
  }

  // Folder pages: the folder's name as title (the URL is the slug) and the newest dates of the
  // notes anywhere below it, which folder listings show and sort by.
  for (const [dir, dates] of folderDates) {
    if (folderNoteDirs.has(dir)) continue
    const fm = YAML.stringify({
      title: path.posix.basename(dir),
      created: dates.created.toISOString(),
      modified: dates.modified.toISOString(),
    })
    fs.writeFileSync(path.join(contentDir, joinOut(outDirOf(dir), "index.md")), `---\n${fm}---\n`)
  }

  // 6–7. Collect references and copy attachments.
  const copied = new Set()

  const queue = published.map((n) => ({ rel: n.rel, text: n.body }))
  while (queue.length > 0) {
    const { rel, text } = queue.shift()
    const refs = []
    for (const m of text.matchAll(wikilinkRe))
      refs.push({ embed: m[1] === "!", target: m[2].trim() })
    for (const m of text.matchAll(mdLinkRe)) {
      let t
      try {
        t = decodeURIComponent(m[2])
      } catch {
        t = m[2]
      }
      t = t.replace(/[#?].*$/, "")
      if (!t || schemeRe.test(t)) continue
      refs.push({ embed: m[1] === "!", target: t })
    }
    for (const { embed, target } of refs) {
      if (!target) continue
      const hit = resolve(target, rel)
      if (!hit) {
        if (embed) warn(`Unresolved embed in ${rel}: ${target}`)
        continue
      }
      const isExcalidraw = hit.endsWith(".excalidraw.md")
      if (hit.endsWith(".md") && !isExcalidraw) continue
      if (copied.has(hit)) continue
      copied.add(hit)
      copyWithTimes(hit, outPathOf(hit))
      if (isExcalidraw)
        queue.push({ rel: hit, text: fs.readFileSync(path.join(vault, hit), "utf8") })
    }
  }

  // 8. Summary.
  console.log(
    `Published ${published.length} notes (home: ${home.rel}), copied ${copied.size} attachments, ${warnings.length} warnings`,
  )
}

export { dgPermalink, dgSlugSegment }

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()
