# Shared account contract

Auth resolves the active, mutually verified pair through GridSpace POST /api/gridspace/identity with {origin,userId}. Native user IDs, not names or cached remote IDs, identify the pair. Unavailable verification fails closed.

Both login directions resolve the same canonical Auth owner. The original Resonite.love owner is preferred. Duplicate Auth IDs redirect to the canonical owner; logs and other login methods are retained. Conflicting unrelated login methods are rejected.

Before retiring duplicate Auth users, Auth signs a purpose=reconcile-accounts JWT (EdDSA, bank audience, 60 seconds) and calls POST /api/auth/reconcile on the bank. The claim authUserIds contains only IDs established by the verified pair. Ordinary login tokens cannot call that endpoint. Short login tokens also include retired aliases.

The bank keeps a single wallet and redirects old Auth IDs and old wallet IDs to it. Only zero-balance duplicate wallets may be removed. Transaction records are retained and repointed. If more than one wallet has a nonzero balance, return 409 without changing either wallet. No balance is summed or overwritten. Existing account number and balance stay with the retained wallet.
