Status: draft
Owner: soo
Last-Validated: 2026-12-01

# Separate the Iterglow operations console

Local candidate on `feat/admin-console-20261201`, based on `4c1654f`. No new account, role grant, database migration, production access or deployment.

## Behavior

- Existing Google administrator enters `/admin` from the account menu. Ordinary workspace APIs use actual project membership, including viewer restrictions, even for that administrator.
- Operations provides searchable read-only global project/experiment summaries and existing feedback status, severity, comment and delete actions. Summary endpoints omit credentials and participant-level results.
- Explicit `/api/v1/admin/*` APIs require administrator authorization. Normal Google-account SDK calls require the existing project credentials. `/auth/me` preserves the actual administrator identity.
- Existing accountless password administrator APIs remain compatible, subject to the existing enabled/disabled setting. Nothing enables password login or changes credentials. Its UI enters operations directly because it has no project memberships.
- Operations attachment URLs preserve private-report permissions. Legacy files are downloads; operations does not mount uploads. Failed summary queries return 503 instead of empty success.

## Validation

Backend: 770 tests passed (six existing deprecation warnings). Frontend: 390 tests passed; production build passed. Browser: six scenarios passed, covering KO/EN at 1280/390 pixels and member/anonymous guards. Checked normal scope, account-menu entry, global summaries, search, feedback status and return to normal scope. Chrome 159 sandbox enabled.

Browser evidence uses synthetic local API fixtures; real Google OAuth and production data were not exercised. Backend authorization tests use real middleware and isolated SQLite/R2 stubs. Gemini Neon High independent review led to SDK demotion, strict summary reads, protected attachment URLs/downloads and accountless navigation fixes. Its JSX finding was corrected and verified by focused/full tests and build.

Evidence: `/home/ubuntu/.codex/reviews/iterglow-admin-console-20261201/`.

## Preview and remaining boundary

Tailscale preview: `http://100.93.131.78:4296/admin` (synthetic data, no real Google login or production connection).

This phase does not reproduce installation-wide analytics, segments, placements, example app or participant-level result interfaces inside operations. Google administrators cannot use those legacy APIs from normal member mode. Review the required migration scope before production release; this is not a complete migration of every legacy administrator feature.

No remote branch was created. Preserve the local branch/worktree and preview for user review and follow-up; stop the independent reviewer after preserving its report. Publication requires a separate instruction for this change.

## Design refinement for the review preview

User feedback: the initial operations UI felt visually unfinished; the event QR request was clarified as a Bingo task and is excluded here. This refinement is limited to the existing operations surface, not the ordinary user pages.

Reused the approved Iterglow logo, compact top bar, responsive operations navigation, joined search/table panel, clearer section titles and semantic single-line statuses. A zero-minimum grid track keeps narrow English navigation contained. Existing functionality, authentication and APIs are unchanged. This direction is implemented for review, not a project-wide new design standard.

References: GitHub Primer DataTable (`https://primer.style/product/components/data-table/`), Vercel projects overview (`https://vercel.com/docs/projects`). Gemini Neon High independently reviewed the initial visual weaknesses and reference patterns; branded header, unified list, and readable statuses were adopted. Alternative stacked mobile cards and a mandatory table-component migration were not adopted; semantic horizontally scrollable tables remain.

Verification: focused operations/feedback tests and all 390 frontend tests passed; production build passed. Final responsive browser evidence is recorded in `design-browser-results.json` under the existing evidence directory (synthetic local API only). No backend changes or production writes in this refinement.
