# easyERP — frontend

A working web app for [easyERP-backend](https://github.com/vaibhavS2889/easyERP-backend), the REST API (Express, Prisma, PostgreSQL). It covers everything the API serves today:

| Area | What you can do | API |
| --- | --- | --- |
| Sign in | Email and password, refresh-token rotation, automatic sign-out when a session is revoked | `/auth/*` |
| Companies | Platform owner only: create client companies with their first admin, switch modules on or off, set currency, timezone and date format, deactivate | `/companies` |
| Company settings | A company admin changes the company name, currency, timezone and date format | `/company` |
| Dashboard | Stock value at cost, active products, low stock, movements in the last 7 days; stock in vs out per day; value by warehouse and category; recent movements | products, stock, low stock, movements |
| Stock | On hand per product and warehouse, filters, low-stock list with a one-click **Receive** | `/inventory/stock`, `/inventory/stock/low` |
| Movements | The append-only ledger with filters by type, product, warehouse and date; record receipts, issues, transfers and stock counts. Shows on-hand before you post, and the API's insufficient-stock answer | `/inventory/movements` |
| Products | Search, category and status filters; create, edit, deactivate and reactivate; product page with stock by warehouse and history | `/inventory/products` |
| Warehouses | Create, edit, deactivate (refused while it holds stock) | `/inventory/warehouses` |
| Users | Admins create users, change role, reset passwords, deactivate; managers can view. The platform owner sees every company's users and can filter by company | `/users` |
| My profile | Change name and password (signs out everywhere) | `/users/me`, `/auth/change-password` |

**Multi-company.** Every company sees only its own data. After sign-in the app shows the company's name, only the modules it has switched on (today: Inventory), and formats money and dates with the company's currency, timezone and date format. The **platform owner** (`SUPER_ADMIN`) belongs to no company: they get the Companies and Users screens instead of inventory.

What each role sees follows the backend's rules: **Platform owner** companies and all users; **Admin** everything in their company, including users and company settings; **Manager** inventory management, stock counts and the user list; **Employee** inventory, receipts, issues and transfers. Buttons a role can't use are locked, and the API enforces the same rules.

Release 1 modules the backend doesn't serve yet (sales, purchase, accounts and GST, approvals, customisation, import, audit trail) are listed in the sidebar under **Planned**.

## Run it

```bash
npm install
npm run dev     # http://localhost:5173
npm test        # API contract tests against the built-in demo server
npm run build   # production build in dist/
```

### Choosing the server

- **Demo data (default).** With no API configured, the app uses a built-in demo server that implements the same routes, validation, roles, error codes and seed data as easyERP-backend, and keeps its data in the browser. Use it to click through without running anything.
- **Live API.** Set `VITE_API_URL` at build time (see `.env.example`), or on the sign-in screen choose **Server → Change**, enter the backend's base URL, and **Test connection**. The backend's `CORS_ORIGIN` must allow the frontend's origin. The hosted site uses the backend on Railway, `https://easyerp-backend-production.up.railway.app`; **Server → Use demo data** switches a browser back to the demo.

To run against a local backend: in easyERP-backend run `docker compose up -d db`, `npm run db:migrate`, `npm run db:seed` and `npm run dev`, then point the frontend at `http://localhost:4000`. The seed's test accounts are listed on the sign-in screen. The demo also offers the platform owner (`owner@easyerp.local` / `Owner1234!`); a real backend's owner password comes from its `SEED_OWNER_PASSWORD`, so it isn't shown for live servers.

### Contract tests

`src/api/__tests__/contract.test.ts` checks sign-in, permissions, validation messages, decimal handling, every movement type, insufficient stock, warehouse closing, admin self-protection, refresh-token reuse, and the company rules: the platform owner's limits, separate data per company, module and company switches, and settings validation and merging. They always run against the demo server; with `API_URL` set they also run against a real backend (seeded with `SEED_DEMO=true`; they add test products, warehouses and companies, and sign in as the platform owner with `OWNER_PASSWORD`, default `Owner1234!`). Run them against a local or test backend, not production:

```bash
API_URL=http://localhost:4000 npm test
```

## Structure

```
src/api/types.ts       Shapes the API returns (decimals arrive as strings)
src/api/client.ts      HTTP client: bearer token, one-at-a-time refresh, errors with field messages
src/api/endpoints.ts   Typed call for every route
src/api/mock.ts        The built-in demo server
src/session.tsx        Server choice, signed-in user and company, role and module capabilities, data-loading hook
src/lib/format.ts      Money and dates in the company's currency, timezone and date format
src/pages/*            One file per screen
src/components/*       Tables, forms, modal, charts
```

## Branches and environments

One online environment for now, the same as easyERP-backend:

| Branch | What it is | Site (Vercel) | Backend (Railway) |
| --- | --- | --- | --- |
| `staging` | The live site we use and show people | https://easyerp-kappa.vercel.app | `https://easyerp-backend-production.up.railway.app` |
| `main` | Reserved for production, once there are production users | none yet | none yet |

Changes go: feature branch → its Vercel preview (runs on the built-in demo data) for review → pull request into `staging`. A development environment and production get added when they're needed. The API address comes from `VITE_API_URL` in the Vercel project (production target = staging's backend); previews have none, so they use demo data.

