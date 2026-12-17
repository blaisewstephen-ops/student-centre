# Firebase Authentication Migration Plan

**Project:** Students' Centre
**Scope:** Migration from custom MongoDB/bcrypt/JWT authentication to Firebase Authentication
**Constraint:** Existing MongoDB `_id` values and all application data must remain unchanged

**Recommended architecture:** Firebase Authentication becomes the identity provider; MongoDB remains the system of record for profiles and all application data. A new `User.firebaseUid` field bridges Firebase identities to existing Mongo `_id` values.

```text
Expo app ──Firebase JS SDK──> Firebase Auth
   │                              │
   │ ID token (Bearer / socket)   │ Admin SDK verifies token
   ▼                              ▼
Express API / Socket.IO ─────> Mongo User { _id (unchanged), firebaseUid, ... }
```

This preserves every existing `ObjectId` relationship: posts, conversations, messages, notifications, academic profiles, and socket room names continue to use Mongo `_id`.

---

## Current-State Anchors

| Area | Current implementation |
|---|---|
| REST auth | `backend/src/middleware/auth.middleware.ts` verifies HS256 JWT, loads `User`, checks `isVerified` and `authVersion` |
| JWT | `backend/src/utils/jwt.ts` — payload `{ userId, tokenVersion }`, 7-day expiry |
| Socket auth | `backend/src/sockets/socketAuth.middleware.ts` — verifies the same JWT from `handshake.auth.token` |
| Registration | `auth.controller.ts` — bcrypt cost 12, then 6-digit code via Resend |
| Verification | `email-verification.service.ts` — HMAC-hashed codes, 10-minute expiry, 5 attempts, 60-second cooldown |
| Password reset | `password-reset.service.ts` — 32-byte HMAC token, 30-minute expiry, transaction, `authVersion` increment |
| User model | `User.passwordHash` required and `select: false`; `User.authVersion` `select: false` |
| Frontend session | `AuthContext.tsx` stores `authToken` in AsyncStorage; `api.ts` reads it per request |
| Socket client | `SocketContext.tsx` connects once with the token from AuthContext |
| API contract | `toSafeUser()` returns `id` = Mongo `_id`; `normalizeUser()` keeps that shape |
| Tests | 21 Node `node:test` tests; backend `test` script hardcodes four compiled files |

Two details matter for every decision below:

1. **`User.passwordHash` is currently required.** Firebase-only users will not have one, so the field must become optional before any new signup path goes live.
2. **The existing socket tests expect `socket.userId` to be the Mongo user ID.** Keeping that contract means the message/presence/notification handlers and their tests do not need to change.

---

## 1. Firebase Project Configuration and Packages

### Project setup

Use **separate Firebase projects for staging and production**. In each:

- Enable **Email/Password** provider. Disable unused providers initially.
- Add the existing app identifiers:
  - Android: `com.blaisestephen.studentcentre`
  - iOS: `com.blaisestephen.studentcentre`
- Add a **Web app** as well, to obtain the JS SDK config used by Expo (`apiKey`, `authDomain`, `projectId`, `storageBucket`, `messagingSenderId`, `appId`). The JS SDK is platform-agnostic; native Android/iOS app records are only needed later for native modules, FCM, or App Check.
- Add `studentscentre.app` (and any staging domain) to **Authorized domains** so password-reset and verification continue URLs are accepted.
- Configure password policy to match the current product rules until legacy fallback is retired: minimum 8 characters, at least one letter and one number, maximum 72 bytes. The 72-byte limit matters because bcrypt truncates there and the existing validator enforces it.
- Customize verification and password-reset email templates. Firebase's built-in sender is adequate initially. **Custom SMTP requires Identity Platform**, not base Firebase Auth. If branded Resend emails are a requirement, use the backend-generated-link option in section 7.
- Create a dedicated service account with least privilege for the Admin SDK. Store its JSON/base64 in the backend secret store, never in the repo.
- Plan App Check later; it is not required for the first cutover.

**Important:** Firebase Dynamic Links was shut down in 2025. Do not design password-reset or verification flow around it. Use an HTTPS continue URL plus universal links / Android App Links, or a backend redirect page that opens the app scheme.

### Package changes

| Project | Add | Remove after legacy sunset |
|---|---|---|
| `frontend` | `firebase` (pin exact version tested with Expo SDK 54 / RN 0.81 / Hermes) | Nothing initially |
| `backend` | `firebase-admin` | `jsonwebtoken`, `bcryptjs`, `@types/jsonwebtoken`, `resend` (if Resend is only used for auth email) |
| Tests | Backend: `supertest`, `@types/supertest`; Frontend: `jest`, `jest-expo`, `@testing-library/react-native`, `@types/jest` | — |

`@react-native-async-storage/async-storage` is already installed, so Firebase persistence needs no new native dependency. Expo Go and the current development build can both run the JS SDK for email/password.

### Environment variables

