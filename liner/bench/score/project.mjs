// The shop that `score.mjs` gives to agents, and the hidden checks of what they made of it.
// Usage: node bench/score/project.mjs check DIR   (prints what still fails, as JSON)
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { tasks, wholeDay } from "./tasks.mjs";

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

/** What fails in `dir`, by the title of its task. Every other part of the shop has to work as before too. */
async function check(dir) {
	const shop = {};
	const open = {};
	const why = (error) => String(error.message).replace(/\s+/g, " ").slice(0, 160);
	for (const name of modules) try { shop[name] = await import(pathToFileURL(join(dir, "src", `${name}.js`))); } catch (error) { open[name] = why(error); }
	for (const task of tasks) try { await task.test(shop); } catch (error) { open[task.title] = why(error); }
	try { await wholeDay(shop); } catch (error) { open["a whole day"] = why(error); }
	return open;
}

if (process.argv[2] === "check") {
	console.log(JSON.stringify(await check(process.argv[3])));
	process.exit(0);
}
