// TEMPORARY: shows how far the app test gets on Windows, and where it waits.
import { spawn, execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
let code = readFileSync("bench/acp.mjs", "utf8");
const put = (a, b) => { if (!code.includes(a)) throw new Error(a); code = code.replace(a, b); };
put("const root = ", 'import { writeSync } from "node:fs";\nconst t0 = Date.now();\nconst say = (t) => { try { writeSync(2, `${Date.now() - t0} ${String(t).slice(0, 260)}\\n`); } catch {} };\nconst root = ');
put("const problems = []", 'say(`port ${port}`);\nconst problems = []');
put("\tconsole.log(`${ok", "\tsay(`${ok");
put("\tconst send = (message) => child", "\tchild.on('exit', (c, s) => say(`exit ${c} ${s}`));\n\tconst send = (message) => (say(`> ${JSON.stringify(message)}`), 0) || child");
put("\t\tapp.bytes += line.length;", "\t\tapp.bytes += line.length; say(`< ${line}`);");
writeFileSync("bench/acp-look.mjs", code);
const child = spawn(process.execPath, ["bench/acp-look.mjs", "2"], { stdio: ["ignore", "inherit", "pipe"] });
let out = "";
child.stderr.on("data", (d) => { out += d; });
const show = (code) => { const l = out.split("\n"); console.log(`exit ${code}, ${l.length} lines\n${l.slice(0, 40).join("\n")}\n...\n${l.slice(-60).join("\n")}`); };
const late = setTimeout(() => {
	show("LATE");
	console.log(execFileSync("powershell.exe", ["-NoProfile", "-Command", "Get-CimInstance Win32_Process | Where-Object Name -match 'liner|node|bash|sleep|powershell' | Select-Object ProcessId,ParentProcessId,Name,CommandLine | Format-List | Out-String -Width 300"], { encoding: "utf8" }));
	process.exit(0);
}, 45000);
child.on("exit", (code) => { clearTimeout(late); show(code); });
