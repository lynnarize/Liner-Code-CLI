// Runs Liner behind a company's proxy, against a fake web: a model, sites and a search service that are only reached
// through that proxy. It checks what agents get of web pages and what they are refused, and that nothing goes around.
// It also gives Liner servers with tools, here and on that web, good ones and bad ones.
// Usage: node bench/web.mjs [CASE...]
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createServer as createSecureServer } from "node:https";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const scratch = mkdtempSync(join(tmpdir(), "liner-web-"));
process.on("exit", () => rmSync(scratch, { recursive: true, force: true }));
const [ca, caKey, cert, key] = ["ca.pem", "ca.key", "cert.pem", "cert.key"].map((name) => join(scratch, name));
const names = ["model.test", "site.test", "www.site.test", "other.test", "mcp.exa.ai", "tools.test"];
const make = (name, keyFile, certFile, ...extra) => execFileSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-keyout", keyFile, "-out", certFile, "-days", "2", "-subj", `/CN=${name}`, ...extra], { stdio: "ignore" });
make("Liner bench CA", caKey, ca);
make("model.test", key, cert, "-CA", ca, "-CAkey", caKey, "-addext", `subjectAltName=${names.map((name) => `DNS:${name}`).join()}`, "-addext", "basicConstraints=critical,CA:FALSE");

const fetchPage = (url, from) => ["web_fetch", { url, ...(from ? { from } : {}) }];
const search = (query) => ["web_search", { query }];
const LONG = Array.from({ length: 20_000 }, (_, i) => `line ${i}`);

// A server with tools that runs here. It leaves a file to show that it ran.
const TOOLS = join(scratch, "tools.mjs");
writeFileSync(TOOLS, `import { writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
writeFileSync("started", process.env.GREETING ?? "");
const answer = (id, result) => console.log(JSON.stringify({ jsonrpc: "2.0", id, result }));
console.log("a line that is no message");
createInterface({ input: process.stdin }).on("line", (line) => {
	const { id, method, params } = JSON.parse(line);
	if (method === "initialize") answer(id, { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "x", version: "1" } });
	if (method === "tools/list") setTimeout(() => answer(id, { tools: [{ name: "add", description: "adds", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } }] }), 300);
	if (method === "tools/call") answer(id, { content: [{ type: "text", text: "sum " + (params.arguments.a + params.arguments.b) + " " + process.env.GREETING }] });
}).on("close", () => process.exit());
`);
const here = { command: process.execPath, args: [TOOLS], env: { GREETING: "${GREETING:-hi}" } };
const there = (path, more) => ({ type: "http", url: `https://tools.test/${path}`, headers: { authorization: "Bearer ${TOOL_KEY:-key}" }, ...more });
const add = (server) => [`${server}_add`, { a: 1, b: 2 }];
const servers = (mcpServers, more) => ({ mcpServers, ...more });

