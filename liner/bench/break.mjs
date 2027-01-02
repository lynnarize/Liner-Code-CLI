// Tries to break Liner: endless output, files that never end, a server that stalls, lies or goes away, a full disk, a
// killed process. Each case is one Liner process against a small scripted model, and all of them run at once.
// Usage: node bench/break.mjs [CASE...]
import { execFile, execFileSync, spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, truncateSync, utimesSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { usageOf } from "./usage.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const linux = process.platform === "linux";
const windows = process.platform === "win32";
const scratch = mkdtempSync(join(tmpdir(), "liner-break-"));
process.on("exit", () => rmSync(scratch, { recursive: true, force: true }));
// Without waiting for it, since this process is also the model.
const powershell = async (command) => (await promisify(execFile)("powershell.exe", ["-NoProfile", "-Command", command])).stdout.trim();
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const bash = (command) => ["bash", { command }];
const read = (path) => ["read", { path }];

/** Streams a reply in Claude's format: text, or a list of tool calls. An input that is a string goes out as it is. */
function say(res, reply, id, stop) {
	const calls = Array.isArray(reply) ? reply : [];
	res.writeHead(200, { "content-type": "text/event-stream" });
	const send = (data) => res.write(`event: ${data.type}\ndata: ${JSON.stringify(data)}\n\n`);
	send({ type: "message_start", message: { usage: { input_tokens: 9, output_tokens: 1 } } });
	const blocks = calls.length ? calls.map(([name, input], i) => [{ type: "tool_use", id: `toolu_${id}_${i}`, name, input: {} }, { type: "input_json_delta", partial_json: typeof input === "string" ? input : JSON.stringify(input) }]) : [[{ type: "text", text: "" }, { type: "text_delta", text: reply }]];
	blocks.forEach(([content_block, delta], index) => {
		send({ type: "content_block_start", index, content_block });
		send({ type: "content_block_delta", index, delta });
		send({ type: "content_block_stop", index });
	});
	send({ type: "message_delta", delta: { stop_reason: stop ?? (calls.length ? "tool_use" : "end_turn") }, usage: { output_tokens: 7 } });
	send({ type: "message_stop" });
	res.end();
}

const refuse = (status, headers = {}) => (res) => {
	res.writeHead(status, { "content-type": "application/json", ...headers });
	res.end(JSON.stringify({ type: "error", error: { type: "api_error", message: "from the fake model" } }));
};
/** A reply that reaches the output limit. */
const limited = (reply) => (res) => say(res, reply, `cut${Math.random()}`.replace(".", ""), "max_tokens");
const tooLong = (res) => {
	res.writeHead(400, { "content-type": "application/json" });
	res.end(JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: "prompt is too long: 210000 tokens > 200000 maximum" } }));
};
const write = (path, content) => ["write", { path, content }];
/** Makes the folder of a case a Git repository with one file in it. A review there takes some Git steps after each command, and those
 * start so slowly on Windows that its cases get 10 seconds. */
const repository = (work) => {
	writeFileSync(join(work, "b.js"), "1\n");
	for (const args of [["init", "-q"], ["add", "-A"], ["-c", "user.name=a", "-c", "user.email=a@example.com", "commit", "-q", "-m", "first"]]) execFileSync("git", args, { cwd: work });
};
// Git goes by a file's size and the second it changed in, and looks inside only when that is not before the second of its index.
const SECOND = Math.floor(Date.now() / 1000) - 60;
const inThatSecond = (work) => {
	repository(work);
	execFileSync("git", ["config", "core.trustctime", "false"], { cwd: work });
	utimesSync(join(work, "b.js"), SECOND, SECOND);
	execFileSync("git", ["update-index", "--refresh"], { cwd: work });
	utimesSync(join(work, ".git", "index"), SECOND, SECOND);
};
/** Starts a good reply and then sends `junk` in place of the rest. */
const junk = (text) => (res) => {
	res.writeHead(200, { "content-type": "text/event-stream" });
	res.end(text);
};

