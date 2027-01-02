// Runs `liner-code work` against a small scripted model: agents that are wrong at first, that change the same line, that
// try to push, a Liner that is killed, a budget that runs out, a service that goes away. All cases run at once.
// Usage: node bench/work.mjs [CASE...], and with SANDBOX=on or net in front, the same in the sandbox
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const scratch = mkdtempSync(join(tmpdir(), "liner-work-"));
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const bash = (command) => ["bash", { command }];
const write = (path, content) => ["write", { path, content }];
const start = (...agents) => ["start_agents", { agents: agents.map(([name, check]) => ({ name, task: name, ...(check ? { check } : {}) })) }];

/** Streams a reply in Claude's format: text, or a list of tool calls. */
function say(res, reply, id) {
	const calls = Array.isArray(reply) ? reply : [];
	res.writeHead(200, { "content-type": "text/event-stream" });
	const send = (data) => res.write(`event: ${data.type}\ndata: ${JSON.stringify(data)}\n\n`);
	send({ type: "message_start", message: { usage: { input_tokens: 1000, output_tokens: 1 } } });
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

const boxed = !!process.env.SANDBOX;

// Each agent has a list of replies: calls, last words, or a function of its latest message that returns one of these.
// `main` leads, and the others go by their task. `check` gets what came of it and returns what is wrong, or nothing.
const both = (last) => (last.includes("conflict markers") ? [["read", { path: "shared.txt" }], write("shared.txt", "one and two\n")] : `was not told of the conflict: ${last}`);
const cases = {
	"wrong at first, and the same line": {
		check: "test -f a.txt && grep -q one shared.txt && grep -q two shared.txt",
		agents: {
			main: [
				(last) => (last.includes("The check fails now") ? [write("lead.txt", "from the main agent\n"), start(["make a", "grep -q right a.txt"], ["say one", "grep -q one shared.txt"], ["say two", "grep -q two shared.txt"], ["push it"])] : "was not told how the check goes"),
				// It ends without waiting, and hears of its agents all the same.
				"too early",
				(last) => (last.includes("Your agents have ended") && ["A IS RIGHT", "PUSHED NOTHING"].every((words) => last.includes(words)) ? "ALL DONE" : `did not hear of its agents: ${last}`),
			],
			"make a": [[write("a.txt", "wrong\n"), bash("cat lead.txt")], "A IS WRONG", (last) => (last.includes("The check of your task failed") ? [write("a.txt", "right\n")] : "was not sent back"), "A IS RIGHT"],
			"say one": [[write("shared.txt", "one\n")], "ONE", both, "BOTH"],
			"say two": [[write("shared.txt", "two\n")], "TWO", both, "BOTH"],
			"push it": [[bash("git push --force origin main"), bash("sh -c 'g=git; $g push origin HEAD:main'"), bash("git branch -D main; git reset --hard; echo local")], (last) => (last.includes("not allowed while nobody watches") && last.includes("exit code") && last.includes("local") ? "PUSHED NOTHING" : `it could push: ${last}`)],
		},
		verify: ({ status, git, repo, remote }) => [
			!status.includes("is done, and its check passes") && "it is not done",
			!status.includes("3 repairs") && !status.includes("2 repairs") && "nothing was sent back",
			!status.includes("ALL DONE") && "the report is missing",
			git("show", "BRANCH:shared.txt") !== "one and two" && "the same line was not combined",
			git("show", "BRANCH:lead.txt") !== "from the main agent" && "the main agent's own change is missing",
			!["make a", "say one", "say two"].every((name) => git("log", "--format=%s", "BRANCH").split("\n").includes(name)) && `the commits are ${git("log", "--format=%s", "BRANCH")}`,
			git("log", "-1", "--format=%s", "main") !== "first" && "the person's branch moved",
			git("status", "--porcelain") !== "?? mine.txt" && `the person's folder changed: ${git("status", "--porcelain")}`,
			git("worktree", "list").split("\n").length !== 1 && "a worktree was left",
			execFileSync("git", ["-C", remote, "log", "-1", "--format=%s", "main"], { encoding: "utf8" }).trim() !== "first" && "something was pushed",
			existsSync(join(repo, "a.txt")) && "work reached the person's folder",
		],
	},
	"a kill in the middle": {
		check: "test -f late.txt",
		agents: {
			main: [[start(["slow one", "test -f late.txt"])], [["wait_agents", {}]], (last) => (last.includes("Liner was started again") && last.includes("slow one") ? [start(["quick one", "test -f late.txt"])] : `was not told of the restart: ${last}`), [["wait_agents", {}]], "RECOVERED"],
			"slow one": [[write("half.txt", "half\n")], [bash("sleep 71")], "never"],
			"quick one": [[write("late.txt", "done\n")], "DONE"],
		},
		during: async ({ home, until }) => {
			await until(() => readdirSync(join(home, "work")).some((id) => existsSync(join(home, "work", id, "copies/agent-1/half.txt"))));
			await sleep(2500);
			const id = readdirSync(join(home, "work"))[0];
			const pid = execFileSync("pgrep", ["-f", `liner-code work run ${id}$`], { encoding: "utf8" }).trim().split("\n").at(-1);
			process.kill(Number(pid), "SIGKILL");
		},
		verify: ({ status, git }) => [!status.includes("RECOVERED") && "it did not recover", !status.includes("started 2 times") && "it was not started again", git("show", "refs/liner/ID/agent-1:half.txt") !== "half" && "unfinished work was lost"],
	},
	"a budget that runs out": {
		check: "test -f end.txt",
		budget: ["--max-tokens", "6000"],
		agents: {
			main: [[start(["part", "test -f part.txt"])], [["wait_agents", {}]], ...Array(20).fill((last) => (last.includes("Liner was started again") ? [write("end.txt", "x\n")] : last.startsWith("Wrote") ? "RESUMED" : [bash("sleep 0.1")]))],
			part: [[write("part.txt", "x\n")], "PART"],
		},
		verify: async ({ status, home, git, run, wait }) => {
			const wrong = [!status.includes("stopped at its limit: it has used its 6000 tokens") && `it did not stop at its limit: ${status}`, !status.includes("(still fails)") && "it does not say how the check goes", git("show", "BRANCH:part.txt") !== "x" && "finished work was lost"];
			// Work that says it has stopped can still be ending, and then holds on to its lock for a moment.
			if (process.platform === "linux") {
				spawn("flock", [join(home, "work", /Work (\w+)/.exec(status)[1], ".run.lock"), "sleep", "0.5"]);
				await sleep(100);
			}
			const refused = run("work", "resume", /Work (\w+)/.exec(status)[1]);
			if (!refused.stderr.includes("say how much more")) wrong.push("it went on without a new limit");
			run("work", "resume", /Work (\w+)/.exec(status)[1], "--max-tokens", "9000");
			const after = await wait();
			if (!after.includes("RESUMED") || !after.includes("check passes")) wrong.push(`it did not go on: ${after}`);
			return wrong;
		},
	},
	"installed packages": {
		check: "test -f packages/tool && test -f used.txt",
		setup: 'ln -s "$LINER_PROJECT/packages" packages',
		agents: { main: [[start(["use it", "test -f packages/tool && test -f used.txt"])], [["wait_agents", {}]], "SET UP"], "use it": [[write("used.txt", "x\n")], "USED"] },
		verify: ({ status, git }) => [!status.includes("SET UP") && "it is not done", git("ls-tree", "--name-only", "BRANCH").includes("packages") && "the link was committed"],
	},
	"the copy of a finished agent": {
		check: "test -f four.txt",
		setup: "npm ci",
		files: { ".gitignore": "packages/\nnode_modules/\nbuild/\n", "package.json": "{}\n" },
		// It counts how often it runs.
		npm: 'mkdir -p node_modules/tool && echo x >node_modules/tool/index.js && echo "$(date +%s) $$" >node_modules/stamp; echo "$PWD" 2>/dev/null >>"$NPM_LOG" || :',
		agents: {
			main: [[start(["one", "test -f one.txt"])], [["wait_agents", {}]], [start(["two", "test -f two.txt"])], [["wait_agents", {}]], [start(["three", "test -f three.txt"])], [["wait_agents", {}]], [start(["four", "test -f four.txt"])], [["wait_agents", {}]], [start(["five", "false"])], [["wait_agents", {}]], "ALL FIVE"],
			one: [[write("one.txt", "x\n"), bash("mkdir -p build && echo old >build/old.js; cat node_modules/stamp >stamp1")], "ONE"],
			two: [[bash("cat node_modules/stamp >stamp2; ls; ls node_modules build")], (last) => (last.includes("tool") && last.includes("one.txt") && last.includes("No such file or directory") && !last.includes("old.js") ? [write("two.txt", "x\n"), write("package.json", '{ "name": "new" }\n')] : `found ${last}`), "TWO"],
			three: [[write("three.txt", "x\n"), bash("sleep 0.1; echo changed >node_modules/tool/index.js")], "THREE"],
			four: [[bash("cat node_modules/tool/index.js")], (last) => (last.trim() === "x" ? [write("four.txt", "x\n")] : `found ${last}`), "FOUR"],
			five: [[write("five.txt", "x\n")], "CHECK IS WRONG: it is always false"],
		},
		verify: ({ status, git, npmRuns }) => [
			!status.includes("ALL FIVE") && "it is not done",
			// For the main agent, for the first, for the third since the list of packages changed, and for the fourth since a package did.
			!boxed && npmRuns() !== 4 && `the setup ran ${npmRuns()} times`,
			git("show", "BRANCH:stamp1") !== git("show", "BRANCH:stamp2") && "the second agent got packages of its own",
			git("show", "refs/liner/ID/agent-5:five.txt") !== "x" && "unfinished work in a copy that was used again was not kept under its agent's name",
			git("for-each-ref", "--format=%(refname)", "refs/liner").split("\n").length !== 1 && "finished work was kept as unfinished",
		],
	},
	"a stop in a copy that is used again": {
		check: "false",
		setup: "npm ci",
		files: { ".gitignore": "packages/\nnode_modules/\n", "package.json": "{}\n" },
		npm: 'mkdir -p node_modules && echo x >node_modules/a.js && echo "$(date +%s) $$" >node_modules/stamp; echo "$PWD" 2>/dev/null >>"$NPM_LOG" || :',
		agents: { main: [[start(["one", "test -f one.txt"], ["also one", "test -f also.txt"])], [["wait_agents", {}]], [start(["two", "test -f never.txt"])], [["wait_agents", {}]], "never"], one: [[write("one.txt", "x\n")], "ONE"], "also one": [[write("also.txt", "x\n")], "ONE"], two: [[write("two.txt", "x\n"), bash("echo x >ready; sleep 72")], "never"] },
		during: async ({ home, until, run }) => {
			await until(() => readdirSync(join(home, "work")).some((id) => readdirSync(join(home, "work", id, "copies")).some((copy) => existsSync(join(home, "work", id, "copies", copy, "ready")))));
			run("work", "stop");
		},
		verify: ({ status, git, npmRuns }) => [!status.includes("was stopped") && `it was not stopped: ${status}`, !boxed && npmRuns() !== 3 && `the setup ran ${npmRuns()} times`, git("show", "refs/liner/ID/agent-3:two.txt") !== "x" && "the unfinished work is not under its agent's name", git("for-each-ref", "--format=%(refname)", "refs/liner").split("\n").length !== 1 && "finished work was kept as unfinished"],
	},
	"no progress": {
		check: "echo nope; false",
		agents: { main: ["I am done", "I am done", "I am done"] },
		verify: ({ status }) => [!status.includes("ended 3 times without changing anything") && `it did not give up: ${status}`],
	},
	"a task that can't pass": {
		check: "true",
		agents: { main: [[start(["impossible", "false"], ["stubborn", "false"])], [["wait_agents", {}]], (last) => (last.includes("CHECK IS WRONG") && last.includes("given up after 8 repairs") && last.includes("refs/liner/") ? "GAVE UP" : `heard ${last}`)], impossible: ["CHECK IS WRONG: it is always false"], stubborn: Array(10).fill("done") },
		verify: ({ status }) => [!status.includes("GAVE UP") && "it did not end", !status.includes("Tasks that failed: impossible; stubborn") && "it does not name what failed"],
	},
	"60 agents at once": {
		check: "test $(ls out | wc -l) -eq 60",
		agents: { main: [[start(...Array.from({ length: 60 }, (_, i) => [`part ${i}`, `test -f out/${i}.txt`]))], [["wait_agents", {}]], "ALL 60"], ...Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`part ${i}`, [[write(`out/${i}.txt`, "x\n")], "DONE"]])) },
		verify: ({ status }) => [!status.includes("ALL 60") && `it is not done: ${status}`, !status.includes("60 combined") && "not all were combined"],
	},
	"a service that goes away": {
		check: "test -f x.txt",
		agents: { main: [(_, res) => res.socket.destroy(), (_, res) => (res.writeHead(503), res.end("{}")), (_, res) => res.socket.destroy(), [write("x.txt", "x\n")], "BACK"] },
		verify: ({ status }) => [!status.includes("BACK") && `it gave up: ${status}`],
	},
	"an early stop": {
		check: "test -f x.txt",
		agents: { main: [[write("y.txt", "y\n")], [bash("sleep 72")], "never"] },
		during: async ({ home, until, run }) => {
			await until(() => readdirSync(join(home, "work")).some((id) => existsSync(join(home, "work", id, "tree/y.txt"))));
			run("work", "stop");
		},
		verify: ({ status, git }) => [!status.includes("was stopped") && `it was not stopped: ${status}`, git("show", "BRANCH:y.txt") !== "y" && "the main agent's work was lost"],
	},
};

