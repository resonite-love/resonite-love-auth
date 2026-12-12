# Local development with real Misskey OAuth

```sh
npm ci
npm run dev
```

Open http://127.0.0.1:53440/ and use GridSpace or Resonite.love sign-in.
All four login methods are shown at the same level. The Resonite user input is shown only after selecting Resonite, or when a userId or username query is present. There is no synthetic login.

The profile displays and copies the public KokoAuth ID as `koko_<UUID>`. The database ID and signed application-token identity remain the original UUID, so existing sessions, provider links and integrations do not need a migration. Zoubank accepts both the public form and legacy bare UUIDs when resolving a recipient's main account.

- Requires Node 24, Docker Desktop, OpenSSH and internet access.
- Uses real OAuth authorization, PKCE and account information from the selected Misskey server. The permission requested is `read:account`.
- Auth records go to a separate local PostgreSQL database at 127.0.0.1:55434 (`kokoauth_dev`), persisted in the `kokoauth-local-dev_kokoauth_dev_data` Docker volume.
- Generates independent signing keys in memory on each start. Production Auth signing keys and database data are not loaded. Existing provider credentials may be used through the private local configuration.
- Resonite's bot-based authentication, Discord, Resonite.love Misskey and GridSpace retain their existing login controls.
- Provider credentials are read only from the environment or the ignored `.env.development.local` file. Only `RESONITE_USERNAME`, `RESONITE_PASSWORD`, `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET` and the optional `BANK_ORIGIN` are imported; database URLs and signing keys are never loaded from it.
- Discord requires `http://127.0.0.1:53440/` as an allowed redirect URI in its application settings. A fresh local Auth database has no pre-existing Discord links; first sign in with another method and link Discord.
- Downstream application tokens and bank reconciliation are disabled locally unless `BANK_ORIGIN` points to a separate loopback HTTP origin. When configured, only that bank's `/login` callback can receive an application token.
- Both the app and database bind to loopback.
- Misskey requires a public HTTPS client ID. An SSH tunnel through localhost.run exposes only a dedicated server at port 53441, serving static `GET /client-metadata` JSON. It exposes no application routes, tokens or user data.
- OAuth returns directly to `http://127.0.0.1:53440/callback`. Browse from this PC.
- The metadata URL changes on restart and the free tunnel can rotate after a few hours. Restart the development server if the tunnel URL expires; Misskey may ask for authorization again.
- Frontend edits use Vite HMR; backend TypeScript edits rebuild and restart automatically.
- Stop the app and metadata tunnel with Ctrl+C. `npm run dev:stop-db` stops the dedicated database without deleting records.

Official tunnel documentation: https://localhost.run/docs/faq/#i-dont-want-to-use-an-ssh-key

## Branding

The local header is GridSpace and the application name is KokoAuth, including the browser title and OAuth client metadata. The immutable Auth user ID, public production domain and existing application contracts are unchanged.

## Verification on 2026-12-08

- 18 isolated PostgreSQL and local-configuration tests passed.
- Frontend production build and changed-file lint passed.
- Both Misskey providers accepted the development metadata and showed the real account-permission screen. No OAuth access was granted on the user’s behalf.
- The Resonite authentication client connected successfully.
- Discord rejected the local callback as unregistered. Its application settings are not accessible to the current browser account; the application owner must add http://127.0.0.1:53440/ before local Discord login works.

- Browser verification: the initial page has four equal login buttons and no Resonite input; selecting Resonite or opening with a username query displays the input. Returning to the login-method selection hides it again.

- Provider buttons use the requested service colors and local logo assets. GridSpace selects one of all five community logos on each page load; returning from the Resonite form does not change that selection. Browser verification observed the sakami icon remaining stable during interaction and the sharuya icon after reload.

- New registrations now ask whether an existing KokoAuth account should be linked. Existing accounts skip the prompt. Completing a second sign-in keeps the existing owner ID; declining completes the new account. See REGISTRATION.md for the API contract and tests.

## Profile and connections

The account page separates the editable KokoAuth profile on the left from four equal connection cards on the right. Resonite uses a browser-bound, one-use verification code when linking and preserves the signed-in KokoAuth owner. Unlinking the last login method is rejected. PATCH /api/user updates only the authenticated user’s displayName (1–100 characters, one line). Profile and Resonite-link tests passed; browser checks covered the layout, editing/cancelling a name, and opening/cancelling the Resonite dialog without changing real account data.

