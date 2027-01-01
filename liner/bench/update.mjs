// Tries `liner-code update` against releases of its own. Run package.sh first: the newer version is the same program under
// another number, so what shows that it was replaced is the file itself.
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const windows = process.platform === "win32";
const program = windows ? "liner-code.exe" : "liner-code";
const system = windows ? "windows-x64" : process.platform === "darwin" ? "macos-arm64" : "linux-x64";
const now = spawnSync(join(root, program), ["--version"], { encoding: "utf8" }).stdout.trim().split(" ")[3];
const NEXT = "99.0.0";
const work = mkdtempSync(join(tmpdir(), "liner-update-"));
const downloads = join(work, "downloads");
const name = `liner-code-cli-${NEXT}-${system}`;
const archive = `${name}.${windows ? "zip" : "tar.gz"}`;
let failed = 0;
let newest = NEXT;

mkdirSync(join(downloads, name), { recursive: true });
cpSync(join(root, program), join(downloads, name, program));
const tar = windows ? join(process.env.SYSTEMROOT, "System32", "tar.exe") : "tar";
const packed = spawnSync(tar, [windows ? "-acf" : "-czf", archive, name], { cwd: downloads, encoding: "utf8" });
if (packed.status !== 0) throw new Error(`could not pack: ${packed.stderr}`);
const sum = () => createHash("sha256").update(readFileSync(join(downloads, archive))).digest("hex");
writeFileSync(join(downloads, `${archive}.sha256`), `${sum()}  ${archive}\n`);

const server = createServer((request, response) => {
	const path = request.url;
	if (path === "/releases/latest") return response.writeHead(302, { location: `/releases/tag/v${newest}` }).end();
	if (path.startsWith("/releases/tag/")) return response.end("a release");
	const file = path === "/installer" ? join(root, "..", windows ? "install.ps1" : "install.sh") : join(downloads, path.split("/").pop());
	if (!existsSync(file)) return response.writeHead(404).end();
	response.end(readFileSync(file));
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const base = `http://127.0.0.1:${server.address().port}`;

// In a folder with a space, as in a person's name.
const folder = join(work, "my programs");
mkdirSync(folder);
const mine = join(folder, program);
cpSync(join(root, program), mine);
const before = () => statSync(mine, { bigint: true });
const run = (env = {}, file = mine) =>
	new Promise((done) => {
		const child = spawn(file, ["update"], { cwd: work, env: { ...process.env, LINER_CODE_RELEASES: `${base}/releases`, LINER_CODE_INSTALLER: `${base}/installer`, ...env } });
		let out = "";
		for (const stream of [child.stdout, child.stderr]) stream.on("data", (data) => (out += data));
		child.on("close", (code) => done({ code, out }));
	});
const check = (what, ok, got) => {
	console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok ? "" : `\n${JSON.stringify(got)}`}`);
	if (!ok) failed += 1;
};
const same = (a, b) => a.ino === b.ino && a.mtimeNs === b.mtimeNs;

try {
	for (const [version, what] of [[now, "the newest version is here"], ["0.0.1", "one that is newer than every release stays"]]) {
		newest = version;
		const old = before();
		const got = await run();
		check(what, got.code === 0 && got.out.includes(`${now} is the newest version`) && same(old, before()), got);
	}
	newest = NEXT;
	let old = before();
	// The one that runs is the one that is replaced.
	let got = await run();
	check("an update", got.code === 0 && got.out.includes(`Updating Liner Code Cli ${now} to ${NEXT}`) && got.out.includes("Updated ") && !same(old, before()), got);
	check("the new program runs", spawnSync(mine, ["--version"], { encoding: "utf8" }).stdout.includes("Liner Code Cli"), {});
	check("nothing else is left in its folder", readdirSync(folder).filter((file) => file !== program && !file.endsWith(".old")).length === 0, readdirSync(folder));
	old = before();
	got = await run({ LINER_CODE_VERSION: "98.0.0" });
	check("a version that is not there", got.code === 2 && got.out.includes("could not download") && got.out.includes("as it was") && same(old, before()), got);
	got = await run({ LINER_CODE_VERSION: "1/../2" });
	check("a name that is no version", got.code === 2 && got.out.includes("is not a version"), got);
	got = await run({ LINER_CODE_INSTALLER: `${base}/nothing` });
	check("no installer", got.code === 2 && got.out.includes("as it was") && same(old, before()), got);
	got = await run({ LINER_CODE_RELEASES: "http://127.0.0.1:1/releases" });
	check("no network", got.code === 2 && got.out.includes("could not reach") && same(old, before()), got);
	appendFileSync(join(downloads, archive), "damage");
	got = await run();
	check("a damaged download", got.code === 2 && got.out.includes("nothing was installed") && same(old, before()), got);
	const other = join(folder, windows ? "mine.exe" : "mine");
	cpSync(join(root, program), other);
	got = await run({}, other);
	check("a program with another name", got.code === 2 && got.out.includes("can only update a program named"), got);
} finally {
	server.close();
	rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
console.log(failed ? `FAIL ${failed}` : "PASS");
process.exit(failed ? 1 : 0);
