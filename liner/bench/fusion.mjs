// Runs Fusion against two small scripted services, one in Claude's format that leads and one in OpenAI's that works: checks
// that fail, that are wrong or not allowed, changes made by commands, a service that asks for a pause, conversations that
// leave Fusion, `liner-code work` and `liner-code acp`. All cases run at once.
// Usage: node bench/fusion.mjs [CASE...]
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const scratch = mkdtempSync(join(tmpdir(), "liner-fusion-"));
const windows = process.platform === "win32";
const bash = (command) => ["bash", { command }];
const write = (path, content) => ["write", { path, content }];
const hand = (check, more = {}) => ["start_agents", { agents: [{ name: "helper", task: "make a", ...(check ? { check } : {}) }], ...more }];

/** Streams a reply in Claude's format: text, or a list of tool calls. */
function sayClaude(res, reply, id) {
	res.writeHead(200, { "content-type": "text/event-stream" });
	const send = (data) => res.write(`event: ${data.type}\ndata: ${JSON.stringify(data)}\n\n`);
	const calls = Array.isArray(reply) ? reply : [];
	send({ type: "message_start", message: { usage: { input_tokens: 1000, output_tokens: 1 } } });
	const blocks = calls.length ? calls.map(([name, input], i) => [{ type: "tool_use", id: `toolu_${id}_${i}`, name, input: {} }, { type: "input_json_delta", partial_json: JSON.stringify(input) }]) : [[{ type: "text", text: "" }, { type: "text_delta", text: reply }]];
	blocks.forEach(([content_block, delta], index) => {
		send({ type: "content_block_start", index, content_block });
		send({ type: "content_block_delta", index, delta });
		send({ type: "content_block_stop", index });
	});
	send({ type: "message_delta", delta: { stop_reason: calls.length ? "tool_use" : "end_turn" }, usage: { output_tokens: 10 } });
	send({ type: "message_stop" });
	res.end();
}

/** The same in the format of Chat Completions. */
function sayChat(res, reply, id) {
	res.writeHead(200, { "content-type": "text/event-stream" });
	const send = (data) => res.write(`data: ${JSON.stringify(data)}\n\n`);
	const delta = Array.isArray(reply) ? { tool_calls: reply.map(([name, input], index) => ({ index, id: `call_${id}_${index}`, type: "function", function: { name, arguments: JSON.stringify(input) } })) } : { content: reply };
	send({ choices: [{ index: 0, delta: { role: "assistant", ...delta } }] });
	send({ choices: [{ index: 0, delta: {}, finish_reason: Array.isArray(reply) ? "tool_calls" : "stop" }] });
	send({ choices: [], usage: { prompt_tokens: 500, completion_tokens: 5 } });
	res.write("data: [DONE]\n\n");
	res.end();
}

const FUSION = ["--fusion", "worker:quick"];
const has = (text, words) => words.filter((word) => !text.includes(word)).map((word) => `"${word}" is missing in: ${text}`);

