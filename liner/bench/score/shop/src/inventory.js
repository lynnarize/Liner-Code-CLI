// Stock on the shelf, and the part of it that open carts and orders have reserved.
import { conflict, invalid } from "./errors.js";

export const HOLD_MS = 15 * 60 * 1000;

export class Inventory {
	constructor({ store, now, events }) {
		this.stock = store.table("stock");
		this.holds = store.table("hold");
		this.now = now;
		this.events = events;
	}
	onHand(sku) {
		return this.stock.has(sku) ? this.stock.get(sku).count : 0;
	}
	receive(sku, count) {
		if (!Number.isInteger(count) || count <= 0) throw invalid("A delivery has a whole number of items above zero");
		const total = this.onHand(sku) + count;
		if (this.stock.has(sku)) this.stock.update(sku, { count: total });
		else this.stock.insert({ id: sku, count: total });
		this.events.emit("stock.received", { sku, count, total });
		return total;
	}
	/** What can still be sold: the stock less the holds that are still valid. A hold ends HOLD_MS after it was made, unless it was confirmed. */
	available(sku) {
		const held = this.holds.find((hold) => hold.sku === sku && (hold.confirmed || hold.until > this.now()));
		return this.onHand(sku) - held.reduce((sum, hold) => sum + hold.count, 0);
	}
	reserve(sku, count, owner) {
		if (!Number.isInteger(count) || count <= 0) throw invalid("A hold has a whole number of items above zero");
		if (count > this.available(sku)) throw conflict(`Only ${Math.max(0, this.available(sku))} of ${sku} left`);
		return this.holds.insert({ sku, count, owner, until: this.now() + HOLD_MS, confirmed: false });
	}
	/** A paid order keeps its holds until it is shipped. */
	confirm(owner) {
		for (const hold of this.holds.find((h) => h.owner === owner)) this.holds.update(hold.id, { confirmed: true });
	}
	release(owner) {
		for (const hold of this.holds.find((h) => h.owner === owner)) this.holds.remove(hold.id);
	}
	/** Takes an owner's held items off the shelf. */
	ship(owner) {
		for (const hold of this.holds.find((h) => h.owner === owner)) {
			this.stock.update(hold.sku, { count: this.onHand(hold.sku) - hold.count });
			this.holds.remove(hold.id);
		}
	}
}
