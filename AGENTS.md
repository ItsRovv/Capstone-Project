# AGENTS.md — JLMC (Lying-In Clinic Web App)

## Project

React + Vite frontend (`frontend/`) + Express backend (`backend/`). Local dev: backend `:5000`, frontend `:5174`. Test login: `w7167727@gmail.com` / `cONNECT_12#` (midwife_staff).

## Commands

- Dev: `npm run dev` in `frontend/` and `backend/`
- Build: `npm run build` in `frontend/`
- Browser QA: use the `agent-browser` skill

## Skills — use them every session

The user installed design/QA skills explicitly and expects them to be used on relevant work:

- **impeccable** — invoke for ANY UI/design change (layout, styling, motion, polish, audit). Run `impeccable detect --json --changed` after UI edits; read `reference/craft-floor.md` before editing UI.
- **agent-browser** — use for live verification of every frontend change.
- **ui-ux-pro-max / frontend-design / taste-skill** — consult for UX and visual-design judgment.
- **taste-copywriting** — for interface copy changes.

Do not skip these on UI tasks; the user checks that they were used.

## Conventions

- Design tokens: teal `primary-*` palette, `cream`/`sand`/`ink` colors, Inter, `out-quart`/`spring` easings; classes `.card`, `.btn-base`, `.input-base`, `.skeleton` in `index.css`.
- Shared primitives live in `frontend/src/components/UI/` (Button, Card, Input, Modal, Badge, Tabs, Skeleton/Swap, HoldButton, LiquidCheck, Magnetic, EmptyState).
- Micro-interactions (transitions.dev set) are intentional: spring easings in Tabs/Magnetic are deliberate, not lint noise.
