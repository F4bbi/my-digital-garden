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
})

const config = await loadQuartzConfig()
export default config
export const layout = await loadQuartzLayout()
