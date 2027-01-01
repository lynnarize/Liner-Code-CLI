// TEMPORARY: the slow cases on Windows, alone, and real services with a wrong key, which shows whether HTTPS works.
import { spawnSync } from "node:child_process";
for (const name of ["calls that make no sense", "endless output"]) spawnSync(process.execPath, ["bench/break.mjs", name], { stdio: "inherit" });
const env = { ...process.env, ANTHROPIC_API_KEY: "wrong", OPENAI_API_KEY: "wrong", FIREWORKS_API_KEY: "wrong", GEMINI_API_KEY: "wrong" };
for (const provider of ["anthropic", "openai", "fireworks", "gemini"]) {
	const { status, stderr } = spawnSync("./liner-code.exe", ["--provider", provider, "-p", "hi"], { env, encoding: "utf8", timeout: 15000 });
	console.log(provider, status, String(stderr).slice(0, 300));
}
