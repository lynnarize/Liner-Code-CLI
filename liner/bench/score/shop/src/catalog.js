// Products. A product has a sku, a name, a price in cents, a weight in grams, a size in centimetres, tags and a tax rate.
import { parseObjects } from "./csv.js";
import { conflict, invalid, notFound } from "./errors.js";
import { assertMoney } from "./money.js";

const plain = (text) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

export class Catalog {
	constructor({ store }) {
		this.products = store.table("product");
	}
	add({ sku, name, price, weight = 0, size = [0, 0, 0], tags = [], taxRate = 1100 }) {
		if (!/^[A-Z0-9-]{2,20}$/.test(sku ?? "")) throw invalid("A sku has 2 to 20 capital letters, digits or dashes");
		if (!name?.trim()) throw invalid("A product needs a name");
		if (assertMoney(price) < 0) throw invalid("A price can't be negative");
		if (this.products.has(sku)) throw conflict(`There is already a product ${sku}`);
		return this.products.insert({ id: sku, sku, name: name.trim(), price, weight, size, tags, taxRate });
	}
	get(sku) {
		if (!this.products.has(sku)) throw notFound("product", sku);
		return this.products.get(sku);
	}
	importCsv(text) {
		return parseObjects(text).map((row) => this.add({ sku: row.sku, name: row.name, price: Number(row.price), weight: Number(row.weight || 0), tags: row.tags ? row.tags.split("|") : [] }));
	}
	/** Finds products by words. See "Search" in docs/RULES.md. */
	search(query, { page = 1, size = 10 } = {}) {
		const words = plain(query).split(/\s+/).filter(Boolean);
		const ranked = [];
		for (const product of this.products.find(() => true)) {
			const name = plain(product.name), rest = [product.sku, ...product.tags].map(plain);
			if (!words.every((w) => name.includes(w) || rest.some((text) => text.includes(w)))) continue;
			const rank = words.length && name.startsWith(words[0]) ? 0 : words.every((w) => name.includes(w)) ? 1 : 2;
			ranked.push({ rank, product });
		}
		ranked.sort((a, b) => a.rank - b.rank || a.product.name.localeCompare(b.product.name) || (a.product.sku < b.product.sku ? -1 : 1));
		return { items: ranked.slice((page - 1) * size, page * size).map((r) => r.product), total: ranked.length, pages: Math.ceil(ranked.length / size) };
	}
}
