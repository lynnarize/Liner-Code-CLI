// Finds the handler for a request. A path such as "/orders/:id" holds named parts.
import { ShopError, invalid } from "./errors.js";

export class Router {
	constructor() {
		this.routes = [];
	}
	on(method, path, role, handler) {
		this.routes.push({ method, parts: path.split("/"), role, handler });
	}
	#match(route, parts) {
		if (route.parts.length !== parts.length) return null;
		const params = {};
		for (const [i, part] of route.parts.entries()) {
			if (part.startsWith(":")) params[part.slice(1)] = decodeURIComponent(parts[i]);
			else if (part !== parts[i]) return null;
		}
		return params;
	}
	/** Throws a 404 for an unknown path, and a 405 with `allow` when the path only takes other methods. */
	find(method, path) {
		const allow = new Set();
		for (const route of this.routes) {
			const params = this.#match(route, path.split("/"));
			if (!params) continue;
			if (route.method === method) return { ...route, params };
			allow.add(route.method);
		}
		if (!allow.size) throw new ShopError("not_found", `There is nothing at ${path}`, 404);
		throw Object.assign(new ShopError("method", `${path} does not take ${method}`, 405), { allow: [...allow].sort() });
	}
}

/** An empty body is an empty object. */
export function readJson(text) {
	if (!text.trim()) return {};
	try {
		return JSON.parse(text);
	} catch {
		throw invalid("The body is not valid JSON");
	}
}
