// Carts, and what a cart costs.
import { conflict, invalid } from "./errors.js";
import { quote } from "./shipping.js";
import { taxOf, taxSummary } from "./tax.js";

export class Carts {
	constructor({ store, catalog, pricing, promotions, customers }) {
		this.rows = store.table("cart");
		Object.assign(this, { catalog, pricing, promotions, customers });
	}
	create({ customerId = null, zone = "city" } = {}) {
		if (customerId) this.customers.get(customerId);
		return this.rows.insert({ customerId, zone, lines: [], coupon: null, open: true });
	}
	get(id) {
		return this.rows.get(id);
	}
	#change(id, work) {
		const cart = this.rows.get(id);
		if (!cart.open) throw conflict("This cart was already ordered");
		work(cart);
		return this.rows.update(id, cart);
	}
	/** Adding a product that is already in the cart makes its line larger. */
	add(id, sku, quantity = 1) {
		if (!Number.isInteger(quantity) || quantity < 1) throw invalid("Add at least one item");
		this.catalog.get(sku);
		return this.#change(id, (cart) => {
			const line = cart.lines.find((l) => l.sku === sku);
			if (line) line.quantity += quantity;
			else cart.lines.push({ sku, quantity });
		});
	}
	/** Zero takes the line out. */
	setQuantity(id, sku, quantity) {
		if (!Number.isInteger(quantity) || quantity < 0) throw invalid("A quantity is a whole number, zero or more");
		return this.#change(id, (cart) => {
			const line = cart.lines.find((l) => l.sku === sku);
			if (!line) throw invalid(`${sku} is not in this cart`);
			line.quantity = quantity;
			cart.lines = cart.lines.filter((l) => l.quantity > 0);
		});
	}
	applyCoupon(id, code) {
		return this.#change(id, (cart) => {
			this.promotions.couponDiscounts(code, this.#priced(cart));
			cart.coupon = code.trim().toUpperCase();
		});
	}
	#priced(cart) {
		const group = cart.customerId ? this.customers.get(cart.customerId).group : "everyone";
		return cart.lines.map(({ sku, quantity }) => ({ sku, quantity, unitPrice: this.pricing.priceFor(sku, quantity, group) }));
	}
	/** Offers come off first, then the coupon comes off what is left, then tax is added. See "Totals" in docs/RULES.md. */
	totals(id) {
		const cart = this.rows.get(id), priced = this.#priced(cart);
		const offers = this.promotions.offerDiscounts(priced);
		const afterOffers = priced.map((line, i) => line.quantity * line.unitPrice - offers[i]);
		const coupon = cart.coupon ? this.promotions.couponDiscounts(cart.coupon, priced.map((line, i) => ({ sku: line.sku, quantity: 1, unitPrice: afterOffers[i] }))) : priced.map(() => 0);
		const lines = priced.map((line, i) => {
			const { name, taxRate } = this.catalog.get(line.sku);
			const { net, tax, gross } = taxOf(afterOffers[i] - coupon[i], taxRate);
			return { ...line, name, discount: offers[i] + coupon[i], rate: taxRate, net, tax, gross };
		});
		const sum = (key) => lines.reduce((total, line) => total + line[key], 0);
		const goods = sum("net");
		const shipping = quote(cart.zone, lines.map((line) => ({ ...this.catalog.get(line.sku), quantity: line.quantity })), goods);
		return { lines, goods, discount: sum("discount"), tax: sum("tax"), taxes: taxSummary(lines), shipping, total: goods + sum("tax") + shipping };
	}
}
