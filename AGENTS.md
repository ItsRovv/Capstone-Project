# AGENTS.md — JLMC (Lying-In Clinic Web App)

## Project

React + Vite frontend (`frontend/`) + Express backend (`backend/`). Local dev: backend `:5000`, frontend `:5174`. Test login: `w7167727@gmail.com` / `cONNECT_12#` (midwife_staff).

## Commands

- Dev: `npm run dev` in `frontend/` and `backend/`
- Build: `npm run build` in `frontend/`
- Browser QA: use the `agent-browser` skill

## Skills — MANDATORY every session, no exceptions

The user has explicitly ordered: **always** use the installed skills to make the design wiser — invoke them BEFORE building or changing UI, not as an afterthought. This applies to every session and every task that touches interface, layout, styling, motion, copy, or UX flow.

- **impeccable** — invoke FIRST for any UI/design work. Read `reference/craft-floor.md` before editing UI; run `impeccable detect --json --changed` after UI edits.
- **agent-browser** — use for live verification of every frontend change (never claim UI works without checking it rendered).
- **ui-ux-pro-max** — query its guideline DB for UX decisions (forms, feedback, accessibility, responsive).
- **taste-design / frontend-design / taste-skill** — visual-design direction and critique.
- **taste-copywriting** — for any interface copy (labels, buttons, errors, empty states).

Do not skip these on UI tasks; the user checks that they were used. If a task is purely backend/non-visual, say so explicitly instead of silently skipping.

## Conventions

- Design tokens: teal `primary-*` palette, `cream`/`sand`/`ink` colors, Inter, `out-quart`/`spring` easings; classes `.card`, `.btn-base`, `.input-base`, `.skeleton` in `index.css`.
- Shared primitives live in `frontend/src/components/UI/` (Button, Card, Input, Modal, Badge, Tabs, Skeleton/Swap, HoldButton, LiquidCheck, Magnetic, EmptyState).
- Micro-interactions (transitions.dev set) are intentional: spring easings in Tabs/Magnetic are deliberate, not lint noise.
