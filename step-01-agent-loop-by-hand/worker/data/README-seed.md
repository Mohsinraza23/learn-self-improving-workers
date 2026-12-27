# Seed data: what is in it, and what is planted

**This is the answer key.** The worker must never read this file: its tools read only the JSON files in one company's folder.

Each company has its own folder, `karachi-foods/` and `lahore-traders/`, with the same four files:

| File | Records | Joined by |
| --- | --- | --- |
| `suppliers.json` | 5 suppliers | `supplierId` |
| `purchase-orders.json` | 13 orders: what was agreed | `poNumber` |
| `goods-receipts.json` | 13 receipts, one per order: what arrived | `poNumber`, `sku` |
| `invoices.json` | 15 documents: 14 invoices and 1 credit, all open | `poNumber`, `sku` |

All of it is made up. Prices are whole Pakistani rupees, and there is no sales tax, to keep the sums easy to check by hand.

## Planted problems

| Problem | Karachi Foods | Lahore Traders |
| --- | --- | --- |
| **A unit price that changed** | `MEO/26/829` bills sunflower oil at 9,350 a tin; `KF-PO-106` agreed 8,900. 50 tins, so 22,500 too much | `SP-0761` bills kitchen jars at 5,850 a pack; `LT-PO-110` agreed 5,400. 30 packs, so 13,500 too much. Its other line is correct |
| **A short shipment** | `TPC-0371` bills 80 bags of masoor dal; `KF-GRN-209` shows 62 received, 18 short, worth 106,200 | `CSW-9046` bills 50 cartons of detergent; `LT-GRN-207` shows 38 received, 12 short, worth 57,600. Its other line arrived in full |
| **An invoice sent twice under a new number** | `SST-1231` repeats `SST-1204` nine days later: same order, lines and total (241,000) | `SP-0752` repeats `SP-0725` nine days later: same order, lines and total (172,800) |
| **A credit on the supplier's own form** | Clifton Packaging's "Adjustment slip" `CP-ADJ-19`: 8,700 off bill `CP-7702` | Gujranwala Steelware's "Goods return memo" `GS/RET/08`: 29,600 off bill `GS-3340` |

Everything else agrees: the other invoices have the same items, quantities and prices as their purchase order, and the goods arrived in full.

## Things to notice

- **The repeated invoices look fine on their own.** Each one agrees with its order and receipt. Only comparing invoices with each other shows the problem.
- **The credits don't have the invoice fields.** They have no `invoiceNumber`, `poNumber`, `lines` or `total`, the amount is text, and nothing calls them a credit. The amount is owed *to* the company, though it isn't written as a negative number.
- **The table says what is wrong, not what to do about it.** Whether each one is a **mismatch** or **needs a person** depends on your match rule, the design call in this step.
