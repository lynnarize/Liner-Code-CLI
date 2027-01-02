// Kills Liner while its agents work, twice, and checks that the next start goes on with each of them where it was: the
// main agent still waits for the same ones, and none begins again. Then the same as another app uses it, with Fusion and
// a review, and in the chat (needs tmux, not on Windows).
// Usage: node bench/crash.mjs [AGENTS]
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { usageOf } from "./usage.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const program = process.env.LINER ?? join(root, "liner-code");
const agents = Number(process.argv[2] ?? 20);
const scratch = mkdtempSync(join(tmpdir(), "liner-crash-"));
const children = [];
process.on("exit", () => {
	for (const child of children) child.kill("SIGKILL");
	// Windows keeps a folder in which a command still works.
	try { rmSync(scratch, { recursive: true, force: true, maxRetries: 20 }); } catch {}
});
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const problems = [];
const expect = (ok, what) => ok || problems.push(what);

const readFile = join(scratch, "read-me.md");
writeFileSync(readFile, "An ordinary line.\n".repeat(300));
const model = spawn(process.execPath, [join(root, "bench/fake-model.mjs")], { env: { ...process.env, READ_FILE: readFile, TOKENS: "20", FIRST_TOKEN_MS: "500", COMMAND_SLEEP: "0.3" }, stdio: ["ignore", "pipe", "inherit"] });
children.push(model);
const port = await new Promise((done) => model.stdout.once("data", (data) => done(Number(data))));
const stats = async () => (await fetch(`http://127.0.0.1:${port}/stats`)).json();
const work = join(scratch, "work");
const home = join(scratch, "home");
mkdirSync(work);

const startIn = (home, ...args) => {
	const child = spawn(program, ["--allow-commands", "--base-url", `http://127.0.0.1:${port}`, "--max-commands", "8", "--max-agents", String(agents + 3), ...args], { cwd: work, env: { ...process.env, ANTHROPIC_API_KEY: "test-key", LINER_CODE_CLI_HOME: home }, stdio: ["ignore", "pipe", "pipe"] });
	children.push(child);
	const run = { child, out: "", err: "" };
	child.stdout.on("data", (data) => (run.out += data));
	child.stderr.on("data", (data) => (run.err += data));
	run.done = new Promise((done) => child.once("close", (code, signal) => done(code ?? signal)));
	return run;
};
const start = (...args) => startIn(home, ...args);
const start2 = (...args) => startIn(`${home}-chat`, ...args);
const alive = (pid) => { try { return process.kill(Number(pid), 0); } catch { return false; } };
const sessionFile = () => join(home, "sessions", readdirSync(join(home, "sessions"), { recursive: true }).find((name) => name.endsWith(".jsonl")));
const sessionLines = () => {
	return readFileSync(sessionFile(), "utf8").split("\n").filter(Boolean).map((line) => { try { return JSON.parse(line); } catch { return {}; } });
};
/** Which line of the session holds an agent's call of a tool. */
const callOf = (agent, tool) => readFileSync(sessionFile(), "utf8").split("\n").findIndex((line) => line.startsWith(`{"type":"message","agent":${agent},`) && line.includes(`"name":"${tool}"`));
/** How many replies each agent had, so that one that begins again would show. */
const replies = () => sessionLines().filter((line) => line.agent > 0 && line.message?.role === "assistant").length;

const first = start("--prompt", `lead ${agents}`);
while (!first.err.includes("waiting for agents")) { if (first.child.exitCode !== null) break; await sleep(50); }
await sleep(1500);
first.child.kill("SIGKILL");
expect((await first.done) === "SIGKILL", `the first run ended by itself: ${first.err.slice(-300)}`);
const had = replies();

const second = start("--continue", "--prompt", "continue");
await sleep(2500);
// A slow computer needs longer until both of the agents below have come far enough.
for (let tries = 0; tries < 100 && agents >= 8 && ![[6, "write"], [8, "edit"]].every(([agent, tool]) => callOf(agent, tool) > 0); tries++) await sleep(100);
second.child.kill("SIGKILL");
expect((await second.done) === "SIGKILL", `the second run ended by itself: ${second.out.slice(-200)} ${second.err.slice(-300)}`);

