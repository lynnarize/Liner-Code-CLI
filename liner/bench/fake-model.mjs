// A fake Claude API, or with PROVIDER=fireworks a fake of Fireworks' version of it. It plays a main agent that starts many agents, stops one and waits for the rest, and it drives
// each of those through every tool. It refuses any request that a correct client would not send: each conversation must
// hold exactly what the model said before, thinking blocks included, with the right tool results and the same system
// prompt and tools. It also fails some requests on purpose, so a passing run proves the retries too.
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createServer as createSecureServer } from "node:https";
import { isDeepStrictEqual } from "node:util";

const env = (name, fallback) => Number(process.env[name] ?? fallback);
const TURNS = env("TURNS", 8); // of each started agent; the last one is the final answer, and the first 6 use every tool
const TOKENS = env("TOKENS", 60);
const TOKEN_MS = env("TOKEN_MS", 25);
const FIRST_TOKEN_MS = env("FIRST_TOKEN_MS", 800);
const COMMAND_SLEEP = env("COMMAND_SLEEP", 0.1);
const FIREWORKS = process.env.PROVIDER === "fireworks";
const FAULTS = process.env.FAULTS !== "0";
const FILE = process.env.READ_FILE;
const fileText = readFileSync(FILE, "utf8");

const stats = { requests: 0, connections: 0, live: 0, peak: 0, bad: [], faults: 0, notes: 0, maxBody: 0 };
const conversations = new Map(); // by affinity and first message: what the model said, and what must never change
const failedOnce = new Set();

const use = (name, input, want, refused = false) => ({ name, input, want, refused });

function agentTurn(agent, turn) {
	const path = `out/agent-${agent}.txt`;
	const echo = use("bash", { command: `sleep ${COMMAND_SLEEP}; echo "agent-${agent} turn-${turn} é \\"q\\""` }, `agent-${agent} turn-${turn} é "q"\n`);
	const steps = [
		use("read", { path: FILE }, fileText),
		echo,
		use("write", { path, content: `one\ntwo ${agent}\nthree\n` }, `Wrote ${15 + String(agent).length} bytes to ${path}`),
		use("edit", { path, edits: [{ oldText: "three", newText: "3é" }, { oldText: "one\n", newText: "" }] }, `Made 2 edits in ${path}`),
		use("read", { path }, `two ${agent}\n3é\n`),
		use("bash", { command: `cat ${path}; exit 3` }, `two ${agent}\n3é\n\n[exit code 3]`),
	];
	if (turn === TURNS - 1) return { text: `DONE-${agent}` };
	return { calls: [turn < 6 ? steps[turn] : turn % 2 ? echo : steps[0]] };
}

function leadTurn(count, turn) {
	const tasks = Array.from({ length: count }, (_, i) => ({ name: `agent ${i + 1}`, task: `agent ${i + 1}: do the work` }));
	tasks.push({ name: "runaway", task: `runaway ${count}` });
	const ids = (text) => text.startsWith("Started:\n") && text.split("\n").length === count + 2;
	const replies = (text) => tasks.slice(0, count).every((_, i) => text.includes(`(agent ${i + 1}): done\nDONE-${i + 1}`)) && !text.includes("runaway");
	return [
		{ calls: [use("start_agents", { agents: tasks }, ids)] },
		{ calls: [use("stop_agents", { ids: [count + 1] }, "Stopped 1 agents")] },
		{ calls: [use("wait_agents", {}, replies)] },
		{ text: `ALL-DONE ${count}` },
	][turn];
}

/** Starts its agents as the Liner Code app teaches: a `subagent` call for each, all in one reply. One is stopped from outside. */
function delegateTurn(count, turn) {
	if (turn) return { text: `DELEGATED ${count}` };
	const calls = Array.from({ length: count }, (_, i) => use("subagent", { title: `agent ${i + 1}`, prompt: `agent ${i + 1}: do the work`, mode: "write" }, (text) => text.includes(`(agent ${i + 1}): done\nDONE-${i + 1}`)));
	calls.push(use("subagent", { title: "looker", prompt: "looker 1", done_when: "you looked" }, (text) => text.includes("(looker): done\nLOOKED")));
	calls.push(use("subagent", { title: "runaway", prompt: "runaway 1", mode: "write" }, (text) => text.includes("(runaway): stopped\nThe user stopped this agent.")));
	return { calls };
}

