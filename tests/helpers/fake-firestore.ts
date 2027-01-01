/** Minimal in-memory Firestore double: collections/docs, set/update/delete, runTransaction. */
type Data = Record<string, unknown>

export class FakeFirestore {
  store = new Map<string, Data>()

  collection(name: string) {
    return new FakeCollection(this, name)
  }

  async runTransaction<T>(fn: (tx: FakeTransaction) => Promise<T>): Promise<T> {
    // Operations are applied immediately (single-threaded tests); good enough for logic checks.
    return fn(new FakeTransaction())
  }

  /** Raw dump for "nothing sensitive is stored" assertions. */
  dump(): string {
    return JSON.stringify([...this.store.entries()])
  }
}

class FakeCollection {
  constructor(private db: FakeFirestore, private path: string) {}
  doc(id: string) {
    return new FakeDocRef(this.db, `${this.path}/${id}`, id)
  }
  async get() {
    const docs = [...this.db.store].filter(([p]) => p.startsWith(`${this.path}/`)).map(([, data]) => ({ data: () => ({ ...data }) }))
    return { docs }
  }
}

export class FakeDocRef {
  constructor(private db: FakeFirestore, public path: string, public id: string) {}
  async get() {
    const data = this.db.store.get(this.path)
    return { exists: data !== undefined, data: () => (data ? { ...data } : undefined), ref: this, id: this.id }
  }
  async set(data: Data) { this.db.store.set(this.path, { ...data }) }
  async update(data: Data) {
    const cur = this.db.store.get(this.path)
    if (!cur) throw new Error('NOT_FOUND')
    this.db.store.set(this.path, { ...cur, ...data })
  }
  async delete() { this.db.store.delete(this.path) }
  collection(name: string) { return new FakeCollection(this.db, `${this.path}/${name}`) }
}

export class FakeTransaction {
  get(ref: FakeDocRef) { return ref.get() }
  set(ref: FakeDocRef, data: Data) { void ref.set(data) }
  update(ref: FakeDocRef, data: Data) { void ref.update(data) }
  delete(ref: FakeDocRef) { void ref.delete() }
}

/** Fake Firebase Admin Auth with just the calls the app uses. */
export interface FakeUser { uid: string; email: string; emailVerified: boolean; password?: string; displayName?: string }

export class FakeAdminAuth {
  users = new Map<string, FakeUser>()
  revoked: string[] = []
  private seq = 0

  private byEmail(email: string) { return [...this.users.values()].find((u) => u.email === email.toLowerCase()) }

  async getUserByEmail(email: string) {
    const u = this.byEmail(email)
    if (!u) throw Object.assign(new Error('not found'), { code: 'auth/user-not-found' })
    return { ...u }
  }
  async getUser(uid: string) {
    const u = this.users.get(uid)
    if (!u) throw Object.assign(new Error('not found'), { code: 'auth/user-not-found' })
    return { ...u }
  }
  async createUser(p: { email: string; password?: string; displayName?: string; emailVerified?: boolean }) {
    if (this.byEmail(p.email)) throw Object.assign(new Error('exists'), { code: 'auth/email-already-exists' })
    const u: FakeUser = { uid: `uid${++this.seq}`, email: p.email.toLowerCase(), emailVerified: p.emailVerified ?? false, password: p.password, displayName: p.displayName }
    this.users.set(u.uid, u)
    return { ...u }
  }
  async updateUser(uid: string, p: Partial<FakeUser>) {
    const u = this.users.get(uid)
    if (!u) throw new Error('not found')
    Object.assign(u, p)
    return { ...u }
  }
  async revokeRefreshTokens(uid: string) { this.revoked.push(uid) }
}
