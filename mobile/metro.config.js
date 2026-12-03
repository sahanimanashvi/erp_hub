/**
 * Metro config for the pnpm workspace.
 *
 * @skolar/api ships RAW TypeScript (`exports: "./src/index.ts"`, no build step,
 * no `main`), and lives outside this directory at ../packages/shared-api. Three
 * things follow, and all three are load-bearing:
 *
 *   - watchFolders must include the workspace root, or Metro never sees the
 *     package source and resolution fails at import time.
 *   - unstable_enablePackageExports must be on: `exports` is the ONLY entry
 *     point, so the usual `main` fallback does not exist.
 *   - nodeModulesPaths must list both roots so pnpm's symlinked store resolves.
 *
 * babel-preset-expo strips the TS types, so no extra loader is needed.
 */
const { getDefaultConfig } = require("expo/metro-config");
const { withNativeWind } = require("nativewind/metro");
const path = require("path");

const projectRoot = __dirname;
const workspaceRoot = path.resolve(projectRoot, "..");

const config = getDefaultConfig(projectRoot);

config.watchFolders = [workspaceRoot];
config.resolver.nodeModulesPaths = [
  path.resolve(projectRoot, "node_modules"),
  path.resolve(workspaceRoot, "node_modules"),
];
config.resolver.disableHierarchicalLookup = true;
config.resolver.unstable_enableSymlinks = true;
config.resolver.unstable_enablePackageExports = true;

module.exports = withNativeWind(config, { input: "./global.css" });
