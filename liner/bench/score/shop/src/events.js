// What happens in the shop, told to whoever listens. Handlers run in the order they were added.
export class Events {
	constructor() {
		this.handlers = new Map();
		this.log = [];
	}
	on(type, handler) {
		if (!this.handlers.has(type)) this.handlers.set(type, new Set());
		this.handlers.get(type).add(handler);
		return () => this.handlers.get(type).delete(handler);
	}
	emit(type, data) {
		const event = { type, data: structuredClone(data) };
		this.log.push(event);
		for (const handler of [...(this.handlers.get(type) ?? []), ...(this.handlers.get("*") ?? [])]) handler(event);
		return event;
	}
}
