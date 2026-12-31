// Runs a main agent with AGENTS subagents against the fake model, then checks --continue, Ctrl-C and --resume. Measures the Liner process from outside, through /proc on Linux and ps on macOS.
// Usage: [TLS=1] [PROVIDER=fireworks|openai|gemini] node bench/run.mjs AGENTS [MAX_COMMANDS]   (COMPACT_AT shortens conversations; tune the model with TURNS, TOKENS, TOKEN_MS, FIRST_TOKEN_MS)
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { usageOf } from "./usage.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const agents = Number(process.argv[2] ?? 100);
const maxCommands = Number(process.argv[3] ?? 4);
const INTERRUPT_MS = Number(process.env.INTERRUPT_MS ?? 3500);

const secure = process.env.TLS === "1";
const scratch = mkdtempSync(join(tmpdir(), "liner-bench-"));
process.on("exit", () => rmSync(scratch, { recursive: true, force: true }));
// The file that every agent reads, about 21 KB, so that conversations are as long in every run.
const readFile = process.env.READ_FILE ?? join(scratch, "read-me.md");
if (!process.env.READ_FILE) writeFileSync(readFile, Array.from({ length: 300 }, (_, i) => `${i + 1}. An ordinary line of text for the agents to read, with "quotes" and é.\n`).join(""));
const [CA, CA_KEY, CERT, KEY] = ["ca.pem", "ca.key", "cert.pem", "cert.key"].map((name) => join(scratch, name));
if (secure) {
	const make = (name, keyFile, certFile, ...extra) => {
		const key = ["-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-keyout", keyFile];
		const args = ["req", "-x509", ...key, "-out", certFile, "-days", "2", "-subj", `/CN=${name}`, ...extra];
		execFileSync("openssl", args, { stdio: "ignore" });
	};
	make("Liner bench CA", CA_KEY, CA);
	const leaf = ["subjectAltName=DNS:localhost", "basicConstraints=critical,CA:FALSE"].flatMap((ext) => ["-addext", ext]);
	make("localhost", KEY, CERT, "-CA", CA, "-CAkey", CA_KEY, ...leaf);
}

const model = spawn(process.execPath, [join(root, "bench/fake-model.mjs")], {
	env: { ...process.env, READ_FILE: readFile, ...(secure ? { CERT, KEY } : {}) },
	stdio: ["ignore", "pipe", "inherit"],
});
const port = await new Promise((done) => model.stdout.once("data", (data) => done(Number(data))));
const provider = process.env.PROVIDER ?? "anthropic";
const base = (secure ? `https://localhost:${port}` : `http://127.0.0.1:${port}`) + { anthropic: "", fireworks: "/inference", openai: "/v1", gemini: "/v1beta/openai" }[provider];
const keys = Object.fromEntries(["anthropic", "fireworks", "openai", "gemini"].map((name) => [`${name.toUpperCase()}_API_KEY`, name === provider ? "test-key" : ""]));

const work = join(scratch, "work");
const home = join(scratch, "home");
mkdirSync(work);
const start = (...args) => {
	const common = ["--allow-commands", "--compact-at", process.env.COMPACT_AT ?? 150000, "--base-url", base, "--max-commands", maxCommands, "--max-agents", agents + 2, ...(secure ? ["--ca-file", CA] : [])].map(String);
	const child = spawn(join(root, "liner-code"), [...common, ...args], { cwd: work, env: { ...process.env, ...keys, LINER_CODE_CLI_HOME: home }, stdio: ["ignore", "pipe", "pipe"] });
	const run = { child, out: "", err: "" };
	child.stdout.on("data", (data) => (run.out += data));
	child.stderr.on("data", (data) => (run.err += data));
	run.done = new Promise((done) => child.once("close", done));
	return run;
};
const problems = [];
const expect = (ok, what) => ok || problems.push(what);

const started = performance.now();
const main = start("--prompt", `lead ${agents}`);
const liner = main.child;

