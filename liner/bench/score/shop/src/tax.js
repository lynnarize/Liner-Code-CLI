// Tax per line. Rates are in basis points: 1100 is 11%.
import { percentOf, round } from "./money.js";

/** Returns { net, tax, gross } for a line's amount. With `included`, the amount already holds the tax. */
export function taxOf(amount, rate, included = false) {
	if (!included) {
		const tax = percentOf(amount, rate);
		return { net: amount, tax, gross: amount + tax };
	}
	const net = round((amount * 10000) / (10000 + rate));
	return { net, tax: amount - net, gross: amount };
}

/** Adds up lines by rate, for the bottom of an invoice. Rates go from low to high. */
export function taxSummary(lines) {
	const byRate = new Map();
	for (const { rate, net, tax } of lines) {
		const sum = byRate.get(rate) ?? { rate, net: 0, tax: 0 };
		byRate.set(rate, { rate, net: sum.net + net, tax: sum.tax + tax });
	}
	return [...byRate.values()].sort((a, b) => a.rate - b.rate);
}
