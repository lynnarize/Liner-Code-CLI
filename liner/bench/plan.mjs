// Uses undo, plan mode and the to-do list in the chat as a person would, in tmux, against a small fake model that
// checks what it hears of them.
// Usage: node bench/plan.mjs   (needs tmux)
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const work = mkdtempSync(join(tmpdir(), "liner-plan-"));
const project = join(work, "project");
execFileSync("mkdir", [project]);
const name = `liner-plan-${process.pid}`;
const tmux = (...args) => execFileSync("tmux", args, { encoding: "utf8" });
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const screen = () => tmux("capture-pane", "-p", "-t", name);
const press = (...keys) => tmux("send-keys", "-t", name, ...keys);
const type = (text) => tmux("send-keys", "-t", name, "-l", text);
const say = async (text) => {
	type(text);
	await sleep(100);
	press("Enter");
};
async function see(what, wanted, seconds = 8) {
	const good = typeof wanted === "function" ? wanted : (text) => text.includes(wanted);
	for (let tries = seconds * 20; tries > 0; tries--) {
		if (good(screen())) return console.log(`ok   ${what}`);
		await sleep(50);
	}
	throw new Error(`${what}: never saw it on\n${screen()}`);
}
const expect = (what, good) => {
	if (!good) throw new Error(`${what}: not so, with\n${screen()}`);
	console.log(`ok   ${what}`);
};
const text = (path) => (existsSync(join(project, path)) ? readFileSync(join(project, path), "utf8") : null);