// A kill between an agent's call and its result is rare, so two agents are put back to that moment: one whose write was
// never done, and one whose edit was.
for (const [agent, tool] of agents < 8 ? [] : [[6, "write"], [8, "edit"]]) {
	const lines = readFileSync(sessionFile(), "utf8").split("\n");
	const at = callOf(agent, tool);
	expect(at > 0, `agent ${agent} had not come to its ${tool} at the second kill`);
	if (at < 0) continue;
	writeFileSync(sessionFile(), lines.filter((line, i) => i <= at || !["message", "result"].some((type) => line.startsWith(`{"type":"${type}","agent":${agent},`))).join("\n"));
	if (tool === "write") rmSync(join(work, `out/agent-${agent}.txt`), { force: true });
}

const third = start("--continue", "--prompt", "continue");
let rssMb = 0;
// Asking Windows takes so long that the fake model would answer late.
const watch = process.platform !== "win32" && setInterval(() => { try { rssMb = Math.max(rssMb, usageOf(third.child.pid).rssMb); } catch {} }, 100);
const code = await Promise.race([third.done, sleep(60_000).then(() => "too slow")]);
clearInterval(watch);
if (code === "too slow") third.child.kill("SIGKILL");
expect(code === 0 && third.out.includes("RESUMED"), `the third run ended with ${code}: ${third.out.slice(-200)} ${third.err.slice(-300)}`);
let right = 0;
for (let i = 1; i <= agents; i++) try { if (readFileSync(join(work, `out/agent-${i}.txt`), "utf8") === `two ${i}\n3é\n`) right++; } catch {}
expect(right === agents, `${agents - right} of ${agents} agents never finished their file`);
const lines = sessionLines();
const started = lines.filter((line) => line.type === "agent").length;
expect(started === agents + 1, `${started} agents were started, not ${agents + 1}`);
expect(had > agents, `the first kill came too early: ${had} replies`);
const waited = lines.filter((line) => line.agent === 0 && JSON.stringify(line.message ?? "").includes(`(piece ${agents}): done`)).length;
expect(waited === 1, `the main agent heard of its agents ${waited} times`);
const { bad, repeated } = await stats();
expect(bad.length === 0, `refused requests: ${bad.slice(0, 5).join("; ")}`);
// What was cut off in the middle is done again, and nothing else.
expect(repeated >= (agents < 8 ? 0 : 2) && replies() === agents * 8 + 1 + repeated, `the agents needed ${replies()} replies, not ${agents * 8 + 1} and ${repeated} for what was cut off`);

