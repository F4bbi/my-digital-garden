import * as ExternalPlugin from "./.quartz/plugins"
import { loadQuartzConfig, loadQuartzLayout } from "./quartz/plugins/loader/config-loader"

// Page titles come from each note's H1 (see scripts/sync-vault.mjs); the explorer keeps showing
// (and sorting by) the vault's file and folder names, as the old Digital Garden did.
// Serialized and run in the browser: keep it self-contained.
ExternalPlugin.Explorer({
  mapFn: (node) => {
    const filePath = node.data?.filePath
    if (typeof filePath !== "string") return node
    const parts = filePath.split("/")
    const fileName = parts[parts.length - 1]
    if (!node.isFolder) {
      node.displayName = fileName.replace(/\.md$/, "")
    } else if (fileName !== "index.md") {
      // A folder note (`Folder/Folder.md`); generated folder pages (`…/index.md`) already show
      // the folder name.
      node.displayName = parts[parts.length - 2]
    }
    return node
  },
})

const config = await loadQuartzConfig()
export default config
export const layout = await loadQuartzLayout()