Frontend — public config, safe to embed, but supplied through EAS:

```text
EXPO_PUBLIC_FIREBASE_API_KEY
EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN
EXPO_PUBLIC_FIREBASE_PROJECT_ID
EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET
EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID
EXPO_PUBLIC_FIREBASE_APP_ID
```

Backend — secrets:

```text
AUTH_MODE=legacy|dual|firebase
FIREBASE_PROJECT_ID
FIREBASE_CLIENT_EMAIL
FIREBASE_PRIVATE_KEY
# or a single base64-encoded service-account JSON
FIREBASE_SERVICE_ACCOUNT_BASE64
```

`backend/src/config/env.ts` currently requires every key at import time. Make Firebase keys conditionally required based on `AUTH_MODE`, and keep `JWT_SECRET` while legacy/dual mode exists because the legacy email-verification and reset services also use it as an HMAC key.

`frontend/.easignore` excludes `.env`; therefore EAS builds must receive these values through EAS environment variables/secrets, not a committed file.

---

## 2. Firebase JS SDK Integration — Expo Frontend

Create `frontend/src/services/firebase.ts` as the single initialization point:

```ts
import { getApp, getApps, initializeApp } from 'firebase/app';
import {
  initializeAuth,
  getAuth,
  getReactNativePersistence,
} from 'firebase/auth';
import AsyncStorage from '@react-native-async-storage/async-storage';

const firebaseConfig = {
  apiKey: process.env.EXPO_PUBLIC_FIREBASE_API_KEY!,
  authDomain: process.env.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN!,
  projectId: process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID!,
  storageBucket: process.env.EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET!,
  messagingSenderId: process.env.EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID!,
  appId: process.env.EXPO_PUBLIC_FIREBASE_APP_ID!,
};

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);

let auth;
try {
  auth = initializeAuth(app, {
    persistence: getReactNativePersistence(AsyncStorage),
  });
} catch {
  // Guards against Fast Refresh / duplicate module initialization.
  auth = getAuth(app);
}

export { app, auth };
```

Notes:

- Explicit persistence is required. Without `getReactNativePersistence`, React Native falls back to in-memory auth state and users are signed out on every cold start.
- `getReactNativePersistence` must be imported from the SDK entry point that supports React Native for the pinned Firebase version. Validate this against the exact installed version; do not mix Firebase major versions.
- Keep all Firebase calls behind `auth.service.ts` wrappers so screens and tests are not coupled to SDK details.
- Use `onAuthStateChanged` for session identity and `onIdTokenChanged` for token rotation.
- Call `getIdToken(true)` after email verification and after any sensitive account change to force refreshed claims.
- For local development and tests, connect to the Auth emulator before any auth operation:
  ```ts
  connectAuthEmulator(auth, 'http://localhost:9099', { disableWarnings: true });
  ```
- Firebase client config values are public by design. Restrict the API key by Android package/SHA and iOS bundle ID in Google Cloud, and keep authorized domains tight.

No `google-services.json` or `GoogleService-Info.plist` is required for the JS SDK email/password flow. Add those only if native Firebase modules are introduced later.

---

## 3. Firebase Admin SDK Integration — Express Backend

Create `backend/src/config/firebase.ts`:

```ts
import { cert, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { env } from './env';

if (!getApps().length) {
  initializeApp({
    credential: cert({
      projectId: env.FIREBASE_PROJECT_ID,
      clientEmail: env.FIREBASE_CLIENT_EMAIL,
      privateKey: env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n'),
    }),
  });
}

export const adminAuth = getAuth();
```

Recommendations:

- Prefer a single base64-encoded service-account JSON env var to avoid newline corruption in deployment platforms.
- Initialize once at module load, guarded by `getApps()`.
- Keep the Admin SDK strictly backend-only.
- Wrap all Firebase Admin calls in a small service layer (`src/services/firebase-auth.service.ts`) so middleware and tests can inject a verifier instead of hitting the network.
- For the emulator, set `FIREBASE_AUTH_EMULATOR_HOST=localhost:9099`; Admin SDK honors it and does not need real credentials.
- Add a startup health check that verifies Admin credentials in non-production or logs a clear error if configuration is missing. Do not fail the entire API for a transient Firebase outage in dual mode.

The backend is CommonJS with `esModuleInterop`; use the modular Admin SDK imports shown above. Confirm the installed `firebase-admin` major supports the project's Node runtime (current types indicate a modern Node 18+ environment).

---

## 4. Secure Firebase ID-Token Verification for REST Requests

Replace the current single `requireAuth` middleware with composed layers:

```text
authenticateFirebase   -> verify ID token, set req.firebase
loadMongoUser          -> find by firebaseUid, optionally require verified
requireAuth            -> [authenticateFirebase, loadMongoUser({ requireVerified: true })]
requireFirebaseAccount -> [authenticateFirebase, loadMongoUser({ requireVerified: false })]
requireFirebaseToken   -> [authenticateFirebase]  // registration/profile completion
```