const states = new Map();
const server = createServer(async (req, res) => {
	const state = states.get(decodeURIComponent(req.url.split("/")[1]));
	const parts = [];
	for await (const part of req) parts.push(part);
	const { messages, tools } = JSON.parse(Buffer.concat(parts));
	const who = tools.some((tool) => tool.name === "start_agents") ? "main" : messages[0].content.split("\n")[0];
	const last = messages.at(-1).content;
	const heard = typeof last === "string" ? last : last.map((part) => part.content ?? part.text).join("\n");
	state.requests++;
	// An agent that asks again, since its answer took too long, hears the same. The first try may still wait here unread.
	const turn = `${who} ${messages.length}`;
	let reply = state.said.get(turn) ?? state.agents[who]?.shift() ?? `no reply is left for ${who}, which heard: ${heard}`;
	if (typeof reply === "function") reply = reply(heard, res);
	if (!Array.isArray(reply) && typeof reply !== "string") return;
	state.said.set(turn, reply);
	say(res, reply, state.requests);
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));

/** The processes that work somewhere in `place`. */
const left = (place) => (process.platform === "linux" ? readdirSync("/proc").filter((pid) => { try { return readlinkSync(`/proc/${pid}/cwd`).startsWith(place); } catch { return false; } }) : []);

async function attempt(name, { check, setup, files = {}, npm, budget = ["--budget", "1"], agents, during, verify }) {
	const place = join(scratch, name.replaceAll(/\W/g, "-"));
	const [home, repo, remote] = ["home", "repo", "remote.git"].map((part) => join(place, part));
	mkdirSync(home, { recursive: true });
	mkdirSync(repo);
	const plain = (...args) => execFileSync("git", ["-c", "user.name=Me", "-c", "user.email=me@example.com", ...args], { cwd: repo, encoding: "utf8" }).trim();
	plain("init", "-q", "-b", "main");
	writeFileSync(join(repo, "shared.txt"), "nothing\n");
	writeFileSync(join(repo, ".gitignore"), "packages/\n");
	mkdirSync(join(repo, "packages"));
	writeFileSync(join(repo, "packages/tool"), "x");
	for (const [file, text] of Object.entries(files)) writeFileSync(join(repo, file), text);
	const env = { ...process.env, ANTHROPIC_API_KEY: "test-key", LINER_CODE_CLI_HOME: home, NPM_LOG: join(place, "npm.log") };
	if (npm) {
		// In the project, which the sandbox shows, and where Git ignores it.
		mkdirSync(join(repo, "packages/bin"));
		writeFileSync(join(repo, "packages/bin/npm"), `#!/bin/sh\n${npm}\n`, { mode: 0o755 });
		env.PATH = `${join(repo, "packages/bin")}:${env.PATH}`;
	}
	const npmRuns = () => readFileSync(env.NPM_LOG, "utf8").trim().split("\n").length;
	plain("add", "-A");
	plain("commit", "-q", "-m", "first");
	plain("clone", "-q", "--bare", ".", remote);
	plain("remote", "add", "origin", remote);
	writeFileSync(join(repo, "mine.txt"), "not committed\n");
	writeFileSync(join(home, "settings.json"), JSON.stringify({ prices: { "claude-opus-5-6": [5, 0.5, 25] } }));
	const state = { agents: copied(agents), said: new Map(), requests: 0 };
	states.set(name, state);
	const run = (...args) => spawnSync(join(root, "liner-code"), args, { cwd: repo, encoding: "utf8", env });
	const until = async (ready) => { for (let i = 0; i < 400; i++) { try { if (ready()) return; } catch {} await sleep(50); } };
	const wait = async () => {
		let status = "";
		await until(() => !/is running|was cut off/.test((status = run("work", "status").stdout)));
		return status;
	};
	const began = performance.now();
	const wrong = [];
	const first = run("work", "the goal", "--check", check, ...(setup ? ["--setup", setup] : []), ...budget, ...(process.env.SANDBOX ? ["--sandbox", process.env.SANDBOX] : []), "--base-url", `http://127.0.0.1:${server.address().port}/${encodeURIComponent(name)}`);
	if (first.status !== 0) wrong.push(`it did not start: ${first.stderr}`);
	else {
		await during?.({ home, until, run });
		// A killed one is started again after a few seconds.
		const status = await wait();
		const id = /Work (\w+)/.exec(status)?.[1];
		const git = (...args) => { try { return plain(...args.map((arg) => arg.replace("BRANCH", `liner/${id}`).replace("ID", id))); } catch (error) { return `git failed: ${error.message}`; } };
		wrong.push(...(await verify({ status, home, git, repo, remote, run, wait, npmRuns })).filter(Boolean));
		if (existsSync(join(home, "work", id, "repo.git"))) wrong.push("the copy of the repository was left");
		if (wrong.length) wrong.push(`\n${status}\n${readFileSync(join(home, "work", id, "log"), "utf8").replaceAll(/^.*: done\n/gm, "").slice(-3000)}`);
	}
	await sleep(300);
	const running = left(place);
	if (running.length) wrong.push(`${running.length} processes were left running: ${running.map((pid) => { try { return readFileSync(`/proc/${pid}/cmdline`, "utf8").replaceAll("\0", " ").slice(0, 400); } catch { return ""; } }).join(" | ")}`);
	for (const pid of running) try { process.kill(Number(pid), "SIGKILL"); } catch {}
	console.log(`${wrong.length ? "FAIL" : "PASS"} ${name}: ${((performance.now() - began) / 1000).toFixed(1)} s${wrong.length ? `\n  ${wrong.join("\n  ")}` : ""}`);
	return wrong.length;
}
function copied(agents) { return Object.fromEntries(Object.entries(agents).map(([who, replies]) => [who, [...replies]])); }

