import assert from "node:assert/strict";
import { test } from "node:test";
import { format, percentOf } from "../src/money.js";
import { parse, stringify } from "../src/csv.js";
import { createShop } from "../src/shop.js";
import { quote } from "../src/shipping.js";
import { taxOf } from "../src/tax.js";

test("Money is written with two decimals", () => {
	assert.equal(format(5), "0.05");
	assert.equal(format(1234567), "12,345.67");
	assert.equal(percentOf(1000, 1100), 110);
});

test("Simple CSV is read and written", () => {
	assert.deepEqual(parse("a,b\n1,2\n"), [["a", "b"], ["1", "2"]]);
	assert.equal(stringify([["a", "b"], [1, 2]]), "a,b\n1,2\n");
});

test("Tax is added to a line", () => assert.deepEqual(taxOf(1000, 1100), { net: 1000, tax: 110, gross: 1110 }));

test("A light parcel in the city costs 9.00", () => assert.equal(quote("city", [{ weight: 500, quantity: 1 }], 1000), 900));

test("A product can be added and read", () => {
	const shop = createShop();
	shop.catalog.add({ sku: "TEA", name: "Teh Melati", price: 450 });
	assert.equal(shop.catalog.get("TEA").price, 450);
	assert.throws(() => shop.catalog.get("NO"), { status: 404 });
});
