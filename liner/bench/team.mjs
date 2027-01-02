// Runs a team of agents against a small scripted service: titles, files that belong to one agent, parts that wait for others,
// checks that send an agent back, and the words that tell the main agent when to split a job. All cases run at once.
// Usage: node bench/team.mjs [CASE...]
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const program = process.env.LINER ?? join(root, "liner-code");
const scratch = mkdtempSync(join(tmpdir(), "liner-team-"));
const bash = (command) => ["bash", { command }];
const write = (path, content) => ["write", { path, content }];
const wait = ["wait_agents", {}];
/** Agents, each as its name, and its task if that is another word, with more fields. */
const start = (...agents) => ["start_agents", { agents: agents.map(([name, more = {}]) => ({ name, task: name, ...more })) }];
const pause = (ms, reply) => () => new Promise((done) => setTimeout(() => done(reply), ms));

/** Streams a reply in Claude's format: text, or a list of tool calls. */
function say(res, reply, id) {
	res.writeHead(200, { "content-type": "text/event-stream" });
	const send = (data) => res.write(`event: ${data.type}\ndata: ${JSON.stringify(data)}\n\n`);
	const calls = Array.isArray(reply) ? reply : [];
	send({ type: "message_start", message: { usage: { input_tokens: 9, output_tokens: 1 } } });
	const blocks = calls.length ? calls.map(([name, input], i) => [{ type: "tool_use", id: `toolu_${id}_${i}`, name, input: {} }, { type: "input_json_delta", partial_json: JSON.stringify(input) }]) : [[{ type: "text", text: "" }, { type: "text_delta", text: reply }]];
	blocks.forEach(([content_block, delta], index) => {
		send({ type: "content_block_start", index, content_block });
		send({ type: "content_block_delta", index, delta });
		send({ type: "content_block_stop", index });
	});
	send({ type: "message_delta", delta: { stop_reason: calls.length ? "tool_use" : "end_turn" }, usage: { output_tokens: 7 } });
	send({ type: "message_stop" });
	res.end();
}

const has = (text, words) => words.filter((word) => !text.includes(word)).map((word) => `"${word}" is missing in: ${text}`);
const lacks = (text, words) => words.filter((word) => text.includes(word)).map((word) => `"${word}" should not be in: ${text}`);
const SPLIT = "If this job has more than about twenty small parts";