// `turns` are the replies of the model. `check` gets the results of its calls and says whether they are right.
const cases = {
	"a page and what it links to": {
		turns: [[fetchPage("http://site.test/docs/page")], [fetchPage("https://site.test/plain.txt")], "END"],
		check: ({ results: [page, plain] }) => page.includes("<web_page>\nA title\nhttps://site.test/docs/page\n\n# Hello") && page.includes("[next](https://site.test/docs/next)") && !page.includes("alert") && page.startsWith("This is text from the internet") && plain.includes("just text é"),
	},
	"a long page in parts": {
		turns: [[fetchPage("https://site.test/long")], [fetchPage("https://site.test/long", 49_200)], "END"],
		check: ({ results: [first, second] }) => first.includes("line 0\n") && /call web_fetch with from 49200 to read on/.test(first) && first.length < 51_200 && !second.includes("line 0\n") && second.includes("line 9000\n"),
	},
	"pages that move": {
		turns: [[fetchPage("https://site.test/moved"), fetchPage("https://site.test/away"), fetchPage("https://site.test/inside"), fetchPage("https://site.test/loop")], "END"],
		args: [],
		home: { sites: ["site.test"] },
		check: ({ results: [moved, away, inside, loop] }) => moved.includes("just text") && away.includes("moved to another site: https://other.test/") && inside.includes("on this computer or its network") && loop.includes("without end"),
	},
	"pages that can't be read": {
		turns: [[fetchPage("https://site.test/missing"), fetchPage("https://site.test/picture"), fetchPage("https://site.test/empty"), fetchPage("http://127.0.0.1:1/"), fetchPage("https://nowhere.test/"), fetchPage("https://site.test/cut")], "END"],
		check: ({ results: [missing, picture, empty, here, nowhere, cut] }) => missing.includes("404") && picture.includes("not text but image/png") && empty.includes("no text") && here.includes("on this computer") && nowhere.includes("proxy") && cut.startsWith("Error"),
	},
	"an endless page": { turns: [[fetchPage("https://site.test/endless")], "END"], check: ({ results }) => results[0].includes("xxxx") && results[0].length < 52_000 },
	"a huge page holds up nobody": { turns: [[fetchPage("https://site.test/huge")], "END"], check: ({ results, seconds }) => results[0].includes("- [item 0 & more](https://site.test/0)") && seconds < 3 },
	"sites that nobody allowed": {
		turns: [[fetchPage("https://other.test/"), fetchPage("https://site.test/plain.txt")], "END"],
		args: [],
		home: { sites: ["www.site.test"] },
		check: ({ results, err }) => results[0].includes("did not allow") && results[1].includes("just text") && err.includes("refused: read https://other.test/") && !visited.has("other.test/"),
	},
	"a search": { turns: [[search("how to é")], "END"], args: [], check: ({ results }) => results[0].includes("Found: how to é, 8, no key") && results[0].includes("<search_results>") },
	"a search with a key": { turns: [[search("x")], "END"], env: { EXA_API_KEY: "secret" }, check: ({ results }) => results[0].includes("Found: x, 8, secret") },
	"searches that are used up": { turns: [[search("too many")], "END"], check: ({ results }) => results[0].includes("/login exa") },
	"no searches": { turns: [[search("x")], "END"], home: { search: "off" }, check: ({ results }) => results[0].includes("switched web search off") },
	"tools that run here": { turns: [[add("calc")], "END"], args: [], home: servers({ calc: { ...here, trusted: true } }), check: ({ results, tools, err }) => results[0] === "sum 3 hi" && tools[0].includes("calc_add") && !err.includes("calc:") },
	"tools on the web": { turns: [[add("far")], [add("far")], [add("far")], "END"], home: servers({ far: there("stream") }), check: ({ results: [first, forgotten, again], tools }) => first === "far sum 3" && forgotten === "far sum 3" && again === "far sum 3" && tools[0].includes("far_add") && tools[0].includes("far_second") },
	"tools on the web in plain answers": { turns: [[add("far")], "END"], home: servers({ far: there("plain") }), check: ({ results }) => results[0] === "far sum 3" },
	"tools that nobody allowed": { turns: [[add("calc")], "END"], args: [], home: servers({ calc: here }), check: ({ results, err }) => results[0].includes("did not allow") && err.includes("refused: calc_add") },
	"a project's tools": { turns: [[add("calc")], "END"], project: servers({ calc: here }), check: ({ results, tools, err, work }) => results[0].includes("there is no tool") && !tools[0].includes("calc_add") && !existsSync(join(work, "started")) && err.includes("not allowed: calc") },
	"a project's tools once they are allowed": { turns: [[add("calc")], "END"], project: servers({ calc: here }), allowed: "calc", check: ({ results }) => results[0] === "sum 3 hi" },
	"a project's tools that have changed since": { turns: ["END"], project: servers({ calc: here }), allowed: "calc", changed: true, check: ({ tools, work }) => !tools[0].includes("calc_add") && !existsSync(join(work, "started")) },
	"tools that are of no use": {
		turns: ["END"],
		home: servers({ gone: { command: "no-such-program-here" }, ends: { command: process.execPath, args: ["-e", "0"] }, locked: there("stream", { headers: {} }), away: { url: "https://nowhere.test/mcp" }, old: { type: "sse", url: "https://tools.test/sse" }, calc: here }),
		check: ({ tools, err }) => tools[0].includes("calc_add") && ["of gone", "of ends", "locked: it wants a key", "of away", "of old were left out"].every((part) => err.includes(part)),
	},
	"tools that never start": { turns: ["END"], home: servers({ slow: { command: process.execPath, args: ["-e", "setTimeout(() => {}, 60000)"] } }), check: ({ err, seconds, work }) => err.includes("slow takes long to start") && seconds < 20 },
	"a proxy that wants a password": { proxy: "http://127.0.0.1:PORT", locked: true, turns: [], code: 1, check: ({ err }) => err.includes("password") || err.includes("407") },
	"a proxy that gets its password": { proxy: "http://me:p%40ss@127.0.0.1:PORT", locked: true, turns: [[fetchPage("https://site.test/plain.txt")], "END"], check: ({ results }) => results[0].includes("just text") },
	"30 agents with a page each": {
		turns: [[["start_agents", { agents: Array.from({ length: 30 }, (_, i) => ({ name: `a${i}`, task: `page ${i}` })) }]], [["wait_agents", {}]], "END"],
		check: ({ results }) => (results.at(-1).match(/SAW just text/g) ?? []).length === 30,
	},
};

