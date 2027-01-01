// Orders and the states they go through.
import { conflict, invalid } from "./errors.js";

// From each state, the states an order may go to.
export const NEXT = {
	pending: ["paid", "cancelled"],
	paid: ["shipped", "cancelled"],
	shipped: ["delivered"],
	delivered: [],
	cancelled: [],
};

export class Orders {
	constructor({ store, now, events, carts, inventory, promotions }) {
		this.rows = store.table("order");
		Object.assign(this, { store, now, events, carts, inventory, promotions });
	}
	get(id) {
		return this.rows.get(id);
	}
	/** Turns a cart into an order: reserves every item, counts the coupon as used and closes the cart. All of it happens, or none. */
	place(cartId) {
		const order = this.store.transaction(() => {
			const cart = this.carts.get(cartId);
			if (!cart.open) throw conflict("This cart was already ordered");
			if (!cart.lines.length) throw invalid("This cart is empty");
			const totals = this.carts.totals(cartId);
			const placed = this.rows.insert({ cartId, customerId: cart.customerId, zone: cart.zone, status: "pending", placedAt: this.now(), paid: 0, refunded: 0, ...totals, history: [{ status: "pending", at: this.now() }] });
			for (const line of cart.lines) this.inventory.reserve(line.sku, line.quantity, placed.id);
			if (cart.coupon) this.promotions.useCoupon(cart.coupon);
			this.carts.rows.update(cartId, { open: false });
			return placed;
		});
		this.events.emit("order.placed", { id: order.id, total: order.total });
		return order;
	}
	/** Moves an order on, and refuses a step that NEXT does not hold. */
	move(id, status, extra = {}) {
		const order = this.rows.get(id);
		if (!NEXT[order.status].includes(status)) throw conflict(`An order that is ${order.status} can't become ${status}`);
		const moved = this.rows.update(id, { ...extra, status, history: [...order.history, { status, at: this.now() }] });
		this.events.emit(`order.${status}`, { id, total: order.total });
		return moved;
	}
	ship(id) {
		return this.store.transaction(() => {
			const order = this.move(id, "shipped");
			this.inventory.ship(id);
			return order;
		});
	}
	deliver(id) {
		return this.move(id, "delivered");
	}
	/** Cancels an order that was not shipped: frees its stock and gives back everything that was paid. */
	cancel(id, reason) {
		if (!reason?.trim()) throw invalid("Say why the order is cancelled");
		return this.store.transaction(() => {
			const { paid } = this.rows.get(id);
			const order = this.move(id, "cancelled", { reason: reason.trim(), refunded: paid });
			this.inventory.release(id);
			return order;
		});
	}
	/** Newest first. `status` and `customerId` narrow the list. */
	list({ status, customerId, page = 1, size = 20 } = {}) {
		const rows = this.rows.find((o) => (!status || o.status === status) && (!customerId || o.customerId === customerId)).reverse().sort((a, b) => b.placedAt - a.placedAt);
		return { items: rows.slice((page - 1) * size, page * size), total: rows.length, pages: Math.ceil(rows.length / size) };
	}
}
