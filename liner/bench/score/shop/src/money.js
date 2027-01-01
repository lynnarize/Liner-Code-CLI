// Money is always a whole number of the smallest unit (cents). Never use fractions of a cent.
import { invalid } from "./errors.js";

export function assertMoney(amount) {
	if (!Number.isSafeInteger(amount)) throw invalid(`${amount} is not a whole number of cents`);
	return amount;
}

/** Rounds half away from zero, so a refund rounds like the sale it undoes. */
export const round = (value) => Math.sign(value) * Math.round(Math.abs(value)) || 0;

/** `basisPoints` is hundredths of a percent: 1100 is 11%. */
export const percentOf = (amount, basisPoints) => round((amount * basisPoints) / 10000);

/** 1234567 becomes "12,345.67". */
export function format(amount) {
	assertMoney(amount);
	const text = String(Math.abs(amount)).padStart(3, "0");
	return `${amount < 0 ? "-" : ""}${text.slice(0, -2).replace(/\B(?=(\d{3})+$)/g, ",")}.${text.slice(-2)}`;
}

/** Splits `total` in proportion to `weights`. See "Splitting money" in docs/RULES.md. */
export function split(total, weights) {
	assertMoney(total);
	if (!weights.length) return [];
	const sum = weights.reduce((a, b) => a + b, 0);
	const shares = sum ? weights : weights.map(() => 1);
	const whole = sum || weights.length;
	const sign = total < 0 ? -1 : 1;
	const exact = shares.map((w) => (Math.abs(total) * w) / whole);
	const parts = exact.map(Math.floor);
	let left = Math.abs(total) - parts.reduce((a, b) => a + b, 0);
	const order = exact.map((value, i) => [value - parts[i], i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
	for (const [, i] of order) if (left > 0) { parts[i]++; left--; }
	return parts.map((part) => part * sign || 0);
}