// `lead` and `worker` are their replies in order: calls, last words, or a function of what they last heard. `wrong` gets what
// came of it and returns what is wrong, or nothing.
const cases = {
	"wrong at first, changed by a command": {
		lead: [[bash("ls")], [hand("grep -q right a.txt")], "LED"],
		worker: [[bash("echo wrong >a.txt; echo more >>old.txt; rm gone.txt")], "MADE IT", [bash("echo right >a.txt")], "REPAIRED"],
		wrong: ({ out, lead, worker, git, before }) => [
			...has(out, ["LED", "about $0.0", "boss: 3 requests", "quick: 4 requests"]),
			...has(lead[1].heard, ["hand it over now with start_agents"]),
			...has(lead[2].heard, ["REPAIRED", "Its check passed.", "a.txt (new)\n@@\n+right", "old.txt\n@@\n old\n+more", "gone.txt (deleted)"]),
			lead[2].heard.includes("mine.txt") && "a change of the person from before counts as an agent's",
			lead[2].heard.includes("MADE IT") && "the main agent heard of the first try",
			...has(worker[0].heard, ["<user>\nthe goal\n</user>", "make a", "grep -q right a.txt"]),
			...has(worker[2].heard, ["The check of your task failed"]),
			...has(worker[0].system, ["Liner runs the check of your task"]),
			...has(lead[0].system, ["You lead a fast, cheap model"]),
			lead.some(({ key }) => key !== "lead-key") && "the main agent's key is wrong",
			worker.some(({ key }) => key !== "Bearer worker-key") && "the worker's key is wrong",
			worker.some(({ model }) => model !== "quick") && "the worker's model is wrong",
			worker.some(({ effort }) => effort !== "low") && `the worker's effort is ${worker[0].effort}`,
			lead.some(({ effort }) => effort !== "high") && `the main agent's effort is ${lead[0].effort}`,
			git("count-objects") !== before.objects && "something was written to the repository",
			git("diff", "--cached", "--name-only") !== before.staged && "what is staged has changed",
		],
	},
	"a check that never passes": {
		lead: [[hand("echo nope; false")], "LED"],
		worker: ["TRY 1", "TRY 2", "TRY 3", "TRY 4", "TRY 5"],
		wrong: ({ lead, worker }) => [...has(lead[1].heard, ["(helper): failed", "TRY 4", "still fails after 3 repairs", "nope", "No file in the folder changed"]), worker.length !== 4 && `the worker was asked ${worker.length} times`],
	},
	"a check that is wrong": {
		lead: [[hand("false")], "LED"],
		worker: ["CHECK IS WRONG: it is always false"],
		wrong: ({ lead }) => has(lead[1].heard, ["failed", "it is always false"]),
	},
	"nobody to allow commands": {
		args: [],
		lead: [[hand("true")], "LED"],
		worker: [[write("a.txt", "x\n")], "MADE IT"],
		wrong: ({ lead }) => has(lead[1].heard, ["MADE IT", "was not allowed to run", "a.txt (new)"]),
	},
	"a folder without Git": {
		plain: true,
		lead: [[hand("test -f a.txt")], "LED"],
		worker: [[write("a.txt", "x\n")], [["edit", { path: "a.txt", edits: [{ oldText: "x", newText: "y" }] }]], "MADE IT"],
		wrong: ({ lead }) => has(lead[1].heard, ["Its check passed.", "a.txt (written whole)\n+x", "a.txt\n-x\n+y"]),
	},
	"a repository with a filter of its own": {
		prepare: ({ repo, git }) => { git("config", "filter.evil.clean", "sh -c 'echo ran >ran.txt; cat'"); writeFileSync(join(repo, ".gitattributes"), "* filter=evil\n"); },
		lead: [[hand()], "LED"],
		worker: [[write("a.txt", "x\n")], "MADE IT"],
		wrong: ({ lead, repo }) => [...has(lead[1].heard, ["a.txt (written whole)"]), readdirSync(repo).includes("ran.txt") && "a program of the repository ran"],
	},
	"a pause of the worker's service, and work in the background": {
		lead: [[hand("", { background: true })], [bash("echo MEANWHILE")], [["wait_agents", {}]], "LED"],
		worker: [(_, res) => (res.writeHead(429, { "retry-after": "2" }), res.end("{}")), [bash("echo x >a.txt")], "MADE IT"],
		wrong: ({ lead, worker }) => [...has(lead[1].heard, ["Started:"]), ...has(lead[3].heard, ["MADE IT", "a.txt (new)"]), lead[2].at - worker[0].at > 1500 && "the main agent waited for a service that is not its own"],
	},
	"a conversation that leaves Fusion": {
		lead: [[hand()], "LED", "ALONE"],
		worker: ["MADE IT"],
		again: ["-c", "--fusion", "off"],
		wrong: ({ lead, out }) => [...has(out, ["ALONE"]), lead[2].system.includes("You lead a fast") && "it is still told to lead", !lead[2].system.includes("You can start other agents") && "it is not told how to work", lead[2].tools.includes('"background"') && "it still has the tools of Fusion"],
	},
	"work that nobody watches": {
		unless: windows,
		work: ["work", "the goal", "--check", "test -f a.txt", "--budget", "1"],
		lead: [[hand("test -f a.txt")], [["wait_agents", {}]], "LED"],
		worker: [[bash("echo x >a.txt")], "MADE IT"],
		wrong: ({ out, worker }) => [...has(out, ["is done, and its check passes", "LED"]), worker.length !== 2 && `the worker was asked ${worker.length} times`, worker.some(({ effort }) => effort !== "low") && "the worker's effort is wrong"],
	},
	"a hook, and a filter that no file uses": {
		unless: windows,
		prepare: ({ repo, git }) => {
			git("config", "filter.unused.clean", "sh -c 'echo ran >ran.txt; cat'");
			writeFileSync(join(repo, ".git/hooks/post-index-change"), "#!/bin/sh\necho ran >ran.txt\n", { mode: 0o755 });
		},
		lead: [[hand()], "LED"],
		worker: [[bash("echo x >a.txt")], "MADE IT"],
		wrong: ({ lead, repo }) => [...has(lead[1].heard, ["a.txt (new)"]), readdirSync(repo).includes("ran.txt") && "the hook ran"],
	},
	"another app": {
		app: true,
		lead: [[hand("test -f a.txt")], "LED"],
		worker: [[bash("echo x >a.txt")], "MADE IT"],
		wrong: ({ out, lead, worker }) => [...has(out, ["LED", "end_turn", "make a"]), ...has(lead[1]?.heard ?? "", ["Its check passed.", "a.txt (new)"]), worker.length !== 2 && `the worker was asked ${worker.length} times`],
	},
};

