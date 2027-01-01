// Tells other systems what happened. `send(url, { body, signature })` returns an HTTP status, or throws.
import { createHmac, timingSafeEqual } from "node:crypto";

export const MAX_TRIES = 5;
export const sign = (secret, body) => `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;

export function verify(secret, body, signature) {
	const mine = Buffer.from(sign(secret, body)), theirs = Buffer.from(String(signature));
	return mine.length === theirs.length && timingSafeEqual(mine, theirs);
}

export class Webhooks {
	constructor({ store, now, events, send }) {
		this.hooks = store.table("webhook");
		this.queue = store.table("delivery");
		this.now = now;
		this.send = send;
		events.on("*", (event) => this.#enqueue(event));
	}
	add({ url, secret, types }) {
		return this.hooks.insert({ url, secret, types });
	}
	#enqueue(event) {
		for (const hook of this.hooks.find((h) => h.types.includes(event.type))) this.queue.insert({ hookId: hook.id, body: JSON.stringify(event), tries: 0, due: this.now(), status: "waiting" });
	}
	/** Sends what is due. See "Webhooks" in docs/RULES.md for the tries. */
	async run() {
		for (const job of this.queue.find((j) => j.status === "waiting" && j.due <= this.now())) {
			const hook = this.hooks.get(job.hookId);
			let status = 0;
			try { status = await this.send(hook.url, { body: job.body, signature: sign(hook.secret, job.body) }); } catch { /* counts as a failed try */ }
			const tries = job.tries + 1;
			if (status >= 200 && status < 300) this.queue.update(job.id, { tries, status: "sent" });
			else if (tries >= MAX_TRIES) this.queue.update(job.id, { tries, status: "failed" });
			else this.queue.update(job.id, { tries, due: this.now() + 60000 * 2 ** (tries - 1) });
		}
	}
}
