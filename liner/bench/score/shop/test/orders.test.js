import assert from "node:assert/strict";
import { test } from "node:test";
import { createShop } from "../src/shop.js";
import { createApi } from "../src/server.js";

function open() {
	const clock = { at: Date.parse("2027-01-04T03:00:00Z") };
	const shop = createShop({ now: () => clock.at });
	shop.catalog.add({ sku: "KOPI", name: "Kopi Gayo 250 g", price: 1500, weight: 250 });
	shop.inventory.receive("KOPI", 10);
	return { shop, clock };
}

test("A cart becomes an order, is paid and is shipped", () => {
	const { shop } = open();
	const cart = shop.carts.create();
	shop.carts.add(cart.id, "KOPI", 2);
	const order = shop.orders.place(cart.id);
	assert.equal(order.total, 3000 + 330 + 900);
	assert.equal(shop.inventory.available("KOPI"), 8);
	shop.payments.pay({ orderId: order.id, amount: order.total, key: "a" });
	assert.equal(shop.orders.get(order.id).status, "paid");
	assert.equal(shop.orders.ship(order.id).status, "shipped");
});

test("Nobody can order more than there is", () => {
	const { shop } = open();
	const cart = shop.carts.create();
	shop.carts.add(cart.id, "KOPI", 11);
	assert.throws(() => shop.orders.place(cart.id), { code: "conflict" });
});

test("The API answers, and keeps strangers out", async () => {
	const { shop } = open();
	const { handle } = createApi(shop);
	assert.deepEqual((await handle({ method: "GET", url: "/health" })).body, { ok: true });
	assert.equal((await handle({ method: "GET", url: "/orders" })).status, 401);
	const token = shop.auth.issue({ user: "ayu", role: "owner" });
	assert.equal((await handle({ method: "POST", url: "/products", token, text: JSON.stringify({ sku: "TEH", name: "Teh", price: 300 }) })).status, 201);
});