const linux = process.platform === "linux";
const seen = { rssMb: 0, privateMb: 0, threads: 0, cpuMs: 0, readKb: 0, writtenKb: 0, commandsAtOnce: 0 };
const sample = () => {
	try {
		const { rssMb, cpuMs } = usageOf(liner.pid);
		seen.rssMb = Math.max(seen.rssMb, rssMb);
		seen.cpuMs = cpuMs;
		if (!linux) return;
		const rollup = readFileSync(`/proc/${liner.pid}/smaps_rollup`, "utf8");
		seen.privateMb = Math.max(seen.privateMb, Number(/^Private_Dirty:\s+(\d+)/m.exec(rollup)[1]) / 1024);
		// What reached the disk itself. A file that is still in the system's cache costs no read.
		const io = readFileSync(`/proc/${liner.pid}/io`, "utf8");
		seen.readKb = Number(/^read_bytes: (\d+)/m.exec(io)[1]) / 1024;
		seen.writtenKb = Number(/^write_bytes: (\d+)/m.exec(io)[1]) / 1024;
		seen.threads = Math.max(seen.threads, readdirSync(`/proc/${liner.pid}/task`).length);
		const kids = readFileSync(`/proc/${liner.pid}/task/${liner.pid}/children`, "utf8").trim();
		seen.commandsAtOnce = Math.max(seen.commandsAtOnce, kids ? kids.split(" ").length : 0);
	} catch {} // the process has just ended
};
const timer = setInterval(sample, linux ? 50 : 250);
const code = await main.done;
clearInterval(timer);
const seconds = (performance.now() - started) / 1000;
expect(code === 0 && main.out.includes(`ALL-DONE ${agents}`), `the run ended with ${code}: ${main.err.slice(-500)}`);
const sessions = join(home, "sessions");
const sessionBytes = readdirSync(sessions, { recursive: true, withFileTypes: true })
	.filter((entry) => entry.isFile())
	.reduce((sum, entry) => sum + statSync(join(entry.parentPath, entry.name)).size, 0);
let right = 0;
for (let i = 1; i <= agents; i++) {
	try {
		if (readFileSync(join(work, `out/agent-${i}.txt`), "utf8") === `two ${i}\n3é\n` && (statSync(join(work, `out/agent-${i}.txt`)).mode & 0o777) === (0o666 & ~process.umask())) right++;
	} catch {} // never written
}
expect(right === agents, `${agents - right} agents left a wrong file`);

// The same conversation goes on in a new process.
const again = start("--continue", "--prompt", "continue");
expect((await again.done) === 0 && again.out.includes("RESUMED at 9"), `--continue: ${again.out} ${again.err}`);

// Ctrl-C ends every command, and the session goes on from there.
const stopped = start("--prompt", `lead ${agents + 1}`);
await new Promise((done) => setTimeout(done, INTERRUPT_MS));
// Every process a command starts keeps the working folder, however deep it is.
const commandsAlive = () => {
	if (!linux) return spawnSync("pgrep", ["-f", "sleep (47|0\\.1)"], { encoding: "utf8" }).stdout.split("\n").filter(Boolean).length;
	return readdirSync("/proc").filter((pid) => {
		try {
			return Number(pid) !== stopped.child.pid && readlinkSync(`/proc/${pid}/cwd`) === realpathSync(work);
		} catch {
			return false;
		}
	}).length;
};
const before = commandsAlive();
stopped.child.kill("SIGINT");
expect((await stopped.done) === 130, `Ctrl-C: ${stopped.err.slice(-300)}`);
await new Promise((done) => setTimeout(done, 200));
expect(before > 0 && commandsAlive() === 0, `Ctrl-C left ${commandsAlive()} of ${before} commands running`);
const id = /--resume (\S+)/.exec(stopped.err)?.[1];
const resumed = start("--resume", String(id), "--prompt", "continue");
expect((await resumed.done) === 0 && /RESUMED at \d+/.test(resumed.out), `--resume: ${resumed.out} ${resumed.err}`);

model.kill("SIGUSR2");
const stats = JSON.parse(await new Promise((done) => model.stdout.once("data", done)));
model.kill();
expect(!process.env.COMPACT_AT || stats.notes >= agents, `only ${stats.notes} conversations were shortened`);
expect(stats.bad.length === 0, `refused requests: ${stats.bad.slice(0, 5).join("; ")}`);
console.log(
	`${problems.length ? "FAIL" : "PASS"} provider=${provider} tls=${secure} agents=${agents} correct=${right} seconds=${seconds.toFixed(1)} ` +
		`peak_rss_mb=${seen.rssMb.toFixed(1)} peak_private_mb=${seen.privateMb.toFixed(1)} cpu_ms=${seen.cpuMs} ` +
		`cpu_percent_of_one_core=${(seen.cpuMs / seconds / 10).toFixed(1)} threads=${seen.threads} disk_read_kb=${seen.readKb.toFixed(0)} disk_written_kb=${seen.writtenKb.toFixed(0)} session_kb=${(sessionBytes / 1024).toFixed(0)} streams_at_once=${stats.peak} ` +
		`counted_by_itself="${/disk: (.*)/.exec(main.err)?.[1]}" commands_at_once=${seen.commandsAtOnce} requests=${stats.requests} connections=${stats.connections} failed_on_purpose=${stats.faults} shortened=${stats.notes} largest_request_kb=${(stats.maxBody / 1024).toFixed(0)}`,
);
for (const problem of problems) console.log(`- ${problem}`);
process.exit(problems.length ? 1 : 0);