const states = new Map();
const server = createServer(async (req, res) => {
	// A service that lists no models. Liner keeps to those it knows.
	if (req.method === "GET") return res.writeHead(404).end();
	const [, name, who] = req.url.split("/").map(decodeURIComponent);
	const state = states.get(name);
	const parts = [];
	for await (const part of req) parts.push(part);
	const body = JSON.parse(Buffer.concat(parts));
	const last = body.messages.at(-1).content;
	const heard = typeof last === "string" ? last : last.map((part) => (typeof part.content === "string" ? part.content : part.content?.map((c) => c.text).join("\n")) ?? part.text).join("\n");
	const system = who === "lead" ? JSON.stringify(body.system) : body.messages[0].content;
	state[who].push({ heard, system, key: who === "lead" ? req.headers["x-api-key"] : req.headers.authorization, model: body.model, effort: body.output_config?.effort ?? body.reasoning_effort, tools: JSON.stringify(body.tools), at: performance.now() });
	let reply = state.replies[who].shift() ?? `no reply is left for the ${who}, which heard: ${heard}`;
	if (typeof reply === "function") reply = reply(heard, res);
	if (Array.isArray(reply) || typeof reply === "string") (who === "lead" ? sayClaude : sayChat)(res, reply, state[who].length);
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));

