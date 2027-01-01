import { randomBytes } from 'node:crypto'
import type { NextAuthOptions } from 'next-auth'
import GoogleProvider from 'next-auth/providers/google'
import CredentialsProvider from 'next-auth/providers/credentials'
import { adminAuth } from './firebase-admin'
import { autoAcceptPendingInvitations } from './document-permissions'
import { sendVerificationEmail } from './email-verification'
import { hmacHex } from './security/crypto'
import { clientIp, rateLimit } from './security/ratelimit'
import { normalizeEmail } from './security/validation'

export const authOptions: NextAuthOptions = {
  providers: [
    GoogleProvider({
      clientId: process.env.GOOGLE_CLIENT_ID!,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET!,
    }),
    CredentialsProvider({
      name: 'credentials',
      credentials: {
        email: { label: 'Email', type: 'email' },
        password: { label: 'Password', type: 'password' },
      },
      async authorize(credentials, req) {
        if (!credentials?.email || !credentials?.password) return null
        const email = normalizeEmail(credentials.email)
        if (!email) return null

        // Throttle password guessing per account and per IP. Fails open: Firebase applies its own
        // throttling, and this limiter must not lock everyone out if Firestore is degraded.
        const headers = new Headers((req?.headers ?? {}) as Record<string, string>)
        const ip = clientIp(headers)
        const [byEmail, byIp] = await Promise.all([
          rateLimit(`signin:email:${hmacHex('signin-id', email)}`, 10, 900, { failOpen: true }),
          rateLimit(`signin:ip:${ip}`, 30, 900, { failOpen: true }),
        ])
        if (!byEmail.allowed || !byIp.allowed) return null

        try {
          const res = await fetch(
            `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${process.env.FIREBASE_WEB_API_KEY}`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                email,
                password: credentials.password,
                returnSecureToken: true,
              }),
            },
          )
          if (!res.ok) return null
          const data = await res.json() as { localId: string; email: string; displayName?: string }
          return { id: data.localId, email: data.email, name: data.displayName ?? null }
        } catch {
          return null
        }
      },
    }),
  ],
  callbacks: {
    async signIn({ account, profile }) {
      // Only accept Google identities whose email Google has verified; the email is used to
      // link to / create the Firebase account.
      if (account?.provider === 'google') {
        return (profile as { email_verified?: boolean } | undefined)?.email_verified === true
      }
      return true
    },
    async jwt({ token, user, account }) {
      if (user) {
        if (account?.provider === 'google' && user.email) {
          try {
            const fbUser = await adminAuth().getUserByEmail(user.email)
            if (!fbUser.emailVerified) {
              // An unverified password account with this email may have been pre-registered by
              // someone else. Google has just proven mailbox ownership, so mark the account
              // verified and invalidate whatever password it had (the owner can use "Forgot
              // password"), then drop any sessions created with it.
              await adminAuth().updateUser(fbUser.uid, {
                emailVerified: true,
                password: randomBytes(32).toString('base64url'),
              })
              await adminAuth().revokeRefreshTokens(fbUser.uid)
            }
            token.uid = fbUser.uid
          } catch (err) {
            if ((err as { code?: string })?.code !== 'auth/user-not-found') throw err
            const created = await adminAuth().createUser({
              email: user.email,
              displayName: user.name ?? undefined,
              photoURL: user.image ?? undefined,
              emailVerified: true,
            })
            token.uid = created.uid
          }
        } else {
          token.uid = user.id
        }
        // Link documents shared with this email (via pending invitation) to the account, but
        // only once the email is verified, otherwise anyone could claim an invited address.
        if (user.email) {
          try {
            const fb = await adminAuth().getUser(token.uid as string)
            if (fb.emailVerified) {
              await autoAcceptPendingInvitations(token.uid as string, user.email)
            } else {
              // Existing password accounts have never been verified: send the link (max 1/day).
              await sendVerificationEmail(token.uid as string, user.email)
            }
          } catch {
            // never block sign-in on this
          }
        }
      }
      return token
    },
    async session({ session, token }) {
      session.user.id = token.uid
      return session
    },
  },
  pages: {
    signIn: '/',
  },
  session: {
    strategy: 'jwt',
  },
}
