# Bank balance on the Auth account page

The bank card reads `GET /api/apps/zoubank/balance` with the current Auth session. No account ID is accepted from the caller. Auth queries the configured `BANK_ORIGIN` at `/api/user/auth/{currentAuthUserId}` and returns only the balance, without storing it or creating a wallet.

Responses are private and `no-store`. Anonymous callers receive 401, and cross-origin requests receive 403. On success:

- `{success: true, status: "ready", balance: "18051.5"}`: exact decimal string from the bank.
- `{success: true, status: "not_linked"}`: no wallet is associated with this Auth ID yet. The UI directs the user to sign in to the bank, rather than displaying zero or declaring that no legacy wallet exists.
- `{success: true, status: "disabled"}`: no local bank is configured.
- HTTP 502 with `{success: false, status: "unavailable"}`: timeout, bank error, or an invalid response. The card can retry using its update button.

Existing Resonite wallets become associated with Auth on bank sign-in. The display does not call legacy endpoints that can create a wallet. Neither Auth's database schema nor the bank's schema changes.
