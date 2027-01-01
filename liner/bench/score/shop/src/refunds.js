// Gives money back for items that came back.
import { conflict, invalid } from "./errors.js";
import { round } from "./money.js";

export class Refunds {
	constructor({ store, now, events, orders, inventory }) {
		this.rows = store.table("refund");
		Object.assign(this, { store, now, events, orders, inventory });
	}
	/** How many of a product came back from an order so far. */
	returned(orderId, sku) {
		return this.rows.find((r) => r.orderId === orderId).flatMap((r) => r.items).filter((item) => item.sku === sku).reduce((sum, item) => sum + item.quantity, 0);
	}
	/** `items` is [{ sku, quantity }]. See "Refunds" in docs/RULES.md. */
	refund(orderId, items) {
		if (!items?.length) throw invalid("Say which items came back");
		const refund = this.store.transaction(() => {
			const order = this.orders.get(orderId);
			if (!["shipped", "delivered"].includes(order.status)) throw conflict("Only a shipped order can be refunded");
			let amount = 0;
			for (const { sku, quantity } of items) {
				const line = order.lines.find((l) => l.sku === sku);
				if (!line) throw invalid(`${sku} is not in this order`);
				const already = this.returned(orderId, sku);
				if (!Number.isInteger(quantity) || quantity < 1) throw invalid("A quantity is a whole number above zero");
				if (already + quantity > line.quantity) throw conflict(`Only ${line.quantity - already} of ${sku} can still come back`);
				const worth = (count) => round((line.gross * count) / line.quantity);
				amount += worth(already + quantity) - worth(already);
				this.inventory.receive(sku, quantity);
			}
			const row = this.rows.insert({ orderId, items, amount, at: this.now() });
			this.orders.rows.update(orderId, { refunded: order.refunded + amount });
			return row;
		});
		this.events.emit("refund.made", { orderId, amount: refund.amount });
		return refund;
	}
}