Why the split: registration and email-verification sync happen before a verified Mongo user exists. The current `requireAuth` rejects unverified users, so those endpoints cannot use it.

Core verification:

```ts
const decoded = await adminAuth.verifyIdToken(token, checkRevoked);

const user = await User.findOne({ firebaseUid: decoded.uid })
  .select('isVerified email')
  .exec();

if (!user) {
  return res.status(404).json({
    message: 'Profile not found',
    code: 'PROFILE_NOT_FOUND',
  });
}

if (!decoded.email_verified || !user.isVerified) {
  return res.status(403).json({
    message: 'Please verify your email.',
    code: 'EMAIL_NOT_VERIFIED',
  });
}

req.user = { userId: user._id.toString(), firebaseUid: decoded.uid };
```

Rules:

- **Never trust `firebaseUid`, `userId`, or email from the request body.** Derive all identity from the verified token.
- Keep `req.user.userId` as the Mongo `_id` string. Every controller continues to work unchanged.
- Extend `backend/src/types/express.d.ts` with `firebaseUid` and optionally `email`, but do not require controllers to use them.
- Decide `checkRevoked` policy explicitly:
  - `true` adds a Firebase lookup per request but matches the current `authVersion` revocation guarantee.
  - `false` is faster; revoked tokens remain valid until expiry (up to 1 hour).
  - A short-lived in-process revocation cache per UID is a reasonable middle ground if latency becomes a problem.
- Map Admin errors carefully:
  - `auth/id-token-expired` → 401 `TOKEN_EXPIRED`
  - `auth/id-token-revoked` → 401 `SESSION_REVOKED`
  - `auth/argument-error` / malformed token → 401
  - `auth/user-not-found`, `auth/internal-error`, project configuration failure → 503, not 401
- Do not return raw Firebase error messages to clients.
- Keep `/health` unauthenticated.
- `GET /auth/me` should use `requireFirebaseAccount` (allow unverified) so the app can render the verification gate. All other protected routes keep `requireAuth`.

For dual mode, accept both token families:

```ts
// Detect without trusting: legacy payloads have `userId`/`tokenVersion`;
// Firebase ID tokens have the Firebase issuer/audience.
```

Route to the legacy verifier or the Firebase verifier, then produce the same `req.user.userId`. Never accept a legacy JWT after the legacy cutover flag is disabled.

---

## 5. Socket.IO Authentication with Firebase ID Tokens

### Backend

Replace the body of `backend/src/sockets/socketAuth.middleware.ts`:

```ts
const decoded = await adminAuth.verifyIdToken(token, true); // revocation check
const user = await User.findOne({ firebaseUid: decoded.uid })
  .select('isVerified')
  .exec();

if (!user) return next(new Error('PROFILE_NOT_FOUND'));
if (!decoded.email_verified || !user.isVerified) {
  return next(new Error('EMAIL_NOT_VERIFIED'));
}

socket.userId = user._id.toString(); // Mongo ID — preserves all existing handlers
socket.firebaseUid = decoded.uid;
next();
```

Keep `AuthenticatedSocket.userId` as the Mongo ID. `presence.socket.ts`, `notification.socket.ts`, and `message.socket.ts` all depend on that value, and the existing socket tests inject a `userId` and assert room names and broadcasts. This is the lowest-risk integration point.

### Client

`frontend/src/context/SocketContext.tsx` currently captures the token once. Change it to:

- Fetch a fresh token with `auth.currentUser.getIdToken()` when creating the socket.
- Set `socket.auth = { token }` before connecting.
- Subscribe to `onIdTokenChanged` and reconnect when the token rotates.
- On `connect_error` caused by auth (`TOKEN_EXPIRED`, `SESSION_REVOKED`, `EMAIL_NOT_VERIFIED`), refresh the token once and retry; otherwise surface the error.
- Disconnect on logout.

### Token-expiry policy for long-lived connections

Socket.IO middleware runs only at handshake. A connected socket can outlive its ID token. Choose one:

1. **Reconnect on token rotation** (simplest): client refreshes every ~50 minutes or on `onIdTokenChanged`, then reconnects.
2. **Explicit re-auth event**: client emits `auth:refresh` with a new token; server verifies and updates the socket record.
3. **Periodic server revalidation**: server keeps a timer per socket and disconnects after token expiry.

Recommendation: option 1 for the first release, with an explicit `auth:refresh` event added later if reconnects prove disruptive.

Also add a handshake rate limit per IP. The current socket layer has none beyond token validity.

---

## 6. Mapping Firebase UIDs to Mongo Users Without Changing `_id`

### Schema change

In `backend/src/models/User.ts`:

```ts
firebaseUid?: string;   // unique, sparse
passwordHash?: string;  // make optional
legacyAuth?: boolean;   // true while bcrypt login remains possible
authMigratedAt?: Date;
```

Schema fields:

