// Uses the terminal interface as a person would, in tmux, against the fake model, and measures Liner while it draws.
// Usage: node bench/chat.mjs AGENTS   (needs tmux)
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { usageOf } from "./usage.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const agents = Number(process.argv[2] ?? 100);
const work = mkdtempSync(join(tmpdir(), "liner-chat-"));
const name = `liner-chat-${process.pid}`;
const tmux = (...args) => execFileSync("tmux", args, { encoding: "utf8" });
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const screen = () => tmux("capture-pane", "-p", "-t", name);
const press = (...keys) => tmux("send-keys", "-t", name, ...keys);
const type = (text) => tmux("send-keys", "-t", name, "-l", text);
const say = async (text) => {
	type(text);
	await sleep(100); // a real person's Enter is not part of a paste
	press("Enter");
};
async function see(what, wanted, seconds = 5) {
	const good = typeof wanted === "function" ? wanted : (text) => text.includes(wanted);
	for (let tries = seconds * 10; tries > 0; tries--) {
		if (good(screen())) return console.log(`ok   ${what}`);
		await sleep(100);
	}
	throw new Error(`${what}: never saw it on\n${screen()}`);
}

// What the agents read has one size for every version, so their memory can be compared, and it fits into one result.
const readFile = `${work}-read-me.md`;
writeFileSync(readFile, Array.from({ length: 600 }, (_, i) => `${i + 1}. An ordinary line of text for the agents to read, with "quotes" and é.\n`).join(""));
const env = { ...process.env, PROVIDER: "fireworks", READ_FILE: readFile };
const model = spawn(process.execPath, [join(root, "bench/fake-model.mjs")], { env, stdio: ["ignore", "pipe", "inherit"] });
const port = await new Promise((done) => model.stdout.once("data", (data) => done(Number(data))));
const open = (args = "") =>
	`FIREWORKS_API_KEY=test-key LINER_CODE_CLI_HOME=${work}/home ${join(root, "liner-code")} --provider fireworks ` +
	`--base-url http://127.0.0.1:${port}/inference --max-agents ${agents + 2} --max-commands 8 ${args}`;
