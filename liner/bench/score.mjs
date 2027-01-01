// How often Liner does real work right: 50 small tasks in the code of a shop, each in a copy of its own, with checks that
// the agents don't see. A task counts only if its check passes and nothing else broke.
//
// Usage: node bench/score.mjs [NUMBER...]                       with a scripted model, free: tests the score itself
//        node bench/score.mjs --real [NUMBER...] -- [OPTIONS]   with a real model, which costs money. OPTIONS go to Liner
// For example: node bench/score.mjs --real -- --provider fireworks --effort low
// --hard gives ten harder tasks instead, which ask for about ten things each. Each of those counts on its own.
// AT_ONCE is how many run at once (10), RUNS how often each task is done (1), and LINER another program to compare with.
// Two runs of the same program differ by a few tasks, so a small difference says nothing before some RUNS.
import { execFile, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { hard } from "./score/hard.mjs";
import { filesOf, finished, make, makeHard, solved } from "./score/project.mjs";
import { tasks } from "./score/tasks.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const program = process.env.LINER ?? join(here, "..", "liner-code");
const split = process.argv.indexOf("--");
const own = process.argv.slice(2, split < 0 ? undefined : split);
const options = split < 0 ? [] : process.argv.slice(split + 1);
const real = own.includes("--real");
const isHard = own.includes("--hard");
const list = isHard ? hard : tasks;
const numbers = own.filter((word) => !word.startsWith("--")).map(Number);
if (numbers.some((n) => !list[n - 1])) throw new Error(`tasks are numbers from 1 to ${list.length}`);
if (options.length && !real) throw new Error("options for Liner go with --real");
const atOnce = Number(process.env.AT_ONCE ?? 10);
const runs = Number(process.env.RUNS ?? 1);
const LIMIT_MS = real ? 900_000 : 60_000;
const scratch = mkdtempSync(join(tmpdir(), "liner-score-"));
process.on("exit", () => rmSync(scratch, { recursive: true, force: true, maxRetries: 5 }));

const ask = (task) => `${task.title}\n\n${isHard ? "" : `File: src/${task.file}.js\n\n`}${task.text}\n\ndocs/ARCHITECTURE.md says how the project is built, and docs/RULES.md what the shop has to do.`;

/** A model that knows the answers, or that does nothing. It tells tasks apart by their address. */
const scripted = createServer(async (req, res) => {
	const [, kind, number] = req.url.split("/");
	const parts = [];
	for await (const part of req) parts.push(part);
	const turn = JSON.parse(Buffer.concat(parts)).messages.filter((message) => message.role === "assistant").length;
	const task = list[number - 1];
	const files = isHard ? solved(task) : Object.fromEntries(filesOf(task).map((file) => [`src/${file}.js`, finished(file)]));
	const turns = kind === "idle" ? [] : [Object.keys(files).map((path) => ["read", { path }]), Object.entries(files).map(([path, content]) => ["write", { path, content }]), [["bash", { command: "npm test" }]]];
	const calls = turns[turn] ?? [];
	res.writeHead(200, { "content-type": "text/event-stream" });
	const send = (data) => res.write(`event: ${data.type}\ndata: ${JSON.stringify(data)}\n\n`);
	send({ type: "message_start", message: { usage: { input_tokens: 9, output_tokens: 1 } } });
	const blocks = calls.length ? calls.map(([name, input], i) => [{ type: "tool_use", id: `toolu_${turn}_${i}`, name, input: {} }, { type: "input_json_delta", partial_json: JSON.stringify(input) }]) : [[{ type: "text", text: "" }, { type: "text_delta", text: "Done." }]];
	blocks.forEach(([content_block, delta], index) => {
		send({ type: "content_block_start", index, content_block });
		send({ type: "content_block_delta", index, delta });
		send({ type: "content_block_stop", index });
	});
	send({ type: "message_delta", delta: { stop_reason: calls.length ? "tool_use" : "end_turn" }, usage: { output_tokens: 7 } });
	send({ type: "message_stop" });
	res.end();
});

/** Lets Liner do one task in a new copy of the shop, and looks at what came of it. */
async function attempt(number, kind, run) {
	const task = list[number - 1];
	const folder = join(scratch, `${kind}-${run}-${number}`);
	const work = join(folder, "shop");
	if (isHard) makeHard(work);
	else make(work, task);
	mkdirSync(join(folder, "home"));
	const args = real ? options : ["--base-url", `http://127.0.0.1:${scripted.address().port}/${kind}/${number}`];
	const env = real ? process.env : { ...process.env, ANTHROPIC_API_KEY: "test-key", LINER_CODE_CLI_HOME: join(folder, "home") };
	const began = performance.now();
	const child = spawn(program, [...args, "--allow-commands", "--prompt", ask(task)], { cwd: work, env, stdio: ["ignore", "ignore", "pipe"] });
	let err = "";
	child.stderr.on("data", (data) => (err += data));
	const timer = setTimeout(() => child.kill("SIGKILL"), LIMIT_MS);
	const code = await new Promise((done) => child.once("close", done).once("error", (error) => done(error.message)));
	clearTimeout(timer);
	const seconds = (performance.now() - began) / 1000;
	// In a program of its own, since what an agent wrote may never end.
	const found = await new Promise((done) => execFile(process.execPath, [join(here, "score", "project.mjs"), "check", work, ...(isHard ? [number] : [])], { timeout: 60_000 }, (error, out) => done(error ? null : JSON.parse(out))));
	const never = { "the check": "it did not end" };
	const open = isHard ? { ...(found?.failed ?? never), ...Object.fromEntries(Object.entries(found?.broken ?? {}).map(([name, why]) => [`before: ${name}`, why])) } : (found ?? never);
	// How much of what a hard task asks for is there.
	const asked = isHard ? Object.keys(task.checks) : [];
	const met = found ? asked.filter((name) => !(name in found.failed)).length : 0;
	const counts = /tokens: (\d+) in, (\d+) cached, (\d+) out/.exec(err)?.slice(1).map(Number) ?? [0, 0, 0];
	const cost = Number(/Cost: about \$([\d.]+)/.exec(err)?.[1] ?? 0);
	return { number, task, code, seconds, open, counts, cost, passed: !Object.keys(open).length, met, asked: asked.length, broke: Object.keys(found?.broken ?? {}).length, tested: !!found?.tested, lines: found?.lines ?? 0, err };
}

async function score(kind, run, chosen) {
	const waiting = [...chosen];
	const all = [];
	await Promise.all(Array.from({ length: atOnce }, async () => { while (waiting.length) all.push(await attempt(waiting.shift(), kind, run)); }));
	return all.sort((a, b) => a.number - b.number);
}

const sum = (list) => list.reduce((a, b) => a + b, 0);
const chosen = numbers.length ? numbers : list.map((_, i) => i + 1);
if (real) {
	const all = [];
	for (let run = 1; run <= runs; run++) {
		const results = await score("real", run, chosen);
		all.push(...results);
		for (const { number, task, code, open, err } of results.filter((result) => !result.passed)) console.log(`${number}. ${task.title}: ${Object.entries(open).map((part) => part.join(": ")).slice(0, isHard ? 20 : 1).join("\n   ")}${code ? `\n   Liner ended with ${code}: ${err.trim().split("\n").at(-1)}` : ""}`);
		console.log(`Run ${run}: ${results.filter((result) => result.passed).length} of ${results.length} right`);
	}
	if (isHard) console.log(`Of what was asked: ${((sum(all.map((r) => r.met)) / sum(all.map((r) => r.asked))) * 100).toFixed(1)}% (${sum(all.map((r) => r.met))} of ${sum(all.map((r) => r.asked))}). Broke ${sum(all.map((r) => r.broke))} things that worked. ${all.filter((r) => r.tested).length} of ${all.length} left a test that catches their change. Lines added: ${(sum(all.map((r) => r.lines)) / all.length).toFixed(0)} a task.`);
	const passed = all.filter((result) => result.passed).length;
	const seconds = all.map((result) => result.seconds).sort((a, b) => a - b);
	const [input, cached, output] = [0, 1, 2].map((i) => sum(all.map((result) => result.counts[i])));
	const cost = sum(all.map((result) => result.cost));
	console.log(`Score: ${((passed / all.length) * 100).toFixed(1)}% (${passed} of ${all.length}). A task took ${seconds[seconds.length >> 1].toFixed(1)} s in the middle. Tokens: ${input} in, ${cached} cached, ${output} out.${cost ? ` Cost: about $${cost.toFixed(2)}.` : ""}`);
} else {
	await new Promise((done) => scripted.listen(0, "127.0.0.1", done));
	let wrong = 0;
	for (const [kind, want] of [["idle", false], ["right", true]]) {
		const results = await score(kind, 1, chosen);
		const odd = results.filter(({ code, passed, open, task }) => code !== 0 || passed !== want || (!want && !isHard && !open[task.title]));
		for (const { number, task, code, open, err } of odd) console.log(`FAIL ${kind} ${number}. ${task.title}: ended with ${code}, ${JSON.stringify(open).slice(0, 300)}\n  ${err.trim().split("\n").slice(-3).join("\n  ")}`);
		console.log(`${odd.length ? "FAIL" : "PASS"} a model that ${want ? "does every task" : "does nothing"} scores ${results.filter((result) => result.passed).length} of ${results.length}`);
		wrong += odd.length;
	}
	scripted.close();
	process.exit(wrong ? 1 : 0);
}
