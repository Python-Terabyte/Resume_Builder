# AI Gateway — Phase 0 Changes (security & test foundations)

Scope: Phase 0 only. No KMS, provider adapters, personal API-key connections, OAuth, organizations
or AI settings UI. Nothing here has been committed, pushed or deployed.

## 1. What changed and why

| Area | Change | Files |
|---|---|---|
| Password reset OTP | `crypto.randomInt` instead of `Math.random`; OTP stored only as keyed HMAC; max 5 attempts, then the reset session is destroyed; Firestore doc id is a keyed hash of the email (no raw email, no plaintext code) | `forgot-password/route.ts`, `verify-reset-code/route.ts` |
| Reset race condition | `verify-reset-code` now returns a single-use `resetToken`; `reset-password` requires it. Previously anyone who knew the email could call `reset-password` right after the real user verified their code | `verify-reset-code`, `reset-password`, `AuthGate.tsx` |
| Account enumeration | Rate limits are applied before the account lookup and identically for every address; the old 429 only fired for existing accounts. Delivery failures are no longer surfaced | `forgot-password/route.ts` |
| After reset | Refresh tokens revoked; email marked verified (mailbox control proven) | `reset-password/route.ts` |
| Signup | Email normalised/validated, password policy (8–128 chars), IP rate limit, accounts created `emailVerified: false`, verification link emailed, no raw error leakage | `signup/route.ts` |
| Email verification | New single-use 24 h link (token stored hashed). Existing unverified users get a link at their next sign-in (max 1/day) | `lib/email-verification.ts`, `verify-email/route.ts`, `auth-options.ts` |
| Invitation auto-accept | Now requires a **verified** email (previously any signed-up address inherited pending invitations) | `auth-options.ts` |
| Google sign-in | Requires `email_verified`; unverified password accounts with the same email are verified **and their password invalidated + sessions revoked** (closes pre-registration takeover) | `auth-options.ts` |
| Sign-in throttling | 10 attempts / 15 min per account and 30 / 15 min per IP before calling Firebase (fails open) | `auth-options.ts` |
| Shared foundations | App-independent `src/lib/security/`: `crypto`, `ratelimit` (store interface + Firestore backend), `guard` (session, body parsing, rate-limit helpers), `validation`, `redact` | `src/lib/security/*` |
| AI endpoint | Action/tone whitelist (the old `default` branch that forwarded raw content is gone), JSON/size validation, per-user and global request limits, upstream abort on client disconnect, 55 s upstream timeout, provider failures before the first byte return a real HTTP status, mid-stream failures error the stream instead of looking like success, provider errors are sanitised | `reports/ai/route.ts`, `lib/report-ai-prompts.ts`, `ReportBuilder.tsx` (`useAI` read-error message only) |
| Contact form | IP rate limit, input caps, HTML-escaped name/email, no raw error leakage | `contact/route.ts`, `mailer.ts` |
| Headers | `nosniff`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy`, `Permissions-Policy`, HSTS (1 year, no preload/subdomains), CSP limited to `frame-ancestors/base-uri/object-src` | `next.config.js` |
| Tooling | Vitest, Playwright, Firebase emulator config, ESLint config, GitHub Actions | see §5 |

## 2. Behaviour changes users/operators will notice

1. **Password length**: new passwords (signup, reset) need 8+ characters (was 6). Sign-in is unchanged, so existing 6–7 character passwords still work.
2. **Password reset in flight during deploy**: users between "code verified" and "set new password" must restart (the old client has no `resetToken`).
3. **Old reset documents** (`passwordResets/{rawEmail}`, plaintext code) are orphaned and expire; the new flow deletes the legacy doc for an email when it issues a new code.
4. **Existing users are not blocked** from signing in while unverified. They receive a verification email on sign-in (≤ 1/day). Until verified, **pending document invitations are not auto-accepted**; they can still accept via the invitation link route.
5. **Google sign-in** is refused if Google reports the email as unverified. If it links to an *unverified password account*, that account's password is reset (user can use "Forgot password").
6. **Rate limits** now exist on signup, contact, sign-in, password reset and AI. When the limiter backend is unreachable, AI/signup/reset fail closed (429); sign-in fails open.
7. **AI**: unknown `action`/`tone` → 400; > 1 MB body → 413; per-user default 10/min and 100/day, global 2000/day (env-configurable, see `.env.local.example`). Clients that abort now actually stop the upstream request.
8. `signup` no longer returns the Firebase error `code` in its JSON.

## 3. Security risks / limits that remain

- **Spending limits are request-count limits.** Dollar-based per-user/global limits need usage tracking (gateway Phase 2). `max_tokens` (1500) × request caps bounds spend but is not a currency cap.
- **Client IP trust.** `X-Forwarded-For` is only reliable behind a proxy that overwrites it. Hosting is unconfirmed, so per-IP limits could be rotated by a client; per-email/per-user limits are always applied alongside.
- **Firestore-backed limiter** adds a read/write per limited request and the global AI counter is a single hot document (~1 write/s sustained). Fine at current volume; swap to Redis/KV via `setRateLimitStore()` if traffic grows.
- **Email-verification links are GET** requests: mail scanners that prefetch links can consume the token (user then sees "invalid link" and can request another by signing in again).
- **No strict `script-src` CSP yet** (needs nonces; roll out as Report-Only first).
- **JWT sessions are not revocable** server-side (unchanged). `revokeRefreshTokens` affects Firebase tokens only.
- Signup still reveals "account already exists" (UX trade-off, now rate limited).
- Sign-in limiter keys on the submitted email; an attacker can lock a victim out of password sign-in for 15 min by spamming guesses (Google sign-in unaffected).

## 4. Manual configuration required (not done by this change)

1. **Firestore TTL policies** (Console → Firestore → TTL) on field `expiresAt` for collection groups `rateLimits`, `emailVerifications`, `passwordResets`. Without them old docs accumulate (they are ignored functionally).
2. **Deploy `firestore.rules`** (deny-all) *only after* confirming nothing uses the client SDK; the app uses Admin SDK only, which bypasses rules. This will overwrite whatever rules exist in the console.
3. Confirm **`ANTHROPIC_API_KEY`**, `NEXTAUTH_SECRET` (now also used to key HMACs: **rotating it invalidates in-flight reset codes/limiter keys**, harmless but note it), `NEXTAUTH_URL` (used to build verification links) and Resend (`RESEND_API_KEY`, `RESEND_FROM`) are set in production.
4. Optionally set `AI_RATE_LIMIT_PER_MIN`, `AI_RATE_LIMIT_PER_DAY`, `AI_GLOBAL_DAILY_LIMIT`.
5. **Confirm the production host** (only evidence is `@vercel/analytics`; no deploy config in repo) and whether it overwrites `X-Forwarded-For`. `maxDuration = 60` on the AI route must be within your plan's function limit.
6. Add GitHub repository settings for CI (branch protection is your decision). CI uses dummy secrets only.
7. Capacitor Android shell loads the production site: smoke-test sign-in/reset there after deploy.

## 5. Running the checks

```bash
npm run typecheck      # tsc --noEmit
npm run lint           # next lint (pre-existing style issues are warnings)
npm test               # Vitest unit + integration (no Java/emulator needed)
npm run test:emulator  # Firestore emulator tests (needs Java 11+ and firebase-tools)
npm run test:e2e       # Playwright smoke tests (dev server locally, production build in CI)
npm run build
```

## 6. Design notes for the later gateway

`src/lib/security/*` imports nothing BrandFox-specific except the Firebase Admin accessor
(`@/lib/firebase-admin`) used by the Firestore limiter; Report Builder prompts live separately in
`src/lib/report-ai-prompts.ts` so the future gateway stays free of product logic. Use
`guard.ts` helpers in every new route instead of re-implementing session/body/limit checks.
