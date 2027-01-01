// Points for customers. See "Points" in docs/RULES.md.
import { conflict, invalid } from "./errors.js";

export const POINTS_LAST_MS = 365 * 86400000;

export class Loyalty {
	constructor({ store, now, events, orders }) {
		this.rows = store.table("points");
		this.store = store;
		this.now = now;
		events.on("order.paid", ({ data }) => this.earn(orders.get(data.id)));
	}
	earn(order) {
		const points = Math.floor(order.goods / 100);
		if (!order.customerId || !points) return null;
		return this.rows.insert({ customerId: order.customerId, left: points, at: this.now() });
	}
	#valid(customerId) {
		return this.rows.find((row) => row.customerId === customerId && row.left > 0 && this.now() < row.at + POINTS_LAST_MS).sort((a, b) => a.at - b.at);
	}
	balance(customerId) {
		return this.#valid(customerId).reduce((sum, row) => sum + row.left, 0);
	}
	/** Takes the oldest points first, and returns the new balance. */
	spend(customerId, points) {
		if (!Number.isInteger(points) || points < 1) throw invalid("Spend at least one point");
		return this.store.transaction(() => {
			const balance = this.balance(customerId);
			if (points > balance) throw conflict(`There are only ${balance} points`);
			let open = points;
			for (const row of this.#valid(customerId)) {
				const take = Math.min(open, row.left);
				this.rows.update(row.id, { left: row.left - take });
				open -= take;
				if (!open) break;
			}
			return balance - points;
		});
	}
}
