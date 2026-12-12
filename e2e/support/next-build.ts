import { join, relative } from "node:path";

const APP = join(import.meta.dirname, "..", "..", "app");
/** Where the second version of the app is built for the update check: a `dist` directory, which the repository ignores. */
export const NEXT_BUILD = join(APP, "update-check", "dist");
/** The second version's build id, which no commit's build can have. */
export const NEXT_BUILD_ID = "update-check";
/** Builds the app a second time from the same sources under another build id, as a redeployment would serve it: the chunks that show the id change, so their names and the precache's revisions change too. The web server runs it after building the first version, since two builds of one project cannot run at once. */
export const NEXT_BUILD_COMMAND = `MOTES_BUILD_ID=${NEXT_BUILD_ID} pnpm --filter motes-app exec vite build --outDir ${relative(APP, NEXT_BUILD)} --emptyOutDir`;
