// Every address of the shop's API, with the role it needs. null means anyone.
// A handler gets { params, query, body } and returns what is sent back as JSON, or a text.
import { render } from "./invoices.js";

export function addRoutes(router, shop) {
	router.on("GET", "/health", null, () => ({ ok: true }));

	// Products
	router.on("POST", "/products", "manager", ({ body }) => shop.catalog.add(body));
	router.on("GET", "/products/:sku", null, ({ params }) => ({ ...shop.catalog.get(params.sku), available: shop.inventory.available(params.sku) }));
	router.on("POST", "/products/:sku/stock", "clerk", ({ params, body }) => ({ total: shop.inventory.receive(params.sku, body.count) }));
	router.on("GET", "/search", null, ({ query }) => shop.catalog.search(query.q ?? "", { page: Number(query.page ?? 1) }));

	// Carts
	router.on("POST", "/carts", null, ({ body }) => shop.carts.create(body));
	router.on("POST", "/carts/:id/lines", null, ({ params, body }) => shop.carts.add(params.id, body.sku, body.quantity));
	router.on("POST", "/carts/:id/coupon", null, ({ params, body }) => shop.carts.applyCoupon(params.id, body.code));
	router.on("GET", "/carts/:id/totals", null, ({ params }) => shop.carts.totals(params.id));

	// Orders
	router.on("POST", "/orders", null, ({ body }) => shop.orders.place(body.cartId));
	router.on("GET", "/orders", "viewer", ({ query }) => shop.orders.list({ status: query.status, page: Number(query.page ?? 1) }));
	router.on("GET", "/orders/:id", "viewer", ({ params }) => shop.orders.get(params.id));
	router.on("GET", "/orders/:id/invoice", "viewer", ({ params }) => render(shop.orders.get(params.id)));
	router.on("POST", "/orders/:id/payments", "clerk", ({ params, body }) => shop.payments.pay({ orderId: params.id, ...body }));
	router.on("POST", "/orders/:id/ship", "clerk", ({ params }) => shop.orders.ship(params.id));
	router.on("POST", "/orders/:id/cancel", "manager", ({ params, body }) => shop.orders.cancel(params.id, body.reason));
	router.on("POST", "/orders/:id/refunds", "manager", ({ params, body }) => shop.refunds.refund(params.id, body.items));

	// Reports
	router.on("GET", "/reports/sales", "manager", ({ query }) => shop.reports.salesByDay(query.from, query.to));
	router.on("GET", "/reports/top", "manager", ({ query }) => shop.reports.topProducts(Number(query.count ?? 5)));
	router.on("GET", "/reports/low-stock", "manager", ({ query }) => shop.reports.lowStock(Number(query.limit ?? 5)));
}