## Deploying

Vercel builds this repository with `npm run build` and serves `dist/` (see `vercel.json`). `VITE_API_URL` in the Vercel project's environment variables connects the deployed site to the backend on Railway; the site's URL must be in the backend's `CORS_ORIGIN` (preview deployments' URLs are not, so previews can't sign in to the live API; use demo data there).

## Purchase and sales

Purchase and Sales are company modules (`purchase`, `sales`, each needing `inventory`) that the platform owner switches on per company. easyERP-backend serves them, and the in-browser demo serves the same routes (`src/api/mockTrade.ts`), in the same style as the inventory API:

- `GET/POST /purchase/vendors`, `PATCH /purchase/vendors/:id`, and the same under `/sales/customers`
- `GET/POST /purchase/orders`, `GET/PATCH /purchase/orders/:id`, then `POST /purchase/orders/:id/` + `submit`, `approve`, `reject`, `receive`, `bill`, `payments`, `cancel`
- `GET/POST /sales/orders`, `GET/PATCH /sales/orders/:id`, then `POST /sales/orders/:id/` + `confirm`, `deliver`, `invoice`, `payments`, `cancel`
- `GET/PATCH /trade/settings`: the purchase approval limit and the company's GST state

Receiving and delivering post ordinary stock movements (Receipt / Issue) with the order number as the reference. Tests: `src/api/__tests__/trade.test.ts`.

## Production

Production is a company module (`production`, needing `inventory`), served by easyERP-backend and by the in-browser demo. On the demo the Demo Company has it, with sample data for an auto-parts maker that presses steel (kg) into parts (pcs). The flow:

1. **Bill of materials** per part: raw material per piece, expected scrap, the steps (OP10, OP20, …; a step can be outside job work, e.g. plating) and the stores (raw material, finished goods, rejects). One active BOM per part.
2. **Work order**: make N pieces, by hand or with "Make with work orders" on a confirmed sales order (it covers what the order still needs, after stock and earlier work orders). Draft → released.
3. **Issue material** out of the raw-material store (Goods out, reference WO-…). Unused material can be returned.
4. **Steps**: each step logs good and rejected pieces and can only work on what the step before passed on. Outside steps are sent to the job worker with a challan and logged when they come back.
5. **Production entry**: good parts into the finished-goods store; rejects and scrap into the reject store (Goods in). If the company switches approval on (Production → Settings), an employee's entry waits for a manager or admin.
6. **Completed** when every piece is good or rejected, then closed.

