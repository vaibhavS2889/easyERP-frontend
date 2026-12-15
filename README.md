# easyERP — frontend

A working web app for [easyERP-backend](https://github.com/vaibhavS2889/easyERP-backend), the REST API (Express, Prisma, PostgreSQL). It covers everything the API serves today:

| Area | What you can do | API |
| --- | --- | --- |
| Sign in | Email and password, refresh-token rotation, automatic sign-out when a session is revoked | `/auth/*` |
| Dashboard | Stock value at cost, active products, low stock, movements in the last 7 days; stock in vs out per day; value by warehouse and category; recent movements | products, stock, low stock, movements |
| Stock | On hand per product and warehouse, filters, low-stock list with a one-click **Receive** | `/inventory/stock`, `/inventory/stock/low` |
| Movements | The append-only ledger with filters by type, product, warehouse and date; record receipts, issues, transfers and stock counts. Shows on-hand before you post, and the API's insufficient-stock answer | `/inventory/movements` |
| Products | Search, category and status filters; create, edit, deactivate and reactivate; product page with stock by warehouse and history | `/inventory/products` |
| Warehouses | Create, edit, deactivate (refused while it holds stock) | `/inventory/warehouses` |
| Users | Admins create users, change role, reset passwords, deactivate; managers can view | `/users` |
| My profile | Change name and password (signs out everywhere) | `/users/me`, `/auth/change-password` |

What each role sees follows the backend's rules: **Admin** everything; **Manager** inventory management, stock counts and the user list; **Employee** inventory, receipts, issues and transfers. Buttons a role cannot use are locked, and the API enforces the same rules.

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
- **Live API.** Set `VITE_API_URL` at build time (see `.env.example`), or on the sign-in screen choose **Server → Change**, enter the backend's base URL, and **Test connection**. The backend's `CORS_ORIGIN` must allow the frontend's origin.

To run against a local backend: in easyERP-backend run `docker compose up -d db`, `npm run db:migrate`, `npm run db:seed` and `npm run dev`, then point the frontend at `http://localhost:4000`. The seed's test accounts are listed on the sign-in screen.

### Contract tests

`src/api/__tests__/contract.test.ts` checks sign-in, permissions, validation messages, decimal handling, every movement type, insufficient stock, warehouse closing, admin self-protection and refresh-token reuse. They always run against the demo server; with `API_URL` set they also run against a real backend (seeded with `SEED_DEMO=true`; they add test products and warehouses):

```bash
API_URL=http://localhost:4000 npm test
```

## Structure

```
src/api/types.ts       Shapes the API returns (decimals arrive as strings)
src/api/client.ts      HTTP client: bearer token, one-at-a-time refresh, errors with field messages
src/api/endpoints.ts   Typed call for every route
src/api/mock.ts        The built-in demo server
src/session.tsx        Server choice, signed-in user, role capabilities, data-loading hook
src/pages/*            One file per screen
src/components/*       Tables, forms, modal, charts
```

## Deploying

Vercel builds this repository with `npm run build` and serves `dist/` (see `vercel.json`). Set `VITE_API_URL` in the Vercel project's environment variables to connect the deployed site to a hosted backend, and add the site's URL to the backend's `CORS_ORIGIN`.
