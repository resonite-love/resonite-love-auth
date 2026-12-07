# GridSpace accounts and Zoubank

Requested: allow GridSpace users without a Resonite account to register, sign in,
hold points and use the Misskey widget. Deploy Auth, bank and widget together.

## Contract

- Auth User.id is the immutable account owner. Resonite ID stays optional.
- Misskey identities are unique by (origin, externalUserId), not ID alone.
- Existing misskeyId links belong to https://misskey.resonite.love and are backfilled.
- OAuth supports only the two configured community origins, read:account, per-attempt
  S256 PKCE and state, exact issuer matching, cookie binding and single-use expiry.
- A new Misskey identity can create an Auth user. Linking while signed in preserves
  the existing owner; an identity belonging to another owner is rejected.
- Bank adds a nullable unique authUserId and nullable resoniteUserId. Existing bank
  IDs, balances and transaction references are retained. Verified Auth tokens bind
  legacy Resonite wallets on first sign-in, without moving balances.
- The widget searches Auth with its current origin and ID, then reads the wallet by
  Auth ID. Existing Resonite-only users remain supported during rollout.

## Verification and deployment

Check new and existing users, identical IDs from different hosts, stale/replayed
OAuth callbacks, conflicting links, retained balances and transactions, and missing
upstreams. Build and test dependency updates. Back up both databases, apply additive
migrations, deploy bank/Auth/widget, and verify live flows. Keep old images and
backups. Post the required @kokoa notice through the browser before production changes.

Postman Context Graph was not queried because CLI whoami reported unauthenticated;
contracts and callers are being inspected in source and verified with saved local checks.

## Validation recorded 2026-12-08

- Auth build and PostgreSQL-backed OAuth regression suite: 7 tests passed.
- Bank build and PostgreSQL-backed ownership suite: 5 tests passed.
- Bank HTTP collection against the real Nest application and an isolated signing-key
  fixture: 4 requests, 9 assertions passed. Used `--no-report-events`; the CLI cannot
  export its report with `--output` without signing in, so the collection stays local.
- Widget account lookup, fallback, outage and timestamp tests: 5 passed.
- Auth and bank legacy SQL migrations were applied after seeding old schemas and
  verified to preserve links, wallet IDs, account numbers and balances.
- Production dependency audits: 0 findings for Auth, bank backend and bank frontend.
- Misskey changed-file lint, SPDX and locale-safety checks passed.

The bank still accepts legacy Resonite IDs for existing service integrations. QoL
already resolves both these and bank IDs via `/user/:id`; no QoL deployment is needed.

Existing users should sign in to their original Auth account and add GridSpace
there before using it as a sign-in method. Conflicting existing accounts are not
automatically merged, because doing so could move ownership of a funded wallet.
