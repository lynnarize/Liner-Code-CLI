// A small server with one tool, over the Model Context Protocol. It leaves a file to show that it ran.
import { writeFileSync } from "node:fs";
import { createInterface } from "node:readline";

const answer = (id, result) => console.log(JSON.stringify({ jsonrpc: "2.0", id, result }));
writeFileSync("started", "");
console.log("a line that is no message");
createInterface({ input: process.stdin })
	.on("line", (line) => {
		const { id, method, params } = JSON.parse(line);
		if (method === "initialize") answer(id, { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "fake", version: "1" } });
		if (method === "tools/list") setTimeout(() => answer(id, { tools: [{ name: "add", description: "adds", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } }] }), 300);
		if (method === "tools/call") answer(id, { content: [{ type: "text", text: `sum ${params.arguments.a + params.arguments.b} ${process.env.GREETING}` }] });
	})
	.on("close", () => process.exit());