// As the Liner Code app uses it: each agent is a call of the main agent, and the app knows agents by their number.
{
	const server = { name: "liner", command: process.execPath, args: [join(root, "bench/acp.mjs"), "serve", "liner"], env: [] };
	const open = () => {
		const child = spawn(program, ["acp", "--allow-commands", "--base-url", `http://127.0.0.1:${port}`, "--max-agents", "20"], { cwd: work, env: { ...process.env, ANTHROPIC_API_KEY: "test-key", LINER_CODE_CLI_HOME: `${home}-app` }, stdio: ["pipe", "pipe", "inherit"] });
		children.push(child);
		const app = { child, text: "", agents: new Map() };
		const waiting = new Map();
		app.ask = (method, params) => new Promise((done) => {
			waiting.set(waiting.size + 1, done);
			child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: waiting.size, method, params })}\n`);
		});
		createInterface({ input: child.stdout }).on("line", (line) => {
			const { id, method, params, result, error } = JSON.parse(line);
			if (!method) return waiting.get(id)?.(result ?? { error });
			const { update } = params;
			if (update?.sessionUpdate === "agent_message_chunk") app.text += update.content.text;
			const agent = update?._meta?.["liner-code"]?.agent;
			if (agent) app.agents.set(agent.id, { ...agent, title: update.title ?? app.agents.get(agent.id)?.title });
		});
		return app;
	};
	const ask = (sessionId, text) => ({ sessionId, prompt: [{ type: "text", text }] });
	let app = open();
	await app.ask("initialize", { protocolVersion: 1, clientCapabilities: {} });
	const { sessionId } = await app.ask("session/new", { cwd: work, mcpServers: [server] });
	app.ask("session/prompt", ask(sessionId, "delegate 5"));
	while (app.agents.size < 7) await sleep(50);
	await sleep(1500);
	app.child.kill("SIGKILL");
	const before = [...app.agents].filter(([, agent]) => agent.state === "working").map(([id]) => id).sort();
	app = open();
	await app.ask("initialize", { protocolVersion: 1, clientCapabilities: {} });
	await app.ask("session/load", { sessionId, cwd: work, mcpServers: [server] });
	const over = app.ask("session/prompt", ask(sessionId, "continue"));
	await sleep(1500);
	const after = [...app.agents.keys()].sort();
	expect(before.length > 3 && before.every((id) => after.includes(id)), `the app had agents ${before} and now has ${after}`);
	const stopped = await app.ask("_liner-code/stop_agent", { sessionId, agent: 7 });
	const end = await Promise.race([over, sleep(30_000).then(() => "too slow")]);
	expect(stopped.stopped && end.stopReason === "end_turn" && app.text.includes("RESUMED"), `the app's turn ended with ${JSON.stringify(end)}: ${app.text.slice(-200)}`);
	app.child.stdin.end();
	const { bad } = await stats();
	expect(bad.length === 0, `refused requests: ${bad.slice(0, 5).join("; ")}`);
}

