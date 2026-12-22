# Reporting a vulnerability

Report security issues privately through GitHub: **Security → Report a vulnerability** on this repository. Do not open a public issue.

# How data is protected

- Sign-in is Auth0. The backend verifies the access token and creates a short-lived database token for each request.
- Tenant isolation is enforced in Postgres with row-level security, scoped to the caller's organizations. `npm run test:isolation` (in `backend/`) runs one organization attacking another on the real schema.
- Code that uses the privileged database client is counted by `npm run check:rls`.
- Uploads are limited in size and checked by content before they are read.
- Secrets live only in `.env`, which is git-ignored.