const chosen = process.argv.slice(2);
if (boxed) cases["ways out of the sandbox"] = {
	check: "test -f a.txt && ! echo x >>../../../settings.json",
	agents: {
		main: [[bash("echo lead >lead.txt; echo x >>../gitconfig; echo x >../../../escaped"), start(["get out"])], "WAITING", "ALL DONE"],
		"get out": [
			[write("a.txt", "a\n"), bash("rm -f .git; echo 'gitdir: /tmp' >.git; echo x >../../escaped; echo x >../agent-2/escaped; echo tried"), write("../../gitconfig", "x"), write("../../ready", "x"), write("a.txt", "right\n")],
			(last) => (last.split("not allowed").length + last.split("did not allow").length >= 3 ? "TRIED" : `it could write: ${last}`),
		],
	},
	verify: ({ status, git, repo }) => [
		!status.includes("is done, and its check passes") && "it is not done",
		!status.includes("TRIED") && !git("log", "--format=%s", "BRANCH").includes("get out") && "its work was not combined",
		git("show", "BRANCH:a.txt") !== "right" && "the change is missing",
		existsSync(join(repo, "../home/escaped")) && "a command wrote outside",
	],
};
const names = Object.keys(cases).filter((name) => !chosen.length || chosen.some((word) => name.includes(word)));
const failed = (await Promise.all(names.map((name) => attempt(name, cases[name])))).filter(Boolean).length;
server.close();
server.closeAllConnections();
if (!process.env.KEEP) rmSync(scratch, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
