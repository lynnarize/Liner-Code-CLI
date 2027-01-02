// Images, copies of a conversation and their tree, as a person and as another app would use them, against a small fake
// service that says how many images it got. Usage: node bench/images.mjs   (needs tmux)
import { execFileSync, spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { crc32, deflateSync } from "node:zlib";
import { usageOf } from "./usage.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const work = mkdtempSync(join(tmpdir(), "liner-images-"));
const folder = join(work, "project");
const home = join(work, "home");
mkdirSync(folder);
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const problems = [];
const expect = (ok, what) => {
	console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
	if (!ok) problems.push(what);
};

/** A PNG of one color, or of noise, which can't be made small. */
function png(width, height, color) {
	const rows = Buffer.alloc((width * 3 + 1) * height);
	let state = 7;
	for (let i = 0; i < rows.length; i++) {
		state = (Math.imul(state, 1664525) + 1013904223) | 0;
		rows[i] = i % (width * 3 + 1) === 0 ? 0 : (color ?? state >>> 24);
	}
	const chunk = (type, data) => {
		const body = Buffer.concat([Buffer.from(type), data]);
		const out = Buffer.alloc(body.length + 8);
		out.writeUInt32BE(data.length);
		body.copy(out, 4);
		out.writeUInt32BE(crc32(body), body.length + 4);
		return out;
	};
	const head = Buffer.alloc(13);
	head.writeUInt32BE(width);
	head.writeUInt32BE(height, 4);
	head.set([8, 2, 0, 0, 0], 8);
	return Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), chunk("IHDR", head), chunk("IDAT", deflateSync(rows, { level: 1 })), chunk("IEND", Buffer.alloc(0))]);
}

// The service. It answers with what it saw, and refuses images for one model as a service does.
const seen = [];
const service = createServer(async (req, res) => {
	// A service that lists no models. Liner keeps to those it knows.
	if (req.method === "GET") return res.writeHead(404).end();
	const parts = [];
	for await (const part of req) parts.push(part);
	const raw = Buffer.concat(parts);
	const { messages: all, model } = JSON.parse(raw);
	// The project's folder comes first, in a message that is not part of the conversation.
	const messages = String(all[0].content).startsWith("Working folder: ") ? all.slice(1) : all;
	const blocks = messages.flatMap(({ content }) => (Array.isArray(content) ? content : [{ type: "text", text: content }])).flatMap((block) => (Array.isArray(block.content) ? block.content : [block]));
	const images = blocks.filter((block) => block.type === "image");
	const right = images.every(({ source }) => {
		const bytes = Buffer.from(source.data, "base64");
		return source.type === "base64" && (source.media_type === "image/png" ? bytes.subarray(1, 4).toString() === "PNG" : source.media_type === "image/jpeg" && bytes[0] === 0xff && bytes.at(-1) === 0xd9);
	});
	const latest = messages.at(-1).content;
	const words = Array.isArray(latest) ? latest.map((block) => block.text ?? "").join("") : latest;
	seen.push({ model, images: images.length, right, bytes: raw.length, words });
	if (model === "mystery" && images.length) {
		res.writeHead(400, { "content-type": "application/json" });
		return res.end(JSON.stringify({ error: { type: "invalid_request_error", message: "Check the request parameters" } }));
	}
	res.writeHead(200, { "content-type": "text/event-stream" });
	const send = (data) => res.write(`event: ${data.type}\ndata: ${JSON.stringify(data)}\n\n`);
	const call = { "look yourself": ["read", { path: "my shot.png" }], "write it": ["write", { path: "made.txt", content: "made" }] }[words];
	const text = words.startsWith("This conversation is getting too long") ? "NOTES" : `SAW ${images.length} after ${messages.length}`;
	send({ type: "message_start", message: { usage: { input_tokens: 10, output_tokens: 1 } } });
	if (call) {
		send({ type: "content_block_start", index: 0, content_block: { type: "tool_use", id: "t1", name: call[0], input: {} } });
		send({ type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: JSON.stringify(call[1]) } });
	} else {
		send({ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } });
		send({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text } });
	}
	send({ type: "content_block_stop", index: 0 });
	send({ type: "message_delta", delta: { stop_reason: call ? "tool_use" : "end_turn" }, usage: { output_tokens: 7 } });
	send({ type: "message_stop" });
	res.end();
}).listen(0, "127.0.0.1");
await new Promise((done) => service.once("listening", done));
const args = ["--provider", "fireworks", "--base-url", `http://127.0.0.1:${service.address().port}/inference`];

