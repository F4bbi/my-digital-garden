import * as ExternalPlugin from "./.quartz/plugins"
import { loadQuartzConfig, loadQuartzLayout } from "./quartz/plugins/loader/config-loader"

// Page titles come from each note's H1 (see scripts/sync-vault.mjs); the explorer keeps showing
// (and sorting by) the vault's file and folder names, as the old Digital Garden did.
// Serialized and run in the browser: keep it self-contained.
ExternalPlugin.Explorer({
  mapFn: (node) => {
    // Folders show their index page's title: the vault folder name (scripts/sync-vault.mjs).
    if (node.isFolder) return node
    const filePath = node.data?.filePath
    if (typeof filePath === "string") {
      node.displayName = filePath.slice(filePath.lastIndexOf("/") + 1).replace(/\.md$/, "")
    }
    return node
  },
  // Quartz's default (no tags folder), plus Excalidraw drawings: they are embedded in notes, not
  // notes of their own, so drawings and folders holding only drawings stay out of the explorer.
  // Iterative on purpose: a named inner function gets wrapped in esbuild's `__name` helper, which
  // the browser doesn't have.
  filterFn: (node) => {
    if (node.slugSegment === "tags") return false
    const stack = [node]
    let files = 0
    while (stack.length > 0) {
      const n = stack.pop()!
      if (n.isFolder) {
        stack.push(...n.children)
        continue
      }
      files++
      const filePath = n.data?.filePath
      if (!(typeof filePath === "string" && filePath.endsWith(".excalidraw.md"))) return true
    }
    return files === 0
  },
})

const config = await loadQuartzConfig()
export default config
export const layout = await loadQuartzLayout()
