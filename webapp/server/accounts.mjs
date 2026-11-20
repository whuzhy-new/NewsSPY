import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { chmodSync, closeSync, mkdirSync, openSync } from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { promisify } from 'node:util'
import { openOAuthStore } from './oauth-store.mjs'

const derive = promisify(scrypt)
const hashOptions = { N: 2 ** 17, r: 8, p: 1, maxmem: 160 * 1024 * 1024 }
const digest = value => createHash('sha256').update(value).digest('hex')
const normalize = value => typeof value === 'string' ? value.trim().toLowerCase() : ''
const view = 'id, username, role, enabled'
const sessionAge = 7 * 24 * 60 * 60 * 1000
const dummySalt = randomBytes(16).toString('hex')
const dummyHash = Buffer.alloc(64)
const validToken = token => typeof token === 'string' && /^[a-f0-9]{64}$/.test(token)
const validPassword = password => typeof password === 'string' && Buffer.byteLength(password) <= 1024
const problem = (message, status = 400) => Object.assign(new Error(message), { status })

export function openAccounts(root) {
  const directory = path.join(root, 'newslist')
  mkdirSync(directory, { recursive: true })
  const file = path.join(directory, 'accounts.sqlite')
  closeSync(openSync(file, 'a', 0o600))
  chmodSync(file, 0o600)
  const db = new DatabaseSync(file)
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      role TEXT NOT NULL CHECK (role IN ('admin', 'reader')),
      enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
      salt TEXT NOT NULL,
      password_hash TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS sessions_by_user ON sessions(user_id);
    CREATE INDEX IF NOT EXISTS sessions_by_expiry ON sessions(expires_at);
  `)

  function transaction(callback) {
    db.exec('BEGIN IMMEDIATE')
    try {
      const result = callback()
      db.exec('COMMIT')
      return result
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }

  async function makePassword(password) {
    if (!validPassword(password) || [...password].length < 15) throw problem('密码至少需要 15 个字符，且不能超过 1024 字节。')
    const salt = randomBytes(16).toString('hex')
    return { salt, hash: (await derive(password, salt, 64, hashOptions)).toString('hex') }
  }

  async function verifyPassword(password, user) {
    if (!validPassword(password)) return false
    const actual = await derive(password, user?.salt ?? dummySalt, 64, hashOptions)
    const expected = user ? Buffer.from(user.password_hash, 'hex') : dummyHash
    return timingSafeEqual(actual, expected)
  }

  const oauth = openOAuthStore(db, transaction)
  const credentials = name => db.prepare('SELECT * FROM users WHERE username = ?').get(normalize(name))
  const revoke = id => {
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id)
    oauth.revokeUser(id)
  }

  return {
    oauth,
    close: () => db.close(),
    hasUsers: () => Boolean(db.prepare('SELECT 1 FROM users LIMIT 1').get()),
    list: () => db.prepare(`SELECT ${view} FROM users ORDER BY username`).all(),
    async create(username, password, role, actor) {
      const name = normalize(username)
      if (!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(name)) throw problem('用户名需为 3–32 位英文字母、数字、点、下划线或连字符，并以字母或数字开头。')
      if (!['admin', 'reader'].includes(role)) throw problem('请选择有效的账号角色。')
      const { salt, hash } = await makePassword(password)
      return transaction(() => {
        if (actor && !db.prepare("SELECT 1 FROM users WHERE id = ? AND role = 'admin' AND enabled = 1").get(actor)) throw problem('需要管理员权限。', 403)
        if (credentials(name)) throw problem('用户名已存在。', 409)
        return db.prepare(`INSERT INTO users (username, role, salt, password_hash) VALUES (?, ?, ?, ?) RETURNING ${view}`).get(name, role, salt, hash)
      })
    },
    async login(username, password) {
      const user = credentials(username)
      const verified = await verifyPassword(password, user)
      if (!verified || !user?.enabled) return null
      const token = randomBytes(32).toString('hex')
      const now = Date.now()
      const current = transaction(() => {
        const account = db.prepare(`SELECT ${view} FROM users WHERE id = ? AND password_hash = ? AND enabled = 1`).get(user.id, user.password_hash)
        if (!account) return null
        db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now)
        db.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run(digest(token), account.id, now + sessionAge)
        return account
      })
      return current && { token, user: current, maxAge: sessionAge }
    },
    session(token) {
      if (!validToken(token)) return null
      return db.prepare(`
        SELECT users.id, username, role, enabled FROM sessions JOIN users ON users.id = sessions.user_id
        WHERE token_hash = ? AND expires_at > ? AND enabled = 1
      `).get(digest(token), Date.now()) ?? null
    },
    logout(token) {
      if (validToken(token)) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(digest(token))
    },
    setEnabled(actor, id, enabled) {
      if (id === actor) throw problem('当前账号不能停用自己。')
      return transaction(() => {
        if (!db.prepare("SELECT 1 FROM users WHERE id = ? AND role = 'admin' AND enabled = 1").get(actor)) throw problem('需要管理员权限。', 403)
        const user = db.prepare(`UPDATE users SET enabled = ? WHERE id = ? RETURNING ${view}`).get(Number(enabled), id)
        if (!user) throw problem('账号不存在。', 404)
        if (!enabled) revoke(id)
        return user
      })
    },
    async changePassword(username, password, currentPassword) {
      const user = credentials(username)
      if (!user) throw problem('账号不存在。', 404)
      if (currentPassword !== undefined && !await verifyPassword(currentPassword, user)) throw problem('当前密码不正确。')
      const { salt, hash } = await makePassword(password)
      transaction(() => {
        const result = db.prepare('UPDATE users SET salt = ?, password_hash = ? WHERE id = ? AND password_hash = ?')
          .run(salt, hash, user.id, user.password_hash)
        if (!result.changes) throw problem('账号已更新，请重试。', 409)
        revoke(user.id)
      })
    },
  }
}