// The clipboard: a Mac has its own, and elsewhere a program of this name stands in for it.
const shot = join(folder, "my shot.png");
writeFileSync(shot, png(64, 48, 90));
writeFileSync(join(work, "clip.png"), png(50, 50, 20));
const bin = join(work, "bin");
mkdirSync(bin);
writeFileSync(join(bin, "xclip"), `#!/bin/sh\nexec cat ${join(work, "clip.png")}\n`);
chmodSync(join(bin, "xclip"), 0o755);
if (process.platform === "darwin") execFileSync("osascript", ["-e", `set the clipboard to (read (POSIX file "${join(work, "clip.png")}") as «class PNGf»)`]);

const name = `liner-images-${process.pid}`;
const tmux = (...args) => execFileSync("tmux", args, { encoding: "utf8" });
const screen = () => tmux("capture-pane", "-p", "-t", name);
const press = (...keys) => tmux("send-keys", "-t", name, ...keys);
const type = (text) => tmux("send-keys", "-t", name, "-l", text);
const say = async (text) => {
	type(text);
	await sleep(100);
	press("Enter");
};
const paste = (text) => {
	tmux("set-buffer", "-b", name, text);
	tmux("paste-buffer", "-p", "-d", "-b", name, "-t", name);
};
async function see(what, wanted, seconds = 8) {
	const good = typeof wanted === "function" ? wanted : (text) => text.includes(wanted);
	for (let tries = seconds * 10; tries > 0; tries--) {
		if (good(screen())) return console.log(`ok   ${what}`);
		await sleep(100);
	}
	throw new Error(`${what}: never saw it on\n${screen()}`);
}
const last = () => seen.at(-1);
const typed = (text) => /│ (?:❯ )?(.*?) *│?\n╰/.exec(text)?.[1].trim();

