// The invoice as plain text, 48 characters wide. See "Invoices" in docs/RULES.md.
import { format } from "./money.js";

const WIDTH = 48;
const pair = (left, right) => {
	const room = WIDTH - right.length - 1;
	const text = left.length > room ? `${left.slice(0, room - 1)}…` : left;
	return text + " ".repeat(WIDTH - text.length - right.length) + right;
};

export function render(order) {
	const rule = "-".repeat(WIDTH);
	const out = [pair("INVOICE", order.id), pair("Date", new Date(order.placedAt).toISOString().slice(0, 10)), rule];
	for (const line of order.lines) {
		out.push(pair(line.name, format(line.quantity * line.unitPrice)), `  ${line.quantity} x ${format(line.unitPrice)}`);
		if (line.discount) out.push(pair("  Discount", format(-line.discount)));
	}
	out.push(rule, pair("Goods", format(order.goods)));
	for (const { rate, tax } of order.taxes) out.push(pair(`Tax ${rate / 100}%`, format(tax)));
	out.push(pair("Shipping", order.shipping ? format(order.shipping) : "FREE"), rule, pair("TOTAL", format(order.total)));
	return out.join("\n") + "\n";
}
