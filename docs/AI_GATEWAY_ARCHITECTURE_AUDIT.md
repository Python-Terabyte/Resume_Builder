# BrandFox — AI Gateway Architecture Audit

**Date:** 2026-12-12 · **Scope:** audit only, no source/config/package changes · **Status:** awaiting owner approval

**Labels used:** **[FACT]** verified in repo · **[ASSUMPTION]** · **[REC]** recommendation / proposed change · **[OPEN]** unresolved question · **[UNVERIFIED]** not confirmed against a primary source.

**Verification limits [FACT]:** `node_modules/` is not installed in this checkout, so `tsc`, `next build`, and `next lint` were **not run**. No ESLint config exists (`.eslintrc*` absent), so `npm run lint` would launch Next's interactive setup. No secrets were read; `.env.local.example` was only inspected with values masked. Provider research was done through web search, and many results were secondary sources (news, blogs). Those items are marked [UNVERIFIED] and must be re-checked against the provider's own legal/docs pages before any commitment.

---

## 1. Executive summary

- BrandFox has **one** AI endpoint, `src/app/api/reports/ai/route.ts` (82 lines). It is Anthropic-only, uses a single platform-owned `ANTHROPIC_API_KEY`, and has no usage tracking, rate limiting, per-user billing, or audit trail. The only consumer is `useAI()` / `AIPanel` in `ReportBuilder.tsx`. The Resume Builder has no AI.
- **No organization / team / business / plan / billing concept exists** anywhere in code or Firestore. Business-owned connections require a new tenancy layer (orgs, memberships, roles). That is the largest piece of new work.
- Authentication is solid in structure (NextAuth JWT, Firebase uid in `session.user.id`), but **authorization is per-route and hand-rolled**, with no middleware, no shared guard, and no rate limiting except one OTP route. A gateway must introduce a shared guard.
- Firestore is **sufficient** for connections, policies, usage events and audit logs at this scale. A separate SQL database is not justified. Plaintext credential storage in Firestore is not acceptable, so envelope encryption with an external KMS is needed (Section 11).
- Subscription passthrough (the "use my ChatGPT Plus / Claude Pro" requirement) is **not uniformly possible**. Per search results, OpenAI has an approval-gated "Sign in with ChatGPT" plan-usage scope; Anthropic prohibits consumer-subscription OAuth in third-party products; Google subscription access is unconfirmed. Plan for **API key + OpenRouter OAuth first**, with subscription providers as gated, optional adapters.
- Recommended shape: **a module inside the existing Next.js app** (`src/lib/ai-gateway/`), not a microservice. Phase 0 is a pure refactor of the existing route behind the same URL and the same response format.

---

## 2. Verified current architecture [FACT]

| Item | Finding | Evidence |
|---|---|---|
| Framework | Next 15 App Router, React 18, TS strict, Tailwind 3.4 | `package.json`, `tsconfig.json` |
| Routes (pages) | `/`, `/login`, `/privacy`, `/workspace`, `/resumes`, `/resume/[resumeId]`, `/reports`, `/report`, `/report/[reportId]`, `/report/share/[shareId]` (`force-dynamic`), robots/sitemap | `src/app/**/page.tsx` |
| API routes | 25 `route.ts`: `auth/*` (5), `contact`, `documents/*` (10), `reports/*` (5 incl. `ai`), `resumes/*` (2) | `git ls-files` |
| Service layer | Thin helper modules in `src/lib/` (no DI, no classes): `document-permissions.ts`, `collaboration.ts`, `report-storage.ts`, `mailer.ts`, `firebase-admin.ts` | `src/lib` |
| Shared guard / middleware | **None.** `src/middleware.ts` absent; each route calls `getServerSession(authOptions)` itself | grep |
| Error handling | Ad-hoc. Most routes: `NextResponse.json({error}, {status})`. `ai/route.ts` returns `text/plain` `Response`. Some routes return raw `err.message` to the client (`reports/[id]`, `contact`, `forgot-password`) | route files |
| Streaming | Only in `ai/route.ts`: `ReadableStream` of UTF-8 text deltas (`text/plain`), client reads with `fetch` + `getReader()` | `ai/route.ts:60-81`, `ReportBuilder.tsx:6944-6962` |
| Runtime config | No `runtime`, `maxDuration`, or `dynamic` exports on API routes. Default Node runtime | grep |
| Tests | **None.** No test files, no test runner, no `test` script, no CI directory (`.github` absent) | find |
| Lint | `next lint` script but no ESLint config or deps | `package.json` |
| Hosting | **Not proven.** `@vercel/analytics` is imported in `layout.tsx` and docs mention Vercel Analytics, but there is no `vercel.json`, `.vercel`, or deployment doc. README has a "Deployment" heading (not analyzed in depth). Capacitor wraps `https://www.bfox.pro` as a remote URL | `layout.tsx`, `capacitor.config.ts` |
| Other | PWA via `@ducanh2912/next-pwa` with `aggressiveFrontEndNavCaching` | `next.config.js` |

**Where the gateway should live [REC]:** `src/lib/ai-gateway/` (server-only modules) plus thin route handlers under `src/app/api/ai/*`. Mark with `import 'server-only'` (package not present; adding it is a future dependency decision, or use a lint rule / naming convention).

---

## 3. Existing AI integration analysis [FACT]