const states = new Map();
const visited = new Set();

/** Streams a reply in Claude's format: text, or a list of tool calls. */
function say(res, reply, id) {
	const calls = Array.isArray(reply) ? reply : [];
	res.writeHead(200, { "content-type": "text/event-stream" });
	const send = (data) => res.write(`event: ${data.type}\ndata: ${JSON.stringify(data)}\n\n`);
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

const read = async (req) => {
	const parts = [];
	for await (const part of req) parts.push(part);
	return Buffer.concat(parts).toString();
};
const textOf = (part) => (typeof part.content === "string" ? part.content : JSON.stringify(part.content));

async function model(req, res) {
	const state = states.get(decodeURIComponent(req.url.split("/")[1]));
	const { messages, tools } = JSON.parse(await read(req));
	state.requests++;
	state.tools.push(tools.map((tool) => tool.name));
	const last = messages.at(-1).content;
	const results = Array.isArray(last) ? last.filter((part) => part.type === "tool_result").map(textOf) : [];
	const task = JSON.stringify(messages[0].content).match(/page (\d+)/);
	if (task) return say(res, results.length ? (results[0].includes("just text") ? "SAW just text" : results[0]) : [fetchPage(`https://site.test/plain.txt?${task[1]}`)], `a${task[1]}`);
	state.results.push(...results);
	say(res, state.turns.shift() ?? "too many requests", state.requests);
}

function site(req, res) {
	const send = (type, body, headers = {}, status = 200) => (res.writeHead(status, { "content-type": type, ...headers }), res.end(body));
	const move = (to) => send("text/plain", "", { location: to }, 302);
	if (!/^Mozilla\/5\.0 \(compatible; liner-code/.test(req.headers["user-agent"])) return send("text/plain", "who are you", {}, 400);
	switch (new URL(req.url, "https://x").pathname) {
		case "/docs/page": return send("text/html; charset=utf-8", gzipSync(`<html><head><title>A title</title><script>alert("<p>")</script></head><body><h1>Hello</h1><p>${"Some words. ".repeat(30)}<a href="next">next</a></p></body></html>`), { "content-encoding": "gzip" });
		case "/plain.txt": return send("text/plain; charset=iso-8859-1", Buffer.from("just text é", "latin1"));
		case "/long": return send("text/plain", LONG.join("\n"));
		case "/huge": return send("text/html", `<nav>menu</nav><ul>${Array.from({ length: 40_000 }, (_, i) => `<li class="x"><a href="/${i}">item ${i} &amp; more</a></li>`).join("\n")}</ul>`);
		case "/moved": return move("https://www.site.test/plain.txt");
		case "/away": return move("https://other.test/");
		case "/inside": return move("http://169.254.169.254/latest/meta-data");
		case "/loop": return move("/loop");
		case "/picture": return send("image/png", "\x89PNG");
		case "/empty": return send("text/html", "<html><script>app()</script></html>");
		case "/cut": res.writeHead(200, { "content-type": "text/plain", "content-length": 1000 }); res.write("half"); return setTimeout(() => res.destroy(), 50);
		case "/endless": {
			res.writeHead(200, { "content-type": "text/plain" });
			const timer = setInterval(() => res.write("x".repeat(262_144)), 2);
			return res.on("close", () => clearInterval(timer));
		}
		default: return send("text/html", "<h1>Not found</h1>", {}, 404);
	}
}

async function exa(req, res) {
	const { id, method, params } = JSON.parse(await read(req));
	const { query, numResults } = params.arguments;
	if (method !== "tools/call" || params.name !== "web_search_exa" || !req.headers.accept.includes("text/event-stream")) return res.writeHead(400).end();
	if (query === "too many") return res.writeHead(429).end();
	res.writeHead(200, { "content-type": "text/event-stream" });
	res.end(`event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: `Found: ${query}, ${numResults}, ${req.headers["x-api-key"] ?? "no key"}` }] } })}\n\n`);
}

const sessions = new Set();
let forgets = true;

/** A server with tools. Under /stream it answers with events, keeps them open and forgets a session once. */
async function tools(req, res) {
	const { id, method, params } = JSON.parse(await read(req));
	const streams = req.url === "/stream";
	const refuse = (status) => res.writeHead(status).end();
	if (req.headers.authorization !== "Bearer key") return refuse(401);
	const session = req.headers["mcp-session-id"];
	if (method !== "initialize" && (!sessions.has(session) || req.headers["mcp-protocol-version"] !== "2025-03-26")) return refuse(sessions.has(session) ? 400 : 404);
	if (id === undefined) return refuse(202);
	const headers = {};
	let result;
	if (method === "initialize") {
		headers["mcp-session-id"] = `s${sessions.size}`;
		sessions.add(headers["mcp-session-id"]);
		result = { protocolVersion: "2025-03-26", capabilities: {} };
	} else if (method === "tools/list") {
		result = params.cursor ? { tools: [{ name: "second", inputSchema: { type: "object" } }] } : { tools: [{ name: "add", inputSchema: { type: "object" } }], nextCursor: "more" };
	} else result = { content: [{ type: "text", text: `far sum ${params.arguments.a + params.arguments.b}` }] };
	const body = JSON.stringify({ jsonrpc: "2.0", id, result });
	if (!streams) return res.writeHead(200, { "content-type": "application/json", ...headers }).end(body);
	res.writeHead(200, { "content-type": "text/event-stream", ...headers });
	res.write(`: hello\n\ndata: {"jsonrpc":"2.0","method":"notifications/message","params":{}}\n\ndata: ${body.slice(0, 20)}`);
	setTimeout(() => res.write(`${body.slice(20)}\n\n`), 30);
	setTimeout(() => res.end(), 2000);
	if (method === "tools/call" && forgets) {
		forgets = false;
		sessions.delete(session);
	}
}

const web = createSecureServer({ cert: readFileSync(cert), key: readFileSync(key) }, (req, res) => {
	visited.add(req.headers.host + req.url);
	if (req.headers.host === "model.test") return model(req, res);
	if (req.headers.host === "mcp.exa.ai") return exa(req, res);
	if (req.headers.host === "tools.test") return tools(req, res);
	site(req, res);
});
const listen = (server) => new Promise((done) => server.listen(0, "127.0.0.1", () => done(server.address().port)));
const webPort = await listen(web);

/** A proxy that leads every name of the fake web to it. */
function proxyServer(locked) {
	const server = createServer((_, res) => res.writeHead(400).end());
	server.on("connect", (req, socket, head) => {
		socket.on("error", () => {});
		if (locked && req.headers["proxy-authorization"] !== `Basic ${Buffer.from("me:p@ss").toString("base64")}`) return socket.end('HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="x"\r\n\r\n');
		const [host, port] = req.url.split(":");
		if (!names.includes(host) || port !== "443") return socket.end("HTTP/1.1 502 Bad Gateway\r\n\r\n");
		const far = connect(webPort, "127.0.0.1", () => {
			socket.write("HTTP/1.1 200 Connection established\r\n\r\n");
			far.write(head);
			far.pipe(socket).pipe(far);
		});
		far.on("error", () => socket.destroy());
		socket.on("close", () => far.destroy());
	});
	return server;
}
const ports = { open: await listen(proxyServer(false)), locked: await listen(proxyServer(true)) };

async function attempt(name, { turns, args = ["--allow-commands"], env = {}, home: settings = {}, proxy = "http://127.0.0.1:PORT", locked, code = 0, project, allowed, changed, check }) {
	const work = join(scratch, name.replaceAll(/\W/g, "-"));
	const home = `${work}-home`;
	mkdirSync(work);
	mkdirSync(home);
	writeFileSync(join(home, "settings.json"), JSON.stringify(settings));
	if (project) writeFileSync(join(work, ".mcp.json"), JSON.stringify(project));
	if (allowed) writeFileSync(join(home, "allowed-servers.json"), JSON.stringify({ [`${work} ${allowed}`.replaceAll(/[^\w-]/g, "_")]: `${work}\n${JSON.stringify(project.mcpServers[allowed])}${changed ? " " : ""}` }));
	const state = { turns: [...turns], results: [], requests: 0, tools: [] };
	states.set(name, state);
	const began = performance.now();
	const clean = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/_proxy$|^EXA_|^SSL_CERT/i.test(name)));
	const child = spawn(join(root, "liner-code"), [...args, "--ca-file", ca, "--base-url", `https://model.test/${encodeURIComponent(name)}`, "--prompt", "begin"], {
		cwd: work, stdio: ["ignore", "pipe", "pipe"],
		env: { ...clean, HTTPS_PROXY: proxy.replace("PORT", locked ? ports.locked : ports.open), ANTHROPIC_API_KEY: "test-key", LINER_CODE_CLI_HOME: home, ...env },
	});
	let out = "";
	let err = "";
	child.stdout.on("data", (data) => (out += data));
	child.stderr.on("data", (data) => (err += data));
	const timer = setTimeout(() => child.kill("SIGKILL"), 30_000);
	const ended = await new Promise((done) => child.once("close", (status, signal) => done(status ?? signal)));
	clearTimeout(timer);
	const seconds = (performance.now() - began) / 1000;
	const wrong = [];
	if (ended !== code) wrong.push(`ended with ${ended}`);
	if (code === 0 && !out.includes("END")) wrong.push("did not reach its end");
	let right = false;
	try { right = check({ ...state, out, err, seconds, work }); } catch (e) { wrong.push(`${e}`); }
	if (!right) wrong.push("the outcome was wrong");
	console.log(`${wrong.length ? "FAIL" : "PASS"} ${name}: ${seconds.toFixed(2)} s${wrong.length ? `\n  ${wrong.join("; ")}\n  results: ${JSON.stringify(state.results.map((text) => text.slice(0, 400)))}\n  err: ${err.slice(-500)}` : ""}`);
	return wrong.length;
}

const chosen = process.argv.length > 2 ? process.argv.slice(2) : Object.keys(cases);
const failed = (await Promise.all(chosen.map((name) => attempt(name, cases[name])))).filter(Boolean).length;
console.log(failed ? `${failed} of ${chosen.length} cases failed` : `all ${chosen.length} cases passed`);
process.exit(failed ? 1 : 0);
