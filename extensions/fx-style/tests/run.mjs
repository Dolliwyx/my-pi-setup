import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { pathToFileURL } from "node:url";

const agentDir = process.env.PI_CODING_AGENT_DIR ?? join(homedir(), ".pi", "agent");
const install = process.env.PI_MANAGED_INSTALL_ROOT ?? join(agentDir, "install");
let modules;
try {
	const version = readFileSync(join(install, "current-version"), "utf8").trim();
	modules = join(install, "releases", version, "node_modules");
} catch (error) {
	if (error.code !== "ENOENT") throw error;
	const installs = JSON.parse(execFileSync("pnpm", ["list", "--global", "--depth", "0", "--json"], { encoding: "utf8" }));
	const pkg = installs.find(entry => entry.dependencies?.["@earendil-works/pi-coding-agent"])?.dependencies["@earendil-works/pi-coding-agent"].path;
	if (!pkg) throw new Error("Pi not found in the managed install or pnpm global packages.", { cause: error });
	modules = join(realpathSync(pkg), "../..");
}
const { createJiti } = await import(pathToFileURL(join(modules, "jiti/lib/jiti.mjs")).href);
const alias = Object.fromEntries(["pi-coding-agent", "pi-tui", "pi-ai", "pi-agent-core"].map(name => [`@earendil-works/${name}`, join(modules, "@earendil-works", name, "dist/index.js")]));
const jiti = createJiti(import.meta.url, { fsCache: false, alias });
await jiti.import(join(import.meta.dirname, "style.test.ts"));