**`src/app/api/reports/ai/route.ts`**
- Auth: `getServerSession` → 401 if no `session.user.id` (line ~41).
- Config check: 503 text if `ANTHROPIC_API_KEY` missing.
- Actions: `rewrite`, `exec-summary`, `insights`, `toc`. Prompts and model are chosen in `buildPrompt()`: Haiku (`claude-haiku-4-5-20251001`) for rewrite/toc/default, Sonnet (`claude-sonnet-4-6`) for exec-summary/insights. Model IDs are hardcoded and should be verified as current before reuse.
- Validation: only `content?.trim()`; `content.slice(0, 8000)`; `max_tokens: 1500`. **`action` is not validated** (unknown action falls to `default` and sends raw `content` to Haiku, an open pass-through). `tone` is interpolated directly into the prompt (prompt-injection vector, low impact). `req.json()` is not in try/catch.
- Streaming: iterates SDK events, enqueues `text_delta` only. **`finally { controller.close() }` swallows errors**: a mid-stream provider error closes the stream normally, so the client sees a truncated "success". No `abort`/`cancel` handler, so when the client aborts, the Anthropic request keeps running and billing.
- Usage: **none** captured (the SDK's final message usage is discarded). No logging, no per-user limits, so any signed-in user can drive unbounded spend on the platform key. Only guard is the 8000-char/1500-token cap per call.
- Document authorization: the route takes `content` from the client body. It does **not** check document access, which is fine today (content is client-supplied), but a gateway that fetches document content server-side must check `getDocumentAccess`.

**`ReportBuilder.tsx`** (8,857 lines)
- `useAI()` (`~6931`): `generate(action, content, tone)`, abort handling via `AbortController`, accumulates text, states `idle|loading|done|error`. Errors surface `await res.text()` directly.
- `AIPanel` (`~7021`): builds context (`buildReportContext`, `buildToCContext`, `buildBlockContext`), runs 4 actions, preview, **Apply / Copy / Discard (✕)**, tone selector. The "AI not configured" hint matches on the substring `'not configured'` in the error text, so **the error string is a contract**; the gateway must preserve it for the legacy path or the UI must be updated together.
- `ReportBuilder` renders `<AIPanel>` under `rightTab === 'ai'` (`~4775`).

**Environment:** `ANTHROPIC_API_KEY` is documented in `CLAUDE.md` but **missing from `.env.local.example`** (drift).

**Reusable / refactor / keep specific**
- Reuse: `useAI` transport logic, preview/Apply/Copy/Discard UX, abort pattern.
- Refactor: server route into gateway + adapter; capture usage; propagate abort; surface stream errors.
- Keep Report-Builder-specific: `buildPrompt` (task templates) and the `build*Context` functions. Prompts are product logic, not gateway logic. **[REC]** move them to `src/lib/ai-tasks/report.ts`.

**Compatibility [REC]:** keep `POST /api/reports/ai` with the identical request body and `text/plain` streaming response throughout migration. It becomes a thin wrapper that calls the gateway with a fixed "platform fallback" connection (Section 13).

---

## 4. Authentication and authorization assessment

**Facts**
- Providers: Google OAuth and Credentials (Firebase Identity Toolkit `signInWithPassword`) in `src/lib/auth-options.ts`. JWT session strategy. `jwt` callback maps to a Firebase uid (Google: look up or create user by email via Admin SDK; credentials: `user.id` = `localId`). `session.user.id = token.uid`.
- Client: `AuthContext.tsx` wraps `useSession`.
- No explicit `session.maxAge`, no explicit `secret` option in code (relies on `NEXTAUTH_SECRET` env). No `signIn` callback; Google account linking is by email without checking `email_verified` **[UNVERIFIED whether NextAuth's Google provider exposes it here; flag]**.
- `autoAcceptPendingInvitations` runs on every sign-in `jwt` callback, using an email-keyed `collectionGroup('invitations')` query.
- Route guards: all non-auth routes under `resumes`, `reports`, `documents` use `getServerSession`. `reports/share/[shareId]` GET is **intentionally public** (unauthenticated read by unguessable UUID). `contact` and `auth/*` (except nextauth) are unauthenticated.
- Document authorization: `getDocumentAccess(docId, uid)` in `src/lib/document-permissions.ts` reads `documentCollaboration/{docId}` and `.../collaborators/{uid}`, then `roleToPermissions`. Roles: viewer, commenter, editor, editor_copy, manager, owner. Used by report/resume/document routes. Legacy docs without a collab record are handled by checking `users/{uid}/...` first.

**Weaknesses relevant to AI connections**

| # | Finding | Severity | Evidence |
|---|---|---|---|
| A1 | **No shared authz layer or middleware.** A new credential API must not rely on each author remembering the checks | High (design) | no `middleware.ts` |
| A2 | **No rate limiting** anywhere except forgot-password's 1/min check. AI route unbounded | High | grep |
| A3 | Password-reset **OTP generated with `Math.random()`**; `verify-reset-code` has **no attempt limit** (6 digits = 1M space, brute-forceable within the 10-min TTL); OTP stored in plaintext; `passwordResets` doc id is the raw email. Account takeover risk = credential store takeover risk once AI keys exist | **High** | `forgot-password/route.ts:9`, `verify-reset-code/route.ts` |
| A4 | `signup` does not enforce password policy beyond Admin SDK's 6 chars, and has no rate limit or email verification. It also creates users with arbitrary email without verification, and combined with email-based account linking and invitation auto-accept this could let someone pre-register an invited email and inherit shared documents | Medium-High | `signup/route.ts`, `auth-options.ts` |
| A5 | Raw `err.message` returned to clients in several routes | Low-Med | multiple |
| A6 | No security headers / CSP configured in `next.config.js` | Medium (XSS would expose in-page state, though credentials won't live there) | `next.config.js` |
| A7 | `contact` route interpolates `name`/`email` into HTML unescaped (only `message` is escaped) | Low (email HTML injection) | `mailer.ts` |
| A8 | Session is JWT-only, so there is **no server-side revocation**; disabling a user/member doesn't invalidate sessions until JWT expiry. For business connections, revoking membership must be enforced by a **DB check on every gateway call**, never from claims | Design constraint | `auth-options.ts` |
| A9 | Shared collaborators: editors can read document content. The gateway must decide whether a collaborator's AI request on someone else's document may use **the owner's** connection (recommend: **no**, always the requester's own or the business policy's) | Design decision | `document-permissions.ts` |

**Can the current model safely support individual + business credentials?** Individual: yes, after fixing A2/A3 and adding a shared guard. Business: **no**, because no tenancy exists (Section 6).

---

## 5. Current data model assessment [FACT]

Firestore collections found by code scan (no `firestore.rules`, `firebase.json`, or indexes file in repo, so rules and indexes are **[UNVERIFIED]**; all access goes through Admin SDK, which bypasses rules):

```
users/{uid}/resumes/{id}            (+ /blob chunks for large docs)
users/{uid}/reports/{id}            (+ /blob/{000000..} 900 KB chunks)
users/{uid}/sharedWith/{docId}      reverse index for "shared with me"
documentCollaboration/{docId}       type, ownerUid, ownerEmail, name, allowCopy
  /collaborators/{uid}              role, email, addedBy...
  /invitations/{inviteId}           email, role, token, status, expiresAt   (collectionGroup queried by email+status)
  /activity/{id}                    audit-ish log (swallowed errors)
  /versions/{id}/blob/{chunk}       up to 30 versions
sharedReports/{shareId}             public snapshot + /blob
passwordResets/{email}              code, createdAt, expiresAt, verified
```

- Naming: camelCase collections; per-user data nested under `users/{uid}`; collaboration keyed by `docId`.
- Only user data is `users/{uid}/…` subcollections: **there is no `users/{uid}` profile document written by the app** (verified by grep: no `.set` on the user doc itself) **[FACT, partially inferred]**. The Firebase Auth record is the user.
- No org/business collections. No usage or billing collections.
- `collectionGroup('invitations')` where `email == … && status == 'pending'` requires a composite/collection-group index; presumably exists in the console **[UNVERIFIED]**.

**Is Firestore sufficient? [REC] Yes**, for: connection metadata, encrypted credential envelopes, policies, preferences, usage events (with daily rollups), audit logs. Reasons: low write rate (human-driven AI calls), key-based lookups, existing Admin SDK usage, no relational reporting need yet. Revisit only if you need ad-hoc cross-tenant analytics/billing joins at scale (then export usage events to BigQuery, which is a Firebase-native path, still no Postgres). Use `increment()` rollup docs rather than query-time aggregation, or `count()/sum()` aggregation queries for dashboards.

---

## 6. Business ownership feasibility

**Verdict: not supported today; requires new architecture. [FACT]** Grep for organization/team/tenant/billing/plan found only marketing copy and unrelated words. Collaboration is **per-document, per-user** (roles on a doc), not per-organization.

**Required additions [REC]**
1. `organizations/{orgId}`: name, ownerUid, createdAt, status.
2. `organizations/{orgId}/members/{uid}`: role (`owner|admin|member`), status, joinedAt. Mirror `users/{uid}/memberships/{orgId}` for "my orgs" lookup (same pattern as `sharedWith`).
3. Org invitations (reuse the invitation/token pattern from `document-permissions.ts`; **fix signup/email-verification first**, A4).
4. Active-org context for requests. **Do not trust a client-supplied orgId**; the gateway re-reads membership from Firestore each call (A8).
5. Admin UI for members, policies, connections.
6. Billing/plan tier decision: **[OPEN]** (see Section 18).

Alternative **[REC] for v1:** ship **individual connections + platform fallback only**, designing all data structures with an `owner: {type:'user'|'org', id}` discriminator so business support slots in later without a rewrite.

---

## 7. Provider capability comparison

Primary-source verification is **incomplete**. Entries reflect web-search results; each needs confirming against the provider's own docs before build. Legend: ✅ available · ⚠️ restricted/conditional · 🔒 partner approval · ❌ not officially supported · ❓ unverified.

| Capability | Anthropic | OpenAI | Google Gemini | DeepSeek | OpenRouter | xAI |
|---|---|---|---|---|---|---|
| API key auth | ✅ (SDK already in repo) | ✅ ❓ | ✅ (AI Studio keys; new keys reportedly default to "auth keys" tied to service account) | ✅ ❓ | ✅ | ✅ ❓ |
| OAuth / delegated for end users | ❓ no developer OAuth for API found | ⚠️🔒 "Sign in with ChatGPT" plan-usage scope `chatgpt.tokens.use.direct` per OpenAI help/dev pages seen in search; approval-gated; some listed partners excluded | ⚠️ Gemini API supports OAuth (docs say for stricter access control; quickstart "for testing"); consumer-subscription use ❓ | ❌ ❓ | ✅ **OAuth PKCE yields a user-controlled API key billed to the user's OpenRouter credits** (official docs) | ❓ |
| Consumer subscription passthrough | ❌ per search: Anthropic docs/news state Free/Pro/Max OAuth tokens are for Claude Code and Claude.ai only; third-party use prohibited. Conflicting report (VentureBeat) of a later carve-out for Agent SDK, **do not rely; verify with Anthropic legal/partnerships** | 🔒 Plus/Pro/Go plan-usage via SIWC for **approved** apps; shared 5-hour window across apps; HTTP 429 `subscription_sharing_usage_limit_exceeded` | ❓ nothing found; assume ❌ until confirmed | ❌ n/a | n/a | ❓ |
| Org service identity | ✅ org API keys / workspaces ❓ | ✅ project/service keys ❓ | ✅ service accounts / Vertex ❓ | ❓ | ✅ workspaces mentioned in OAuth docs | ❓ |
| Model listing endpoint | ✅ ❓ | ✅ ❓ | ✅ ❓ | ❓ | ✅ ❓ | ✅ `GET /v1/models` incl. pricing (official ref per search) |
| Streaming | ✅ (used in repo) | ✅ ❓ | ✅ ❓ | ✅ ❓ | ✅ ❓ | ✅ per docs list |
| Vision / tools / structured output | ✅ ❓ | ✅ ❓ | ✅ ❓ | partial ❓ | model-dependent | tools/structured: listed in docs |
| Embeddings | ❌ (no first-party embeddings) ❓ | ✅ ❓ | ✅ ❓ | ❓ | model-dependent | ❓ |
| Usage in response | ✅ | ✅ ❓ | ✅ ❓ | ✅ ❓ | ✅ ❓ | ✅ ❓ |
| Pricing discoverable via API | ❌ | ❌ | ❌ | ❌ (page only, snapshots conflict) | ✅ model list includes pricing ❓ | ✅ (models endpoint) |
| OpenAI-compatible wire format | ❌ native | ✅ native | ⚠️ compat layer ❓ | ✅ ❓ | ✅ | ✅ ❓ |

**Key conclusions**
1. **API-key billing ≠ consumer subscription billing.** API keys bill per token against a developer account; ChatGPT/Claude/Gemini consumer plans are separate products. Holding a Plus/Pro/Advanced plan gives **no API access** unless the provider exposes an official delegated path.
2. **Today feasible without approvals:** API keys for all six; **OpenRouter OAuth PKCE** as the one "click-to-connect" flow that bills the user's own account.
3. **Subscription passthrough:** only OpenAI's SIWC is an official path, **approval-gated and partner-limited** [UNVERIFIED details]. Anthropic: treat as **not supported**. Google: treat as **not supported/unknown**. Never use cookie extraction, session-token scraping, or reverse-engineered endpoints (excluded per your requirements).
4. Subscription allowance/balance visibility is generally **not exposed**. Don't promise "remaining quota" UI (Section 17).
5. Because DeepSeek, xAI and OpenRouter are OpenAI-compatible, **one generic `openai-compatible` adapter** covers three providers with config differences (base URL, model list shape). Anthropic and Gemini need native adapters.
6. Pricing/model IDs change frequently; store pricing as **versioned data** (Section 9), not code constants.

---

## 8. Proposed architecture

**Decision [REC]: one in-process gateway module inside the Next.js app. No microservice** (no scale, team, or isolation reason; adds latency, deployment and auth surface).

```
Route handler  →  Guard (session, org membership, rate limit)
              →  Policy engine (is provider/model/connection allowed?)
              →  Credential resolver (which connection? explicit, never silent)
              →  Credential manager (decrypt in-memory, only here)
              →  Provider adapter (normalize request, stream, usage)
              →  Usage recorder (+ cost estimate) → Audit logger
```

**Components → modules (not services)**

| Component | Module | Notes |
|---|---|---|
| Gateway | `gateway.ts` | single `runCompletion(ctx, req)` entry; the only code that touches decrypted keys' consumers |
| Adapter registry | `providers/registry.ts` | `id → adapter` |
| Credential manager | `credentials/vault.ts` | envelope encrypt/decrypt, rotation |
| Credential resolver | `credentials/resolve.ts` | pure function over (user, org, policy, request) |
| Model/capability registry | `models/registry.ts` | static seed + cached discovery |
| OAuth connection manager | `oauth/*.ts` | per-provider; start/callback/refresh/revoke |
| Usage + cost | `usage/record.ts`, `usage/cost.ts` | |
| Policy engine | `policy/evaluate.ts` | |
| Audit logger | `audit/log.ts` | redacting |

**Adapter interface (proposed)**
```ts
interface ProviderAdapter {
  id: ProviderId
  authMethods: ('api_key'|'oauth'|'service_account')[]
  validate(cred: Secret): Promise<{ok: boolean; accountLabel?: string; error?: SafeError}>
  listModels(cred: Secret): Promise<ModelInfo[]>
  capabilities(model: string): Capabilities  // text, stream, vision, tools, json, embeddings
  generate(req: NormalizedRequest, cred: Secret, signal: AbortSignal): Promise<NormalizedResult>
  stream(req: NormalizedRequest, cred: Secret, signal: AbortSignal): AsyncIterable<StreamEvent> // text_delta | usage | done | error
}
```
**Unsupported capability handling:** the gateway checks `capabilities()` **before** calling; returns typed `CAPABILITY_UNSUPPORTED` (HTTP 422) naming the capability. It never silently degrades (e.g., no silently dropping image input or tool calls) and never silently falls back to another provider.

**Proposed directory structure**
```
src/lib/ai-gateway/
  gateway.ts  types.ts  errors.ts
  providers/{registry,anthropic,openai,gemini,openai-compatible}.ts
  credentials/{vault,resolve,kms}.ts
  oauth/{openrouter,state,pkce}.ts
  models/{registry,pricing}.ts
  policy/evaluate.ts
  usage/{record,cost}.ts
  audit/log.ts
  ratelimit.ts
  guard.ts                       # session + org + authz helper reused by routes
src/lib/ai-tasks/report.ts       # prompts + task→model-tier mapping (moved from route)
src/app/api/ai/
  complete/route.ts              # streaming completion (new, generic)
  connections/route.ts, connections/[id]/route.ts, connections/[id]/test/route.ts
  oauth/[provider]/start/route.ts, oauth/[provider]/callback/route.ts
  models/route.ts  preferences/route.ts  usage/route.ts  policies/route.ts
src/app/api/reports/ai/route.ts  # legacy wrapper, unchanged contract
src/app/settings/ai/page.tsx     # AI settings UI
src/components/ai/*              # ConnectionList, AddProvider, ModelPicker, ChargeBadge, UsageDashboard
src/types/ai.ts
```

---

## 9. Proposed data structures (Firestore) [REC — all proposed]

All writes via Admin SDK only; **deny-all Firestore rules** for these paths (add `firestore.rules`, since none exist) as defense in depth.

| Collection | Key fields | Owner | Security / indexing |
|---|---|---|---|
| `aiProviders/{providerId}` (global, seed) | name, authMethods, baseUrl, status | platform | read-only; cacheable |
| `aiModels/{providerId__modelId}` (global) | capabilities, contextWindow, pricing `{in,out,currency,effectiveFrom,source}`, deprecated | platform | pricing is **versioned & labeled estimate**; index `providerId` |
| `aiConnections/{connId}` | `owner:{type:'user'\|'org', id}`, providerId, authMethod, label, accountLabel, status (`active\|revoked\|invalid`), `secretRef`, createdBy, createdAt, lastValidatedAt, lastUsedAt, keyFingerprint (last4 / HMAC), allowedModels? | user or org | **never returns secret**; composite index `owner.type+owner.id+status`; authz: owner uid or org admin |
| `aiSecrets/{secretId}` (separate collection, **no client path**) | `ciphertext`, `iv`, `tag`, `wrappedDek`, `kmsKeyId`, `keyVersion`, `createdAt` | system | only vault module reads; deny-all rules; **no secret fields in `aiConnections`**, so listing connections can never leak |
| `aiOAuthStates/{stateHash}` | userId, orgId?, provider, codeVerifier (encrypted), redirectUri, createdAt, expiresAt (5 min), used | system | single-use, TTL policy on `expiresAt` |
| `users/{uid}/aiPreferences/default` | defaultConnectionId, perTask `{taskId: {connId, model}}`, confirmBeforeCharge | user | follows existing `users/{uid}/…` convention |
| `organizations/{orgId}/aiPolicy/current` | allowedProviders[], allowedModels[], defaultConnectionId, mandatedConnectionId?, allowPersonalOverride, allowPlatformFallback, perMemberMonthlyLimit, orgMonthlyLimit, version | org | admin write only; each save writes an audit record |
| `aiConnectionGrants/{id}` (org connections) | connId, orgId, grantee `{type:'member'\|'role', id}`, perms (`use`) | org | index `orgId+grantee.id` |
| `aiUsageEvents/{id}` | uid, orgId?, connId, providerId, model, task, inputTokens, outputTokens, `usageSource:'provider'\|'estimated'`, estCostMicros, `billedTo:{type,id,label}`, latencyMs, status, errorCode, requestId, ts | system | **no prompt/response content**; indexes `uid+ts`, `orgId+ts`, `connId+ts` |
| `aiUsageRollups/{ownerType_ownerId_YYYYMM}` | totals via `FieldValue.increment` | system | cheap dashboard + quota checks |
| `aiAuditLog/{id}` | actor, action (`connection.create/revoke/use`, `policy.change`), target, ip hash, ts, requestId | system | append-only; **redacted**; retention 12–24 months **[OPEN]** |
| `aiRateLimits/{key}` | window counters | system | or external store (Section 15) |

**Request logs [REC]:** store **metadata only** by default. Prompts/responses may contain confidential report content (Section 11). Optional opt-in debug capture with short TTL.

**Cost integrity [REC]:** separate `usageSource: 'provider'` (token counts the provider returned) from `estCostMicros` (BrandFox's calculation from versioned pricing). The UI must label cost as "estimated" unless a provider returns actual charges.

---

## 10. API endpoint design [REC — proposed]

All: `getServerSession` → `guard()`; JSON errors `{error:{code,message,requestId}}`; never echo provider error bodies unredacted.

| Method & path | Purpose |
|---|---|
| `POST /api/ai/complete` | `{task, connectionId?, model?, messages/inputs, stream, confirmedCharge:{connectionId,ts}}` → SSE or text stream; first event includes `billedTo` |
| `POST /api/ai/resolve` | dry-run: returns the connection/model/account that **would** be charged (drives UI badge before submit) |
| `GET/POST /api/ai/connections` | list (no secrets) / create (API key submitted once over TLS, encrypted immediately, validated via `adapter.validate`) |
| `PATCH/DELETE /api/ai/connections/[id]` | rename, set allowed models, revoke (deletes secret + calls provider revoke if any) |
| `POST /api/ai/connections/[id]/test` | revalidate |
| `GET /api/ai/oauth/[provider]/start` → `…/callback` | PKCE + state flow |
| `GET /api/ai/models?connectionId=` | capability-annotated model list |
| `GET/PUT /api/ai/preferences` | user defaults |
| `GET/PUT /api/orgs/[orgId]/ai-policy` | admin only |
| `GET /api/ai/usage?scope=me\|org&month=` | rollups |
| `POST /api/reports/ai` | **unchanged legacy contract**, wrapper |

Streaming format: keep `text/plain` for legacy route; new route uses SSE (`text/event-stream`) with typed events (`meta`, `delta`, `usage`, `error`, `done`), which fixes the "silent truncated success" issue.

---

## 11. Security threat assessment

**Credential storage (required): envelope encryption.**
- Per-secret random DEK (AES-256-GCM, 12-byte IV, AAD = `connId|ownerId|providerId`), DEK wrapped by a KMS key. Store ciphertext + wrapped DEK in `aiSecrets`; **never plaintext in Firestore, logs, client responses, React state, localStorage, or job payloads**.
- KMS options: **Google Cloud KMS** (best fit: project already on Google/Firebase, same service-account family, per-op pricing is low) vs AWS KMS (needs AWS credentials in the hosting env, extra cross-cloud trust). **[REC] Cloud KMS**, with the Firebase service account granted only `cloudkms.cryptoKeyEncrypterDecrypter` on one key. Cost: key version monthly fee plus per-10k operations (cents at this scale) **[UNVERIFIED current price]**. Cache decrypted DEKs only per request, never across requests.
- **Compatibility with hosting [OPEN]:** hosting is unproven (Vercel likely). If Vercel, store the KMS credentials (service account JSON, already similar to `FIREBASE_PRIVATE_KEY`) in env vars; consider Workload Identity Federation later. Fallback if KMS is rejected: app-level master key in env (weaker; document as accepted-risk interim, still envelope with per-secret DEK, rotate via `keyVersion`).
- Rotation: `keyVersion` on each secret; background re-wrap job (no plaintext needed: unwrap/wrap DEK only). Provide user-initiated key replace.
- Show only `keyFingerprint` (last 4) after saving.

**OAuth (OpenRouter now, others later)**
- PKCE (S256) is mandatory per OpenRouter docs; `state` = 256-bit random, bound to uid+session, single-use, 5-min TTL, stored hashed server-side. Exact-match redirect URI to `https://www.bfox.pro/api/ai/oauth/openrouter/callback`; separate dev config. Verify `state` and that session uid == stored uid before exchanging. Store the **resulting token/key** encrypted exactly like API keys; refresh tokens likewise. Capacitor wrapper note: the app loads `bfox.pro` remotely, so `allowNavigation` in `capacitor.config.ts` would need the provider's domain, or the flow must open in the system browser. Test on Android **[OPEN]**.

**Threat table**

| Threat | Mitigation |
|---|---|
| Account takeover → credential theft (A3) | **Fix OTP first**: `crypto.randomInt`, hash at rest, ≤5 attempts, doc-id by hash not email; require **recent re-auth** to add/reveal/revoke connections; keys are write-only (never revealable) |
| Cross-user / cross-tenant access | every connection lookup `WHERE owner == resolved principal`; org checks read membership from DB each call; **IDOR tests** mandatory |
| Revoked member still has JWT (A8) | membership + policy checked per request |
| Collaborator uses owner's key | disallowed by design (A9) |
| Credential leakage in logs | central redactor (patterns `sk-`, `AIza`, bearer); never log request bodies/headers; adapters catch provider errors and return sanitized `SafeError`; scrub `Authorization` |
| Prompt injection (report content is untrusted, esp. shared docs) | gateway tasks are **text-in/text-out with no tools**; label user content as data; no tool-calling in v1; output is a preview requiring user Apply (already true in `AIPanel`) |
| Cost abuse on platform fallback | per-user + global rate limit and monthly cap, default **off** unless enabled by owner |
| SSRF via custom base URL | v1: **no user-supplied base URLs**; fixed allowlist per provider |
| Provider hangs / lost cancellation | `AbortSignal` from `req.signal` propagated to SDK; server-side timeout (e.g. 60 s); `cancel()` on the ReadableStream |
| Sensitive document content to third parties | consent notice per provider; org policy can restrict providers; no content in logs; retention defaults to none |
| XSS exposing session | add CSP/security headers (A6); credentials never in browser anyway |
| Data retention / training | show provider-specific notes (needs primary-source check **[UNVERIFIED]**) |
| Replay of confirm-charge | `confirmedCharge` token bound to (uid, connId, 5 min) |

---

## 12. Frontend design proposal

Location: new **Settings → AI** area (`/settings/ai`) reachable from the existing `UserMenu` in `ResumeBuilder.tsx` / user dropdown in `ReportBuilder.tsx` (menu already has Workspace/My Reports items) and from the AI tab itself ("Change connection"). Style: reuse existing tokens (`bg-[#120B07]`, `bg-[#2D1B11]`, `border-white/10`, gold `#C9A84C`; Report Builder uses `--rb-*` vars). Do not use alert/prompt dialogs.

Screens
1. **AI Connections**: grouped *Personal* / *Business* (badge colors distinct), status, last used, fingerprint, test, revoke.
2. **Add Provider**: provider cards with auth method availability ("API key", "Connect with OpenRouter", "Official account (requires approval)" disabled with explanation).
3. **API Key Configuration**: write-only field, validation result, account label; "stored encrypted, never shown again".
4. **Official Account Authorization**: OAuth start; explains it bills *the provider account*, not BrandFox.
5. **Model Selection**: capability chips (stream, vision, tools), est. price per 1M tokens labeled "estimate".
6. **Default AI Preferences**: default connection, per-task model, "ask before each request" toggle.
7. **Usage Dashboard**: tokens, estimated cost (labeled), requests, per-connection; "provider-reported" vs "estimated" legend. **No "remaining subscription balance"** unless the provider supplies it.
8. **Connection Management** (org admins): grants, mandated connection, enable/disable.
9. **AI Permissions / Policy** (org admins): allowed providers/models, personal-override toggle, limits.

**Charge transparency in `AIPanel`** [REC]: a persistent "Billed to: *Personal · OpenAI · key …4f2a* · gpt-… ▾" line above the action cards; resolved via `POST /api/ai/resolve`; first use of a new connection or any change requires an explicit confirm; if no connection resolves, show "Connect an AI account" (never silently use the platform key unless the owner enabled and the UI says "BrandFox-provided AI").

---

## 13. Migration and backward compatibility

Phases keep `/api/reports/ai` contract (body `{action, content, tone}`, `text/plain` stream, `'not configured'` error text) intact until the very end.

- **M0 (no behavior change)**: add the tests (Section 14) around current behavior; add `maxDuration` decision; fix `action` validation, abort propagation and mid-stream error surfacing **as a separately reviewed change**; add `ANTHROPIC_API_KEY` to `.env.local.example`.
- **M1**: extract prompts to `ai-tasks/report.ts`; introduce gateway + Anthropic adapter; route wraps gateway with the **platform connection** (`owner: platform`, key from env). Output byte-identical for same input (golden test).
- **M2**: usage recording + rate limit on the platform connection (shadow mode first: log, then enforce).
- **M3**: personal API-key connections (Anthropic, then OpenAI/Gemini/OpenAI-compatible); `AIPanel` shows the "Billed to" line; **if the user has no personal connection, behavior stays platform fallback but is displayed explicitly**.
- **M4**: OpenRouter OAuth; org tenancy; business connections/policies.
- **M5**: optional subscription adapters (only after provider approval).

**Fallback rule:** the `ANTHROPIC_API_KEY` fallback is permitted only as a labeled "BrandFox-provided" connection, controlled by a feature flag and (later) by org policy `allowPlatformFallback`. The resolver **never** falls back from a failing personal connection to the platform key; it returns an error and lets the user choose.

**Rollback:** feature flag `AI_GATEWAY_ENABLED` (env) toggles the route between old inline implementation (kept in git history / a `legacy.ts` file for one release) and the gateway; Firestore additions are additive, so there's nothing to roll back in data. Keep the legacy file until M3 is stable.

**Dependency diagram**
```
M0 tests+hardening ─► M1 gateway(anthropic) ─► M2 usage/limits ─► M3 personal keys + UI ─► M4 OAuth + orgs ─► M5 subscriptions
        │                    │                                          ▲
        └─ A3 OTP fix ───────┴── KMS decision ──────────────────────────┘
```

---

## 14. Testing strategy

**Missing infrastructure [FACT]:** no test runner, no CI, no lint config, no Firestore emulator setup. **[REC]** add Vitest (unit/integration), Firebase Emulator Suite (Firestore + Auth), Playwright (UI/e2e), MSW or recorded fixtures for provider HTTP, and a GitHub Actions workflow running `tsc --noEmit`, lint, tests and `next build` (adding these is a future dependency decision requiring your approval).

| Area | Tests |
|---|---|
| Authentication | 401 on every new route without session; expired JWT |
| Authorization | uid A cannot read/update/delete/test/use uid B's connection (IDOR matrix across all endpoints); org member vs admin vs non-member; removed member denied next request |
| Credential encryption | roundtrip; AAD mismatch fails; tampered ciphertext fails; no plaintext in Firestore (scan emulator dump for the test key); rotation re-wrap |
| Credential resolution | table-driven: personal only, personal+business default, mandated business, override allowed/denied, provider restricted, platform fallback on/off, **never silent switch** |
| Cross-user & business isolation | two orgs, shared collaborator on a doc (A9), shared-report public link cannot trigger AI |
| Provider adapters | contract tests per adapter against fixtures: validate, listModels, stream, abort, usage mapping, error mapping, redaction |
| Streaming | chunk boundaries (UTF-8 multibyte split), mid-stream error propagation, client abort cancels upstream |
| OAuth | state mismatch, replay, expired state, wrong redirect, PKCE verifier mismatch, uid mismatch |
| Token accounting | provider usage vs estimate labeling; rollup increments under concurrency |
| Rate limits | per-user/org windows, 429 headers |
| Failure/timeout | provider 5xx/429/timeout, invalid key → connection marked invalid |
| **Report Builder regression** | golden prompts per 4 actions; UI e2e: run → preview → Apply/Copy/Discard for each action; 'not configured' message |
| Production build | `next build` + tsc in CI (not runnable in this audit: deps not installed) |

---

## 15. Deployment considerations

- Streaming responses need a Node serverless runtime that supports streaming; the existing route already streams **[FACT]**, but whether production limits (function duration, buffering) are adequate is **[UNVERIFIED]** since hosting config isn't in repo. Set explicit `export const maxDuration` and `runtime = 'nodejs'` for AI routes (firebase-admin and KMS clients need Node, not Edge).
- Rate limiting in serverless needs shared state: Firestore counters work at low volume; **Upstash/Redis or Vercel KV** if volume grows **[OPEN, adds a dependency/cost]**.
- Secrets: all new env vars server-only: `KMS_KEY_NAME`, KMS service-account creds, `AI_GATEWAY_ENABLED`, per-provider OAuth client IDs/secrets. Add to `.env.local.example` and `CLAUDE.md`.
- Add Firestore rules/indexes files to the repo and deploy through Firebase CLI (requires your approval; not done here).
- Capacitor Android app loads the live site: OAuth redirect and `allowNavigation` need review.

---

## 16. Risks and unresolved questions

**Risks:** OTP weakness (A3) = highest-priority prerequisite; subscription passthrough may never be available for Anthropic/Google; provider policy volatility (the Anthropic situation changed repeatedly in 2026 per search results); platform-key cost abuse today; business tenancy scope creep; pricing staleness.

**[OPEN] questions for you**
1. Hosting platform and plan (function duration, KV availability)?
2. Cloud KMS vs env master key (cost/ops tolerance)?
3. Is business/org support a v1 goal or can v1 be personal-only?
4. Will BrandFox keep a platform-paid fallback, for whom, with what cap?
5. Pricing tiers (free vs paid plans) and whether AI is gated by plan?
6. Pursue OpenAI SIWC approval? (needs business application)
7. Data retention default for usage/audit logs; DPA/privacy-policy updates for sending content to third-party providers?
8. Defty reuse: extract as shared package later vs copy? (Recommend keeping modules free of BrandFox imports to ease extraction.)
9. Do existing Firestore security rules/indexes exist in the console? (not in repo)
10. Is account linking by email safe given unverified signup (A4)?

---

## 17. Usage and commercial considerations

- **Provider-reported:** token counts in responses (all major providers report these **[UNVERIFIED per provider]**). Record as `usageSource:'provider'`.
- **Estimated cost:** tokens × versioned price table; always labeled "estimate"; refreshable from OpenRouter/xAI model-list pricing where exposed; otherwise manual updates.
- **Subscription usage:** generally invisible; do not display balances. For OpenAI SIWC, handle the 429 `subscription_sharing_usage_limit_exceeded` as a distinct, user-visible error, not as an "empty plan".
- **Limits:** per-user and per-org monthly caps on *estimated* spend and request count, enforced pre-flight against rollups; hard stop with explicit message (no auto-switch).
- **Plans:** free tier = bring-your-own-key only or small platform-funded quota; paid tier = business connections/policies. **[OPEN]**
- **Defty:** gateway modules free of app-specific imports; usage events carry an `app` field (`brandfox|defty`).

---

## 18. Phased roadmap, complexity, dependencies

| Phase | Scope | Complexity | Depends on |
|---|---|---|---|
| P0 | Tests/CI scaffolding, OTP + signup hardening, AI route hardening, env doc drift, security headers | M | approval to add dev deps |
| P1 | Gateway core + Anthropic adapter + legacy wrapper + flag | M | P0 |
| P2 | Usage events, rollups, rate limits, audit log | M | P1 |
| P3 | KMS vault + personal API-key connections + Settings→AI + "Billed to" UI; OpenAI/Gemini/OpenAI-compatible adapters | L | P2, KMS decision |
| P4 | OpenRouter OAuth (PKCE) | M | P3 |
| P5 | Organizations, memberships, policies, business connections, admin UI | XL | P3, plan/billing decision |
| P6 | Subscription adapters (OpenAI SIWC if approved) | L + external approval | P4, partner approval |

---

## 19. Architecture decision recommendations (need your approval)

1. In-app module, **no microservice**.
2. Firestore only; **no new database**.
3. **Envelope encryption with Google Cloud KMS** (fallback: env master key, documented as weaker).
4. v1 = personal API keys + OpenRouter OAuth + labeled platform fallback; **orgs deferred** but schema-ready.
5. **No silent fallback ever**; "Billed to" shown and confirmed pre-request.
6. Subscription passthrough only through officially approved flows; Anthropic treated as unsupported.
7. Fix OTP/signup weaknesses **before** storing any user credentials.
8. Metadata-only logging; no prompt/response retention by default.
9. Add test infrastructure (Vitest, emulator, Playwright, CI) as P0.

---

## 20. Files likely to change in future implementation

Existing (edit): `src/app/api/reports/ai/route.ts` (wrapper), `src/components/ReportBuilder.tsx` (`useAI`, `AIPanel` ~6931–7195, billed-to UI, error handling), `src/components/ResumeBuilder.tsx` and report user menus (Settings→AI link), `src/lib/auth-options.ts` (session/org context, signIn callback), `src/app/api/auth/forgot-password/route.ts`, `verify-reset-code/route.ts`, `reset-password/route.ts`, `signup/route.ts` (hardening), `src/lib/document-permissions.ts` (reuse patterns; add org helpers separately), `src/types/next-auth.d.ts` (only if org claims are added), `next.config.js` (security headers), `.env.local.example`, `CLAUDE.md`, `package.json` (test/dev deps, possibly `@google-cloud/kms`, provider SDKs), `capacitor.config.ts` (OAuth navigation).
New: everything listed in Section 8's directory tree, plus `firestore.rules`, `firestore.indexes.json`, `vitest.config.ts`, `.github/workflows/ci.yml`, `.eslintrc.json`.

---

## Appendix A — Credential resolution flow [REC]

```
input: uid, task, requested {connectionId?, model?}, org context? (server-derived)
1. principal = session uid; orgs = memberships read from DB (not JWT)
2. policy = org policy (if member) merged with defaults
3. candidates:
     a. requested.connectionId → must be owned by uid or granted via org; else 403
     b. else user's per-task preference → default preference
     c. else org default connection (if policy allows)
     d. else platform fallback ONLY if policy+flag allow
4. if org mandates a connection and !allowPersonalOverride → force mandated one
5. validate: connection.status==active, provider allowed, model allowed, capability supports task
6. quota check vs rollups (pre-flight)
7. return {connection, model, billedTo:{type,label,fingerprint}} — NEVER try another candidate on failure
8. caller must have confirmedCharge matching billedTo (else return resolution for UI to confirm)
```

## Appendix B — Request lifecycle [REC]

```
Client AIPanel ─POST /api/ai/resolve─► billedTo shown, user confirms
Client ─POST /api/ai/complete (stream)─►
  guard(session, rate limit) → resolve → policy → vault.decrypt(in memory)
  → adapter.stream(signal=req.signal, timeout) → SSE deltas to client
  → on usage/done/error/abort: record usage event (+rollup), audit(connection.use), zero secret
Client: preview → Apply | Copy | Discard   (unchanged UX)
```

## Appendix C — Prioritized backlog with acceptance criteria

| # | Item | Acceptance criteria |
|---|---|---|
| 1 | Harden password reset | CSPRNG codes, hashed storage, ≤5 attempts then invalidate, per-IP+email rate limit, tests |
| 2 | Test/CI scaffolding | `npm test`, emulator-backed tests, CI runs tsc+lint+test+build green |
| 3 | AI route hardening | unknown action → 400; abort cancels upstream; mid-stream error visible to client; golden tests for 4 actions |
| 4 | Gateway core + Anthropic adapter + wrapper | byte-identical output on golden fixtures; flag rollback verified; 'not configured' message preserved |
| 5 | Usage + rate limit | every call yields a usage event with source label; limits enforced with clear 429 |
| 6 | Vault (KMS envelope) | no plaintext in Firestore (emulator scan); rotation test; secrets never in logs |
| 7 | Personal API-key connections + UI | add/test/revoke; IDOR tests pass; "Billed to" shown and confirmed before first request |
| 8 | Additional adapters | contract tests per provider; capability errors typed |
| 9 | OpenRouter OAuth | PKCE/state tests; token encrypted; revocation works |
| 10 | Orgs + policies + business connections | membership revocation effective next request; mandated/override matrix tests |
| 11 | Subscription adapter(s) | only after written provider approval; separate limit-error handling |

## Appendix D — Sources consulted (web search; secondary unless noted)

- OpenRouter OAuth PKCE docs: openrouter.ai/docs/guides/overview/auth/oauth (official)
- OpenAI Sign in with ChatGPT: developers.openai.com/siwc/quickstart, help.openai.com/en/articles/20001410 (official, seen only as search results; contents not fully read)
- Google Gemini API keys / OAuth: ai.google.dev/gemini-api/docs/api-key, /oauth (official, snippet-level)
- xAI: docs.x.ai (official, snippet-level)
- DeepSeek: api-docs.deepseek.com/quick_start/pricing (official; snapshots conflicted)
- Anthropic subscription policy: news coverage (The Register, VentureBeat, others), **Anthropic's own legal pages not read; must be verified directly**
