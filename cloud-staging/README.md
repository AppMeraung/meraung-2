# Local Command Center migration

This opt-in adapter exercises the existing private Command Center with disposable owners, the checked-in nine-project SaaS catalogue and synthetic v2 metrics. The public site, Vercel functions and production credentials remain unchanged. There is no import of live revenue, customer data or provider secrets.

## Run locally

Use a current Node release, Firebase CLI and Wrangler 4. Run these commands in separate terminals from the repository root.

1. `cd cloud-staging && firebase emulators:start --only auth --project demo-meraung-2`
2. `cd cloud-staging`, then `wrangler d1 execute DB --local --config wrangler.local.jsonc --file accounts.sql` and `wrangler dev --local --config wrangler.local.jsonc --ip 127.0.0.1 --port 8808 --inspector-port 9258`.
3. `npm run dev:local` serves the existing dashboard at http://127.0.0.1:5208/command-center/ with local API routes only.
4. In an interactive terminal run `node cloud-staging/demo.mjs "$(command -v wrangler)"`. Use only the generated disposable credentials. Press Enter in that terminal before stopping the servers to remove the account and associated records. Never use real owner credentials.

## Scope and trust

Only the offline fixture CLI creates an emulator identity and pins its exact UID and disposable email to a D1 portfolio. No registration, role grant or metrics-write API exists. Login checks the UID and email against this mapping. The Worker rechecks the account for every authenticated request. Sessions use scoped HttpOnly, SameSite=Strict cookies, with hashes in D1. The emulator is a developer tool with no real identity guarantees. Keep everything on loopback.

The application reads D1 through the Worker and uses the existing v2 normalization and aggregation logic for subscriptions and customer payments. Missing streams stay unavailable. Only sample snapshots can be imported. The batch deduplicates exact replays and rejects conflicts atomically. No metrics adapter or external project link is activated.

Private local R2 supports per-owner test images. Notification endpoints evaluate consent for synthetic web FCM tokens and return eligible counts only. These backend checks do not add live file or push features to the dashboard.

## Verify

- `npm test` builds and checks the existing site.
- `node cloud-staging/rehearsal.mjs "$(command -v wrangler)"` uses in-memory D1 to test sample imports, replay, conflicts, mapping and stream coverage.
- With the three services running, `node cloud-staging/smoke.mjs "$(command -v wrangler)"` checks owner separation, denied signups, private files, consent previews, logout and deletion.
- `node cloud-staging/check-ui.mjs "$(command -v wrangler)"` tests login, four time ranges, reloading and logout through the actual dashboard in WebKit and Chrome. Install Playwright with WebKit and Chrome first. If Playwright is located elsewhere set `MERAUNG_PLAYWRIGHT` to its absolute module directory.

The test clients remove their own fixtures. No production deployment, notifications or live account migration are covered.

## Pemulihan akaun ujian

Jika pemadaman terganggu, hentikan Worker dan kekalkan sesi Auth Emulator yang sama. Dalam direktori ini jalankan `node recover.mjs "$(command -v wrangler)" --worker-stopped`. Hanya akaun ujian yang sudah ditanda untuk pemadaman diperiksa. Jika identiti masih wujud, akses dipulihkan supaya pemilik boleh mencuba lagi. Jika emulator mengesahkan identiti sudah tiada, proses menyambung pembersihan fail R2 dan rekod D1. Jika status tidak diketahui, akaun kekal terkunci. Uji dengan `node --test cleanup.check.mjs`.
