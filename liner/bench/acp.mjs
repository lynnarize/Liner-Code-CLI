// Drives `liner-code acp` as another app would, against the fake model, and measures Liner while its agents work.
// Usage: node bench/acp.mjs AGENTS
import { execFile, execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { powershell, usageOf } from "./usage.mjs";

// The same file is the server whose tools the app hands over: `node acp.mjs serve NAME`. The app also answers for one itself.
function answerAs(server, { id, method, params }) {
	const tool = (name) => ({ name, description: "Repeats", inputSchema: { type: "object", properties: { say: { type: "string" } } } });
	// Liner has to run the app's `subagent` itself, but only the app's.
	const tools = [tool("echo"), tool("subagent")];
	const answer = {
		initialize: ({ protocolVersion }) => ({ protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "echo", version: "1" } }),
		"tools/list": () => ({ tools }),
		"tools/call": (params) => ({ content: [{ type: "text", text: `${server} heard ${params.arguments.say}` }] }),
	};
	return id === undefined ? undefined : { jsonrpc: "2.0", id, result: answer[method](params) };
}
if (process.argv[2] === "serve") {
	for await (const line of createInterface({ input: process.stdin })) {
		const answer = answerAs(process.argv[3], JSON.parse(line));
		if (answer) process.stdout.write(`${JSON.stringify(answer)}\n`);
	}
	process.exit(0);
}

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const agents = Number(process.argv[2] ?? 100);
const work = mkdtempSync(join(tmpdir(), "liner-acp-"));
// What the agents read has one size for every version, so their memory can be compared, and it fits into one result.
const readFile = `${work}-read-me.md`;
writeFileSync(readFile, Array.from({ length: 600 }, (_, i) => `${i + 1}. An ordinary line of text for the agents to read, with "quotes" and é.\n`).join(""));
const env = { ...process.env, PROVIDER: "fireworks", READ_FILE: readFile };
const model = spawn(process.execPath, [join(root, "bench/fake-model.mjs")], { env, stdio: ["ignore", "pipe", "inherit"] });
const port = await new Promise((done) => model.stdout.once("data", (data) => done(Number(data))));
const problems = [];
const expect = (ok, what) => {
	console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
	if (!ok) problems.push(what);
};

const PIPE = "_liner-code/mcp";
const text = (row) => (row.content ?? []).map((c) => c.content?.text ?? "").join("");

const windows = process.platform === "win32";
const childrenOf = (pid) => windows ? Number(powershell(`@(Get-CimInstance Win32_Process -Filter "ParentProcessId=${pid}" | Where-Object Name -ne conhost.exe).Count`)) : execFileSync("ps", ["-A", "-o", "ppid="], { encoding: "utf8" }).split("\n").filter((line) => Number(line) === pid).length;

/** Every Liner that was started. */
const children = [];