Routes (the demo's copy is `src/api/mockProduction.ts`):

- `GET/PATCH /production/settings`
- `GET/POST /production/boms`, `GET/PATCH /production/boms/:id`
- `GET/POST /production/work-orders`, `GET /production/work-orders/:id`, `POST /production/work-orders/from-sales`
- `POST /production/work-orders/:id/` + `release`, `issue`, `send`, `log`, `output`, `return`, `close`, `cancel`
- `POST /production/work-orders/:id/outputs/:entryId/` + `approve`, `reject`

### Scrap and the material balance (demo only so far)

A BOM can carry the **finished weight per piece** (in the scrap item's unit, e.g. kg) and an **allowed gap** in % (empty: the company's, 5% by default, in Production → Settings). Each work order then checks, for the pieces in its production entries:

`material used − (good + rejected) × finished weight − scrap = not accounted for`

- An entry whose parts and scrap weigh more than all the material issued is refused.
- A gap above the allowed % needs a reason to close the work order; the reason goes into its history.
- It isn't checked when the material is in another unit than the scrap (e.g. pipe in metres).

**Production → Scrap report** shows, for a month, expected scrap (BOM scrap × pieces) against actual, and each work order's balance.

New on the API for this: `netWeight` and `tolerance` on BOMs, `scrapTolerance` in settings, `netWeight` and `balance` on work orders, and `GET /production/scrap-report?month=YYYY-MM`. The screens show these only when the server's settings include `scrapTolerance`, so the live site is unchanged until easyERP-backend adds them.

Tests: `src/api/__tests__/production.test.ts`.

## Multi-level bills of materials (works on the live API too)

A material that has an active bill of materials of its own is a part made in-house, so it is one level down. The frontend works all of this out from the BOMs, stock and work orders the API already serves (`src/lib/bom.ts`):

- **Tree:** clicking a BOM in Production → Bills of materials shows every level, quantities for N pieces, and the total raw material to buy over all levels against the stock on hand. Assemblies show "2 levels" (or more) in the list.
- **No loops:** the BOM form and the BOM import refuse a part that would contain itself (A → B → A). The server checks it too (demo now, easyERP-backend on the way), whenever a BOM is or becomes active.
- **Work orders for in-house parts:** a work order for an assembly shows the parts made in-house it needs, net of the stock in its raw-material store and of work orders already made for it. One button makes work orders for the rest; they are linked by `parentWorkOrderId` (the work order shows "Makes parts for WO-0007" and lists its `children`). On a server without that field, the link is read from the note "For WO-0007 (BRKT-ASSY)", which is written either way.
- **Revisions:** Revise copies a BOM into a new one with what changed. The new one becomes active, and the old one stays inactive for the work orders made with it, which keep their own copy of the materials. Revisions read as Rev A, B, C… by date; "Show old revisions" lists them.
- **BOM import:** Admin → Import data → Bills of materials takes rows of (part, material, quantity per piece) from the client's sheet. A part whose BOM changed gets a new revision, keeping its steps and stores.
- The in-browser demo has a two-level sample: BRKT-ASSY = 2 × GUSSET-IN-R + 1 × STAY-MTG (both pressed in-house) + 4 × BOLT-M8.

## Import data (works on the live API too)

Admins and managers open **Admin → Import data** and upload the client's own Excel (.xlsx) or CSV as it is, with no template to copy into. It handles items, customers, vendors and opening stock.

- It finds the right sheet and the header row, even with title rows above it, and matches columns by their usual names ("Part No", "UOM", "GSTIN/UIN", "Particulars", "Closing Stock" and so on). Any column it gets wrong is picked once from a dropdown, and that choice is remembered for the company in this browser.
- It cleans what people type: Nos and Pcs become pcs, Kgs kg, Mtr m. "₹ 1,23,456.50" becomes a number, MH becomes Maharashtra, and the state is taken from the GSTIN when there is no state column.
- Every row is compared with what is already in easyERP before anything is saved, and shown as new, changes (old → new), no change, or a problem with the reason. Items are matched by SKU, and parties by GSTIN, else by name. Uploading the same file again later updates only what changed.
- Opening stock sets the quantity on hand by a stock count (an adjustment), so importing the same file twice changes nothing.
- Rows that couldn't go in download as a CSV with the reason, to fix and upload again.
- It uses the existing product, party, warehouse, stock and movement routes, so it needs nothing new from easyERP-backend. Excel files are read in the browser (read-excel-file, loaded only on this page).

## Tally export (works on the live API too)

**Accounts → Tally export** (admins and managers) turns sales invoices, vendor bills and the money received and paid into vouchers that TallyPrime or Tally.ERP 9 imports (Gateway of Tally → Import → Vouchers). Pick the dates and the voucher types; the page shows every voucher with its Tally entries before you download. **Day book (Excel)** gives the same vouchers as a CSV for the CA.

- Sales: customer Dr, Sales Cr, Output CGST + SGST (same state) or Output IGST Cr. Purchase: Purchase and Input GST Dr, vendor Cr, with the vendor's bill number as reference.
- Receipts and payments go through the Bank ledger and are adjusted against their invoice or bill (Agst Ref).
- It can also create the customer and vendor ledgers (with GSTIN and state), and, for a new Tally company, the sales, purchase, GST and bank ledgers.
- Ledger names are set on the page to match the company's Tally. With `GET/PATCH /trade/tally-ledgers` on the server (the demo has it) they are saved for the whole company; on a server without it (404) they stay in the browser, and are carried over on the first save once the server has it.

The export itself reads only what the API already serves (orders with their invoice or bill and payments); only saving ledger names for the company needs `/trade/tally-ledgers` from easyERP-backend. Code: `src/lib/tally.ts`, `src/pages/Accounts.tsx`; tests: `src/api/__tests__/tally.test.ts`. Not yet tried against a real Tally install: test the first import on a copy of the Tally company.

## Plants and units (core inventory, demo only so far)

Units are part of Inventory, not a separate module. Every company has a default unit and every warehouse belongs to one. An admin switches **Company settings → Plants and units → "We work from more than one plant or unit"**; while it's off, nothing changes on screen. When it's on:

- Warehouses get a Unit, and every warehouse picker shows it ("U1 · MAIN Main Warehouse").
- **Stock → By unit**: total per item, each unit's share, and what's in transit; click a row for the warehouses inside each unit.
- **Unit transfers** (new menu item): a challan from a warehouse in one unit to another unit. Stock leaves at once and is in transit until the receiving unit confirms what arrived; a shortfall needs a note. Managers and admins can cancel a challan in transit, which puts the stock back.
- A plain transfer movement between two units is refused, so stock can't skip the challan.
- Each unit can carry its own address and GSTIN, for billing later.

The demo company has three units, like the steel client: U1 Billing (MAIN, EAST, REJ), U2 Production (U2-STORE) and U3 New plant, plus two sample challans.

Routes (the demo's copy is `src/api/mockUnits.ts`): `GET /inventory/units`, `PATCH /inventory/units/settings`, `POST /inventory/units`, `PATCH /inventory/units/:id`, `unitId` on warehouses, `GET /inventory/stock/by-unit`, `GET/POST /inventory/unit-transfers`, `GET /inventory/unit-transfers/:id`, `POST /inventory/unit-transfers/:id/receive|cancel`. The screens show units only when `GET /inventory/units` answers, so the live site is unchanged until easyERP-backend adds them. Tests: `src/api/__tests__/units.test.ts`.

## Safety checks (keep old features working)

Every change must pass these before it is merged into `staging` (which is live):

| Check | Command | What it covers |
| --- | --- | --- |
| Type check | `npx tsc -b` | Code compiles |
| Unit tests | `npx vitest run` | API contract, stock maths, purchase/sales, production |
| Browser tests | `npm run e2e` | Builds the app, then signs in on demo data as each role and opens every menu page and detail page; creates a product, goods in/out, a sales quote and a purchase order |
| All of it | `npm run check` | The three above |

GitHub runs the same checks on every push and pull request (`.github/workflows/ci.yml`). The browser tests only use the in-browser demo data, never the live API. Add a test in `e2e/` whenever a flow is added, so the next change cannot break it silently.
