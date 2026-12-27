import { readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { generateManifestIconsEntry } from "@vite-pwa/assets-generator/api/generate-manifest-icons-entry";
import { instructions } from "@vite-pwa/assets-generator/api/instructions";
import { defineConfig, minimal2023Preset } from "@vite-pwa/assets-generator/config";
import type { ManifestIcon } from "@vite-pwa/assets-generator/api";

/** The one SVG that every icon of the manifest, the favicon and the Apple touch icon come from. */
const IMAGE = "public/icon.svg";

export default defineConfig({
  preset: minimal2023Preset,
  images: [IMAGE],
});

/**
 * The icons the web app manifest names, one for each file the preset generates. The manifest has to state them itself: the PWA plugin takes the manifest's precache revision before it adds the generated icons, so a manifest left for it to fill in is served under the revision of another text, and a change to the icons it names would never reach an installed app.
 * @returns The manifest's `icons`.
 */
export async function manifestIcons(): Promise<ManifestIcon[]> {
  const generated = await instructions({
    basePath: "/",
    htmlLinks: { includeId: false, xhtml: false },
    imageName: basename(IMAGE),
    imageResolver: async () => readFile(join(import.meta.dirname, IMAGE)),
    preset: minimal2023Preset,
    resolveSvgName: (name) => name,
  });

  return generateManifestIconsEntry("object", generated).icons;
}