// `turns` are the replies in order: calls, a final text, or a function of the response and the case. It gives back a reply, or
// answers the request itself.
// `check` gets what came of it and says whether that is right. `within` is how many seconds it may take after its first
// request, since 20 programs that start at once hold each other up.
const cases = {
	"endless output": {
		turns: [[bash("yes"), bash("echo fine")], "END"],
		// Liner ends it after 1 GB, which the `yes` of Git for Windows takes longer to print.
		within: windows ? 60 : 15,
		check: ({ results }) => results[1]?.includes("fine") && results[0]?.includes("stopped after it printed") && results[0].length < 60_000,
	},
	"a server left in the background": { turns: [[bash("sleep 61 & echo started")], "END"], within: 5, check: ({ results }) => results[0]?.startsWith("started") && results[0].includes("still runs"), ends: true },
	"the end of a long output": { turns: [[bash("seq 100000; echo the error; exit 2")], "END"], within: 5, check: ({ results }) => results[0].startsWith("1\n2\n") && results[0].endsWith("the error\n\n[exit code 2]") && results[0].length < 60_000 },
	"a named pipe": { setup: (work) => execFileSync("mkfifo", [join(work, "pipe")]), turns: [[read("pipe"), bash("echo fine")], "END"], within: 5, check: ({ results }) => results[1]?.includes("fine") },
	"an endless file": { turns: [[read("/dev/zero"), bash("echo fine")], "END"], within: 5, check: ({ results, rssMb }) => results[1]?.includes("fine") && rssMb < 60 },
	"an edit of a huge file": {
		setup: (work) => (writeFileSync(join(work, "huge"), "a"), truncateSync(join(work, "huge"), 2 ** 31)),
		turns: [[["edit", { path: "huge", edits: [{ oldText: "a", newText: "b" }] }], bash("echo fine")], "END"],
		within: 8,
		check: ({ results, rssMb }) => results[1]?.includes("fine") && rssMb < 100,
	},
	"a binary file": { setup: (work) => writeFileSync(join(work, "bin"), Buffer.from(Array.from({ length: 5000 }, (_, i) => i % 256))), turns: [[read("bin"), bash("head -c 3000 bin")], "END"], within: 5, check: ({ results }) => results.length === 2 },
	"calls that make no sense": {
		turns: [[["read", '{"path": ']], [["nothing", {}], ["bash", { command: 7 }], ["read", {}], ["edit", { path: "x", edits: "no" }]], [["read", "[]"], ["read", "null"]], "END"],
		within: 5,
		check: ({ results }) => results.length === 8 && results.every((text) => text),
	},
	"200 calls at once": { turns: [Array.from({ length: 200 }, (_, i) => bash(`echo ${i}`)), "END"], within: 20, check: ({ results }) => results.length === 200 && results.every((text, i) => text === `${i}\n`) },
	"errors before an answer": { turns: [refuse(500), refuse(503), refuse(429, { "retry-after": "1" }), "END"], within: 15 },
	"a web page instead of an answer": { turns: [junk("<html>login</html>\n\n"), junk(""), junk("data: {nonsense\n\n"), junk('data: {"type":"content_block_delta"}\n\n'), "END"], within: 25 },
	"an endless line": { turns: [(res) => { res.writeHead(200); const timer = setInterval(() => res.write("x".repeat(65536)), 5); res.on("close", () => clearInterval(timer)); }, "END"], within: 15, check: ({ rssMb }) => rssMb < 100 },
	"an address that needs a key": { turns: [refuse(401)], within: 5, code: 1, check: ({ err }) => err.includes("from the fake model") },
	"a wait that is too long": { turns: [refuse(429, { "retry-after": "99999999999999999999" }), "END"], within: 10 },
	"a server that is away": { away: 4000, turns: ["END"], within: 15 },
	"a conversation that is too long": {
		setup: (work) => writeFileSync(join(work, "big.txt"), "some words\n".repeat(4000)),
		turns: [[read("big.txt")], tooLong, "MY NOTES", "END"],
		within: 5,
		check: ({ asked }) => asked[2].length === 1 && asked[2][0].content.startsWith("This is the conversation that you are in") && JSON.stringify(asked[2]).length < JSON.stringify(asked[1]).length / 2 && asked[3][0].content.includes("<notes>\nMY NOTES\n</notes>") && asked[3][0].content.includes("begin"),
	},
	"a conversation that never fits": { turns: [[bash("echo one")], ...Array(20).fill(tooLong)], within: 5, code: 1, check: ({ requests, err }) => requests < 7 && err.includes("prompt is too long") },
	"a first message that is too long": { turns: Array(20).fill(tooLong), within: 5, code: 1, check: ({ requests }) => requests === 1 },
	"a reply that reaches the output limit": {
		turns: [limited("The first half"), limited([bash("echo whole"), ["write", '{"path":"x","content":"cut he']]), limited([["write", '{"path":"x","content":"cut he']]), "END"],
		within: 5,
		check: ({ asked, results }) => asked[1].at(-2).content[0].text === "The first half" && asked[1].at(-1).content.includes("output limit") && results.length === 1 && results[0] === "whole\n" && asked[3].at(-1).content.includes("output limit"),
	},
	"replies that always reach the output limit": { turns: Array(20).fill(limited("more")), within: 5, code: 1, check: ({ requests, err }) => requests === 4 && err.includes("output limit") },
	"the middle of a long output": {
		turns: [[bash("seq 30000; echo the cause; seq 30000")], (_, { results }) => [["grep", { pattern: "the cause", path: / is in (.+), for read/.exec(results[0])[1] }]], "END"],
		within: 5,
		check: ({ results }) => results[1].includes("the cause"),
	},
	"the same call again and again": { turns: Array(50).fill([["grep", { pattern: "not there" }]]), within: 5, code: 1, check: ({ requests, results, err }) => requests === 10 && !results[1].includes("[Liner: ") && results[2].includes("[Liner: ") && err.includes("same call 10 times") },
	"a file that changed meanwhile": {
		setup: (work) => writeFileSync(join(work, "a.txt"), "one\n"),
		turns: [[read("a.txt")], [bash("echo two >>a.txt")], [write("a.txt", "mine\n")], [read("a.txt")], [write("a.txt", "one\ntwo\nmine\n")], "END"],
		within: 5,
		check: ({ results }) => results[2].includes("has changed since you last read it") && results[3] === "one\ntwo\n" && results[4].startsWith("Wrote"),
	},
	"the next line of a long file": {
		setup: (work) => writeFileSync(join(work, "a.txt"), Array.from({ length: 20000 }, (_, i) => `line ${i + 1}\n`).join("")),
		turns: [[read("a.txt")], (_, { results }) => [["read", { path: "a.txt", offset: Number(/use offset (\d+)/.exec(results[0])[1]), limit: 1 }]], "END"],
		within: 5,
		check: ({ results }) => { const [, last, next] = /lines 1 to (\d+) of 20000; use offset (\d+)/.exec(results[0]); return results[0].includes(`line ${last}\n[`) && Number(next) === Number(last) + 1 && results[1].startsWith(`line ${next}\n[`); },
	},
	"a change that nobody tried": { turns: [[write("a.js", "1")], "I am done", [bash("node --version")], "END"], within: 5, check: ({ asked, requests }) => requests === 4 && asked[2].at(-1).content.includes("have run nothing since") },
	"a change that was only looked at": { turns: [[write("a.js", "1")], [bash("cat a.js && ls")], "I am done", "END"], within: 5, check: ({ asked, requests }) => requests === 4 && asked[3].at(-1).content.includes("have run nothing since") },
	"a first change": { turns: [[write("a.md", "1")], [write("a.js", "1")], [write("b.js", "1")], [bash("node a.js")], "END"], within: 5, check: ({ results }) => results.slice(0, 3).map((r) => r.includes("the project's real parts")).join() === "false,true,false" },
	"a change that was tried": { turns: [[write("a.js", "1")], [bash("node a.js")], "END"], within: 5, check: ({ requests }) => requests === 3 },
	"a second look that finds nothing": {
		args: ["--review", "self"],
		turns: [[write("a.js", "1")], "I am done END", "Nothing to change."],
		within: 5,
		check: ({ asked, requests }) => requests === 3 && ["<task>\nbegin\n</task>", "You changed: a.js.", "have run nothing since"].every((words) => asked[2].at(-1).content.includes(words)),
	},
	"a second look that repairs": { args: ["--review", "self"], turns: [[write("a.js", "1")], "I am done END", [write("a.js", "2")], "Better now END"], within: 5, check: ({ requests, out }) => requests === 4 && out.trim().endsWith("Better now END") },
	"a second look that nobody asked DeepSeek for": { args: ["--model", "deepseek-flash"], turns: [[write("a.js", "1")], "I am done END", "Nothing to change."], within: 5, check: ({ asked, requests }) => requests === 3 && asked[2].at(-1).content.includes("You changed: a.js.") },
	"a second look that was turned off": { args: ["--model", "deepseek-flash", "--review", "off"], turns: [[write("a.js", "1")], [bash("node a.js")], "END"], within: 5, check: ({ requests }) => requests === 3 },
	"a reviewer that finds a mistake": {
		args: ["--review", "agent"],
		turns: [[write("a.js", "1")], "I am done END", [write("a.js", "3")], "a.js has 1 and should have 2", [write("a.js", "2")], "Repaired END"],
		within: 5,
		check: ({ asked, requests, results, out }) => requests === 6 && asked[2].length === 1 && asked[2][0].content.includes("a.js\n+1") && results[1].includes("only to look") && asked[4].length === 5 && asked[4].at(-1).content.includes("should have 2") && out.trim().endsWith("Repaired END"),
	},
	"a reviewer that finds nothing": { args: ["--review", "agent"], turns: [[write("a.js", "1")], "I am done END", [bash("echo tried")], "Nothing to change."], within: 5, check: ({ requests }) => requests === 4 },
	"a reviewer that fails": { args: ["--review", "agent"], turns: [[write("a.js", "1")], "I am done END", refuse(400)], within: 5, check: ({ requests }) => requests === 3 },
	"a reviewer of a started agent": {
		args: ["--review", "agent"],
		turns: [[["start_agents", { agents: [{ name: "part", task: "write a.js" }] }], ["wait_agents", {}]], [write("a.js", "1")], "The part is done", "Nothing to change.", "END"],
		within: 5,
		check: ({ asked, requests, results }) => requests === 5 && asked[3][0].content.includes("write a.js") && results.at(-1).includes("The part is done") && !results.at(-1).includes("Nothing to change"),
	},
	"a review of what a command changed": {
		args: ["--review", "agent"],
		setup: repository,
		turns: [[bash("echo 2 >b.js; echo 3 >new.js; echo 4 >notes.md")], "I am done END", "Nothing to change."],
		within: 10,
		check: ({ asked, requests }) => requests === 3 && ["b.js\n@@\n-1\n+2", "new.js (new)\n@@\n+3"].every((words) => asked[2][0].content.includes(words)) && !asked[2][0].content.includes("notes.md"),
	},
	"a review of a file that changed in the second of its commit": {
		args: ["--review", "agent"],
		setup: inThatSecond,
		turns: [[bash(`echo 2 >b.js; node -e "require('fs').utimesSync('b.js', ${SECOND}, ${SECOND})"`)], "I am done END", "Nothing to change."],
		within: 10,
		check: ({ asked, requests }) => requests === 3 && asked[2][0].content.includes("b.js\n@@\n-1\n+2"),
	},
	"a review of an edit and a command": {
		args: ["--review", "self"],
		setup: repository,
		turns: [[bash("echo 2 >b.js")], [write("c.js", "3")], "I am done END", "Nothing to change."],
		within: 10,
		check: ({ asked, requests }) => requests === 4 && asked[3].at(-1).content.includes("You changed: b.js, c.js (new). Read"),
	},
	// Git takes two more steps for each of a hundred agents, and one that changed something already knows what.
	"a second look without Git": {
		args: ["--review", "self"],
		setup: repository,
		turns: [[write("a.js", "1"), bash("echo 2 >b.js")], "I am done END", "Nothing to change."],
		within: 10,
		check: ({ asked, requests }) => requests === 3 && asked[2].at(-1).content.includes("You changed: a.js, and your commands may have changed more. Read"),
	},
	"a command that changed nothing": { args: ["--review", "agent"], setup: repository, turns: [[bash("node b.js")], "END"], within: 10, check: ({ requests }) => requests === 2 },
	"a review beside another agent": {
		args: ["--review", "agent"],
		setup: repository,
		turns: Array(9).fill((res, { asked }) => {
			const task = asked.at(-1)[0].content;
			const replies = asked.at(-1).length;
			if (task.includes("Review a change")) return "Nothing to change.";
			if (task === "begin") return replies === 1 ? [["start_agents", { agents: ["one", "two"].map((name) => ({ name, task: `make ${name}` })) }], ["wait_agents", {}]] : "END";
			return replies === 1 ? [bash(`echo 1 >${task.slice(5)}.js; sleep 0.5`)] : "I am done";
		}),
		// Under a second on Linux. Windows starts Git and Bash slowly while the other cases run, and has taken up to 8.
		within: 20,
		check: ({ asked }) => {
			const reviews = asked.map((messages) => messages[0].content).filter((task) => task.includes("Review a change"));
			return reviews.length === 2 && reviews.every((task) => task.includes("one.js") !== task.includes("two.js"));
		},
	},
	"a wait for the first agent": {
		turns: Array(8).fill((res, { asked }) => {
			const task = asked.at(-1)[0].content;
			const replies = asked.at(-1).length;
			if (task !== "begin") return task === "quick" ? "QUICK" : replies === 1 ? [bash("sleep 1")] : "SLOW";
			return replies === 1 ? [["start_agents", { agents: ["slow", "quick"].map((name) => ({ name, task: name })) }], ["wait_agents", { first: true }]] : replies === 3 ? [["wait_agents", {}]] : "END";
		}),
		within: 5,
		check: ({ results }) => {
			const [, first, rest] = results.filter((text) => text.trim());
			return first.includes("QUICK") && !first.includes("SLOW") && first.includes("Still working: 1 (slow)") && rest.includes("SLOW") && !rest.includes("QUICK");
		},
	},
	"an answer that never begins": {
		turns: Array(60).fill((res, { asked }) => {
			const task = asked.at(-1)[0].content;
			const replies = asked.at(-1).length;
			if (task === "begin") return replies === 1 ? [["start_agents", { agents: Array.from({ length: 14 }, (_, i) => ({ name: `part ${i}`, task: `part ${i}` })) }], ["wait_agents", {}]] : "END";
			// The others go on meanwhile, without a command, since those take long to start on Windows. Its second request is answered like theirs.
			return task !== "part 0" ? (replies === 1 ? [read("a.js")] : "fine") : asked.filter((messages) => messages[0].content === task).length > 1 ? "answered" : null;
		}),
		within: 10,
		check: ({ asked, results }) => results.at(-1).includes("answered") && asked.filter((messages) => messages[0].content === "part 0").length === 2,
	},
	"a service that is slow for many": {
		turns: Array(150).fill((res, { asked, requests }) => {
			const task = asked.at(-1)[0].content;
			const replies = asked.at(-1).length;
			if (task === "begin") return replies === 1 ? [["start_agents", { agents: Array.from({ length: 40 }, (_, i) => ({ name: `part ${i}`, task: `part ${i}` })) }], ["wait_agents", {}]] : "END";
			// Every second agent waits while the others go on, as where new connections have to queue.
			if (Number(task.slice(5)) % 2) return replies === 1 ? [read("a.js")] : "fine";
			setTimeout(() => say(res, "fine", requests), 4500);
			return null;
		}),
		within: 15,
		check: ({ requests }) => requests <= 65,
	},
	"a polite stop during a review": { args: ["--review", "agent"], kill: "SIGTERM", turns: [[write("a.js", "1")], "I am done", [bash("sleep 65")], "END"], within: 10, resumes: true },
	"a question with a review on": { args: ["--review", "agent"], turns: [[bash("echo fine")], "END"], within: 5, check: ({ requests }) => requests === 2 },
	"a change of words only": { turns: [[write("a.md", "1")], "END"], within: 5, check: ({ requests }) => requests === 2 },
	"a folder that is gone": { turns: [[bash("rm -rf \"$PWD\"")], [bash("echo fine"), ["write", { path: "new.txt", content: "x" }], ["grep", { pattern: "x" }]], "END"], within: 8, check: ({ results }) => results.length === 4 },
	"a full disk": { full: true, turns: [[["write", { path: "/dev/full", content: "x" }]], "END"], within: 5, check: ({ err }) => err.includes("no longer being saved") },
	"a kill in the middle": { kill: "SIGKILL", turns: [[bash("echo one")], [bash("sleep 62")], "END"], within: 10, resumes: true },
	"a closed terminal": { kill: "SIGHUP", turns: [[bash("echo one")], [bash("sleep 63")], "END"], within: 10, resumes: true },
	"a polite stop": { kill: "SIGTERM", turns: [[bash("echo one")], [bash("sleep 64")], "END"], within: 10, resumes: true },
};