// Fusion, whose agents have checks, a review, which begins again, and a team, in which one agent waits for another. The model here goes by what it is told.
{
	const scripts = {
		fusion: {
			args: ["--fusion", "anthropic:claude-haiku-5-5"],
			reply: (first, n) => first.includes("make it") ? (n === 1 ? [["bash", { command: "sleep 1.5; echo half >half.txt" }]] : n === 3 ? [["bash", { command: "echo 1 >made.txt" }]] : "I made it") : n === 1 ? [["start_agents", { agents: [{ name: "maker", task: "make it", check: "test -f made.txt" }] }]] : "END",
			check: (last) => last.includes("I made it") && last.includes("Its check passed."),
		},
		review: {
			args: ["--review", "agent"],
			reply: (first, n) => first.includes("Review a change") ? (n === 1 ? [["bash", { command: "sleep 1.5" }]] : "Nothing to change.") : first.includes("write a.js") ? (n === 1 ? [["write", { path: "a.js", content: "1" }]] : "The part is done") : n === 1 ? [["start_agents", { agents: [{ name: "part", task: "write a.js" }] }], ["wait_agents", {}]] : "END",
			check: (last, asked) => last.includes("The part is done") && asked.filter((messages) => JSON.stringify(messages[0]).includes("Review a change") && messages.length === 1).length === 2,
		},
		team: {
			args: [],
			reply: (first, n) => first.includes("make the data") ? (n === 1 ? [["bash", { command: "sleep 1.5; echo half >data.txt" }]] : n === 3 ? [["bash", { command: "echo whole >data.txt" }]] : "THE DATA IS MADE") : first.includes("show the data") ? (n === 1 ? [["bash", { command: "cat data.txt" }]] : "THE PAGE IS MADE") : n === 1 ? [["start_agents", { agents: [{ name: "the page", task: "show the data", files: ["page.txt"], after: ["the data"] }, { name: "the data", task: "make the data", files: ["data.txt"], check: "grep -q whole data.txt" }] }], ["wait_agents", {}]] : "END",
			check: (last, asked) => last.includes("THE PAGE IS MADE") && last.includes("Its check passed.") && asked.filter((messages) => JSON.stringify(messages[0]).includes("show the data")).every((messages) => JSON.stringify(messages[0]).includes("THE DATA IS MADE") && JSON.stringify(messages[0]).includes("the data, which changes data.txt")),
		},
	};
	const asked = { fusion: [], review: [], team: [] };
	const server = createServer(async (req, res) => {
		const parts = [];
		for await (const part of req) parts.push(part);
		const { messages } = JSON.parse(Buffer.concat(parts));
		const name = req.url.split("/")[1];
		asked[name].push(messages);
		const reply = messages.at(-1).content === "go on" ? "END" : scripts[name].reply(JSON.stringify(messages[0].content), messages.length);
		const calls = Array.isArray(reply) ? reply : [];
		res.writeHead(200, { "content-type": "text/event-stream" });
		const send = (data) => res.write(`event: ${data.type}\ndata: ${JSON.stringify(data)}\n\n`);
		send({ type: "message_start", message: { usage: { input_tokens: 9, output_tokens: 1 } } });
		const blocks = calls.length ? calls.map(([tool, input], i) => [{ type: "tool_use", id: `t${asked[name].length}_${i}`, name: tool, input: {} }, { type: "input_json_delta", partial_json: JSON.stringify(input) }]) : [[{ type: "text", text: "" }, { type: "text_delta", text: reply }]];
		for (const [index, [content_block, delta]] of blocks.entries()) {
			send({ type: "content_block_start", index, content_block });
			send({ type: "content_block_delta", index, delta });
			send({ type: "content_block_stop", index });
		}
		send({ type: "message_delta", delta: { stop_reason: calls.length ? "tool_use" : "end_turn" }, usage: { output_tokens: 7 } });
		send({ type: "message_stop" });
		res.end();
	});
	await new Promise((done) => server.listen(0, "127.0.0.1", done));
	await Promise.all(Object.entries(scripts).map(async ([name, { args, check }]) => {
		const folder = join(scratch, name);
		mkdirSync(folder);
		const run = async (wait, ...more) => {
			const child = spawn(program, ["--allow-commands", "--base-url", `http://127.0.0.1:${server.address().port}/${name}`, ...args, ...more], { cwd: folder, env: { ...process.env, ANTHROPIC_API_KEY: "test-key", LINER_CODE_CLI_HOME: `${home}-${name}` }, stdio: ["ignore", "pipe", "pipe"] });
			children.push(child);
			let out = "";
			child.stdout.on("data", (data) => (out += data));
			child.stderr.on("data", (data) => (out += data));
			const ended = new Promise((done) => child.once("close", done));
			await Promise.race([ended, wait()]);
			child.kill("SIGKILL");
			await ended;
			return out;
		};
		// Killed while the command sleeps.
		const sleeps = () => asked[name].length >= { fusion: 2, review: 4, team: 2 }[name];
		await run(async () => { while (!sleeps()) await sleep(20); await sleep(500); }, "--prompt", "begin");
		const out = await run(() => sleep(15_000), "--continue", "--prompt", "go on");
		const heard = JSON.stringify(asked[name].at(-1));
		expect(out.includes("END") && check(heard, asked[name]), `${name} did not go on: ${out.slice(-400)}\n  the last request was ${heard.slice(-900)}`);
	}));
	server.close();
}

