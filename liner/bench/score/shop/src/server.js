// The HTTP side. `handle` does the work without a network, so tests can call it directly.
import { createServer } from "node:http";
import { RateLimit } from "./ratelimit.js";
import { Router, readJson } from "./router.js";
import { addRoutes } from "./routes.js";

export function createApi(shop, { limit, perMinute } = {}) {
	const router = new Router(), limits = new RateLimit({ now: shop.now, limit, perMinute });
	addRoutes(router, shop);

	/** Takes { method, url, token, text, caller } and returns { status, headers, body }. */
	async function handle({ method, url, token = null, text = "", caller = "local" }) {
		try {
			const slot = limits.take(caller);
			if (!slot.ok) return { status: 429, headers: { "retry-after": String(slot.retryAfter) }, body: { error: "too_many", message: "Too many requests" } };
			const { pathname, searchParams } = new URL(url, "http://shop");
			const route = router.find(method, pathname);
			if (route.role) shop.auth.require(token, route.role);
			const body = await route.handler({ params: route.params, query: Object.fromEntries(searchParams), body: readJson(text) });
			return { status: method === "POST" ? 201 : 200, headers: {}, body };
		} catch (error) {
			const headers = error.allow ? { allow: error.allow.join(", ") } : {};
			if (!error.status) return { status: 500, headers, body: { error: "internal", message: "Something went wrong" } };
			return { status: error.status, headers, body: { error: error.code, message: error.message } };
		}
	}

	const server = createServer(async (req, res) => {
		let text = "";
		for await (const chunk of req) text += chunk;
		const token = (req.headers.authorization ?? "").replace(/^Bearer /, "") || null;
		const { status, headers, body } = await handle({ method: req.method, url: req.url, token, text, caller: req.socket.remoteAddress });
		const plain = typeof body === "string";
		res.writeHead(status, { "content-type": plain ? "text/plain; charset=utf-8" : "application/json", ...headers });
		res.end(plain ? body : JSON.stringify(body));
	});
	return { handle, server, router };
}