// `lead` are the main agent's replies in order, and `agents` those of each other agent, by the first line of its task: calls, last
// words, or a function that gives one later. `heard` has what each was sent last before each reply, and `order` who was asked when.
const cases = {
	"parts of the same file run one after the other": {
		lead: [[start(["first", { files: ["src/a.js"] }], ["second", { files: ["./src/a.js", "b.js"] }], ["third", { files: ["c.js"] }], ["fourth", { files: ["src"] }]), wait], [bash("node -v")], "END"],
		agents: { first: [pause(300, [write("src/a.js", "one"), bash("node -v")]), "FIRST DONE"], second: [[write("src/a.js", "one two"), bash("node -v")], "SECOND DONE"], third: ["THIRD DONE"], fourth: ["FOURTH DONE"] },
		wrong: ({ lead, agents, order, file }) => [
			...has(lead[1], ["1: first\\n", "2: second (begins after first)", "3: third\\n", "4: fourth (begins after first, second)", "SECOND DONE", "FOURTH DONE"]),
			...lacks(agents.second[0], ["FIRST DONE"]),
			order.indexOf("third") < order.lastIndexOf("first") || "the third waited though it has its own file",
			order.indexOf("second") > order.lastIndexOf("first") || "the second began before the first had ended",
			order.indexOf("fourth") > order.lastIndexOf("second") || "the fourth began before the second had ended",
			file("src/a.js") === "one two" || "the second did not build on the first",
		],
	},
	"a part that needs another hears its report": {
		lead: [[start(["the page", { after: ["The Data"] }], ["the data"]), wait], "END"],
		agents: { "the data": ["ROWS HAVE A DATE"], "the page": ["PAGE DONE"] },
		wrong: ({ lead, agents, order }) => [...has(agents["the page"][0], ["ended before you", "## the data", "ROWS HAVE A DATE"]), ...has(lead[1], ["1: the page (begins after the data)", "PAGE DONE"]), order.join() === "lead,the data,the page,lead" || `the order was ${order}`],
	},
	"a part is not started when the one that it needs fails": {
		lead: [[start(["the data", { check: "false" }], ["the page", { after: ["the data"] }], ["the test", { after: ["the page"] }]), wait], "END"],
		agents: { "the data": Array(4).fill("NOT RIGHT"), "the page": ["NEVER"] },
		wrong: ({ lead, agents }) => [...has(lead[1], ["(the page): failed", "needs the work of an agent that did not finish: the data", "(the test): failed", "did not finish: the page"]), !agents["the page"] || "the page was started"],
	},
	"a team that can't work is not started": {
		lead: [[start(["a", { after: ["b"] }], ["b", { after: ["a"] }])], [start(["a", { after: ["nobody"] }])], "END"],
		agents: {},
		wrong: ({ lead, out }) => [...has(lead[1], ["waits for an agent that waits for it; none were started"]), ...has(lead[2], ["no agent has that name; none were started"]), ...has(out, ["agents: 0"])],
	},
	"nobody changes a file of another agent": {
		lead: [[start(["owner", { files: ["a.js"] }], ["guest"])], [write("a.js", "lead")], [wait], [write("a.js", "lead at last")], [bash("node -v")], "END"],
		agents: { owner: [pause(700, [write("a.js", "owner")]), "OWNER DONE"], guest: [[write("a.js", "guest")], "GUEST DONE"] },
		wrong: ({ lead, agents, file }) => [...has(lead[2], ["a.js belongs to agent 1 (owner) until it has ended"]), ...has(agents.guest[0], ["Other agents do other parts", "- owner, which changes a.js"]), ...has(agents.guest[1], ["a.js belongs to another agent", "owner", "say in your reply"]), file("a.js") === "lead at last" || `a.js has: ${file("a.js")}`],
	},
	"Liner runs the check of a part and sends its agent back": {
		lead: [[start(["the part", { check: "grep -q right a.txt" }]), wait], "END"],
		agents: { "the part": [[write("a.txt", "wrong")], "MADE IT", [write("a.txt", "right")], "REPAIRED"] },
		wrong: ({ lead, agents }) => [...has(agents["the part"][0], ["The check of your task", "grep -q right a.txt"]), ...has(agents["the part"][2], ["The check of your task failed"]), ...has(lead[1], ["REPAIRED", "Its check passed", "What changed in the folder", "a.txt (new)"])],
	},
	"a check that fails because of another agent runs again at the end": {
		lead: [[start(["the part", { check: "test ! -e half.txt" }], ["slow"], ["the rest", { after: ["the part"] }]), wait], "END"],
		agents: { slow: [[write("half.txt", "x")], pause(500, [bash("rm half.txt")]), "SLOW DONE"], "the part": [pause(150, "MADE IT"), "CHECK IS WRONG: half.txt is not mine"], "the rest": ["REST DONE"] },
		wrong: ({ lead, order }) => [...has(lead[1], ["(the part): done", "half.txt is not mine", "run again after the other agents had ended, and passed", "REST DONE"]), order.indexOf("the rest") > order.lastIndexOf("slow") || "the rest began too soon"],
	},
	"a check that is still wrong at the end says so": {
		lead: [[start(["the part", { check: "false" }], ["slow"]), wait], "END"],
		agents: { slow: [pause(300, "SLOW DONE")], "the part": ["MADE IT", "CHECK IS WRONG: not mine"] },
		wrong: ({ lead }) => has(lead[1], ["(the part): failed", "run again after the other agents had ended, and still fails: false"]),
	},
	"no agent puts away what others changed": {
		lead: [[start(["tidy"], ["slow"]), wait], [bash("git stash list")], "END"],
		agents: { slow: [[write("old.js", "mine")], pause(600, "SLOW DONE")], tidy: [pause(200, [bash("git stash && git stash pop")]), [bash("git checkout .")], "TIDY DONE"] },
		wrong: ({ agents, file }) => [...has(agents.tidy[1], ["also take away what other agents changed", "git show HEAD:PATH"]), ...has(agents.tidy[2], ["also take away"]), file("old.js") === "mine" || `old.js has: ${file("old.js")}`],
	},
	"agents are shown by their job": {
		lead: [[start(["3", { task: "look at the prices\nand more" }], ["agent 2", { task: "count the words" }], ["fix-the-login"], ["tests"], ["Tests"], ["tests", { task: "more tests" }]), wait], "END"],
		agents: {},
		wrong: ({ lead, out }) => [...has(lead[1], ["1: look at the prices\\n", "2: count the words\\n", "3: fix the login\\n", "4: tests\\n", "5: Tests\\n", "6: tests 2"]), ...has(out, ["agent 1 (look at the prices): done", "agent 3 (fix the login): done"])],
	},
	"the whole is tried once after several agents changed code": {
		lead: [[start(["one"], ["two"]), wait], "TOO SOON", [bash("echo TRIED")], "END"],
		agents: { one: [[write("one.js", "1")], [bash("node -v")], "ONE"], two: [[write("two.js", "2")], [bash("node -v")], "TWO"] },
		wrong: ({ lead, out }) => [...has(lead[1], ["Run the project's tests once on all of it"]), ...has(lead[2], ["nothing ran since on all of it together"]), ...has(out, ["END"])],
	},
	// The project's tests passed in every real run in which agents got their part wrong, so a check is no second look.
	"DeepSeek's agents look at their part again, and then its check runs": {
		args: ["--model", "deepseek-flash"],
		lead: [[start(["one", { check: "grep -q right one.js" }], ["two"]), wait], [write("sum.js", "3")], "TOO SOON", "END"],
		agents: { one: [[write("one.js", "wrong")], "ONE", [write("one.js", "right")], "ONE AGAIN"], two: [[write("two.js", "2")], "TWO", "TWO AGAIN"] },
		wrong: ({ lead, agents }) => [
			...has(agents.one[2], ["look at your change as someone who has to find what is wrong", "You changed: one.js"]),
			...lacks(agents.one.join(), ["The check of your task failed"]),
			...has(agents.two[2] ?? "", ["You changed: two.js"]),
			...has(lead[1], ["ONE AGAIN", "Its check passed"]),
			...has(lead[3], ["You changed: sum.js", "nothing ran since on all of it together"]),
			lead.length === 4 || `the main agent was asked ${lead.length} times`,
		],
	},
	"the whole is tried also when another agent looks at the main agent's change": {
		args: ["--review", "agent"],
		lead: [[start(["one"], ["two"]), wait], [write("sum.js", "3")], "TOO SOON", "STILL TOO SOON", "END"],
		agents: { one: [[write("one.js", "1")], "ONE"], two: [[write("two.js", "2")], "TWO"] },
		wrong: ({ lead }) => [...lacks(lead[3], ["nothing ran since on all of it together"]), ...has(lead[4] ?? "", ["nothing ran since on all of it together"])],
	},
	"the main agent hears once when to split a job": {
		lead: [[bash("ls")], [bash("ls")], "END"],
		agents: {},
		wrong: ({ lead, system }) => [...has(system, ["You can lead a team"]), ...has(lead[1], [SPLIT]), ...lacks(lead[2], [SPLIT])],
	},
	"with --team off it works alone": {
		args: ["--team", "off"],
		lead: [[bash("ls")], "END"],
		agents: {},
		wrong: ({ lead, system }) => [...has(system, ["Do the work yourself"]), ...lacks(system, ["You can lead a team"]), ...lacks(lead[1], [SPLIT])],
	},
	"settings.json can say the same": {
		settings: { team: false },
		lead: [[bash("ls")], "END"],
		agents: {},
		wrong: ({ lead, system }) => [...has(system, ["Do the work yourself"]), ...lacks(lead[1], [SPLIT])],
	},
	"plan mode hands out no work": {
		args: ["--plan"],
		lead: [[bash("ls")], "# Plan"],
		agents: {},
		wrong: ({ lead }) => lacks(lead[1], [SPLIT]),
	},
};