function plan(first, turn) {
	const [, kind, number] = /^(agent|lead|runaway|remote|delegate|looker|chatter) (\d+)/.exec(first) ?? [];
	if (kind === "agent") return agentTurn(Number(number), turn);
	if (kind === "lead") return leadTurn(Number(number), turn);
	if (kind === "delegate") return delegateTurn(Number(number), turn);
	// A bot that tries a tool it was not given.
	if (kind === "chatter") return turn ? { text: "CHATTED" } : { calls: [use("liner_echo", { say: "hi" }, "liner heard hi"), use("bash", { command: "touch chatted.txt" }, (text) => text.includes("there is no tool bash"), true)] };
	if (kind === "looker") return turn ? { text: "LOOKED" } : { calls: [use("write", { path: "looked.txt", content: "no" }, (text) => text.includes("started only to look"), true)] };
	if (kind === "remote") return turn ? { text: "REMOTE-DONE" } : { calls: ["liner_echo", "other_echo"].map((name) => use(name, { say: "é" }, `${name.split("_")[0]} heard é`)) };
	if (kind === "runaway") return { quick: true, calls: [use("bash", { command: "sleep 47" }, "")] };
	throw new Error(`unexpected first message ${first}`);
}

function check(req, { messages, system, tools, model, max_tokens, stream, cache_control, output_config }) {
	const { authorization, "x-api-key": key, "x-session-affinity": affinity } = req.headers;
	const right = FIREWORKS
		? req.url === "/inference/v1/messages" && authorization === "Bearer test-key" && !key && affinity && !cache_control && output_config.effort === "low" && model.includes("ultrafast")
		: req.url === "/v1/messages" && key === "test-key" && !authorization && cache_control && output_config.effort === "medium" && model === "claude-opus-5-6";
	if (!right || req.headers["anthropic-version"] !== "2023-06-01" || !max_tokens || !stream) throw new Error("wrong request settings");
	const first = messages[0].content;
	const fixed = JSON.stringify([model, system, tools]);
	// A shortened conversation begins with the agent's task and the notes this server gave it.
	const notes = /^This conversation was shortened\..*<message>\n(.+?)\n<\/message>.*<notes>\nNOTES (\d+)\n<\/notes>/s.exec(first);
	const [task, before] = notes ? [notes[1], Number(notes[2])] : [first, 0];
	if (first.startsWith("looker") && !(first.includes("done when: you looked") && first.includes("Only look"))) throw new Error("the looker was not told its limits");
	const talkId = `${affinity} ${first}`;
	if (!conversations.has(talkId)) conversations.set(talkId, { said: [], fixed });
	const talk = conversations.get(talkId);
	if (first.startsWith("chatter")) {
		if (!/^Bot \d$/.test(system.map?.((part) => part.text).join("") ?? system) || tools.map((tool) => tool.name).join() !== "liner_echo") throw new Error(`the bot was given ${JSON.stringify([system, tools]).slice(0, 300)}`);
		if (talk.fixed !== fixed) {
			// Thinking is only valid under the prompt that it began with.
			talk.fixed = fixed;
			for (const said of talk.said) said.content = said.content.filter((block) => block.type !== "thinking");
		}
	}
	if (talk.fixed !== fixed) throw new Error(`${first}: the model, system prompt or tools changed`);
	let turn = 0;
	let at = 1;
	for (; at < messages.length && messages[at].role === "assistant"; turn++) {
		const said = talk.said[turn];
		if (!isDeepStrictEqual(messages[at].content, said.content)) throw new Error(`${first}: reply ${turn} was changed`);
		at++;
		if (said.calls.length === 0) break;
		const results = messages[at++]?.content;
		said.calls.forEach((call, i) => {
			const { tool_use_id, content, is_error } = results[i];
			const fine = typeof call.want === "function" ? call.want(content) : content === call.want;
			const lost = is_error && content.includes("Liner was stopped");
			const failed = call.refused || (call.want === `${content}` && content.includes("[exit code"));
			if (tool_use_id !== said.content.filter((b) => b.type === "tool_use")[i].id || !(fine || lost) || Boolean(is_error) !== Boolean(failed || lost))
				throw new Error(`${first}: result ${turn} was ${JSON.stringify(results[i]).slice(0, 200)}`);
		});
		if (typeof messages[at]?.content === "string") break;
	}
	const asked = { first: task, talk, turn, before };
	if (at === messages.length) return { ...asked, next: plan(task, before + turn) };
	if (at === messages.length - 1 && messages[at].content === "continue") return { ...asked, turn: 99, next: { text: `RESUMED at ${messages.length}` } };
	if (at === messages.length - 1 && messages[at].content.startsWith("This conversation is getting too long.")) {
		stats.notes++;
		return { ...asked, isNotes: true, next: { quick: true, text: `NOTES ${before + turn}` } };
	}
	throw new Error(`${first}: unexpected message ${JSON.stringify(messages[at]).slice(0, 200)}`);
}

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/** How to fail this request, for some agents, once each. */
function faultFor(first, turn) {
	const agent = Number(/^agent (\d+)/.exec(first)?.[1]);
	const key = `${agent}/${turn}`;
	if (!FAULTS || !agent || failedOnce.has(key)) return;
	const fault = agent === 4 && turn === 1 ? "limited" : { 1: "busy", 2: "cut", 3: "overloaded", 5: "reset" }[agent % 10];
	if (!fault || (fault !== "limited" && turn !== agent % 10)) return;
	failedOnce.add(key);
	stats.faults++;
	return fault;
}