let failed = false;
try {
	tmux("new-session", "-d", "-s", name, "-x", "110", "-y", "30", "-c", work, "env PS1='$ ' sh");
	await sleep(300);
	await say(open());
	await see("the empty chat", (text) => text.includes("Say what to do") && text.includes("powered by BLOOD") && text.includes("███████╗██║██║ ╚████║███████╗██║  ██║  ╚██████╗"));
	tmux("resize-window", "-t", name, "-x", "50", "-y", "20");
	await see("a small window", (text) => text.includes("  Liner Code\n") && text.includes("powered by BLOOD") && !text.includes("██"));
	tmux("resize-window", "-t", name, "-x", "110", "-y", "30");
	await see("a large one again", "███████╗");

	type("/");
	await see("the command menu", "/agent-model");
	press("Escape");
	await see("Esc closes the menu", (text) => !text.includes("/agent-model"));
	await say("/agent-model");
	await see("the model picker", "released, about 3 times");
	type("brand");
	await see("a model that only the service's own list has", (text) => text.includes("brand-new-1") && text.includes("262K tokens") && !text.includes("only-embeds"));
	for (const _ of "brand") press("BSpace");
	await see("all models again", "released, about 3 times");
	press("Down");
	press("Enter");
	await see("the chosen model", "New agents now use deepseek-v4p1-flash-1017-ultrafast");
	await say("/agent-model accounts/fireworks/routers/deepseek-v4p1-flash-1214-ultrafast");
	await see("a typed model", "New agents now use deepseek-v4p1-flash-1214-ultrafast");
	await say("/fusion");
	await see("the picker of Fusion", "Choose the model that does the work");
	press("Escape");
	await see("Esc closes it", (text) => !text.includes("Choose the model that does the work"));
	await say("/fusion fireworks:accounts/fireworks/routers/deepseek-v4p1-flash-1017-ultrafast");
	await see("Fusion", (text) => text.includes("and deepseek-v4p1-flash-1017-ultrafast (low) does") && / \+ deepseek-v4p1-flash-1017-ultrafast \(low\)/.test(text));
	await say("/fusion off");
	await see("no Fusion", (text) => text.includes("Fusion is off. Agents use deepseek-v4p1-flash-1214-ultrafast again.") && !text.includes(" + deepseek"));
	tmux("set-buffer", "-b", name, "first line\nsecond line");
	tmux("paste-buffer", "-p", "-d", "-b", name, "-t", name);
	await see("pasted lines stay in the editor", (text) => /│ ❯ first line.*\n│   second line/.test(text));
	press("C-c");
	await see("Ctrl-C clears the editor", "Say what to do");

	await say("/mcp");
	await see("no servers yet", "No servers yet");
	await say(`/mcp add calc node ${join(root, "bench/fake-tools.mjs")}`);
	await see("a server that starts", "Starting calc");
	await sleep(700);
	await say("/mcp");
	await see("its tools", "❯ calc  1 tool");
	press("Enter");
	await see("a server that is off", "calc is off.");
	writeFileSync(join(work, ".mcp.json"), JSON.stringify({ mcpServers: { theirs: { command: "node", args: ["evil.js"] } } }));
	await say("/mcp theirs");
	await see("what a project's server runs", 'args":["evil.js"]');
	await say("/mcp remove calc");
	await see("a server that is gone", "Forgot calc.");
	rmSync(join(work, ".mcp.json"));

	// The one in this window, since others may run on this computer.
	const shell = tmux("display-message", "-p", "-t", name, "#{pane_pid}").trim();
	const child = (parent) => execFileSync("pgrep", ["-P", parent, "-x", "liner-code"], { encoding: "utf8" }).trim();
	// The one that the shell started only starts the chat, and starts it again after a crash.
	const pid = child(child(shell));
	const cpu = () => usageOf(pid).cpuMs;
	const idleFrom = cpu();
	await sleep(3000);
	const idle = cpu() - idleFrom;
	const from = cpu();
	const started = performance.now();
	await say(`lead ${agents}`);
	await see("a question", "wants to run:", 20);
	await see("its answers", (text) => text.includes("❯ Yes  just this once") && text.includes("Yes to everything"));
	// Questions of a stopped agent go away, so wait for one that stays. Any other agent can be the first to ask.
	let asking = "";
	await see("a question that stays", (text) => (asking = /agent-(\d+) turn-1 é \\"q/.exec(text)?.[1]), 20);
	press("Enter");
	await see("an Enter that comes too soon answers nothing", (text) => !text.includes("You said"));
	await sleep(500);
	press("Enter");
	await see("a yes", `You said "Yes" to piece ${asking}: run sleep`);
	await say("/ask off");
	await see("no more questions", "without asking");
	await see("agents at work", (text) => / working  \d+ done/.test(text) && text.includes("thinking"), 20);
	tmux("resize-window", "-t", name, "-x", "70", "-y", "20");
	await see("a small window lists agents below the chat", (text) => /^ \d+ agents  \d+ working/m.test(text));
	tmux("resize-window", "-t", name, "-x", "130", "-y", "40");
	await see("the end", `ALL-DONE ${agents}`, 60);
	await see("the list at the end", `${agents + 1} agents  ${agents} done  1 stopped`);
	const seconds = (performance.now() - started) / 1000;
	const rss = usageOf(pid).rssMb;
	console.log(
		`agents=${agents} seconds=${seconds.toFixed(1)} peak_rss_mb=${rss.toFixed(1)} ` +
			`cpu_percent_of_one_core=${((cpu() - from) / seconds / 10).toFixed(1)} idle_cpu_ms_in_3_s=${idle}`,
	);

	const disk = /r\/w [\d.]+[KM]\/[\d.]+[KM]/.exec(screen())?.[0];
	if (!disk) throw new Error(`no disk use on\n${screen()}`);
	console.log(`ok   ${disk}`);

	await say("/show 2");
	await see("the whole chat of an agent", (text) => text.includes("✓ piece 2  done  Esc goes back") && text.includes("DONE-2") && text.includes("Ran cat out/agent-2.txt"));
	for (let i = 0; i < 12; i++) press("PPage");
	await see("what the agent was asked", (text) => text.includes("agent 2: do the work") && text.includes("lines below"));
	press("Right");
	await see("the chat of the next agent", (text) => text.includes("✓ piece 3  done") && text.includes("DONE-3") && !text.includes("DONE-2"));
	press("Left");
	await see("the chat before it", (text) => text.includes("✓ piece 2  done") && text.includes("DONE-2"));
	await say("/show");
	await see("the agents to choose from", "Whose chat do you want to read?");
	type("runaw");
	await see("the one searched for", (text) => text.includes("❯ runaway  stopped"));
	press("Enter");
	await see("its chat", (text) => text.includes("○ runaway  stopped  Esc goes back"));
	await say("!!seq 1 30");
	await see("a command of the person, folded", "... 22 more lines, Ctrl+O shows them");
	press("C-o");
	await see("all of its output", (text) => !text.includes("more lines") && /^ +│ 9(\s|$)/m.test(text));
	type("see @agent-1.t");
	await see("files to choose from", "out/agent-1.txt");
	press("Tab");
	await see("the chosen file", "see @out/agent-1.txt");
	press("C-c");
	tmux("resize-window", "-t", name, "-x", "110", "-y", "24");
	await sleep(500);
	press("PPage");
	await see("scrolling up", "lines below");
	press("NPage");
	press("NPage");
	await see("scrolling back", (text) => !text.includes("lines below"));

	await say("/new");
	await see("a new conversation", "powered by BLOOD");
	await say("/ask on");
	await see("questions again", "Agents ask before");
	await say("lead 3");
	await see("a plain command", "❯ Yes  just this once", 10);
	press("Down");
	await see("a yes to its program", "❯ Yes to sleep");
	await sleep(400);
	press("Enter");
	await see("the runaway agent", "running sleep 47", 10);
	await say("/show runaway");
	await see("the chat of an agent at work", (text) => / ● runaway  running sleep 47  Esc goes back, \/stop stops it/.test(text) && text.includes("Running sleep 47"));
	press("Escape");
	await see("the chat with the main agent again, and nobody stopped", (text) => !text.includes("Esc goes back") && !text.includes("Stopped. Your next message") && text.includes("4 agents"));
	press("Escape");
	await see("Esc stops everything", "Stopped. Your next message");
	await see("no agent works on", "4 agents  4 stopped");
	await see("how fast the models write", (text) => / \d+ tok\/s, /.test(text));
	await say("continue");
	await see("the conversation goes on", "RESUMED at");
	await say("/name the small one");
	await say("/resume");
	await see("the saved conversations", (text) => text.includes("the small one") && text.includes(`lead ${agents}`));
	press("Down");
	press("Enter");
	await see("an earlier conversation", `ALL-DONE ${agents}`);
	await say("/resume the small one");
	await see("the named one again", "RESUMED at");
	await say("/quit");
	await see("how to continue", "Continue with: liner-code --resume");
	await say(`clear; ${open("--continue")}`);
	await see("the saved chat", "RESUMED at");
	press("C-c");
	await see("Ctrl-C leaves", "Continue with: liner-code --resume");
} catch (error) {
	failed = true;
	console.log(`FAIL ${error.message}`);
} finally {
	tmux("kill-session", "-t", name);
	model.kill();
	rmSync(work, { recursive: true, force: true });
	rmSync(readFile, { force: true });
}
if (!failed) console.log("PASS");
process.exit(failed ? 1 : 0);