const states = new Map();
const server = createServer(async (req, res) => {
	const parts = [];
	for await (const part of req) parts.push(part);
	const body = JSON.parse(Buffer.concat(parts));
	const state = states.get(decodeURIComponent(req.url.split("/")[1]));
	const leads = body.tools.some((tool) => tool.name === "start_agents");
	const first = body.messages[0].content;
	const who = leads ? "lead" : (typeof first === "string" ? first : first[0].text).split("\n")[0];
	if (leads) state.system = typeof body.system === "string" ? body.system : JSON.stringify(body.system);
	const heard = leads ? state.lead : (state.agents[who] ??= []);
	state.order.push(who);
	heard.push(JSON.stringify(heard.length ? body.messages.at(-1) : body.messages));
	const script = leads ? state.script.lead : state.script.agents[who];
	const reply = script?.[heard.length - 1] ?? "DONE";
	say(res, typeof reply === "function" ? await reply() : reply, `${state.order.length}`);
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));

async function attempt(name, script) {
	const folder = join(scratch, name.replace(/\W+/g, "-"));
	const work = join(folder, "work");
	const home = join(folder, "home");
	mkdirSync(work, { recursive: true });
	mkdirSync(home);
	writeFileSync(join(home, "settings.json"), JSON.stringify(script.settings ?? {}));
	writeFileSync(join(work, "old.js"), "old\n");
	for (const args of [["init", "-q"], ["add", "-A"], ["-c", "user.name=a", "-c", "user.email=a@example.com", "commit", "-q", "-m", "first"]]) execFileSync("git", args, { cwd: work });
	const state = { script, lead: [], agents: {}, order: [], system: "" };
	states.set(name, state);
	const began = performance.now();
	const child = spawn(program, ["--provider", "anthropic", "--base-url", `http://127.0.0.1:${server.address().port}/${encodeURIComponent(name)}`, "--allow-commands", ...(script.args ?? []), "-p", "the goal"], { cwd: work, env: { ...process.env, ANTHROPIC_API_KEY: "test-key", LINER_CODE_CLI_HOME: home }, stdio: ["ignore", "pipe", "pipe"] });
	let out = "";
	child.stdout.on("data", (data) => (out += data));
	child.stderr.on("data", (data) => (out += data));
	const timer = setTimeout(() => child.kill("SIGKILL"), 40_000);
	const code = await new Promise((done) => child.once("close", done));
	clearTimeout(timer);
	const file = (path) => (existsSync(join(work, path)) ? readFileSync(join(work, path), "utf8") : undefined);
	let found;
	try { found = script.wrong({ out, file, ...state }).filter((wrong) => wrong !== true && wrong); } catch (error) { found = [error.stack]; }
	if (code !== 0) found.push(`it ended with ${code}: ${out}`);
	console.log(`${found.length ? "FAIL" : "PASS"} ${name}: ${((performance.now() - began) / 1000).toFixed(1)} s${found.length ? `\n  ${found.join("\n  ")}` : ""}`);
	return found.length;
}

const chosen = process.argv.slice(2);
const names = Object.keys(cases).filter((name) => !chosen.length || chosen.some((word) => name.includes(word)));
const failed = (await Promise.all(names.map((name) => attempt(name, cases[name])))).filter(Boolean).length;
server.close();
server.closeAllConnections();
rmSync(scratch, { recursive: true, force: true, maxRetries: 5 });
process.exit(failed ? 1 : 0);