function open(...more) {
	const args = ["acp", ...more, "--provider", "fireworks", "--base-url", `http://127.0.0.1:${port}/inference`, "--max-agents", agents + 2, "--max-commands", 8].map(String);
	const child = spawn(join(root, "liner-code"), args, { cwd: work, env: { ...process.env, FIREWORKS_API_KEY: "test-key", LINER_CODE_CLI_HOME: join(work, "home") }, stdio: ["pipe", "pipe", "inherit"] });
	children.push(child);
	const app = { child, bytes: 0, text: "", rows: new Map(), agents: new Map(), messages: new Map(), uses: [], asked: [], open: new Map(), clash: false, piped: 0 };
	const waiting = new Map();
	let last = 0;
	const send = (message) => child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
	app.tell = (method, params) => send({ method, params });
	app.ask = (method, params) => new Promise((done) => {
		waiting.set(++last, done);
		send({ id: last, method, params });
	});
	createInterface({ input: child.stdout }).on("line", (line) => {
		app.bytes += line.length;
		const { id, method, params, result, error } = JSON.parse(line);
		if (!method) return waiting.get(id)?.(result ?? { error });
		if (method === PIPE) {
			app.piped++;
			const message = answerAs("liner", params.message);
			return message && send({ method: PIPE, params: { message } });
		}
		if (method === "session/request_permission") {
			const { toolCall, options } = params;
			const about = toolCall.kind === "execute" ? "a command" : toolCall.kind;
			// Every command of the fake model's agents runs the same programs or shares one with them.
			if (toolCall.kind === "edit" && [...app.open.values()].includes("edit")) app.clash = true;
			app.open.set(id, about);
			app.asked.push(toolCall);
			return setTimeout(() => {
				app.open.delete(id);
				send({ id, result: { outcome: { outcome: "selected", optionId: options.find((o) => o.kind === "allow_once").optionId } } });
			}, 1);
		}
		const { update } = params;
		if (update.sessionUpdate === "config_option_update") app.options = update.configOptions;
		if (update.sessionUpdate === "agent_message_chunk") {
			app.text += update.content.text;
			app.messages.set(update.messageId, (app.messages.get(update.messageId) ?? "") + update.content.text);
		}
		if (update.sessionUpdate === "agent_thought_chunk") app.thoughts += update.content.text;
		if (update.sessionUpdate.startsWith("tool_call")) {
			const before = app.rows.get(update.toolCallId);
			const step = /^1\. (.*)$/m.exec(update.status === "in_progress" ? text(update) : "")?.[1];
			app.rows.set(update.toolCallId, { ...before, ...update, steps: [...(before?.steps ?? []), ...(step ? [{ step, at: performance.now() }] : [])], over: performance.now() });
			const agent = update._meta?.["liner-code"]?.agent;
			if (agent) {
				const known = app.agents.get(update.toolCallId) ?? { list: new Map(), times: [] };
				for (const one of agent.steps) known.list.set(one.n, [...(known.list.get(one.n) ?? []), one]);
				app.agents.set(update.toolCallId, { ...agent, list: known.list, times: [...known.times, performance.now()], nows: [...(known.nows ?? []), agent.now] });
			}
		}
		if (update.sessionUpdate === "usage_update") app.uses.push((app.context = update));
	});
	return app;
}