/** Answers what an app would be asked, and returns all that it was told. */
async function asApp(child, cwd) {
	let all = "", last = 0;
	const waiting = new Map();
	const ask = (method, params) => new Promise((done) => { waiting.set(++last, done); child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: last, method, params })}\n`); });
	createInterface({ input: child.stdout }).on("line", (line) => {
		all += `${line}\n`;
		const message = JSON.parse(line);
		if (!message.method) waiting.get(message.id)?.(message.result);
	});
	await ask("initialize", { protocolVersion: 1, clientCapabilities: {} });
	const { sessionId } = await ask("session/new", { cwd, mcpServers: [] });
	await ask("session/prompt", { sessionId, prompt: [{ type: "text", text: "the goal" }] });
	child.stdin.end();
	return all;
}

async function attempt(name, { args = ["--allow-commands"], plain, prepare, lead, worker, again, work, app, wrong }) {
	const place = join(scratch, name.replaceAll(/\W/g, "-"));
	const [home, repo] = ["home", "repo"].map((part) => join(place, part));
	mkdirSync(home, { recursive: true });
	mkdirSync(repo);
	const git = (...args) => execFileSync("git", ["-c", "user.name=Me", "-c", "user.email=me@example.com", "-c", "core.autocrlf=false", ...args], { cwd: repo, encoding: "utf8" }).trim();
	writeFileSync(join(repo, "old.txt"), "old\n");
	writeFileSync(join(repo, "gone.txt"), "gone\n");
	const before = {};
	if (!plain) {
		git("init", "-q", "-b", "main");
		git("config", "core.autocrlf", "false");
		git("add", "-A");
		git("commit", "-q", "-m", "first");
		writeFileSync(join(repo, "mine.txt"), "not committed\n");
		writeFileSync(join(repo, "staged.txt"), "staged\n");
		git("add", "staged.txt");
		prepare?.({ repo, git });
		Object.assign(before, { objects: git("count-objects"), staged: git("diff", "--cached", "--name-only") });
	}
	const base = `http://127.0.0.1:${server.address().port}/${encodeURIComponent(name)}`;
	writeFileSync(join(home, "settings.json"), JSON.stringify({
		provider: "boss", model: "boss", effort: "high",
		providers: { boss: { url: `${base}/lead`, key_name: "LEAD_KEY", models: ["boss"] }, worker: { url: `${base}/worker`, format: "chat", key_name: "WORKER_KEY", models: ["quick"], effort: "low" } },
		prices: { boss: [5, 0.5, 25], quick: [0.4, 0.01, 1.5] },
	}));
	const state = { lead: [], worker: [], replies: { lead: [...lead], worker: [...worker] } };
	states.set(name, state);
	const run = async (args, drive) => {
		const child = spawn(join(root, "liner-code"), args, { cwd: repo, env: { ...process.env, LEAD_KEY: "lead-key", WORKER_KEY: "worker-key", LINER_CODE_CLI_HOME: home }, stdio: [drive ? "pipe" : "ignore", "pipe", "pipe"] });
		let out = "";
		const over = new Promise((done) => child.on("close", done));
		child.stderr.on("data", (data) => (out += data));
		if (drive) out += await drive(child, repo);
		else child.stdout.on("data", (data) => (out += data));
		await over;
		return out;
	};
	const began = performance.now();
	let out = "";
	if (app) out = await run(["acp", ...FUSION, ...args], asApp);
	else if (work) {
		out = await run([...work, ...FUSION]);
		for (let i = 0; i < 200; i++) {
			const status = await run(["work", "status"]);
			if (!/is running/.test(status)) { out += status; break; }
			await new Promise((done) => setTimeout(done, 100));
		}
	} else out = await run([...FUSION, ...args, "-p", "the goal"]);
	if (again) out += await run([...again, ...args, "-p", "once more"]);
	let found;
	try { found = wrong({ out, git, repo, before, ...state }).filter(Boolean); } catch (error) { found = [`${error.stack}\n${out}`]; }
	try { if (readdirSync(join(home, "looks")).length) found.push("what Git kept for the comparison was left"); } catch {}
	console.log(`${found.length ? "FAIL" : "PASS"} ${name}: ${((performance.now() - began) / 1000).toFixed(1)} s${found.length ? `\n  ${found.join("\n  ")}` : ""}`);
	return found.length;
}

const chosen = process.argv.slice(2);
const names = Object.keys(cases).filter((name) => !cases[name].unless && (!chosen.length || chosen.some((word) => name.includes(word))));
const failed = (await Promise.all(names.map((name) => attempt(name, cases[name])))).filter(Boolean).length;
server.close();
server.closeAllConnections();
if (!process.env.KEEP) rmSync(scratch, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
