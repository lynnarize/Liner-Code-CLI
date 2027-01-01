# How the shop is put together

Warung is the back end of a small web shop. Plain JavaScript on Node 22, no packages.

- `src/shop.js` makes one shop and gives each part the others that it needs. Tests call `createShop({ now })` with their own clock.
- `src/store.js` holds all data in memory. Parts only reach it through tables, and get copies of the rows.
- Every part is one file in `src`: products, stock, prices, offers, carts, orders, payments, refunds, points, reports, webhooks.
- `src/routes.js` lists every address of the API. `src/server.js` answers requests through `handle`, without needing a network in tests.
- Errors on purpose are `ShopError` from `src/errors.js`, with a `code` and an HTTP `status`. Use its helpers `invalid`, `notFound` and `conflict`.

## How to work here

- Tabs, double quotes, no new packages, no new files unless a task asks for one.
- Keep a change small. Others work in this project at the same time, often in the same file: change only the lines your task needs, and never undo what somebody else did.
- Never use `Date.now()` inside a part. Use the clock it was given.
- `npm test` runs all tests in a second or two.