```ts
firebaseUid: {
  type: String,
  unique: true,
  sparse: true, // existing unlinked users are allowed
  index: true,
},
passwordHash: {
  type: String,
  required: false,
  select: false,
},
```

Keep `_id` untouched. Add the unique sparse index through a controlled migration, not just Mongoose auto-indexing, so production index creation does not surprise startup.

### UID strategy

Two valid options:

- **Deterministic UID during import:** set Firebase `uid` to `user._id.toString()`.
  - Pros: no mapping ambiguity, easy reconciliation, the first backfill is trivial.
  - Cons: Firebase UID exposes an internal identifier (Mongo IDs are already exposed in API responses).
- **Firebase-generated UID:** let Firebase create UIDs, store each result in `firebaseUid`.
  - Pros: decoupled identifiers.
  - Cons: requires a mapping write and reconciliation step.

Recommendation: use deterministic UIDs for the legacy import, but treat `firebaseUid` as the invariant everywhere. Do not write application logic that assumes UID format. New Firebase-only users can have generated UIDs; the field lookup handles both.

### Linking rules

- A Mongo user may have exactly one `firebaseUid`.
- Never auto-link a Firebase account to a Mongo user by email unless `decoded.email_verified === true` **and** the Mongo record is unlinked or already points to the same UID.
- If a Mongo user already has a different `firebaseUid`, return `409 ACCOUNT_LINK_REQUIRED` and alert; do not silently relink.
- If another Mongo user has the UID, block the operation.
- If Firebase has an existing user with the same email but a different UID, do not create a duplicate; fetch by email and route through support/linking.
- Never accept a UID from the client body.

### API contract preservation

`toSafeUser()` should keep returning `id` as the Mongo `_id`. Do not expose `firebaseUid` unless a concrete client need exists. `frontend/src/utils/normalize.ts` already maps `_id || id`, so existing screens and service types remain valid.

---

## 7. Registration, Verification, Login, Logout, and Password Reset

### Flow comparison

| Flow | Current | Firebase target |
|---|---|---|
| Register | One backend call; bcrypt hash; Resend 6-digit code | Client creates Firebase user, sends Firebase verification; backend creates Mongo profile using verified token |
| Verify | POST 6-digit code; backend returns JWT | Firebase verification link; client `reload()` + `getIdToken(true)`; backend syncs `isVerified` |
| Login | POST email/username + password; backend returns JWT | Resolve identifier if needed; `signInWithEmailAndPassword`; fetch Mongo profile with ID token |
| Logout | Remove AsyncStorage token | `signOut(auth)`; clear legacy token; optional server-side token revocation |
| Forgot password | Backend generates Resend link with custom token | Firebase `sendPasswordResetEmail`, or backend generates link via Admin SDK and sends with Resend |
| Reset password | Custom token endpoint updates bcrypt hash | `verifyPasswordResetCode` + `confirmPasswordReset`, or backend proxy |
| Resend verification | Custom cooldown + code | `sendEmailVerification` + client cooldown |

### Registration design

Recommended order:

1. Client validates username/email/password and calls a new username-availability endpoint.
2. `createUserWithEmailAndPassword`.
3. `sendEmailVerification` with `ActionCodeSettings`.
4. `POST /api/auth/register` with the ID token plus `username` and `displayName`; backend:
   - verifies the token and derives `uid`/email,
   - revalidates username uniqueness and format,
   - creates `User { firebaseUid, email, username, displayName, isVerified: false }`,
   - is idempotent if the profile already exists.
5. If the Mongo profile creation fails after Firebase signup, the client should call `deleteUser` (recent login makes this possible) or the backend should expose a cleanup/retry path. Add a reconciliation job for orphaned Firebase users.

Make `POST /auth/register` idempotent and return `409` for username conflicts. Do not create the Mongo user before Firebase, because then you cannot know the UID without an extra round trip.

### Email verification

Firebase sends a **link**, not a six-digit code. The current `VerifyEmailScreen` must change to:

- "Check your inbox" state with the email address.
- "Resend email" with a 60-second client cooldown.
- "I've verified" action that calls `user.reload()`, checks `user.emailVerified`, calls `getIdToken(true)`, and then fetches `/auth/me`.
- If the app is opened via the verification continue URL, run the same check automatically.

Because Firebase verification links open a browser, the continue URL should route back to the app via `studentscentre.app` universal/app links. Add `/verify-email` and `/reset-password` to the existing associated domains and Android intent filters; currently only `/posts` is configured.

If a six-digit code is a hard product requirement, that requires Identity Platform/custom flow and should be treated as a separate scope item. The standard JS SDK does not provide code-based verification.

### Login

- If the identifier contains `@`, call `signInWithEmailAndPassword` directly.
- Otherwise resolve username to email via the new backend endpoint, then sign in.
- If `user.emailVerified === false`, do not treat this as a failed login; keep the Firebase session, route to the verification gate, and block protected API calls server-side.
- Fetch the Mongo profile through `/auth/me`.
- If the token is valid but no Mongo profile exists, return `PROFILE_NOT_FOUND` and route to profile completion/registration rather than creating a duplicate.

