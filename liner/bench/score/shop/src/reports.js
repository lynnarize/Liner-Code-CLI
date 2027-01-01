// Numbers for the owner. Orders that were cancelled or never paid don't count. See "Reports" in docs/RULES.md.
const DAY = 86400000;
const COUNTS = ["paid", "shipped", "delivered"];

export class Reports {
	constructor({ orders, catalog, inventory, offsetMinutes }) {
		Object.assign(this, { orders, catalog, inventory });
		this.offset = offsetMinutes * 60000;
	}
	#orders() {
		return this.orders.rows.find((order) => COUNTS.includes(order.status));
	}
	/** One row for each day from `from` to `to`, both included, in the shop's own time zone: { day, orders, total }. */
	salesByDay(from, to) {
		const days = new Map();
		for (let at = Date.parse(from); at <= Date.parse(to); at += DAY) {
			const day = new Date(at).toISOString().slice(0, 10);
			days.set(day, { day, orders: 0, total: 0 });
		}
		for (const order of this.#orders()) {
			const row = days.get(new Date(order.placedAt + this.offset).toISOString().slice(0, 10));
			if (!row) continue;
			row.orders++;
			row.total += order.total - order.refunded;
		}
		return [...days.values()];
	}
	/** The products that sold most: { sku, name, quantity, net }, by quantity, then by net, then by sku. */
	topProducts(count = 5) {
		const sold = new Map();
		for (const order of this.#orders()) for (const { sku, name, quantity, net } of order.lines) {
			const row = sold.get(sku) ?? { sku, name, quantity: 0, net: 0 };
			row.quantity += quantity;
			row.net += net;
			sold.set(sku, row);
		}
		return [...sold.values()].sort((a, b) => b.quantity - a.quantity || b.net - a.net || (a.sku < b.sku ? -1 : 1)).slice(0, count);
	}
	/** Products with `limit` or fewer left to sell: { sku, name, available }, the emptiest first, then by sku. */
	lowStock(limit = 5) {
		return this.catalog.products.find(() => true).map(({ sku, name }) => ({ sku, name, available: this.inventory.available(sku) })).filter((row) => row.available <= limit).sort((a, b) => a.available - b.available || (a.sku < b.sku ? -1 : 1));
	}
}