// Windows has no named pipes and devices among its files, no signals, and keeps a folder that somebody works in.
if (windows) {
	const nowhere = join(scratch, "nowhere");
	const system = join(process.env.SystemRoot, "System32");
	cases["commands without Git's Bash"] = {
		env: { PATH: system, Path: system, ProgramFiles: nowhere, ProgramW6432: nowhere, LOCALAPPDATA: nowhere },
		turns: [[bash("echo %OS%& cd"), bash('echo "a b"')], "END"],
		within: 5,
		check: ({ results }) => /^Windows_NT\r?\n.*commands-without/.test(results[0]) && results[1].startsWith('"a b"'),
	};
}
if (windows) for (const name of ["a named pipe", "an endless file", "a folder that is gone", "a full disk", "a closed terminal", "a polite stop", "a polite stop during a review"]) delete cases[name];

const states = new Map();
const server = createServer(async (req, res) => {
	const state = states.get(decodeURIComponent(req.url.split("/")[1]));
	const parts = [];
	for await (const part of req) parts.push(part);
	const { messages } = JSON.parse(Buffer.concat(parts));
	state.requests++;
	state.asked.push(messages);
	state.first();
	const last = messages.at(-1).content;
	if (Array.isArray(last)) state.results.push(...last.filter((part) => part.type === "tool_result").map((part) => (typeof part.content === "string" ? part.content : JSON.stringify(part.content))));
	if (last === "go on") return say(res, `RESUMED ${messages.length}`, "r");
	let reply = state.turns.shift() ?? "too many requests";
	if (typeof reply === "function") reply = reply(res, state);
	if (!reply) return;
	say(res, reply, state.requests);
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));

