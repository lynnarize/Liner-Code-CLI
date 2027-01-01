// TEMPORARY: finds out where the Windows program waits.
import { spawn, execFileSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
const init = '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":1,"clientCapabilities":{}}}\n';
const dbg = "C:\\Program Files (x86)\\Windows Kits\\10\\Debuggers\\x64\\cdb.exe";
console.log("cdb", existsSync(dbg));
const look = (name, args, close, program = "./liner-code.exe") => new Promise((done) => {
	const child = spawn(program, args, { env: { ...process.env, FIREWORKS_API_KEY: "test-key" }, stdio: ["pipe", "pipe", "pipe"] });
	let out = "";
	child.stdout.on("data", (d) => { out += `[out ${d}]`; });
	child.stderr.on("data", (d) => { out += `[err ${d}]`; });
	child.on("error", (e) => { out += e; });
	child.stdin.on("error", (e) => { out += e; });
	if (init && args[0] === "acp") child.stdin.write(init);
	if (close) child.stdin.end();
	const late = setTimeout(() => {
		out += " LATE";
		if (existsSync(dbg)) try { console.log(execFileSync(dbg, ["-pv", "-p", String(child.pid), "-c", "~*k 20;qd"], { encoding: "utf8", timeout: 40000 }).split("\n").filter((l) => !/^ModLoad/.test(l)).join("\n")); } catch (e) { console.log("cdb failed", e.message.slice(0, 300)); }
		child.kill();
	}, 6000);
	child.on("close", (code) => { clearTimeout(late); console.log(`== ${name}: exit ${code}: ${out.slice(0, 1500)}`); done(); });
});
const service = ["--provider", "fireworks", "--base-url", "http://127.0.0.1:9/inference"];
await look("version", ["--version"], true);
await Promise.all([look("acp closed", ["acp", ...service], true), look("acp open", ["acp", ...service], false)]);
await look("prompt", [...service, "-p", "hi"], true);
await look("model", ["bench/fake-model.mjs"], true, process.execPath);