const todo = (...states) => ["todo", { items: states.map((status, i) => ({ text: `step ${i + 1}`, status })) }];
const edit = (from, to) => ["edit", { path: "a.txt", edits: [{ oldText: from, newText: to }] }];
/** What the model does after each message: rounds of calls, then its last words. */
const scripts = {
	"first change": [[todo("active", "pending", "pending"), edit("one", "two"), ["write", { path: "new/b.txt", content: "b\n" }]], [todo("done", "active", "pending"), ["bash", { command: "echo made > by-command.txt" }]], "FIRST-DONE"],
	"second change": [[todo("done", "done", "done"), edit("two", "three")], "SECOND-DONE"],
	"plan it": [[["write", { path: "early.txt", content: "no" }], ["bash", { command: "touch early-by-command.txt" }], ["bash", { command: "ls" }]], "I looked.\n\n# Plan\n\n1. Write planned.txt"],
	"Go ahead with the plan.": [[["write", { path: "planned.txt", content: "yes\n" }]], "PLAN-DONE"],
	"what is open": ["Which one do you want?"],
	"after it": ["AFTER-DONE"],
};
const heard = [];
const server = createServer(async (req, res) => {
	const parts = [];
	for await (const part of req) parts.push(part);
	const { messages } = JSON.parse(Buffer.concat(parts));
	let at = messages.length - 1;
	while (typeof messages[at].content !== "string") at--;
	const asked = messages[at].content;
	const turn = (messages.length - 1 - at) / 2;
	heard.push({ asked, before: messages[at - 1]?.content, results: turn ? messages.at(-1).content.map((result) => result.content) : [] });
	const next = scripts[asked.split("\n\n<plan-mode>")[0]][turn];
	res.writeHead(200, { "content-type": "text/event-stream" });
	const send = (data) => res.write(`event: ${data.type}\ndata: ${JSON.stringify(data)}\n\n`);
	send({ type: "message_start", message: { content: [], usage: { input_tokens: 9, output_tokens: 0 } } });
	const blocks = typeof next === "string" ? [[{ type: "text", text: "" }, { type: "text_delta", text: next }]] : next.map(([tool, input], i) => [{ type: "tool_use", id: `t${heard.length}_${i}`, name: tool, input: {} }, { type: "input_json_delta", partial_json: JSON.stringify(input) }]);
	await sleep(300);
	for (const [index, [content_block, delta]] of blocks.entries()) {
		send({ type: "content_block_start", index, content_block });
		send({ type: "content_block_delta", index, delta });
		send({ type: "content_block_stop", index });
	}
	send({ type: "message_delta", delta: { stop_reason: typeof next === "string" ? "end_turn" : "tool_use" }, usage: { output_tokens: 5 } });
	send({ type: "message_stop" });
	res.end();
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const open = (args = "") => `FIREWORKS_API_KEY=k LINER_CODE_CLI_HOME=${work}/home ${join(root, "liner-code")} --provider fireworks --base-url http://127.0.0.1:${server.address().port}/inference ${args}`;

let failed = false;
try {
	writeFileSync(join(project, "a.txt"), "one\n");
	tmux("new-session", "-d", "-s", name, "-x", "110", "-y", "40", "-c", project, "env PS1='$ ' sh");
	await sleep(300);
	await say(open());
	await see("the empty chat", "Say what to do");
	await say("/undo");
	await see("nothing to undo", "there is nothing to take back");

	await say("first change");
	await see("the to-do list", (text) => text.includes("To do: 1 of 3 done") && text.includes("[x] step 1") && text.includes("[>] step 2") && text.includes("[ ] step 3"));
	await see("a question", "wants to run:");
	await sleep(500);
	press("Enter");
	await see("the end of the first", "FIRST-DONE");
	await say("second change");
	await see("the end of the second", (text) => text.includes("SECOND-DONE") && text.includes("To do: 3 of 3 done") && !text.includes("[x] step 1"));
	expect("both changes", text("a.txt") === "three\n" && text("new/b.txt") === "b\n");

	await say("/undo");
	await see("the second taken back", 'after "second change"');
	expect("only that one", text("a.txt") === "two\n" && text("new/b.txt") === "b\n");
	await say("/undo");
	await see("what can't be taken back", (text) => text.includes("new/b.txt (deleted)") && text.includes("Not taken back: whatever these commands did.") && text.includes("echo made > by-command.txt"));
	expect("the files of the beginning", text("a.txt") === "one\n" && !existsSync(join(project, "new")) && text("by-command.txt") === "made\n");
	await say("/redo");
	await see("brought back", "Brought back what agents wrote and edited");
	expect("the first change again", text("a.txt") === "two\n" && text("new/b.txt") === "b\n");
	writeFileSync(join(project, "a.txt"), "mine\n");
	await say("/undo");
	await see("a file of the person is safe", "nothing was moved, because you or a command changed this");
	expect("it is as it was", text("a.txt") === "mine\n" && text("new/b.txt") === "b\n");
	await say("/quit");
	await see("the shell", "Continue with:");
	await say(`clear; ${open("--continue")}`);
	await see("the saved chat", "SECOND-DONE");
	await say("/undo anyway");
	await see("undo in a later run", "Took back what agents wrote");
	expect("the beginning again", text("a.txt") === "one\n");

	press("BTab");
	await see("plan mode", (text) => text.includes(", plan mode") && text.includes("Say what to plan"));
	await say("plan it");
	await see("a command is asked about", "only plans, but this may change something:");
	await see("only yes and no", (text) => text.includes("> Yes  just this once") && !text.includes("Yes to"));
	expect("the model heard of the undo", String(heard.at(-1).before).startsWith("Files have changed, because I used /undo."));
	await sleep(500);
	press("Down", "Enter");
	await see("a plain command is asked about as ever", "wants to run:");
	await sleep(500);
	press("Enter");
	await see("the plan", "Go ahead with this plan?");
	expect("nothing changed", text("early.txt") === null && text("early-by-command.txt") === null);
	expect("why, for the model", heard.at(-1).results[0].includes("plan mode is on") && heard.at(-1).asked.includes("<plan-mode>on"));
	await say("what is open");
	await see("another message first", "Which one do you want?");
	await see("no yes to a question", (text) => !text.includes("Go ahead with this plan?") && text.includes(", plan mode"));
	await say("/quit");
	await see("the shell again", "Continue with:");
	await say(`clear; ${open("--continue")}`);
	await see("plan mode in a later run", ", plan mode");
	await say("plan it");
	await see("the question again", "only plans");
	await sleep(500);
	press("Down", "Enter");
	await see("the plain one", "wants to run:");
	await sleep(500);
	press("Enter");
	await see("the plan again", "Go ahead with this plan?");
	await sleep(500);
	press("Enter");
	await see("the work on the plan", "PLAN-DONE");
	expect("the planned file", text("planned.txt") === "yes\n" && heard.at(-1).asked.includes("<plan-mode>off"));
	await see("plan mode is over", (text) => !text.includes(", plan mode") && text.includes("Say what to do"));
	await say("after it");
	await see("a plain message", "AFTER-DONE");
	expect("without a note", heard.at(-1).asked === "after it");
	const kept = readdirSync(join(work, "home/undo")).map((id) => readdirSync(join(work, "home/undo", id)).length);
	expect("few copies are left", kept.length === 1 && kept[0] <= 4);
	press("C-c");

	await see("the shell once more", "Continue with:");
	await say(`clear; rm planned.txt; ${open('--allow-commands --plan -p "plan it"')}; ls`);
	await see("a plan without the chat", (text) => text.includes("# Plan") && text.includes("refused: bash: touch early"));
	expect("nothing changed there either", text("early.txt") === null && text("early-by-command.txt") === null);
} catch (error) {
	failed = true;
	console.log(`FAIL ${error.message}`);
} finally {
	tmux("kill-session", "-t", name);
	server.close();
	server.closeAllConnections();
	rmSync(work, { recursive: true, force: true });
}
if (!failed) console.log("PASS");
process.exit(failed ? 1 : 0);
