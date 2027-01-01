// Money that came in for orders. An order can be paid in parts.
import { conflict, invalid } from "./errors.js";
import { assertMoney } from "./money.js";

export class Payments {
	constructor({ store, now, events, orders, inventory }) {
		this.rows = store.table("payment");
		Object.assign(this, { store, now, events, orders, inventory });
	}
	/** `key` makes a retry safe: the same key again gives the first payment back and charges nothing. See "Payments" in docs/RULES.md. */
	pay({ orderId, amount, key }) {
		if (!key) throw invalid("A payment needs a key");
		if (assertMoney(amount) <= 0) throw invalid("A payment is more than zero");
		const [before] = this.rows.find((p) => p.key === key);
		if (before) {
			if (before.orderId !== orderId || before.amount !== amount) throw conflict("This key was used for another payment");
			return before;
		}
		const payment = this.store.transaction(() => {
			const order = this.orders.get(orderId);
			if (order.status !== "pending") throw conflict(`An order that is ${order.status} can't be paid`);
			if (order.paid + amount > order.total) throw conflict(`Only ${order.total - order.paid} is left to pay`);
			const row = this.rows.insert({ orderId, amount, key, at: this.now() });
			const paid = order.paid + amount;
			this.orders.rows.update(orderId, { paid });
			if (paid === order.total) {
				this.inventory.confirm(orderId);
				this.orders.move(orderId, "paid");
			}
			return row;
		});
		this.events.emit("payment.received", { orderId, amount });
		return payment;
	}
}