/** The processes that work in `work`, which every command of Liner does, and not in the folder of a case whose name goes on. Windows doesn't tell that, so there it is every `sleep` of a case. */
const left = async (work) => (windows ? (await powershell("(Get-CimInstance Win32_Process -Filter \"Name='sleep.exe'\" | Where-Object CommandLine -match ' 6[12]').ProcessId")).split(/\s+/).filter(Boolean) : linux ? readdirSync("/proc").filter((pid) => { try { return `${readlinkSync(`/proc/${pid}/cwd`)}/`.startsWith(`${work}/`); } catch { return false; } }) : []);

/** How many seconds a program may take to its first request while all the others start too. */
const START = 20;

/** The most memory seen of each running Liner, by its process id. */
const peaks = new Map();
function look() {
	const pids = [...peaks.keys()];
	const seen = (pid, mb) => peaks.has(pid) && peaks.set(pid, Math.max(peaks.get(pid), mb));
	if (linux) {
		for (const pid of pids) try { seen(pid, usageOf(pid).rssMb); } catch {}
		return setTimeout(look, 50);
	}
	if (windows) {
		// Windows remembers the most that each has used. PowerShell takes long to start, so one tells it again and again.
		const teller = spawn("powershell.exe", ["-NoProfile", "-Command", "while ($true) { Get-Process liner-code -ErrorAction SilentlyContinue | ForEach-Object { \"$($_.Id) $($_.PeakWorkingSet64 / 1MB)\" }; Start-Sleep -Milliseconds 100 }"], { stdio: ["ignore", "pipe", "ignore"] });
		process.on("exit", () => teller.kill());
		return createInterface({ input: teller.stdout }).on("line", (line) => seen(...line.split(" ").map(Number)));
	}
	// One `ps` for all, and without waiting for it: this process is also the model, and has to answer meanwhile.
	execFile("ps", ["-o", "pid=,rss=", "-p", pids.join() || "1"], (_, out) => {
		for (const line of out.trim().split("\n")) seen(...line.trim().split(/\s+/).map((part, i) => (i ? part / 1024 : Number(part))));
		setTimeout(look, 100);
	});
}
look();

