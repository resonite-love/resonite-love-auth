# New registration and existing-account linking

Newly created users explicitly start with registrationPending=true. Existing rows migrate to false, so established users never receive the new-registration prompt. The prompt persists across refresh and ordinary sign-in until the user completes it.

- POST /api/registration/start requires the current pending user's session and creates a 15-minute, HttpOnly, SameSite=Lax linking intent bound to that user.
- POST /api/registration/cancel cancels the intent and returns to the prompt.
- POST /api/registration/complete records that the user has no existing account and completes registration.
- GET /api/user returns registrationPending and linkingExistingAccount. No user-selected target ID is accepted.
- Resonite, Discord and Misskey authentication bind their one-use challenge/state to the linking intent and current session. In linking mode an unknown identity cannot create another user.
- Only a fresh successful authentication of an existing, completed account can merge the pending registration into that account. The existing account ID is retained, login methods and historical IDs are transferred transactionally, and conflicting login methods are rejected.
- Downstream token issuance is held until registration is completed. Existing bank reconciliation remains mandatory before retiring a duplicate identity outside local development.
- A failed or cancelled authentication preserves both accounts and lets the user retry or return to the prompt.

Validation uses the dedicated kokoauth_auth_test PostgreSQL database and simulated identity-provider responses, never production users.

## Validation

The PostgreSQL-backed suite covers all three authentication protocols, confirmation persistence, declining, fresh proof and replay protection, callback/session mismatch, unknown second identities, already linked Misskey identities, conflicting credentials, and transaction rollback. Existing rows default to completed registration. Only local development and the isolated test database have received the new migration.