const answer = async (req, res) => {
	const parts = [];
	for await (const part of req) parts.push(part);
	const raw = Buffer.concat(parts);
	stats.requests++;
	stats.maxBody = Math.max(stats.maxBody, raw.length);
	const refuse = (status, type, headers = {}) => {
		res.writeHead(status, { "content-type": "application/json", ...headers });
		res.end(JSON.stringify({ type: "error", error: { type, message: "from the fake model" } }));
	};
	let asked;
	try {
		asked = check(req, JSON.parse(raw));
	} catch (error) {
		stats.bad.push(String(error.message));
		return refuse(400, "invalid_request_error");
	}
	const { first, talk, turn, before, isNotes, next } = asked;
	const fault = faultFor(first, before + turn);
	if (fault === "limited") return refuse(429, "rate_limit_error", { "retry-after": "1" });
	if (fault === "busy") return refuse(529, "overloaded_error");
	if (fault === "reset") return req.socket.destroy();

	stats.peak = Math.max(stats.peak, ++stats.live);
	let gone = false;
	res.on("close", () => {
		stats.live--;
		gone = true;
	});
	res.writeHead(200, { "content-type": "text/event-stream" });
	const send = (data) => gone || res.write(`event: ${data.type}\ndata: ${JSON.stringify(data)}\n\n`);
	const content = [];
	const block = async (whole, empty, deltas, pause) => {
		const index = content.push(whole) - 1;
		send({ type: "content_block_start", index, content_block: empty });
		for (const delta of deltas) {
			send({ type: "content_block_delta", index, delta });
			if (pause) await sleep(pause);
		}
		send({ type: "content_block_stop", index });
	};
	const usage = { input_tokens: Math.round(raw.length / 4), cache_creation_input_tokens: 0, cache_read_input_tokens: 5, output_tokens: 1 };
	const none = { input_tokens: 0, output_tokens: 0 };
	send({ type: "message_start", message: { id: "msg", role: "assistant", content: [], usage: FIREWORKS ? none : usage } });
	send({ type: "ping" });
	if (!next.quick) await sleep(FIRST_TOKEN_MS);
	const tag = Buffer.from(`${first} ${turn}`).toString("base64");
	// Claude signs its thinking and hides it. Fireworks shows it unsigned.
	const thinking = FIREWORKS ? `thinking "${tag}"` : "";
	const signature = FIREWORKS ? "" : tag;
	const thought = FIREWORKS ? { type: "thinking_delta", thinking } : { type: "signature_delta", signature };
	await block({ type: "thinking", thinking, signature }, { type: "thinking", thinking: "", signature: "" }, [thought]);
	const words = next.text ? [next.text] : next.quick ? ["on it"] : Array.from({ length: TOKENS }, (_, i) => (i === 3 ? 'é "quoted"\n' : `w${turn}.${i} `));
	const halfway = fault && words.length / 2;
	const text = (list) => list.map((text) => ({ type: "text_delta", text }));
	await block({ type: "text", text: words.join("") }, { type: "text", text: "" }, text(halfway ? words.slice(0, halfway) : words), TOKEN_MS);
	if (fault === "cut") return res.destroy();
	if (fault === "overloaded") {
		send({ type: "error", error: { type: "overloaded_error", message: "from the fake model" } });
		return res.end();
	}
	const calls = next.calls ?? [];
	for (const [i, { name, input }] of calls.entries()) {
		const id = `toolu_${tag.replace(/\W/g, "")}_${i}`;
		const json = JSON.stringify(input);
		const pieces = json.match(/.{1,40}/gsu).map((partial_json) => ({ type: "input_json_delta", partial_json }));
		await block({ type: "tool_use", id, name, input }, { type: "tool_use", id, name, input: {} }, pieces);
	}
	if (!isNotes) talk.said[turn === 99 ? talk.said.length : turn] = { content, calls };
	send({ type: "message_delta", delta: { stop_reason: calls.length ? "tool_use" : "end_turn" }, usage: { ...(FIREWORKS ? usage : {}), output_tokens: 7 } });
	send({ type: "message_stop" });
	res.end();
};

// CERT and KEY name PEM files; with them the server speaks HTTPS.
const { CERT, KEY } = process.env;
const server = CERT ? createSecureServer({ cert: readFileSync(CERT), key: readFileSync(KEY) }, answer) : createServer(answer);
server.keepAliveTimeout = 60_000;
server.on(CERT ? "secureConnection" : "connection", () => stats.connections++);
server.listen(0, "127.0.0.1", () => console.log(server.address().port));
process.on("SIGUSR2", () => console.log(JSON.stringify(stats)));
