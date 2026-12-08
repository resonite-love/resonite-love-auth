# Profile lookup and administration

The administrative UI is `/_admin`. Set `AUTH_ADMIN_USER_IDS` to a comma-separated
list of KokoAuth IDs. Both raw UUIDs and the displayed `koko_` prefix are accepted.
Old IDs continue to authorize the same canonical user after account linking.
An empty setting grants no administrative access. Registration-pending accounts
cannot administer the service.

Administrators can search users by name or connected identity, inspect their
linked accounts, and issue or revoke profile lookup keys. This UI does not change
users, link identities, or expose login credentials. Service keys cannot access
the administrative endpoints.

The user search accepts a case-insensitive substring of a display name,
KokoAuth ID (including old aliases), Resonite ID/name, Discord ID, or Misskey
ID/name. The `koko_` prefix is optional. A complete `@username@domain` or
`ID@domain` limits the search to that Misskey instance and matches the username
or ID exactly. Unsupported domains produce no matches. The query limit is 256
characters; `%`, `_`, and backslashes are treated as literal characters.

## Service keys

The only available permission is `profile:read`. A key is displayed once when
created, stored as a SHA-256 hash, and optionally expires. Store it in the calling
service's server-side environment, never in browser code. Revocation takes effect
on the next lookup request. Key metadata includes creation, expiry and last-use
times; neither the list nor the revocation response contains the secret or hash.

## Lookup

`POST /api/profiles/lookup` accepts a bearer service key and 1–50 typed identifiers.
Responses preserve the input order. Each item is either `null` or an object with
exactly `displayName` and `avatarDataUrl`. A null item means there is no completed
KokoAuth account for that identity. This operation never creates an account.

```json
{
  "subjects": [
    {"type": "kokoauth", "id": "koko_00000000-0000-4000-8000-000000000001"},
    {"type": "resonite", "id": "U-example"},
    {"type": "discord", "id": "123456789012345678"},
    {"type": "misskey", "origin": "https://misskey.grid-space.io", "id": "example"}
  ]
}
```

KokoAuth IDs may have the `koko_` prefix or be historical aliases. Resonite and
Discord identifiers are exact IDs, not display names. Misskey IDs must include
the instance origin: `https://misskey.grid-space.io` or
`https://misskey.resonite.love`. Identical IDs on different instances remain
distinct. Legacy Resonite.love Misskey IDs are also supported.

`displayName` falls back to the stored Resonite username when no KokoAuth display
name is set. `avatarDataUrl` is the user's configured KokoAuth avatar, or null. The
lookup does not fetch provider profile images or invent an avatar. It does not
return canonical IDs, other connected identities, activity logs or credentials.
Callers can display this limited profile alongside a transaction while retaining
the bank's account name and account ID as the authoritative payment destination.

All responses use `Cache-Control: private, no-store`. Missing, invalid, expired or
revoked keys return 401; keys lacking `profile:read` return 403. Invalid input
returns 400. Administrative writes require the exact `PUBLIC_URL` origin as well
as an authorized browser session.

## Migration and verification

Apply `prisma migrate deploy` before starting this version. The migration only
adds `ServiceApiKey`; it does not alter users, avatars, linked accounts or aliases.

The OpenAPI contract is [profiles.openapi.yaml](postman/specs/profiles.openapi.yaml).
The integration test uses only the `auth_profile_test` database:

```text
npm run build
node --test test/directory.test.mjs
```

Set `RUN_POSTMAN=1` to run the saved collection as part of that test. The test
provides isolated session fixtures and removes its own users and keys afterward;
it does not add a development login endpoint to the application.
