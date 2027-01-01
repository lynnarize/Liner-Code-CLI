// Coupons and offers. Both answer with one discount per line, in cents, in the order of the lines given.
// A line is { sku, quantity, unitPrice }.
import { conflict, invalid, notFound } from "./errors.js";
import { percentOf, split } from "./money.js";

const DAY = 86400000;
const totalOf = (lines) => lines.reduce((sum, line) => sum + line.quantity * line.unitPrice, 0);

export class Promotions {
	constructor({ store, now }) {
		this.coupons = store.table("coupon");
		this.offers = store.table("offer");
		this.now = now;
	}
	/** `lastDay` is a date such as "2027-03-31" (UTC), and the coupon still works on that whole day. */
	addCoupon({ code, basisPoints, maxDiscount = Infinity, minSpend = 0, lastDay = null, maxUses = Infinity }) {
		if (!(basisPoints > 0 && basisPoints <= 10000)) throw invalid("A coupon takes off 0.01% to 100%");
		return this.coupons.insert({ id: code.toUpperCase(), basisPoints, maxDiscount, minSpend, lastDay, maxUses, uses: 0 });
	}
	/** Checks a coupon and says what it takes off each line. Does not count as a use. */
	couponDiscounts(code, lines) {
		const id = code.trim().toUpperCase();
		if (!this.coupons.has(id)) throw notFound("coupon", id);
		const coupon = this.coupons.get(id);
		if (coupon.lastDay && this.now() >= Date.parse(coupon.lastDay) + DAY) throw conflict(`Coupon ${id} has ended`);
		if (coupon.uses >= coupon.maxUses) throw conflict(`Coupon ${id} is used up`);
		const total = totalOf(lines);
		if (total < coupon.minSpend) throw conflict(`Coupon ${id} needs a larger order`);
		const discount = Math.min(percentOf(total, coupon.basisPoints), coupon.maxDiscount);
		return split(discount, lines.map((line) => line.quantity * line.unitPrice));
	}
	useCoupon(code) {
		const id = code.trim().toUpperCase();
		return this.coupons.update(id, { uses: this.coupons.get(id).uses + 1 });
	}
	addOffer({ skus, buy, free }) {
		if (!(buy > 0 && free > 0)) throw invalid("An offer needs how many to buy and how many are free");
		return this.offers.insert({ skus, buy, free });
	}
	/** "Buy 2, get 1 free" and the like. See "Offers" in docs/RULES.md. */
	offerDiscounts(lines) {
		const discounts = lines.map(() => 0);
		const taken = new Set();
		for (const offer of this.offers.find(() => true)) {
			const units = [];
			for (const [i, line] of lines.entries()) if (offer.skus.includes(line.sku) && !taken.has(i)) for (let k = 0; k < line.quantity; k++) units.push({ i, price: line.unitPrice });
			const free = Math.floor(units.length / (offer.buy + offer.free)) * offer.free;
			if (!free) continue;
			for (const unit of units) taken.add(unit.i);
			for (const unit of units.sort((a, b) => a.price - b.price || a.i - b.i).slice(0, free)) discounts[unit.i] += unit.price;
		}
		return discounts;
	}
}
