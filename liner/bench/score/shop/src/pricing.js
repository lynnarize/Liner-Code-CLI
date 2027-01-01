// Price lists. A list belongs to a customer group and holds tiers: from a quantity on, one item costs `price`.
import { assertMoney } from "./money.js";

export class Pricing {
	constructor({ store, catalog }) {
		this.tiers = store.table("tier");
		this.catalog = catalog;
	}
	setTier({ group = "everyone", sku, from = 1, price }) {
		const id = `${group}/${sku}/${from}`;
		assertMoney(price);
		return this.tiers.has(id) ? this.tiers.update(id, { price }) : this.tiers.insert({ id, group, sku, from, price });
	}
	/** The price of one item when `quantity` are bought. See "Prices" in docs/RULES.md. */
	priceFor(sku, quantity = 1, group = "everyone") {
		const reached = this.tiers.find((tier) => tier.sku === sku && tier.from <= quantity);
		const best = (name) => reached.filter((tier) => tier.group === name).sort((a, b) => b.from - a.from)[0];
		return (best(group) ?? best("everyone"))?.price ?? this.catalog.get(sku).price;
	}
}