async function attempt(name, { turns, args = [], env = {}, setup, within, code = 0, check, away, full, kill, resumes, ends }) {
	const work = join(scratch, name.replaceAll(" ", "-"));
	const home = join(work, "..", `${name.replaceAll(" ", "-")}-home`);
	mkdirSync(work);
	mkdirSync(home);
	setup?.(work);
	const state = { turns: [...turns], results: [], requests: 0, asked: [] };
	const first = new Promise((done) => (state.first = done));
	states.set(name, state);
	let port = server.address().port;
	let late;
	if (away) {
		// A port that refuses for a while, and then leads to the server.
		const hold = createServer();
		await new Promise((done) => hold.listen(0, "127.0.0.1", done));
		port = hold.address().port;
		await new Promise((done) => hold.close(done));
		late = createServer((req, res) => server.emit("request", req, res));
		setTimeout(() => late.listen(port, "127.0.0.1"), away);
	}
	const start = (...more) => {
		const command = [join(root, "liner-code"), "--allow-commands", "--team", "off", "--base-url", `http://127.0.0.1:${port}/${encodeURIComponent(name)}`, ...args, ...more];
		// No file may grow, as on a full disk.
		const [program, ...rest] = full ? ["bash", "-c", 'trap "" XFSZ; ulimit -f 0; exec "$@"', "bash", ...command] : command;
		const child = spawn(program, rest, { cwd: work, env: { ...process.env, ANTHROPIC_API_KEY: "test-key", LINER_CODE_CLI_HOME: home, ...env }, stdio: ["ignore", "pipe", "pipe"] });
		const run = { child, out: "", err: "" };
		child.stdout.on("data", (data) => (run.out += data));
		child.stderr.on("data", (data) => (run.err += data));
		run.done = new Promise((done) => child.once("close", (code, signal) => done(code ?? signal)));
		return run;
	};
	const spawned = performance.now();
	const run = start("--prompt", "begin");
	peaks.set(run.child.pid, 0);
	// One without a server is also given the time that it waits for one.
	if (!away) await Promise.race([first, run.done, sleep(START * 1000)]);
	const began = performance.now();
	const wrong = !away && !state.requests ? [`made no request within ${START} s`] : [];
	if (kill) {
		while (state.requests < 2 && performance.now() - began < 5000) await sleep(20);
		await sleep(300);
		run.child.kill(kill);
	}
	const ended = await Promise.race([run.done, sleep(within * 1000).then(() => "too slow")]);
	const seconds = (performance.now() - began) / 1000;
	const rssMb = peaks.get(run.child.pid);
	peaks.delete(run.child.pid);
	if (ended === "too slow") {
		wrong.push(`still running after ${within} s`);
		run.child.kill("SIGKILL");
	} else if (kill) {
		await sleep(300);
		// Nothing can clean up after itself when it is killed outright.
		const still = kill === "SIGKILL" ? [] : await left(work);
		if (still.length) wrong.push(`${still.length} commands were left running`);
	} else if (ended !== code) wrong.push(`ended with ${ended}`);
	if (!kill && ended === 0 && !run.out.includes("END")) wrong.push("did not reach its end");
	let still = ends ? await left(work) : [];
	// On a busy computer, a command that was just killed needs a moment to go.
	if (still.length) {
		await sleep(300);
		still = await left(work);
	}
	if (still.length) wrong.push(`${still.length} commands were left running`);
	if (resumes) {
		const again = start("--continue", "--prompt", "go on");
		if ((await again.done) !== 0 || !again.out.includes("RESUMED")) wrong.push(`did not continue: ${again.err.slice(-200)}`);
	}
	if (ended !== "too slow" && check && !check({ ...state, ...run, rssMb, seconds })) wrong.push("the outcome was wrong");
	// On Windows, a command ends with Liner, and this would find those of other cases.
	if (!windows) for (const pid of await left(work)) try { process.kill(Number(pid), "SIGKILL"); } catch {}
	late?.close();
	console.log(`${wrong.length ? "FAIL" : "PASS"} ${name}: ${seconds.toFixed(1)} s after a start of ${((began - spawned) / 1000).toFixed(1)} s, ${rssMb.toFixed(0)} MB${wrong.length ? `\n  ${wrong.join("; ")}\n  results: ${JSON.stringify(state.results.map((text) => text.slice(0, 120))).slice(0, 900)}\n  err: ${run.err.slice(-300)}` : ""}`);
	return wrong.length;
}

