# Students' Centre

Students' Centre is an academic and social learning platform designed to connect students, support collaboration, and make learning resources more accessible.

## Project Structure

- `frontend/` — React Native application built with Expo.
- `backend/` — Node.js, Express, and TypeScript API.
- `frontend/android/` — Android native project.
- `frontend/ios/` — iOS native project.

## Quick Start

### Backend

```bash
cd backend
npm install
cp .env.example .env   # fill in Mongo, email, and auth values
npm run dev
```

The API listens on `http://localhost:5000` by default. `GET /health` is public.

### Frontend

```bash
cd frontend
npm install
cp .env.example .env   # set EXPO_PUBLIC_API_URL
npm start
```

`EXPO_PUBLIC_API_URL` must be an origin reachable from the device, for example a deployed API or a LAN address. It must not include the `/api` suffix.

## Environment Variables

| File | Purpose |
|---|---|
| `backend/.env` | Server secrets: Mongo, JWT, Cloudinary, Resend, and Firebase Admin |
| `frontend/.env` | Public build-time config: API origin and Firebase Web app config |

Both repositories include `.env.example` files. `.env` files are ignored by git; production values belong in the hosting provider and in EAS environment variables.

## Authentication Modes

Authentication is configurable on both sides so the Firebase migration can be rolled out without breaking existing clients.

### Backend (`AUTH_MODE`)

| Value | Behaviour |
|---|---|
| `legacy` (default) | Mongo/bcrypt/JWT only. Firebase tokens are rejected. |
| `dual` | Accepts legacy JWTs **and** Firebase ID tokens. Firebase endpoints are mounted. |
| `firebase` | Firebase-aware clients required. Legacy endpoints remain available during the rollback window. |

Firebase Admin is configured with either `FIREBASE_SERVICE_ACCOUNT_BASE64` or the `FIREBASE_PROJECT_ID` / `FIREBASE_CLIENT_EMAIL` / `FIREBASE_PRIVATE_KEY` triplet. Missing Admin credentials return `503` for Firebase token verification instead of taking down the API.

When `AUTH_MODE` is `dual` or `firebase`, the API also exposes:

- `POST /api/auth/resolve-identifier` — maps a username to its account email for Firebase email/password sign-in (rate-limited, uniform response).
- `POST /api/auth/verify-email/sync` — promotes the Mongo profile after Firebase confirms the email.
- `GET /api/auth/username-available` — registration preflight.
- Firebase-aware `POST /api/auth/register` — identity is derived from the verified ID token, never the request body.

### Frontend (`EXPO_PUBLIC_AUTH_MODE`)

| Value | Behaviour |
|---|---|
| `legacy` (default) | Existing email/username + password screens and JWT storage. |
| `firebase` | Firebase JS SDK sign-in, registration, link-based verification, and hosted password reset. Requires the `EXPO_PUBLIC_FIREBASE_*` values. |

If `EXPO_PUBLIC_AUTH_MODE=firebase` is set but the Firebase config is incomplete, the app logs a warning and falls back to legacy auth rather than crashing.

## Building the Android APK

The `preview` EAS profile produces an installable APK and reads the `development` EAS environment so the existing development secrets are reused.

```bash
cd frontend
npx eas login
npx eas build --platform android --profile preview
```

Before building, confirm these EAS environment variables exist for the selected environment:

```text
EXPO_PUBLIC_API_URL
EXPO_PUBLIC_AUTH_MODE
EXPO_PUBLIC_FIREBASE_API_KEY
EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN
EXPO_PUBLIC_FIREBASE_PROJECT_ID
EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET
EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID
EXPO_PUBLIC_FIREBASE_APP_ID
```

`EXPO_PUBLIC_*` values are embedded in the bundle at build time. Rebuild after changing them.

For a local native build:

```bash
cd frontend
npx expo run:android --variant release
```

## Firebase Rollout Checklist

1. Create separate Firebase projects for staging and production.
2. Enable **Email/Password** and register the Android package `com.blaisestephen.studentcentre`.
3. Add the Web app config to the frontend EAS environment.
4. Add the Admin service account to the backend secret store.
5. Deploy the backend with `AUTH_MODE=dual`. Verify legacy login still works.
6. Import existing users into Firebase (bcrypt hashes are supported by the Admin SDK). Do a dry run first.
7. Build the app with `EXPO_PUBLIC_AUTH_MODE=firebase` and run the smoke flows: register → verify → login, username login, password reset, socket connect.
8. Monitor 401/403 and socket-auth rates before switching to `AUTH_MODE=firebase`.

Keep `AUTH_MODE=dual` and the legacy auth code during the rollback window. Mongo `_id` values are never rewritten; Firebase identities map through `User.firebaseUid`.

## Validation

```bash
cd backend && npm test && npm run build
cd frontend && npx tsc --noEmit
cd frontend && npx expo export --platform android
```

The backend suite uses Node's built-in test runner. The frontend currently has no Jest runner; TypeScript and a Metro production export are the build gates.