`RootNavigator.tsx` currently switches on `user` and `onboardingComplete`. Add an explicit `!user.isVerified` branch and ensure `VerifyEmail` is available in both the unauthenticated and authenticated stacks.

### Logout

- `signOut(auth)` clears local persistence and refresh token.
- Remove the legacy `authToken` key as a one-time cleanup.
- Optionally add `POST /api/auth/logout-all` that calls `revokeRefreshTokens(uid)` for "sign out everywhere" and compromised-account flows.
- Socket cleanup already happens on disconnect and on the `SocketContext` state change.

### Password reset

Two viable approaches:

**A. Client-driven Firebase reset (simpler)**

- `sendPasswordResetEmail(auth, email, actionCodeSettings)`.
- Deep link carries `oobCode`; app calls `verifyPasswordResetCode` then `confirmPasswordReset`.
- On success, `signOut`, revoke tokens server-side, navigate to Login.
- `ResetPasswordScreen` changes from `route.params.token` to an `oobCode`/`mode` parser. `App.tsx` linking config must map the query parameters.

**B. Backend-generated link + Resend (preserves branding and email templates)**

- `POST /auth/password-reset/request` calls `adminAuth.generatePasswordResetLink(email, actionCodeSettings)` and sends the returned link through Resend. Keep the generic response to avoid account enumeration.
- The link lands on the Firebase action handler or a backend redirect that opens the app with `oobCode`.
- The app still completes the reset with `verifyPasswordResetCode`/`confirmPasswordReset`, or the backend verifies the code through Identity Toolkit REST and updates the user with the Admin SDK.

Recommendation: **A** for the first release unless branded email is mandatory. Add **B** if Resend templates and deliverability are a product requirement.

After any password change/reset, call `revokeRefreshTokens` and update the Mongo `authVersion` if dual mode requires it.

---

## 8. Existing Users and Password Migration Options

### Recommended: bulk import bcrypt hashes

Firebase Admin SDK supports importing users with bcrypt password hashes. This preserves existing passwords and is the least disruptive path.

Create a one-off backend script, not an HTTP endpoint:

```text
backend/scripts/migrate-firebase-users.ts
  --dry-run
  --limit=N
  --batch=500
  --project=staging
```

Steps:

1. **Inventory first.** Count users, check for duplicate normalized emails/usernames, missing emails, unverified users, and bcrypt hash formats (`$2a$`, `$2b$`, `$2y$`, cost factor). Reject or flag anything unusual.
2. **Read with `+passwordHash`** because the field is `select: false`.
3. **Build import records**:
   ```ts
   {
     uid: user._id.toString(), // optional deterministic UID
     email: user.email,
     emailVerified: user.isVerified,
     displayName: user.displayName,
     passwordHash: Buffer.from(user.passwordHash).toString('base64'),
     // no passwordSalt for bcrypt; the hash embeds the salt
   }
   ```
4. **Import in batches** (Admin SDK allows up to 1000 records per call; use 500 to make retries safer):
   ```ts
   await adminAuth.importUsers(records, {
     hash: { algorithm: 'BCRYPT' },
   });
   ```
   Verify the exact `UserImportOptions` signature against the installed Admin SDK version. Bcrypt hashes are base64-encoded in the import payload.
5. **Backfill `firebaseUid`** from the import result, with `findOneAndUpdate` guarded by `firebaseUid: { $exists: false }`.
6. **Dry run on staging**, then a small production sample (5–10 users) with real login tests before the full batch.
7. **Reconcile counts**: Mongo users, Firebase users, linked users, import errors. Persist an error report, never password hashes or plaintext.
8. **Make the script idempotent**: skip users already linked; if a Firebase account exists with the same email but different UID, report it instead of overwriting.

### Alternatives

- **Lazy migration on first login:** backend verifies the legacy bcrypt password, creates/updates the Firebase user, and issues a custom token. This keeps plaintext passwords on the server temporarily and adds a complex bridge. Use only as a fallback for users missed by the import.
- **Forced password reset:** import users without passwords and send reset links. Simplest and safest, but disruptive. Not recommended for this project's size unless the import has irreconcilable hash issues.

### Critical rollback caveat

Firebase does not export password hashes. Once a user changes their password in Firebase, the Mongo bcrypt hash is stale. If you roll back to legacy login after that point, those users cannot sign in with their new password. Mitigations:

- Keep the cutover/rollback window short.
- Disable password changes in the new app during the dual window, or proxy password changes through the backend so Mongo gets a fresh bcrypt hash.
- Or force a password reset on rollback.
- Or force a minimum app version and retire legacy auth before enabling password changes.

This is the single biggest migration risk and should be an explicit product decision.

---

## 9. Username-Based Login Compatibility

