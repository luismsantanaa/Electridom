# any-dwelling

Objective: complete every pending item of `docs/plan_desarrollo_pendientes.md` so any dwelling goes through the whole flow.
Branch: `feat/any-dwelling`. Delivery: work-unit commits; push and merge wait for the user.
Runners: backend `npx jest`, E2E on a throwaway PostgreSQL, frontend `npx vitest run`, plan-service `pytest`.

## Specs

- S1. "quiero que trabajes todo de modo automatico ininterumpido, completando el plan realizando las pruebas y ajustes en caso de ser necesario"
- S2. "puedes trabajar el orden que consideres que es el mejor para el proyecto"
- S3. "las revisiones con ing. electricos las realizaremos cuando el proyecto este terminado"
- S4. "usa las normas vigentes, la nueva de 2026 creo que solo aplica para paneles solares, la obviamos por ahora". Assumption: NEC 2023, one edition everywhere.
- S5. "no te enfoque en los valores actuales solamente, recuerda que el proyecto debe funcionar para cualquier proyecto de vivienda"
- S6. The phases and exit conditions of `docs/plan_desarrollo_pendientes.md`.

## Tasks

All routes inline unless noted.

- [x] T1 (S6, phase 1) Secure base: migrations, session on every route, owners, dead modules removed. Commits 900fcd2, e6ed536
- [x] T2 (S3, S4, S5, S6, phases 0 and 2) Rule table, reference dwellings, engine. Commits e6ed536
- [x] T3 (S6, phase 3) Save, reopen and compare complete runs. Commits e6ed536, 5fddd4e
- [x] T4 (S6, phase 4) Protections, validation, one-line diagram, rules screen. Commits e6ed536, 5fddd4e
- [x] T5 (S6, phase 5) Plans and complete 3D. Commits 980ce73, 8cd8f0f
- [x] T6 (S6, phase 6) AI proposal compared with the engine. Commits 33d3a90
- [x] T7 (S6, phase 7) Production setup, monitoring, browser test, manual. Commits 3cf53ae, 14e187c

## Log

- L1 (2026-12-26) User request, verbatim: "quiero que trabajes todo de modo automatico ininterumpido, completando el plan realizando las pruebas y ajustes en caso de ser necesario, puedes trabajar el orden que consideres que es el mejor para el proyecto, las revisiones con ing. electricos las realizaremos cuando el proyecto este terminado, usa las normas vigentes, la nueva de 2026 creo que solo aplica para paneles solares, la obviamos por ahora. requieres alguna informacion adicional antes de comenzar? si no, puedes iniciar."
- Decision: records without an owner stay visible to every signed-in user; new ones are private.
- Decision: a run is stored as one JSON document in its project version. The numeric `circuit`/`protection` tables and the services built on them never held data and are removed; protections, one-line diagram and AI are rebuilt on the stored run.
- Decision: no paid AI calls during development; recorded answers only.
- Backup of both databases taken before any change, outside the repository.
- 2026-12-27 Evidence: backend 527 unit (65 % statements) and 64 E2E, frontend 96, plan-service 356; browser flow passed on the production images; backup deleted-and-restored on a throwaway stack.
- 2026-12-27 Real databases migrated after a new backup and a rehearsal on a copy: 2 users, 2 projects, 4 versions, 2 plans and 43 spaces before and after.
- Not run: the new CI jobs and `publish.yml` (nothing pushed), and any call to a real AI.
- Pending, needs people or a server: engineer validation, tests with technicians, precision on other dwellings, staging server.
- Risk: items 1, 2, 3 and 5 (migrations, access, public API, CI). No independent verifier ran.
