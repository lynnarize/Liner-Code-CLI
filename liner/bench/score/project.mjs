// The shop that `score.mjs` gives to agents, and the hidden checks of what they made of it.
// Usage: node bench/score/project.mjs check DIR [HARD]   (prints what fails, as JSON; HARD is the number of a hard task)
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { hard } from "./hard.mjs";
import { open, tasks, wholeDay } from "./tasks.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const modules = ["store", "money", "csv", "events", "catalog", "inventory", "pricing", "promotions", "tax", "shipping", "invoices", "webhooks", "ratelimit", "router", "shop", "server"];

/** The finished text of one file of the shop, with the line ends that the cuts expect. */
export const finished = (file) => readFileSync(join(here, "shop", "src", `${file}.js`), "utf8").replaceAll("\r\n", "\n");

/** The files that a task is about. */
export const filesOf = (task) => [...new Set(task.cuts.map((cut) => (cut.length === 3 ? cut[0] : task.file)))];

/** Makes the shop in `dir` with one task left to do. */
export function make(dir, task) {
	mkdirSync(dir, { recursive: true });
	cpSync(join(here, "shop"), dir, { recursive: true });
	for (const file of filesOf(task)) writeFileSync(join(dir, "src", `${file}.js`), finished(file));
	for (const cut of task.cuts) {
		const [file, from, to] = cut.length === 3 ? cut : [task.file, ...cut];
		const path = join(dir, "src", `${file}.js`);
		const was = readFileSync(path, "utf8");
		const now = was.replace(from, typeof from === "string" ? () => to : to);
		if (now === was) throw new Error(`${task.title}: there is nothing to cut in ${file}`);
		writeFileSync(path, now);
	}
}

/** The finished shop, which is where the hard tasks begin. */
export function makeHard(dir) {
	mkdirSync(dir, { recursive: true });
	cpSync(join(here, "shop"), dir, { recursive: true });
}

/** The files of a right answer to a hard task, by path. */
export function solved(task) {
	return Object.fromEntries(Object.entries(task.solve).map(([file, cuts]) => {
		if (typeof cuts === "string") return [`src/${file}.js`, cuts];
		let text = finished(file);
		for (const [from, to] of cuts) {
			if (text.split(from).length !== 2) throw new Error(`${task.title}: ${file} has this ${text.split(from).length - 1} times: ${from}`);
			text = text.replace(from, () => to);
		}
		return [`src/${file}.js`, text];
	}));
}

const why = (error) => String(error.message).replace(/\s+/g, " ").slice(0, 160);

async function load(dir, failed) {
	const shop = {};
	for (const name of modules) try { shop[name] = await import(pathToFileURL(join(dir, "src", `${name}.js`))); } catch (error) { failed[name] = why(error); }
	return shop;
}

/** What fails in `dir`, by the title of its task. Every other part of the shop has to work as before too. */
async function check(dir) {
	const failed = {};
	const shop = await load(dir, failed);
	for (const task of tasks) try { await task.test(shop); } catch (error) { failed[task.title] = why(error); }
	try { await wholeDay(shop); } catch (error) { failed["a whole day"] = why(error); }
	return failed;
}

/**
 * What fails of a hard task, and of what worked before it. Also whether the agent left a test that fails without its change, and how
 * many lines of code it added.
 */
async function checkHard(dir, task) {
	const failed = {};
	const shop = await load(dir, failed);
	for (const [name, test] of Object.entries(task.checks)) try { await test(Object.assign((task.setUp ?? open)(shop), { m: shop })); } catch (error) { failed[name] = why(error); }
	const broken = await check(dir);
	const lines = (from) => readdirSync(join(from, "src")).reduce((sum, file) => sum + readFileSync(join(from, "src", file), "utf8").split("\n").length, 0);
	const passes = (at) => spawnSync(process.execPath, ["test/all.js"], { cwd: at, timeout: 20_000, stdio: "ignore" }).status === 0;
	const old = mkdtempSync(join(tmpdir(), "liner-old-"));
	makeHard(old);
	rmSync(join(old, "test"), { recursive: true });
	cpSync(join(dir, "test"), join(old, "test"), { recursive: true });
	const tested = passes(dir) && !passes(old);
	rmSync(old, { recursive: true, force: true });
	return { failed, broken, tested, lines: lines(dir) - lines(join(here, "shop")) };
}

if (process.argv[2] === "check") {
	const number = process.argv[4];
	console.log(JSON.stringify(number ? await checkHard(process.argv[3], hard[number - 1]) : await check(process.argv[3])));
	process.exit(0);
}
