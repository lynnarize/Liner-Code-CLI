// What sending a parcel costs.
import { invalid } from "./errors.js";

// The price of a parcel up to `upTo` grams, per zone. Each started kilogram above the last step costs `perKg`.
export const ZONES = {
	city: { steps: [[1000, 900], [5000, 1500]], perKg: 200, freeFrom: 30000 },
	island: { steps: [[1000, 1400], [5000, 2600]], perKg: 450, freeFrom: 60000 },
	abroad: { steps: [[1000, 4500], [5000, 11000]], perKg: 1900, freeFrom: null },
};

/** Grams that count for the price: the real weight, or the weight by size (cm³ / 5 in grams) when that is more. */
export function billableWeight(items) {
	return items.reduce((sum, { weight, size = [0, 0, 0], quantity }) => sum + Math.max(weight, Math.ceil((size[0] * size[1] * size[2]) / 5)) * quantity, 0);
}

/** See "Shipping" in docs/RULES.md. `goods` is what the goods cost after discounts. */
export function quote(zone, items, goods) {
	const rules = ZONES[zone];
	if (!rules) throw invalid(`There is no zone ${zone}`);
	if (!items.length) return 0;
	if (rules.freeFrom !== null && goods >= rules.freeFrom) return 0;
	const grams = billableWeight(items);
	for (const [upTo, price] of rules.steps) if (grams <= upTo) return price;
	const [last, price] = rules.steps.at(-1);
	return price + Math.ceil((grams - last) / 1000) * rules.perKg;
}