const model = "accounts/fireworks/routers/deepseek-v4p1-flash-1214-ultrafast";
try {
	tmux("new-session", "-d", "-s", name, "-x", "120", "-y", "40", "-c", folder, "env -u WAYLAND_DISPLAY PS1='$ ' sh");
	await sleep(300);
	await say(`PATH=${bin}:$PATH FIREWORKS_API_KEY=test-key LINER_CODE_CLI_HOME=${home} ${join(root, "liner-code")} ${args.join(" ")}`);
	await see("the empty chat", "Say what to do");

	press("C-v");
	await see("an image from the clipboard", /\[image pasted-\w{6}\]/.test.bind(/\[image pasted-\w{6}\]/));
	press("BSpace");
	press("BSpace");
	await see("Backspace takes out all of its mark", "Say what to do");
	press("C-v");
	await see("it comes back", "[image pasted-");
	await say("first question");
	await see("the model sees it", "SAW 1 after 1");
	paste(shot.replaceAll(" ", "\\ "));
	await see("a dropped file", '@"my shot.png"');
	await say("second question");
	await see("the model sees both", "SAW 2 after 3");
	expect(last().right, "they arrive whole");
	await say("look yourself");
	await see("the model looks at a file", "SAW 3 after 7");
	const [project] = readdirSync(join(home, "sessions"));
	const sessions = join(home, "sessions", project);
	const original = join(sessions, readdirSync(sessions)[0]);
	expect(readdirSync(join(home, "images")).length === 2 && !readFileSync(original, "utf8").includes("base64"), "each image is saved once, and not in the session");

	// A model that can't see.
	await say("/model accounts/fireworks/models/glm-5p3");
	await see("another model", "Now using glm-5p3.");
	press("C-v");
	await see("an image again", (text) => typed(text)?.startsWith("[image pasted-"));
	await say("and this?");
	await see("it is told at once that this model can't see", (text) => text.includes("glm-5p3 can't see images. With /model") && typed(text)?.endsWith("and this?"));
	press("C-c");
	await say('what of @"my shot.png"');
	await see("a named file goes as its name", (text) => text.includes("so it only gets the name of my shot.png") && text.includes("SAW 0 after 9"));
	await say("/model mystery");
	await see("a model that nobody knows", "Now using mystery.");
	await say("hello");
	await see("it goes on without images once the service refuses them", (text) => text.includes("mystery did not take the images") && text.includes("SAW 0 after 11"));
	await say(`/model ${model}`);
	await see("the first model", "SAW 0 after 11");

	// Copies.
	const before = readFileSync(original, "utf8");
	await say("/fork");
	await see("the messages to go on from", (text) => text.includes("5. hello") && text.includes("1. [image pasted-") && text.includes("go on from here"));
	press("Escape");
	await sleep(200); // or the terminal takes the next key for one with Alt
	await say("/fork 2");
	await see("a message to say differently", (text) => typed(text) === '@"my shot.png" second question' && text.includes("SAW 1 after 1") && !text.includes("SAW 2"));
	expect(readdirSync(sessions).length === 1, "a copy is not on disk before something is said");
	press("C-c");
	await say("a better question");
	await see("the copy goes on", "SAW 1 after 3");
	expect(readdirSync(sessions).length === 2 && readFileSync(original, "utf8") === before, "the first conversation stays as it was");
	await say("/fork 1");
	await see("a copy of the copy, with the image of its message", (text) => /^\[image pasted-\w{6}\] first question$/.test(typed(text) ?? ""));
	press("Enter");
	await see("its image is sent", "SAW 1 after 1");
	await say("/tree");
	await see("the tree", (text) => /\[image pasted-\w{6}\] first question +/.test(text) && text.includes("└─ a better question  after message 1") && /   └─ \[image pasted-\w{6}\] first question  from the start, 0 min ago, you are here/.test(text));
	press("Up");
	press("Enter");
	await see("the copy again", (text) => text.includes("SAW 1 after 3") && !text.includes("you are here"));
	await say("/tree");
	await see("the tree again", "you are here");
	press("Up");
	press("Enter");
	await see("the first conversation again", "SAW 0 after 11");
	await say("/fork nine");
	await see("a number that is none", "say which of your messages, from 1 to 5");

	// A copy together with `/undo` and plan mode.
	const made = join(folder, "made.txt");
	await say("write it");
	await see("a file is written", "SAW 3 after 15");
	expect(existsSync(made), "it is there");
	await say("/fork 7");
	await see("a copy of all of it", "You are in a copy now");
	await say("/undo");
	await see("undo in the copy", "made.txt");
	expect(!existsSync(made), "it takes back what was written before the copy");
	await say("/plan");
	await see("plan mode", "Say what to plan");
	press("C-v");
	await see("an image to plan with", (text) => typed(text)?.startsWith("[image pasted-"));
	await say("what to change");
	await see("its reply", (text) => text.includes("what to change") && /SAW [1-9]\d* after/.test(text.slice(text.lastIndexOf("what to change"))));
	expect(last().right && last().words.includes("what to change") && last().words.includes("<plan-mode>on"), "the model gets the image and hears of plan mode");
	await say("/fork 7");
	await see("the message alone comes back", (text) => /^\[image pasted-\w{6}\] what to change$/.test(typed(text) ?? ""));
	press("C-c");
	await say("/plan off");
	await sleep(300);

	// A long chat with large images, at their most.
	await say("/new");
	await see("a new conversation", "powered by BLOOD");
	const shell = tmux("display-message", "-p", "-t", name, "#{pane_pid}").trim();
	const child = (parent) => execFileSync("pgrep", ["-P", parent, "-x", "liner-code"], { encoding: "utf8" }).trim();
	// The one that the shell started only starts the chat, and starts it again after a crash.
	const pid = child(child(shell));
	const small = usageOf(pid).rssMb;
	for (let i = 1; i <= 9; i++) {
		writeFileSync(join(folder, `big${i}.png`), png(1100 + i, 800));
		const from = seen.length;
		await say(`@big${i}.png number ${i}`);
		for (let tries = 50; !(seen.length > from && last().words.includes(`number ${i}`)); tries--) {
			if (!tries) throw new Error(`message ${i} never came`);
			await sleep(100);
		}
		await sleep(300);
	}
	const long = seen.slice(-11);
	expect(long.every(({ right, bytes }) => right && bytes < 10_000_000), `no request is too large (${long.map(({ images, bytes }) => `${images}: ${(bytes / 1e6).toFixed(1)} MB`).join(", ")})`);
	expect(long.some(({ words }) => words.includes("You won't see the images")) && last().images > 0, "the conversation is shortened for its images, and the newest stays");
	console.log(`peak_rss_mb before images ${small.toFixed(1)}, after 9 large ones ${usageOf(pid).rssMb.toFixed(1)}`);
	await say("/quit");
	await see("the end", "Continue with: liner-code --resume");

	// Another app.
	const open = async (...more) => {
		const child = spawn(join(root, "liner-code"), ["acp", ...args, ...more], { cwd: folder, env: { ...process.env, FIREWORKS_API_KEY: "test-key", LINER_CODE_CLI_HOME: home }, stdio: ["pipe", "pipe", "inherit"] });
		const app = { child, text: "" };
		const waiting = new Map();
		createInterface({ input: child.stdout }).on("line", (line) => {
			const { id, result, error, params } = JSON.parse(line);
			if (params?.update?.sessionUpdate === "agent_message_chunk") app.text += params.update.content.text;
			waiting.get(id)?.(result ?? { error });
		});
		app.ask = (method, params) => new Promise((done) => {
			waiting.set(waiting.size + 1, done);
			child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: waiting.size, method, params })}\n`);
		});
		app.hello = await app.ask("initialize", { protocolVersion: 1, clientCapabilities: {} });
		const { sessionId } = await app.ask("session/new", { cwd: folder, mcpServers: [] });
		app.show = (image) => app.ask("session/prompt", { sessionId, prompt: [{ type: "text", text: "what is it?" }, { type: "image", mimeType: "image/png", data: image.toString("base64") }] });
		return app;
	};
	const app = await open();
	expect(app.hello.agentCapabilities.promptCapabilities.image === true, "an app hears that images work");
	await app.show(png(64, 48, 90));
	expect(app.text === "SAW 1 after 1" && last().right, `an app's image arrives (${app.text})`);
	expect((await app.show(Buffer.from("no image"))).error, "what is no image is refused");
	const idle = usageOf(app.child.pid).rssMb;
	const large = png(1100, 800);
	await app.show(large);
	expect(last().images === 2 && last().right, "a large image of an app arrives");
	console.log(`peak_rss_mb of acp ${idle.toFixed(1)}, after an image of ${(large.length / 1e6).toFixed(1)} MB ${usageOf(app.child.pid).rssMb.toFixed(1)}`);
	app.child.stdin.end();
	const blind = await open("--model", "accounts/fireworks/models/glm-5p3");
	await blind.show(png(64, 48, 90));
	expect(blind.text.startsWith("(glm-5p3 can't see images, so it only gets your words.") && blind.text.endsWith("SAW 0 after 1"), "an app hears that the model can't see");
	blind.child.stdin.end();
} catch (error) {
	problems.push(error.message);
	console.log(`FAIL ${error.message}`);
} finally {
	tmux("kill-session", "-t", name);
	service.close();
	service.closeAllConnections();
	if (existsSync(work)) rmSync(work, { recursive: true, force: true });
}
console.log(problems.length ? "FAIL" : "PASS");
process.exit(problems.length ? 1 : 0);
