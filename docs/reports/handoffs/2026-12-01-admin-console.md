Status: draft
Owner: soo
Last-Validated: 2026-12-04

# Separate Iterglow operations from the member workspace

## Current monitoring dashboard

The service operator opens `/admin` to monitor registered users, projects, experiments and currently running experiments. Each card opens its read-only list. The default line shows how many currently registered accounts had signed up by each date, including those created before the displayed period. The other two lines show projects and experiments created per day. The 30-day range starts at midnight in Korea Standard Time (UTC+09:00) 29 days before today. The cards still show new records during that period. With no new registrations, the account line stays flat. The numbers use existing creation timestamps, so deleting a record removes it from these figures.

The operator-only `GET /api/v1/admin/overview` returns aggregate counts and daily buckets. The protected accounts and feedback routes still provide account membership lookup and issue handling. A Google operator opens their own projects through the ordinary membership-scoped platform.

## Retired operations workspace

Old `/admin/workspace/*` browser bookmarks take operators to the dashboard. Project and experiment names in global directories are read-only. The former management API aliases under `/api/v1/admin/workspace/*` are retired. Community analytics, placements and the demo previously available only through that interface have no entry in the new console. The ordinary project, SDK and feedback APIs retain their own access rules.

## Validation of the previous workspace candidate

Backend: 786 tests passed, including real middleware/SQLite regressions for operator/member/anonymous boundaries, SDK keys and cross-project writes, owned event storage, and preservation of ordinary account scope. Six existing deprecation warnings remain.

Frontend: 411 tests passed. Subsequent small sidebar/example guard and access-label refinements passed their related tests (67 and 17); the final TypeScript/Vite build passed. Existing Browserslist data notice remains; the final build has no oversized-chunk warning.

Browser: the operations compatibility flow covers KO/EN at desktop/mobile sizes plus member/anonymous direct-route guards. Evidence uses only synthetic local API fixtures and simulated authentication results, not real Google OAuth or production data. Chrome 159 runs with its sandbox enabled. The full evidence and exact case outcomes are in `/home/ubuntu/.codex/reviews/iterglow-admin-console-20261201/compat-browser-results.json`.

Gemini Carbon High independently reviewed the compatibility design and bounded diff. Adopted its SDK tenant-guard finding, validated selection persistence, report-ID redirect, member login-return restriction, hidden operations invitation inbox, and collapsed-sidebar feedback. Its final bounded verdict has no P0/P1 blockers. Earlier ownership/security/design reports remain in the same evidence directory.

## Additional administrator review — 2026-12-02

The user requested a detailed administrator security review before release. Gemini Neon High independently inspected the bounded candidate and reviewed the resulting corrections; its final report identifies no remaining P0/P1/Medium release blocker within that scope. Codex checked the current diff against the report and regression evidence.

The corrections encode resource IDs as single API path segments, require same-origin browser context for cookie-only SDK GET aliases that can write, and clear cached private identity before session revalidation on BFCache restoration. Regression coverage also checks all administrator aliases, expired/revoked sessions and role removal, origin rejection, and identity-storage failure.

The final existing logs supersede the earlier test counts above: backend **810 passed**, frontend **425 passed**, and TypeScript/Vite build passed. The local BFCache probe reports no private email visible after logout. These are local/synthetic checks; actual Google OAuth and production runtime permissions remain unverified for this candidate. No new account, role grant, migration or SDK release is introduced.

Evidence: `/home/ubuntu/.codex/reviews/iterglow-admin-security-20261202/`. The previous lead stopped after repeated response-policy errors; its records, patch and final verification checkpoint are preserved in `/home/ubuntu/.codex/handoffs/iterglow-lead-20261202/`. The current lead is session `01a23581-0802-73e3-ae69-6c8eba4195bd`.

## Monitoring dashboard preview

The review preview uses synthetic local data at `http://100.93.131.78:4298/admin`. Current verification evidence is in `/home/ubuntu/.codex/reviews/iterglow-workspace-retirement-20261203/`. Production publication requires separate approval.
