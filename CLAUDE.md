## Checks

- While working, check only what you changed: `npx eslint <changed files>`, `npx vitest run <test file>`, and for backend work `cd backend && npx jest <spec path>`.
- Run `npm run lint` for the whole repo, never `npx eslint` with no files: it runs out of memory.
- Backend jest compiles without type-checking. After changing anything in `backend/`, also run `cd backend && npm run typecheck`.
- `scripts/heavy-check.sh <command>` waits while another full check is running.
- Never commit costing reference data (rates, prices): `memory/` stays git-ignored.
- Never edit an applied migration. Add a new numbered file in `backend/migrations/`.
