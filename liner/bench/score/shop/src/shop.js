// Puts the parts together. Each part gets the others that it needs, and the clock, by name.
import { Auth } from "./auth.js";
import { Carts } from "./cart.js";
import { Catalog } from "./catalog.js";
import { Customers } from "./customers.js";
import { Events } from "./events.js";
import { Inventory } from "./inventory.js";
import { Loyalty } from "./loyalty.js";
import { Orders } from "./orders.js";
import { Payments } from "./payments.js";
import { Pricing } from "./pricing.js";
import { Promotions } from "./promotions.js";
import { Refunds } from "./refunds.js";
import { Reports } from "./reports.js";
import { Store } from "./store.js";
import { Webhooks } from "./webhooks.js";

export function createShop({ now = Date.now, secret = "change-me", offsetMinutes = 420, send = async () => 200 } = {}) {
	const shop = { now, secret, offsetMinutes, send, store: new Store(), events: new Events() };
	shop.auth = new Auth(shop);
	shop.catalog = new Catalog(shop);
	shop.customers = new Customers(shop);
	shop.inventory = new Inventory(shop);
	shop.pricing = new Pricing(shop);
	shop.promotions = new Promotions(shop);
	shop.carts = new Carts(shop);
	shop.orders = new Orders(shop);
	shop.payments = new Payments(shop);
	shop.refunds = new Refunds(shop);
	shop.loyalty = new Loyalty(shop);
	shop.reports = new Reports(shop);
	shop.webhooks = new Webhooks(shop);
	return shop;
}