Firebase email/password requires an email. To preserve the current "email or username" UX:

1. Add `POST /api/auth/resolve-identifier` (rate-limited) that accepts an identifier and returns the account email only when an eligible account exists.
2. In `LoginScreen`, detect whether the input contains `@`. If not, resolve it first, then call `signInWithEmailAndPassword`.
3. Normalize both email and username to lowercase; the Mongo schema already lowercases both.

Example:

```ts
const identifier = String(req.body.identifier || '').trim().toLowerCase();
const user = await User.findOne({
  $or: [{ email: identifier }, { username: identifier }],
  isVerified: true,
}).select('email');

// Return a uniform response to reduce enumeration.
```

Security considerations:

- This endpoint enables **account enumeration** (mapping a username to an email). Mitigate with strict rate limits, generic responses, App Check, and monitoring.
- Do not return profile data, only the minimum needed for sign-in.
- If enumeration is unacceptable, switch to **email-only login** and keep usernames as display handles. This is the most Firebase-native option.
- A custom-token endpoint where the backend checks the password would preserve username login without exposing email, but it moves password handling back to your server and defeats the primary benefit of Firebase client auth. Not recommended unless required.

Username changes are not currently supported in the app. If added later, keep them unique and update the resolver mapping; Firebase has no concept of username, so Mongo remains authoritative.

---

## 10. Frontend AuthContext, API Interceptors, and Session Persistence

### AuthContext redesign

Current state: `user`, `token`, `isLoading`, plus login/register/verify/logout. New state:

```ts
firebaseUser: FirebaseUser | null;
user: User | null;          // Mongo profile
token: string | null;       // kept for SocketContext, refreshed on rotation
isLoading: boolean;
```

Lifecycle:

1. `onAuthStateChanged` fires after Firebase restores persistence.
2. If a Firebase user exists, call `/auth/me` with a fresh token to load the Mongo profile.
3. If no Firebase user, clear `user` and `token`.
4. Subscribe to `onIdTokenChanged` to keep `token` current for sockets.
5. On logout, clear Firebase state and legacy `authToken`.

Keep a distinction between:

- **definitive auth failure** (401/403) → sign out and clear state;
- **network/offline failure** → keep the cached profile if available, show retry, do not force logout.

The current `restoreSession` clears the user on any non-401 error. That will be more visible on mobile networks after the Firebase migration; improve it.

### Registration and verification functions

- `register(username, email, password, displayName)`:
  `createUserWithEmailAndPassword` → `sendEmailVerification` → `POST /auth/register` with ID token.
- `verifyEmail()`:
  no code argument; `firebaseUser.reload()` → check `emailVerified` → `getIdToken(true)` → `fetchCurrentUser()`.
- `resendVerification()`:
  `firebaseUser.sendEmailVerification(actionCodeSettings)` with a client cooldown.
- `refreshUser()`:
  `getIdToken(true)` then `/auth/me`.

### API interceptor

Replace the AsyncStorage token read in `frontend/src/services/api.ts`:

```ts
api.interceptors.request.use(async (config) => {
  const token = await auth.currentUser?.getIdToken();
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});
```

Response handling:

- On 401, attempt **one** forced refresh (`getIdToken(true)`) and retry the original request once.
- If the retry still fails, sign out and let the navigation gate return to Login.
- On 403 `EMAIL_NOT_VERIFIED`, route to the verification screen rather than signing out.
- Avoid infinite retry loops and avoid importing navigation into the API layer; expose an auth event/callback that `AuthContext` or `RootNavigator` observes.

### Session persistence

- Firebase persists the auth user in AsyncStorage. This replaces the legacy `authToken` key.
- On first launch after upgrade, remove the legacy `authToken` once; do not keep dual token reads longer than necessary.
- `expo-secure-store` is installed but currently unused. Firebase's auth object is larger than typical SecureStore limits, and its persistence adapter expects AsyncStorage. Do not switch to SecureStore without a chunked custom adapter and a migration plan.
- `SocketContext` should consume the token from AuthContext or directly from `auth.currentUser`; keep one source of truth to avoid stale-token sockets.

### Navigation and deep links

- `RootNavigator`: gate on `user`, `isVerified`, and `onboardingComplete` in that order.
- `VerifyEmail` must be reachable from the authenticated stack when the email is unverified.
- `App.tsx` linking config: parse `reset-password` query parameters (`mode`, `oobCode`) and optionally `verify-email`.
- `app.json`: add `/reset-password` and `/verify-email` to iOS associated domains and Android intent filters. The current Android filter only handles `/posts`.
- `ResetPassword` route params change from `{ token?: string }` to something like `{ oobCode?: string; mode?: string }`.

---

## 11. Security, Rate Limiting, Error Handling, and Account-Linking Risks

### Token and identity security

