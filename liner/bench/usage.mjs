// The memory and CPU time that a process has used. On Linux the memory is the peak, on macOS what it uses now.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

export function usageOf(pid) {
	if (process.platform === "linux") {
		const [user, system] = readFileSync(`/proc/${pid}/stat`, "utf8").split(") ")[1].split(" ").slice(11, 13);
		return { rssMb: Number(/^VmHWM:\s+(\d+)/m.exec(readFileSync(`/proc/${pid}/status`, "utf8"))[1]) / 1024, cpuMs: (Number(user) + Number(system)) * 10 };
	}
	const [rss, time] = execFileSync("ps", ["-o", "rss=,time=", "-p", String(pid)], { encoding: "utf8" }).trim().split(/\s+/);
	const seconds = time.split(":").reduce((total, part) => total * 60 + Number(part), 0);
	return { rssMb: Number(rss) / 1024, cpuMs: Math.round(seconds * 1000) };
}