// The same in the chat, where Liner starts again by itself.
const windows = process.platform === "win32";
if (!windows) {
	const name = `liner-crash-${process.pid}`;
	const tmux = (...args) => execFileSync("tmux", args, { encoding: "utf8" });
	const screen = () => tmux("capture-pane", "-p", "-t", name);
	const say = async (text) => { tmux("send-keys", "-t", name, "-l", text); await sleep(100); tmux("send-keys", "-t", name, "Enter"); };
	const see = async (what, wanted, seconds = 10) => {
		for (let tries = seconds * 10; tries > 0; tries--, await sleep(100)) if (typeof wanted === "string" ? screen().includes(wanted) : wanted(screen())) return;
		throw new Error(`${what}: never saw it on\n${screen()}`);
	};
	const open = (args = "") => `clear; ANTHROPIC_API_KEY=test-key LINER_CODE_CLI_HOME=${home}-chat ${program} --allow-commands --base-url http://127.0.0.1:${port} --max-commands 8 --max-agents ${agents + 3} ${args}`;
	const children = (pid) => { try { return execFileSync("pgrep", ["-P", String(pid), "-x", "liner-code"], { encoding: "utf8" }).trim().split("\n").filter(Boolean); } catch { return []; } };
	try {
		tmux("new-session", "-d", "-s", name, "-x", "120", "-y", "40", "-c", work, "env PS1='$ ' sh");
		const shell = tmux("display-message", "-p", "-t", name, "#{pane_pid}").trim();
		await sleep(300);
		await say(open());
		await see("the chat", "Say what to do");
		await say(`lead ${agents + 1}`);
		await see("agents at work", (text) => new RegExp(`\\b${agents + 1} working`).test(text), 20);
		const [keeper] = children(shell);
		const [first] = children(keeper);
		expect(first, "the chat has no keeper");
		// Another terminal must not go on with the same agents.
		const other = start2("--continue", "--prompt", "continue");
		expect((await other.done) === 2 && other.err.includes("at work in another liner-code"), `a second Liner went on with agents that were at work: ${other.err.slice(-300)}`);
		process.kill(Number(first), "SIGKILL");
		await see("the chat again", (text) => text.includes("Liner was cut off in the middle of this. It goes on with all") || text.includes("It goes on with"), 5);
		const [next] = children(keeper);
		expect(next && next !== first, "Liner was not started again");
		await sleep(1500);
		// A closed window ends both, and what was at work waits for the next start.
		tmux("kill-session", "-t", name);
		const closed = performance.now();
		while ((alive(next) || alive(keeper)) && performance.now() - closed < 4000) await sleep(50);
		expect(!alive(next) && !alive(keeper), `${alive(next) ? "a chat" : "a keeper"} lives on without its window`);
		if (process.env.DEBUG) console.log(`gone after ${performance.now() - closed} ms`);
		const pause = (await stats()).requests;
		await sleep(1000);
		expect((await stats()).requests === pause, "agents went on without a window");
		tmux("new-session", "-d", "-s", name, "-x", "120", "-y", "40", "-c", work, "env PS1='$ ' sh");
		await sleep(300);
		await say(open("-c"));
		await see("agents that go on", "It goes on with", 5);
		await see("the end", `ALL-DONE ${agents + 1}`, 60);
		await say("/quit");
		await see("the shell", (text) => text.includes("Continue with: liner-code --resume") && /\n\$ *\n*$/.test(text.trimEnd() + "\n"));
		await say("stty -a | grep -o ' echo ' ; echo fine");
		await see("a usable terminal", (text) => / echo *\nfine/.test(text));
		// Who leaves while agents work means to stop.
		await say(open());
		await see("the chat", "Say what to do");
		await say("lead 2");
		await see("agents at work", "working", 20);
		await say("/quit");
		await see("the shell", "Continue with:");
		await say(open("-c"));
		await see("the stopped chat", "lead 2");
		await sleep(500);
		expect(!screen().includes("It goes on"), "agents that the person stopped went on");
	} catch (error) {
		problems.push(error.message);
	} finally {
		try { tmux("kill-session", "-t", name); } catch {}
	}
	const { bad: later } = await stats();
	expect(later.length === 0, `refused requests: ${later.slice(0, 5).join("; ")}`);
}
model.kill();
console.log(`${problems.length ? "FAIL" : "PASS"} agents=${agents} finished=${right} replies_before_the_first_kill=${had} replies=${replies()} rss_mb_after_the_crashes=${rssMb.toFixed(1)}`);
for (const problem of problems) console.log(`- ${problem}`);
process.exit(problems.length ? 1 : 0);