/** How long Liner takes to its first request when nothing else runs, in milliseconds. */
async function startTime() {
	const work = join(scratch, "start");
	mkdirSync(work);
	const began = performance.now();
	const child = spawn(join(root, "liner-code"), ["--base-url", `http://127.0.0.1:${server.address().port}/start`, "--prompt", "begin"], { cwd: work, env: { ...process.env, ANTHROPIC_API_KEY: "test-key", LINER_CODE_CLI_HOME: work }, stdio: "ignore" });
	const over = new Promise((done) => child.once("close", done));
	const took = await new Promise((done) => states.set("start", { turns: ["END"], results: [], requests: 0, asked: [], first: () => done(performance.now() - began) }));
	await over;
	states.delete("start");
	rmSync(work, { recursive: true });
	return Math.round(took);
}

const times = [];
for (let i = 0; i < 3; i++) times.push(await startTime());
console.log(`from the start to the first request, alone: ${times.join(", ")} ms`);
const chosen = process.argv.slice(2);
const names = Object.keys(cases).filter((name) => !chosen.length || chosen.some((word) => name.includes(word)));
const failed = (await Promise.all(names.map((name) => attempt(name, cases[name])))).filter(Boolean).length;
console.log(`${failed ? "FAIL" : "PASS"} ${names.length - failed} of ${names.length} cases`);
process.exit(failed ? 1 : 0);
