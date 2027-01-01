# The shop's rules

## Splitting money
A total is split in proportion to weights. Every part is a whole number of cents and the parts add up to exactly the total. Round every part down first, then give the cents left over, one each, to the parts that lost the largest fraction; with equal fractions, the earlier part goes first. If all weights are zero, split evenly. A negative total splits like the positive one, with the sign turned. No weights give an empty list. No part is ever `-0`.

## Search
A product is found when every word of the query is somewhere in its name, its sku or one of its tags. Upper case and accents don't matter: `kopi` finds `Kopí`. Order: first the products whose name starts with the first word, then those with all words in the name, then the rest. Inside each of the three, by name, then by sku. An empty query finds everything. The answer is `{ items, total, pages }`, where `items` is the page asked for (the first is 1), `total` counts all that were found and `pages` is how many pages there are.

## Prices
The price of one item is the one of the highest tier whose `from` is reached. A customer's own group goes first. If that group has no tier that is reached, the tiers of `everyone` count, and after those the product's own price.

## Offers
"Buy 2, get 1 free" has `buy: 2, free: 1`. Put all units of the offer's products together, also from different lines. Every full set of `buy + free` units makes `free` of them free, and it is always the cheapest units of all that are free. The answer is one discount per line, in cents. A line takes part in one offer at most: the first one, in the order they were added, that makes something free.

## Totals
For each line: quantity times price, less the offers, less the coupon's part. Tax is added on what is left. Shipping is looked up with the sum of the lines after discounts and before tax, and has no tax.

## Shipping
Each zone has price steps by weight, and a parcel of exactly a step's weight is still in it. Above the last step, every started kilogram costs `perKg` on top of the last step's price. An item counts with its weight or with its weight by size, whichever is more. Weight by size is length x width x height in cm, divided by 5, in grams, rounded up. From `freeFrom` cents of goods on, shipping is free; `null` means never.

## Payments
An order can be paid in parts. It becomes `paid` when the whole total is in, and its stock is then held until it is shipped. Nobody can pay more than what is left. Sending the same key again returns the first payment and charges nothing, also when the order is paid by then. The same key with another order or amount is a conflict.

## Refunds
Only shipped or delivered orders. The customer gets back what they paid for the items, with tax and after discounts: of a line with 3 items, one item is worth a third of the line's `gross`. Round the worth of all items of that line that came back so far, and pay the difference to what was paid back before, so that returning the items one by one gives exactly the line's `gross`. Nobody can return more than they bought, counting earlier refunds. Items that come back go on the shelf again. Shipping is not refunded.

## Points
A paid order gives one point for every full 100 cents of goods, after discounts, before tax and without shipping. Points end 365 days after they were earned. Spending takes the oldest valid points first.

## Reports
Only orders that are `paid`, `shipped` or `delivered` count. Days are days in the shop's time zone (`offsetMinutes` ahead of UTC). A sales report has a row for each day, also for days with nothing sold, and refunds are taken off the day of the sale.

## Invoices
Plain text, 48 characters wide. Names stand on the left and amounts end at the right edge. A name that is too long is cut so that one space stays before the amount, and ends with `…`. An example with every kind of line:

```
INVOICE                                  order_7
Date                                  2027-01-04
------------------------------------------------
Kopi Gayo 250 g                            30.00
  2 x 15.00
  Discount                                 -3.00
Teh Melati                                  4.50
  1 x 4.50
------------------------------------------------
Goods                                      31.50
Tax 0%                                      0.00
Tax 11%                                     2.97
Shipping                                    9.00
------------------------------------------------
TOTAL                                      43.47
```

Free shipping shows `FREE` in place of the amount. The date is the UTC day. There is a line of tax for each rate in `order.taxes`, and a `Discount` line only when there is one. The text ends with a line break.

## Webhooks
A delivery is tried at once when `run` is called, and again 1, 2, 4 and 8 minutes after the failed tries. Any status from 200 to 299 is a success. After the fifth failed try its status is `failed`, after a success `sent`, and until then `waiting`. `tries` counts them. The body is the event as JSON, and the signature is `sha256=` and the HMAC-SHA256 of the body with the hook's secret, in hex.