## Dependency maintenance (2026-12-08)

ESLint was updated from 8.57.1 to 10.16.0 with @eslint/js 10.0.1, react-hooks 7.1.1, react-refresh 0.5.8 and a flat eslint.config.mjs. This removed the vulnerable development-only brace-expansion/glob dependency chains. npm audit reported 6 affected packages before and 0 after; production-only audit reported 0 before and after. Backend and frontend builds, frontend type checking, and all 36 integration tests passed. Two pre-existing Fast Refresh warnings about context exports remain informational.

## Profile avatars

react-easy-crop provides square crop positioning and zoom before saving. The browser Canvas produces WebP at up to 256 × 256 pixels and reduces quality/resolution until the entire data URL fits in 102400 bytes. Only this processed image is uploaded. Sharp 0.35.6 checks the signature, format, dimensions and decoding on the server; SVG, animation, non-square images, and oversized data are rejected.

PUT /api/user/avatar accepts JSON {dataUrl}; DELETE /api/user/avatar removes the current user’s image. Both require the authenticated session and same-origin requests. GET /api/user includes avatarDataUrl. UserAvatar stores one base64 data URL per User, with a database CHECK for the 100KB cap. The image is kept separate from User scalars and never enters session JWTs. Account merging transfers the source image only when the existing owner has no image. The additive migration was applied to local development and the isolated test database.

Validation: 48 tests passed, schema comparison found no difference, builds/type checks passed, npm audit reported 0 findings. Browser checks covered choosing an image, square cropping, dragging and zooming, and the actual client compressor produced a 256 × 256 WebP data URL of 7575 bytes. The temporary component preview was removed.

## Local test Misskey sign-in

Set `LOCAL_MISSKEY_ORIGIN=http://localhost:3210` (the `url` of a Misskey server running on this PC) in the environment or the ignored `.env.development.local` file, then restart `npm run dev`. A fifth choice, ローカルMisskeyでログイン・登録（テスト用）, appears on the sign-in screen, and the connection settings gain a matching card. Without the setting nothing changes.

- The value must be a loopback HTTP origin, separate from Auth and the bank. Production ignores it: it is read only in local development mode.
- Sign-in uses MiAuth with the `read:account` permission: Auth opens `/miauth/<one-time session>` on the local Misskey and, after approval, reads the approving account once from `/api/miauth/<session>/check`. No public client metadata is involved, so this choice keeps working when the OAuth metadata tunnel has expired or there is no internet access. The session is bound to the browser by the same short-lived cookie as the OAuth state.
- While this setting is present, `npm run dev` keeps Auth running when the metadata tunnel stops, and logs that GridSpace and Resonite.love sign-in need a restart. Without the setting the runner still exits, as before.
- GridSpace is not asked about these accounts. A local account belongs to exactly one Auth user and is never paired with a Resonite.love or GridSpace account.
- `GET /api/user/search?misskeyId=…&misskeyHost=<LOCAL_MISSKEY_ORIGIN>` answers for the configured server only, so the local Misskey can find the Auth user of one of its accounts. Other hosts stay closed in local development.
- Tests: `test/local-misskey.test.mjs` (configuration, lookup rule, registration, repeat sign-in, second-account conflict, unlinking).

## Local bank integration

Set `BANK_ORIGIN=http://127.0.0.1:53450` in the environment or ignored `.env.development.local`, then restart `npm run dev`. The application link, token audience and reconciliation endpoint all use this origin. Reconciliation calls `/api/auth/reconcile` through the bank frontend's API proxy.

Start the bank backend and frontend with `npm run dev:local` in their respective repositories. The backend uses `AUTH_PUBLIC_KEY_URL=http://127.0.0.1:53440/api/publickey` and `APP_AUDIENCE=http://127.0.0.1:53450`. Restart the bank backend after restarting Auth, because its cached public key must match Auth's newly generated development key. Production configuration and data are not used.

The Auth application card also displays the signed-in user's bank balance via a private, read-only endpoint. See BANK-BALANCE.md for status handling. It preserves decimal precision and does not create wallets or store balances in Auth.
