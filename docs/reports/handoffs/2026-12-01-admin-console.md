Status: draft
Owner: soo
Last-Validated: 2026-12-02

# Separate Iterglow operations from the member workspace

Local candidate on `feat/admin-console-20261201`, based on `4c1654f`. No new account, role grant, database migration, production access or deployment. This current handoff supersedes the earlier phase-1 limitation that legacy administrator screens had no operations replacement.

## Behavior and access

- The existing Google administrator opens `/admin` from the account menu. It provides searchable global experiment/project summaries, ownership and registered-account associations, read-only users and memberships, and existing feedback operations.
- Names in the experiment/project tables open the protected `/admin/workspace` for experiment detail, results, collection health and decisions, or project settings and members. Its existing screens also provide Feature Flags, shared-segment controls, GitHub/Discord analytics, Placements and the bundled demo-app example. This preserves existing operator capabilities; account suspension/deletion and new role grants are not added.
- Ordinary Google-account workspace screens/APIs continue to use actual project memberships, including for the administrator. Operations selection uses `operationsCurrentProjectId`, independently of ordinary `currentProjectId`. Validated summary deep links persist their selection; switching removes a stale `?project=` target.
- The operations project directory labels access as **Operator**, not an assertion that the operator owns every project. Actual ownership is shown in the global summary and member list. Experiment registered-account identity resolves only an exact platform-account ID; legacy/manual identifiers are never inferred by email or project ownership.
- Summary/account endpoints omit API credentials, Google subjects and sessions. They use strict storage reads and `no-store`. Project summaries do not inherit an owner `access_role`. User account counts match actual project membership rows.
- Existing accountless password administrator APIs/UI remain compatible, subject to their existing enabled/disabled setting. Nothing enables password login or changes credentials. Accountless operators return to `/admin`, avoiding the member-workspace redirect loop.

## Routing and SDK boundaries

`/admin/workspace` uses the native router basename. Entering/leaving this workspace uses document navigation so router and data API scope initialize together. Login/logout/session status always use the canonical authentication API. Safe login returns preserve query/hash, and non-administrators cannot restore an operations destination or issue management requests.

Explicit existing management router aliases live at `/api/v1/admin/workspace/*`, protected by the operator gate. SDK aliases also run the existing credential and tenant-isolation checks: a demo key cannot address another project, and owned SDK events remain in their project-specific storage. Original public SDK contracts and the published SDK package are unchanged.

The bundled operator example requires a same-origin API proxy, as provided by the production frontend and Vite `/api` proxy. A split-origin example configuration reports this requirement immediately rather than retrying unauthenticated requests. No cross-site cookie option or global fetch patch was added to the customer SDK.

Feedback uses its explicit `/api/v1/admin/bug-reports/*` contract. The workspace does not alias feedback uploads or authentication routes. Feedback deep links preserve their report ID; private attachment URLs and legacy download behavior remain protected.

## Validation and evidence

Backend: 786 tests passed, including real middleware/SQLite regressions for operator/member/anonymous boundaries, SDK keys and cross-project writes, owned event storage, and preservation of ordinary account scope. Six existing deprecation warnings remain.

Frontend: 411 tests passed. Subsequent small sidebar/example guard and access-label refinements passed their related tests (67 and 17); the final TypeScript/Vite build passed. Existing Browserslist data notice remains; the final build has no oversized-chunk warning.

Browser: the operations compatibility flow covers KO/EN at desktop/mobile sizes plus member/anonymous direct-route guards. Evidence uses only synthetic local API fixtures and simulated authentication results, not real Google OAuth or production data. Chrome 159 runs with its sandbox enabled. The full evidence and exact case outcomes are in `/home/ubuntu/.codex/reviews/iterglow-admin-console-20261201/compat-browser-results.json`.

Gemini Carbon High independently reviewed the compatibility design and bounded diff. Adopted its SDK tenant-guard finding, validated selection persistence, report-ID redirect, member login-return restriction, hidden operations invitation inbox, and collapsed-sidebar feedback. Its final bounded verdict has no P0/P1 blockers. Earlier ownership/security/design reports remain in the same evidence directory.

## Additional administrator review — 2026-12-02

The user requested a detailed administrator security review before release. Gemini Neon High independently inspected the bounded candidate and reviewed the resulting corrections; its final report identifies no remaining P0/P1/Medium release blocker within that scope. Codex checked the current diff against the report and regression evidence.

The corrections encode resource IDs as single API path segments, require same-origin browser context for cookie-only SDK GET aliases that can write, and clear cached private identity before session revalidation on BFCache restoration. Regression coverage also checks all administrator aliases, expired/revoked sessions and role removal, origin rejection, and identity-storage failure.

The final existing logs supersede the earlier test counts above: backend **810 passed**, frontend **425 passed**, and TypeScript/Vite build passed. The local BFCache probe reports no private email visible after logout. These are local/synthetic checks; actual Google OAuth and production runtime permissions remain unverified for this candidate. No new account, role grant, migration or SDK release is introduced.

Evidence: `/home/ubuntu/.codex/reviews/iterglow-admin-security-20261202/`. The previous lead stopped after repeated response-policy errors; its records, patch and final verification checkpoint are preserved in `/home/ubuntu/.codex/handoffs/iterglow-lead-20261202/`. The current lead is session `01a23581-0802-73e3-ae69-6c8eba4195bd`.

## Preview and release boundary

Tailscale: `http://100.93.131.78:4296/admin`. Synthetic data only; no actual Google sign-in or production connection. User review and explicit release instruction remain before publication/main/GitOps deployment. Authorized release must verify actual Google sign-in, operator access and ordinary account scope against the live service.

No remote branch exists for this task. Preserve the local branch/worktree and preview for review and follow-up; the completed independent review worker is stopped after its report is preserved.