- Verify every REST and socket token with the Admin SDK; never decode without verification.
- Do not accept UID, email, or Mongo ID from request bodies as identity.
- Decide and document the `checkRevoked` policy.
- Enforce `email_verified` and Mongo `isVerified` consistently.
- Handle disabled Firebase users: `verifyIdToken` does not necessarily reject a disabled user's existing token, so check the Admin user record or treat `auth/user-disabled` on sign-in explicitly.
- Rotate service-account keys; store them in a secret manager; never log them.
- Never log ID tokens, refresh tokens, passwords, or full service-account JSON.
- Tighten CORS: replace `app.use(cors())` with an allowlist and replace socket `origin: '*'` with the allowed app/web origins.
- Keep Helmet; add HSTS in production.
- Consider App Check for the API and Auth abuse protection before public launch.

### Rate limiting

Current limits are per-IP, 15-minute windows: register 10, login 10, verify 8, resend 4, reset request 5, reset complete 8. Keep this style for new endpoints:

| Endpoint | Suggested limit |
|---|---|
| `/auth/resolve-identifier` | 10 per 15 min per IP + per-identifier counter |
| `/auth/register` (profile creation) | 10 per 15 min |
| `/auth/me` | normal authenticated traffic; no auth-specific limit |
| `/auth/logout-all` | 5 per hour |
| Socket handshake | 20 per minute per IP |
| Username availability | 30 per 15 min |

Important: login now happens client → Firebase, so Express rate limiting no longer covers password attempts. Firebase provides some abuse protection and quotas, but if strict lockout is required, you need App Check, Identity Platform protections, or a backend auth proxy. Do not assume the existing `loginRateLimit` protects the new login path.

Also note the existing rate limiter uses the default in-memory store. For multiple backend instances, move to a shared Redis store.

### Error handling

Client-side Firebase error mapping (never show raw codes):

- `auth/invalid-credential` → "Incorrect email/username or password."
- `auth/user-disabled` → "This account has been disabled."
- `auth/too-many-requests` → "Too many attempts. Try again later."
- `auth/network-request-failed` → "Check your connection and try again."
- `auth/email-already-in-use` → "An account with this email already exists."
- `auth/weak-password` → password policy message.
- `auth/requires-recent-login` → re-authenticate before sensitive changes.
- `auth/invalid-action-code`, `auth/expired-action-code` → request a new reset link.

Server-side mapping:

- Keep 401 for missing/invalid/expired/revoked tokens.
- Keep 403 for unverified or disabled accounts.
- Use 503 for Firebase/Admin outages, not 401.
- Improve `error.middleware.ts`: it currently returns `err.message` directly, which can leak internals. Return generic messages and log a correlation ID.
- Preserve the existing `toSafeUser` shape so mobile clients do not break.

### Account-linking risks

- **Email takeover:** never link solely because an email string matches. Require `email_verified` and a proven ownership flow.
- **Duplicate accounts:** Firebase enforces email uniqueness, Mongo enforces its own unique email index. When a user changes email in Firebase, update Mongo only after verification and handle `E11000` duplicate-key errors.
- **UID mismatch:** if a Mongo user already has a different `firebaseUid`, block and require support intervention.
- **Orphaned profiles:** token valid but no Mongo user → `PROFILE_NOT_FOUND`; route to completion, do not create silently on every request.
- **Orphaned Firebase users:** registration/profile creation failure → cleanup job or client `deleteUser`.
- **Username squatting:** preflight availability plus the existing unique index; handle the race with 409.
- **Password changes and legacy fallback:** see the rollback caveat in section 8.
- **Deleted accounts:** not currently implemented; if added, delete both Firebase and Mongo records and remove the UID mapping.

---

## 12. Required Automated Tests and Rollback Strategy

### Backend tests

Keep the existing `node:test` style. The current `test` script hardcodes four files; update it to discover the expanded suite, for example `node --test .test-dist/tests`.

Add:

1. **Token verifier unit tests** with an injected mock:
   - valid verified token
   - expired token
   - revoked token
   - wrong audience/project
   - malformed token
   - unverified email
   - disabled user
   - unknown `firebaseUid`
2. **`requireAuth` / `requireFirebaseAccount` tests**:
   - missing/malformed Authorization header → 401
   - valid Firebase token + linked verified user → 200 and correct `req.user.userId`
   - unverified → 403
   - no Mongo profile → 404
   - Admin outage → 503
   - dual mode: legacy JWT still accepted, Firebase token accepted
3. **Registration/profile tests**:
   - idempotent profile creation
   - username conflict → 409
   - email/UID derived from token, not body
   - orphan handling
4. **Identifier resolver tests**:
   - email path, username path, unknown identifier, rate limiting, case normalization.
5. **Socket auth tests**:
   - valid token sets Mongo `userId` and joins rooms
   - expired/revoked/unverified rejected
   - existing message socket tests still pass unchanged
   - re-auth/token-refresh behavior if implemented
6. **Migration script tests**:
   - dry-run report
   - idempotent re-run
   - bcrypt hash fixture import (staging/emulator)
   - batch error handling
   - count reconciliation
