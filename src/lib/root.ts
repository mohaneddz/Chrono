import path from "node:path";

let rootDir = process.env.CHRONO_ROOT ?? "";
let assetsDir = process.env.CHRONO_ASSETS ?? "";

/** Points the storage and scheduler layers at a folder. Raycast commands call this on startup. */
export function configureRoot(options: { root: string; assets?: string }): void {
  rootDir = options.root;
  if (options.assets !== undefined) assetsDir = options.assets;
}

export function getRoot(): string {
  if (!rootDir) throw new Error("Chrono storage root is not configured");
  return rootDir;
}

export function getAssetsDir(): string {
  return assetsDir;
}

export const paths = {
  state: (name: string) => path.join(getRoot(), "state", `${name}.json`),
  stateDir: () => path.join(getRoot(), "state"),
  jobs: () => path.join(getRoot(), "jobs"),
  job: (id: string) => path.join(getRoot(), "jobs", `${id}.json`),
  bin: () => path.join(getRoot(), "bin"),
  logs: () => path.join(getRoot(), "logs"),
};