const mcpServers = ["liner", "other"].map((name) => ({ name, command: process.execPath, args: [fileURLToPath(import.meta.url), "serve", name], env: [] }));
// The app's own tools over the pipe, as an app that knows how names them. The conversations that go on in a new process get them from a command.
const overPipe = [{ type: PIPE, name: "liner" }, mcpServers[1]];
const prompt = (sessionId, text) => ({ sessionId, prompt: [{ type: "text", text }] });
try {
	const app = open();
	const hello = await app.ask("initialize", { protocolVersion: 1, clientCapabilities: {} });
	expect(hello.agentCapabilities._meta?.["liner-code"]?.pipe === 1 && !hello.agentCapabilities._meta["liner-code"].chat, "it says that it takes the app's tools over the pipe");
	const { sessionId, configOptions } = await app.ask("session/new", { cwd: work, mcpServers: overPipe });
	expect(configOptions.map((o) => o.id).join() === "model,effort,mode", "a new conversation has its options");
	for (let tries = 50; tries > 0 && !app.options; tries--) await new Promise((done) => setTimeout(done, 100));
	const brandNew = app.options?.find((o) => o.id === "model").options.flatMap((o) => o.options ?? [o]).find((o) => JSON.stringify(o).includes("brand-new-1"));
	expect(brandNew && !JSON.stringify(app.options).includes("only-embeds"), "the app hears of a model that only the service's own list has");
	const taken = await app.ask("session/set_config_option", { sessionId, configId: "model", value: brandNew?.value });
	expect(taken.configOptions?.find((o) => o.id === "model").currentValue === brandNew?.value, "and can choose it");
	await app.ask("session/set_config_option", { sessionId, configId: "model", value: configOptions[0].currentValue });

	const { tools: given } = await app.ask("_liner-code/tools", { sessionId });
	expect(given.includes("bash") && given.includes("subagent") && given.includes("liner_echo") && !given.includes("liner_subagent"), `the app learns the names of the tools (${given.length})`);
	const remote = await app.ask("session/prompt", prompt(sessionId, "remote 1"));
	const calls = [...app.rows.values()].map((row) => `${row.title} ${row.status}`).join();
	expect(remote.stopReason === "end_turn" && calls === "liner_echo completed,other_echo completed", `the tools of servers work (${calls})`);
	expect(app.piped >= 3 && childrenOf(app.child.pid) === 1, `only the other server is a process (${app.piped} messages over the pipe)`);
	expect(app.asked.map((call) => `${call.title} ${call.name}`).join() === "other_echo other_echo", "only the other server's tool asks");
	expect([...app.rows.values()].every((row) => row.name === row.title), "each call carries the name of its tool");

	const next = await app.ask("session/new", { cwd: work, mcpServers: overPipe });
	app.rows.clear();
	app.asked.length = 0;
	app.text = "";
	const cpu = usageOf(app.child.pid).cpuMs;
	const quiet = app.bytes;
	const started = performance.now();
	const done = await app.ask("session/prompt", prompt(next.sessionId, `lead ${agents}`));
	const seconds = (performance.now() - started) / 1000;
	const { rssMb, cpuMs } = usageOf(app.child.pid);
	const sent = app.bytes - quiet;
	const rows = [...app.rows.values()];
	expect(done.stopReason === "end_turn" && app.text.includes(`ALL-DONE ${agents}`), `the turn ends (${JSON.stringify(done)})`);
	const { inputTokens, cachedReadTokens, outputTokens, totalTokens } = done.usage ?? {};
	expect(outputTokens >= agents * 7 && totalTokens === inputTokens + cachedReadTokens + outputTokens, "its tokens are those of every agent");
	const finished = rows.filter((row) => row.status === "completed" && /^Delegation results:\n✓ Task 1: completed \(\d+\.\ds, role=piece \d+\)\nTools: .*\nDONE-\d+$/.test(text(row)));
	expect(finished.length === agents, `${finished.length} of ${agents} agents end as done`);
	expect(rows.length === agents + 1 && rows.some((row) => text(row).includes("Task 1: interrupted")), "the stopped agent is the only other row");
	const listed = [...app.agents.values()];
	const whole = ({ list, tools }) => list.size === tools && [...list.keys()].every((n) => n >= 1 && n <= tools) && [...list.values()].every((told) => told.length <= 2 && ["done", "failed"].includes(told.at(-1).status));
	const shape = ({ title, at, kind, path }) => /^(Read|Edit|Write|Run|Search for|Find) \S/.test(title) && Math.abs(Date.now() - at) < 600000 && Boolean(path) === ["read", "edit"].includes(kind);
	expect(listed.length === rows.length && listed.every((agent) => agent.state !== "working" && agent.report && !agent.now && whole(agent)), `each row has every step of its agent, told at most twice (${listed.reduce((sum, { list }) => sum + list.size, 0)} steps)`);
	expect(listed.every(({ title }) => title === "runaway" || /^piece \d+$/.test(title)), "a row is titled with the agent's job");
	// The whole chat of one agent, asked for only now.
	const chatOf = async (from, sessionId, agent) => {
		const parts = [];
		for (let next = 0; ; ) {
			const answer = await from.ask("_liner-code/agent_chat", { sessionId, agent, from: next });
			if (answer.error) return answer;
			parts.push(...answer.parts);
			next = answer.next;
			if (!answer.more) return { ...answer, parts };
		}
	};
	const second = listed.find(({ title }) => title === "piece 2");
	const asked = performance.now();
	const talk = await chatOf(app, next.sessionId, second.id);
	const took = performance.now() - asked;
	const ran = talk.parts.filter(({ call }) => call);
	expect(talk.parts[0].user.endsWith("agent 2: do the work") && talk.parts.at(-1).text === "DONE-2" && !talk.working, `an agent's whole chat comes when the app asks (${talk.parts.length} parts in ${Math.round(took)} ms)`);
	expect(ran.length === second.tools && ran.every(({ call }) => talk.parts.some(({ result }) => result === call)) && talk.parts.some(({ failed, text }) => failed && text.includes("[exit code 3]")), "with every call and what came back");
	expect((await app.ask("_liner-code/agent_chat", { sessionId: next.sessionId, agent: 0 })).error && (await app.ask("_liner-code/agent_chat", { sessionId: "../x", agent: 1 })).error, "but not the main agent's, or that of no conversation");
	expect(listed.every(({ list }) => [...list.values()].flat().every(shape)), "steps start with a verb the app knows");
	expect(listed.every(({ times }) => times.slice(1, -2).every((at, i) => at - times[i] >= 950)), "a row changes at most once a second while its agent works");
	expect(app.asked.length >= agents * 5 && !app.clash, `every command and change is asked about, one at a time (${app.asked.length})`);
	expect(app.context.used > 0 && app.context.size > 0, "the length of the conversation is known");
	const costs = app.uses.map(({ cost }) => cost.amount);
	// What the fake model's tokens cost at the price of the usual Fireworks model.
	const price = (inputTokens * 0.375 + cachedReadTokens * 0.0075 + outputTokens * 1.5) / 1e6;
	const own = costs.slice(costs.lastIndexOf(0));
	expect(app.context.cost.currency === "USD" && Math.abs(costs.at(-1) - price) < 1e-9, `the app hears what it all cost ($${costs.at(-1)})`);
	expect(own.every((cost, i) => !i || cost >= own[i - 1]) && own.some((cost) => cost > 0 && cost < price / 2), `and hears it while the agents work (${own.length} times)`);

	// The words that the app teaches, with a second terminal beside it, which Windows does not have yet.
	const home = join(work, "home");
	const terminal = async (...words) => (await promisify(execFile)(join(root, "liner-code"), ["agents", ...words], { cwd: work, env: { ...process.env, LINER_CODE_CLI_HOME: home } }).catch((error) => error)).stdout;
	const few = Math.min(agents, 20);
	const third = await app.ask("session/new", { cwd: work, mcpServers });
	app.rows.clear();
	app.text = "";
	const delegated = app.ask("session/prompt", prompt(third.sessionId, `delegate ${few}`));
	const sleeping = async () => {
		for (let tries = 0; tries < 50; tries++) {
			await new Promise((done) => setTimeout(done, 200));
			const found = [...app.agents.values()].find((agent) => agent.now === "Run sleep 47" && agent.state === "working");
			if (found) return found;
		}
	};
	let list = "";
	let socket = "";
	if (windows) {
		const { id } = await sleeping();
		await new Promise((done) => setTimeout(done, 1200));
		await app.ask("_liner-code/stop_agent", { sessionId: third.sessionId, agent: id });
	} else {
		for (let tries = 0; tries < 50 && !/runaway: bash: sleep 47/.test(list); tries++) {
			await new Promise((done) => setTimeout(done, 200));
			list = await terminal();
		}
		const id = /^ {2}(\d+) {2}runaway: bash: sleep 47/m.exec(list)?.[1];
		expect(id && list.includes("piece 1"), "a second terminal lists the agents");
		socket = join(home, "run", readdirSync(join(home, "run")).find((name) => name.endsWith(".sock")));
		expect((statSync(socket).mode & 0o777) === 0o600 && (statSync(join(home, "run")).mode & 0o777) === 0o700, "only the person can open the socket");
		await new Promise((done) => setTimeout(done, 1200)); // a row says once a second what its agent does
		const stopped = await terminal("stop", id);
		expect(stopped === `Stopped agent ${id} (runaway).\n`, `a second terminal stops one agent (${stopped.trim()})`);
	}
	await delegated;
	const made = [...app.rows.values()].filter((row) => row.title.startsWith("delegate_task: "));
	expect(app.text.includes(`DELEGATED ${few}`) && made.length === few + 2, `the app's own words start Liner's agents (${made.length} rows)`);
	expect(!existsSync(join(work, "looked.txt")), "an agent that only looks changes nothing");
	const steps = made.flatMap((row) => row.steps.map(({ step }) => step));
	expect(steps.includes("runaway 1 · bash: sleep 47 (runaway)") && steps.some((step) => /^agent \d+: do the work · \w/.test(step)), `rows say what their agent does (${steps.length} updates)`);
	const last = made.filter((row) => row.steps.length > 1 && !row.title.includes("runaway")).every((row) => !row.steps.at(-1).step.includes(" · ") && row.over - row.steps.at(-1).at >= 290);
	expect(last, "each row goes back to its task 300 ms before it ends");
	if (!windows) expect((await terminal()) === "No agents work in this folder.\n" && !existsSync(socket), "the socket goes when the agents end");

	// The app's own Stop button on one agent.
	const fourth = await app.ask("session/new", { cwd: work, mcpServers });
	app.agents.clear();
	const cutting = app.ask("session/prompt", prompt(fourth.sessionId, "delegate 2"));
	const sleeper = await sleeping();
	const stop = (sessionId, agent) => app.ask("_liner-code/stop_agent", { sessionId, agent });
	const live = await chatOf(app, fourth.sessionId, sleeper.id);
	expect(live.working && live.parts.at(-1).command === "sleep 47", "the chat of an agent at work ends with what it does now");
	expect((await stop(fourth.sessionId, 999)).stopped === false && (await stop(fourth.sessionId, 0)).stopped === false && (await stop("other", sleeper.id)).error, "only an agent of this conversation can be stopped");
	// A message for the main agent while it waits for its agents.
	const steer = (sessionId, text) => app.ask("_liner-code/steer", prompt(sessionId, text));
	app.text = "";
	expect((await steer(fourth.sessionId, "continue")).steered === true && (await steer("other", "continue")).error, "a message for a turn at work is taken");
	expect((await stop(fourth.sessionId, sleeper.id)).stopped === true && (await stop(fourth.sessionId, sleeper.id)).stopped === false, "the app stops one agent, once");
	const { stopReason: after } = await cutting;
	const ended = app.agents.get(`agent-${sleeper.id}`);
	const left = [...app.agents.values()].filter((agent) => agent !== ended);
	expect(after === "end_turn" && ended.state === "stopped" && ended.list.get(1).map(({ status }) => status).join() === "running,failed" && left.every(({ state }) => state === "done"), `its row ends as stopped, and the others go on (${left.length})`);

	const answers = [...app.messages.values()].filter((said) => said.includes("RESUMED at"));
	expect(!app.text.includes("DELEGATED") && answers.length === 1 && answers[0].startsWith("RESUMED at"), `the main agent reads it with its next request, and answers in a message of its own (${answers})`);
	expect((await steer(fourth.sessionId, "continue")).steered === false, "one that comes after the turn is left to the app");

	const more = await app.ask("session/new", { cwd: work, mcpServers });
	const cut = app.ask("session/prompt", prompt(more.sessionId, `lead ${agents + 1}`));
	await new Promise((done) => setTimeout(done, 3000));
	const stopping = performance.now();
	const late = steer(more.sessionId, "never read");
	app.tell("session/cancel", { sessionId: more.sessionId });
	const { stopReason, _meta } = await cut;
	expect((await late).steered && _meta?.["liner-code"].unread === 1 && !done._meta, "a stop says how many messages the main agent did not read");
	expect(stopReason === "cancelled" && performance.now() - stopping < 1000, `a stop ends the turn in ${Math.round(performance.now() - stopping)} ms`);
	expect([...app.rows.values()].every((row) => row.status === "completed" || row.status === "failed"), "no row stays open");

	const over = new Promise((done) => app.child.once("exit", done));
	app.child.stdin.end();
	expect((await over) === 0, "it exits when standard input closes");
	const again = open();
	const old = await chatOf(again, next.sessionId, second.id);
	expect(JSON.stringify(old.parts) === JSON.stringify(talk.parts), "an agent's chat can be read in a new process, before any conversation is open");
	await again.ask("session/resume", { sessionId: more.sessionId, cwd: work, mcpServers });
	await again.ask("session/prompt", prompt(more.sessionId, "continue"));
	expect(again.text.includes("RESUMED at"), "the conversation goes on in a new process");
	expect(again.uses[0].cost.amount === 0 && again.uses.at(-1).cost.amount > 0, "and its cost is counted from there");
	again.child.stdin.end();

	// A second look comes after the answer. The app hears why it goes on, and its last words stay the answer.
	const looks = open("--review", "self");
	for (const [n, last] of [[1, "MADE 1"], [2, "Nothing to change in the first line, but MADE AGAIN"]]) {
		const { sessionId } = await looks.ask("session/new", { cwd: work, mcpServers: [] });
		looks.messages.clear();
		looks.thoughts = "";
		await looks.ask("session/prompt", prompt(sessionId, `maker ${n}`));
		expect([...looks.messages.values()].at(-1) === last && looks.thoughts.startsWith("Looking at the change again before it ends"), `after a second look that found ${n === 1 ? "nothing" : "something"}, the last words are "${[...looks.messages.values()].at(-1)}"`);
	}
	looks.child.stdin.end();

	// A bot, which has nothing but the tools of the app's own server.
	const bot = open("--chat");
	const { agentCapabilities } = await bot.ask("initialize", { protocolVersion: 1, clientCapabilities: {} });
	expect(agentCapabilities._meta?.["liner-code"]?.chat === 1 && agentCapabilities._meta["liner-code"].pipe === 1 && agentCapabilities.loadSession, "a chat says that it is one");
	const told = (systemPrompt) => ({ cwd: work, mcpServers, _meta: { "liner-code": { systemPrompt } } });
	expect((await bot.ask("session/new", { cwd: work, mcpServers })).error, "a chat without a system prompt is refused");
	const chat = await bot.ask("session/new", { ...told("Bot 1"), mcpServers: overPipe });
	const names = (await bot.ask("_liner-code/tools", { sessionId: chat.sessionId })).tools.join();
	expect((await bot.ask("_liner-code/agent_chat", { sessionId: next.sessionId, agent: second.id })).error, "a chat can't read what an agent said");
	expect(names === "liner_echo", `a chat has only the app's own tools (${names})`);
	await bot.ask("session/prompt", prompt(chat.sessionId, "chatter 1"));
	expect(bot.text.includes("CHATTED") && !existsSync(join(work, "chatted.txt")) && bot.asked.length === 0 && [...bot.rows.values()].map((row) => row.name).join() === "liner_echo", "a tool that a chat was not given does nothing, and the app sees no call");
	bot.child.stdin.end();
	const later = open("--chat");
	await later.ask("session/resume", { ...told("Bot 2"), sessionId: chat.sessionId });
	await later.ask("session/prompt", prompt(chat.sessionId, "continue"));
	expect(later.text.includes("RESUMED at"), "a chat goes on under a new system prompt");
	expect((await later.ask("session/resume", { ...told("Bot 2"), sessionId: more.sessionId })).error, "a chat can't open an ordinary conversation");
	later.child.stdin.end();
	expect(readdirSync(join(home, "sessions")).every((folder) => !readdirSync(join(home, "sessions", folder)).some((file) => file.includes(chat.sessionId))), "chats are kept apart");

	const stats = await (await fetch(`http://127.0.0.1:${port}/stats`)).json();
	expect(stats.bad.length === 0, `no request was refused ${stats.bad.slice(0, 3).join("; ")}`);
	console.log(`agents=${agents} sent_kb=${Math.round(sent / 1024)} seconds=${seconds.toFixed(1)} peak_rss_mb=${rssMb.toFixed(1)} cpu_percent_of_one_core=${((cpuMs - cpu) / seconds / 10).toFixed(1)}`);
} catch (error) {
	problems.push(error.stack);
	console.log(`FAIL ${error.stack}`);
} finally {
	model.kill();
	// Windows keeps a folder while a program runs in it, so the last ones have to end first.
	for (const child of children) {
		child.stdin.end();
		const limit = setTimeout(() => child.kill(), 5000);
		if (child.exitCode === null && child.signalCode === null) await new Promise((done) => child.once("exit", done));
		clearTimeout(limit);
	}
	rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
	rmSync(readFile, { force: true });
}
console.log(problems.length ? "FAIL" : "PASS");
process.exit(problems.length ? 1 : 0);