7. **Security tests**:
   - unverified-email linking blocked
   - UID mismatch blocked
   - token from another project rejected
   - revoked session rejected after password reset

Use `supertest` for HTTP tests and mock the Admin SDK service layer. For database-backed integration tests, use a staging database or `mongodb-memory-server`; keep unit tests fast and network-free.

### Frontend tests

There is currently no frontend test runner. Add `jest-expo` + `@testing-library/react-native` and mock `firebase/auth`:

- `AuthContext`: restore session, login success, unverified gate, register→verify, logout, 401 retry, network-error behavior.
- `api.ts`: token attachment, single refresh-and-retry on 401, no retry loop, 403 verification handling.
- Deep-link parsing: `mode=resetPassword&oobCode=...`.
- `ResetPasswordScreen`: invalid/expired code, successful reset, sign-out afterward.
- `LoginScreen`: email path vs username-resolution path.
- `SocketContext`: token refresh triggers reconnect, reconnect stops on logout.

### End-to-end smoke suite

Use a staging Firebase project and the Auth emulator where possible:

1. New user registration → verification email → verified login → `/auth/me`.
2. Existing imported user logs in with the old password.
3. Username login resolves to the correct account.
4. Socket connects with a Firebase token and receives messages/presence.
5. Forgot password → reset link → new password → login.
6. Revoked token is rejected.
7. Dual-mode legacy login still works for an old client.

### Rollback strategy

Use a backend feature flag:

```text
AUTH_MODE=legacy   // current behavior only
AUTH_MODE=dual     // accepts legacy JWT and Firebase ID tokens; both login endpoints active
AUTH_MODE=firebase // Firebase only; legacy endpoints return 410
```

Deployment order:

1. **Backend dual mode** with legacy paths untouched.
2. **Schema/index changes** (additive only).
3. **Migration dry run**, then production import/backfill.
4. **Frontend Firebase release** behind a client flag.
5. **Monitor**, then flip `AUTH_MODE=firebase`.
6. **Retain legacy code and collections** for a 30-day rollback window or until adoption thresholds are met.

Rollback rules:

- Flip `AUTH_MODE` back to `dual` or `legacy`; no database restore is required for the flag itself.
- Keep `passwordHash`, `authVersion`, `EmailVerification`, `EmailVerificationReservation`, `PasswordReset`, and `PasswordResetReservation` until the window closes.
- Do not delete or rewrite Mongo `_id` values.
- Take a Mongo snapshot before the backfill and before enabling Firebase-only mode.
- Keep Firebase users intact during rollback; deleting them breaks new clients.
- Run a rollback drill in staging, including old-app login and new-app login.
- **Password caveat:** users who changed passwords in Firebase cannot use legacy bcrypt login. Prevent this with a forced app upgrade, a proxy for password changes, or an accepted forced reset on rollback.

Monitoring/rollback triggers:

- login success rate drops below an agreed threshold
- registration/verification completion rate drops
- 401/403 or 5xx spikes
- socket auth failures spike
- migration error count exceeds a small threshold
- Firebase/admin latency or outage

---

## Delivery Phases and Acceptance Criteria

| Phase | Work | Exit criteria |
|---|---|---|
| 0 | Inventory users/hashes, create staging Firebase project, define flags and metrics | Dry-run report and rollback plan approved |
| 1 | Backend Admin SDK, verifier service, dual-mode middleware, tests | Legacy tests pass; Firebase tokens verify in shadow mode |
| 2 | `firebaseUid` schema/index, migration script, staging import | Sample imported users log in successfully |
| 3 | Frontend Firebase SDK, AuthContext, API interceptor, screens, socket refresh | New-app E2E passes against staging |
| 4 | Production import/backfill | 100% linked or documented exceptions; counts reconciled |
| 5 | Release frontend, monitor, flip to Firebase-only | Error rates stable; legacy login adoption below threshold |
| 6 | Remove legacy deps/services/collections | Rollback window closed; backups retained |

**Do not** remove `jsonwebtoken`, `bcryptjs`, legacy collections, or legacy endpoints until phase 6.

---

## Open Decisions to Confirm Before Implementation

1. **Password-reset email:** Firebase-native email or backend-generated link sent through Resend.
2. **Firebase UID strategy:** deterministic Mongo `_id` for imports, or generated UIDs everywhere with stored mapping.
3. **Legacy app support window:** keep dual mode for how many releases/months, and whether to force a minimum version.
4. **Username login:** accept the email-enumeration tradeoff with rate limits, or switch to email-only.
5. **`checkRevoked`:** every request, sensitive endpoints only, or cached.
6. **Password-change compatibility:** proxy through backend to keep bcrypt fresh, or accept forced reset on rollback.
7. **Custom SMTP/branded email:** base Firebase Auth vs Identity Platform.
8. **App Check:** now or after cutover.
