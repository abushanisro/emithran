# Emithran

Manufacturing cost and sourcing platform: bills of materials, raw materials, machine and labour rates, process planning, calculators, supplier evaluation, RFQs, production planning, quality control, VAVE and benchmarking.

## Parts

| Folder | What it is |
| --- | --- |
| `app/`, `components/`, `lib/`, `hooks/` | Next.js web app |
| `backend/` | NestJS API |
| `backend/migrations/` | Database schema (`001_baseline.sql`) |
| `cad-engine/` | Python FastAPI service: STEP, Parasolid and mesh conversion, assembly reading |

Data is in Postgres behind PostgREST with row-level security. Sign-in is Auth0. Files are in any S3-compatible bucket.

## Not in this repository

- **Reference data.** Rates, material prices and lookup tables are not included. The tables are created empty; add your own in the app.
- **The New (AI intake) page, the Manufacturing Intelligence page and their costing and CAM engines.** Costs are entered by hand or worked out by the calculators; nothing is filled in from the CAD model.

## Run it locally

Needs Node.js 24, Docker, and an Auth0 tenant.

```bash
npm ci
npm --prefix backend ci
cp .env.example .env
```

Fill in the `REPLACE_ME` values in `.env`, then start the database, data API and file store:

```bash
npm --prefix backend run local:up
npm --prefix backend run local:invite -- you@company.com
```

`local:up` applies the migrations. `local:invite` lets that email sign in.

Start the three services, each in its own terminal:

```bash
npm --prefix backend run start:dev
```

```bash
docker compose -f cad-engine/docker-compose.dev.yml up --build
```

```bash
npm run dev
```

The web app is on http://localhost:3000, the API on http://localhost:4000.

## Checks

```bash
npm run type-check && npm test && npm run lint && npm run build
```

```bash
cd backend && npm run typecheck && npm test && npm run build
```

In `backend/`, `npm run test:isolation`, `test:postgrest` and `test:s3` need Docker.
