import { createHash, randomBytes } from 'node:crypto'

const minute = 60_000
const consentAge = 10 * minute
const codeAge = 2 * minute
const accessAge = 60 * minute
const grantAge = 30 * 24 * 60 * minute
const opaque = () => randomBytes(32).toString('base64url')
const digest = value => createHash('sha256').update(value).digest('hex')

export function openOAuthStore(db, transaction) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS oauth_requests (
      hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      session_hash TEXT NOT NULL REFERENCES sessions(token_hash) ON DELETE CASCADE,
      request TEXT NOT NULL,
      expires_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS oauth_requests_by_session ON oauth_requests(session_hash);
    CREATE TABLE IF NOT EXISTS oauth_codes (
      hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      request TEXT NOT NULL,
      expires_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS oauth_codes_by_user ON oauth_codes(user_id);
    CREATE TABLE IF NOT EXISTS oauth_grants (
      id TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      client_id TEXT NOT NULL,
      scopes TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      resource TEXT
    );
    CREATE INDEX IF NOT EXISTS oauth_grants_by_user ON oauth_grants(user_id);
    CREATE TABLE IF NOT EXISTS oauth_access (
      hash TEXT PRIMARY KEY,
      grant_id TEXT NOT NULL REFERENCES oauth_grants(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL,
      access_scope TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS oauth_access_by_grant ON oauth_access(grant_id);
    CREATE TABLE IF NOT EXISTS oauth_refresh (
      hash TEXT PRIMARY KEY,
      grant_id TEXT NOT NULL REFERENCES oauth_grants(id) ON DELETE CASCADE,
      used INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS oauth_refresh_by_grant ON oauth_refresh(grant_id);
    CREATE TABLE IF NOT EXISTS oauth_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS oauth_mcp_clients (
      id TEXT PRIMARY KEY,
      fingerprint TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      redirects TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
  `)
  if (!db.prepare("SELECT 1 FROM pragma_table_info('oauth_grants') WHERE name = 'resource'").get()) {
    transaction(() => {
      if (!db.prepare("SELECT 1 FROM pragma_table_info('oauth_grants') WHERE name = 'resource'").get()) {
        db.exec('ALTER TABLE oauth_grants ADD COLUMN resource TEXT')
      }
    })
  }
  if (!db.prepare("SELECT 1 FROM pragma_table_info('oauth_access') WHERE name = 'access_scope'").get()) {
    transaction(() => {
      if (!db.prepare("SELECT 1 FROM pragma_table_info('oauth_access') WHERE name = 'access_scope'").get()) {
        db.exec(`ALTER TABLE oauth_access ADD COLUMN access_scope TEXT;
          UPDATE oauth_access SET access_scope = (
            SELECT scopes FROM oauth_grants WHERE id = oauth_access.grant_id
          );`)
      }
    })
  }
  db.prepare("INSERT OR IGNORE INTO oauth_settings VALUES ('cursor_secret', ?)").run(opaque())
  const cursorSecret = db.prepare("SELECT value FROM oauth_settings WHERE key = 'cursor_secret'").get().value
  const prune = now => {
    for (const table of ['oauth_requests', 'oauth_codes', 'oauth_grants', 'oauth_access']) {
      db.prepare(`DELETE FROM ${table} WHERE expires_at <= ?`).run(now)
    }
  }
  const grantForToken = (table, hash, now) => db.prepare(`
    SELECT g.id, g.client_id, g.scopes, g.expires_at AS grant_expires_at, g.resource, t.*
    FROM ${table} AS t
    JOIN oauth_grants AS g ON g.id = t.grant_id
    JOIN users AS u ON u.id = g.user_id
    WHERE t.hash = ? AND u.enabled = 1 AND g.expires_at > ?
  `).get(hash, now)
  const removeGrant = id => db.prepare('DELETE FROM oauth_grants WHERE id = ?').run(id)
  function issue(grant, now, scopes = grant.scopes) {
    const accessToken = opaque()
    const refreshToken = opaque()
    const expiresAt = Math.min(now + accessAge, grant.grant_expires_at)
    db.prepare('INSERT INTO oauth_access (hash, grant_id, expires_at, access_scope) VALUES (?, ?, ?, ?)')
      .run(digest(accessToken), grant.id, expiresAt, scopes)
    db.prepare('INSERT INTO oauth_refresh (hash, grant_id) VALUES (?, ?)').run(digest(refreshToken), grant.id)
    return {
      access_token: accessToken, token_type: 'Bearer', expires_in: Math.ceil((expiresAt - now) / 1000),
      refresh_token: refreshToken, scope: scopes,
    }
  }

  return {
    cursorSecret,
    mcpClient(id) {
      const row = db.prepare('SELECT name, redirects FROM oauth_mcp_clients WHERE id = ?').get(id)
      return row && { id, name: row.name, redirectUris: JSON.parse(row.redirects), mcpOnly: true }
    },
    registerMcpClient(name, redirects, now) {
      return transaction(() => {
        const fingerprint = digest(JSON.stringify([name, redirects]))
        const prior = db.prepare('SELECT id, created_at FROM oauth_mcp_clients WHERE fingerprint = ?').get(fingerprint)
        if (prior) return prior
        const recent = db.prepare('SELECT COUNT(*) AS count FROM oauth_mcp_clients WHERE created_at > ?').get(now - minute).count
        const total = db.prepare('SELECT COUNT(*) AS count FROM oauth_mcp_clients').get().count
        if (recent >= 40 || total >= 10000) return null
        const id = 'mcp-' + opaque()
        db.prepare('INSERT INTO oauth_mcp_clients VALUES (?, ?, ?, ?, ?)').run(id, fingerprint, name, JSON.stringify(redirects), now)
        return { id, created_at: now }
      })
    },
    request(userId, sessionToken, request, now) {
      return transaction(() => {
        prune(now)
        const sessionHash = digest(sessionToken)
        // Limit abandoned previews while allowing several concurrent authorization flows.
        db.prepare(`DELETE FROM oauth_requests WHERE hash IN (
          SELECT hash FROM oauth_requests WHERE session_hash = ?
          ORDER BY rowid DESC LIMIT -1 OFFSET 19
        )`).run(sessionHash)
        const token = opaque()
        db.prepare('INSERT INTO oauth_requests VALUES (?, ?, ?, ?, ?)')
          .run(digest(token), userId, sessionHash, JSON.stringify(request), now + consentAge)
        return token
      })
    },
    consent(token, userId, sessionToken, resolve, now) {
      return transaction(() => {
        const hash = digest(token)
        const row = db.prepare('SELECT request FROM oauth_requests WHERE hash = ? AND user_id = ? AND session_hash = ? AND expires_at > ?')
          .get(hash, userId, digest(sessionToken), now)
        if (!row) return null
        const request = JSON.parse(row.request)
        const approvedScopes = resolve(request)
        db.prepare('DELETE FROM oauth_requests WHERE hash = ?').run(hash)
        if (!approvedScopes) return { request }
        const code = opaque()
        db.prepare('INSERT INTO oauth_codes VALUES (?, ?, ?, ?)')
          .run(digest(code), userId, JSON.stringify({ ...request, scopes: approvedScopes }), now + codeAge)
        return { request, code }
      })
    },
    exchange(code, validate, now) {
      return transaction(() => {
        prune(now)
        const hash = digest(code)
        const row = db.prepare(`
          SELECT c.user_id, c.request FROM oauth_codes AS c JOIN users AS u ON u.id = c.user_id
          WHERE c.hash = ? AND c.expires_at > ? AND u.enabled = 1
        `).get(hash, now)
        if (!row) return null
        const request = JSON.parse(row.request)
        if (!validate(request)) return null
        db.prepare('DELETE FROM oauth_codes WHERE hash = ?').run(hash)
        const grant = { id: opaque(), client_id: request.clientId, scopes: request.scopes.join(' '), grant_expires_at: now + grantAge }
        db.prepare('INSERT INTO oauth_grants (id, user_id, client_id, scopes, created_at, expires_at, resource) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .run(grant.id, row.user_id, grant.client_id, grant.scopes, now, grant.grant_expires_at, request.resource ?? null)
        return issue(grant, now)
      })
    },
    refresh(token, clientId, allowedScopes, requested, resource, now) {
      return transaction(() => {
        prune(now)
        const hash = digest(token)
        const grant = grantForToken('oauth_refresh', hash, now)
        if (!grant || grant.client_id !== clientId || grant.resource !== resource) return null
        const approved = grant.scopes.split(' ')
        if (!approved.every(scope => allowedScopes.includes(scope))) return null
        if (grant.used) {
          removeGrant(grant.id)
          return null
        }
        if (requested && !requested.every(scope => approved.includes(scope))) return { error: 'invalid_scope' }
        db.prepare('UPDATE oauth_refresh SET used = 1 WHERE hash = ?').run(hash)
        return issue(grant, now, requested?.join(' '))
      })
    },
    access(token, now) {
      const row = grantForToken('oauth_access', digest(token), now)
      return row && row.expires_at > now ? { id: row.id, clientId: row.client_id, scopes: row.access_scope.split(' '), resource: row.resource } : null
    },
    grants(userId, now) {
      return db.prepare(`
        SELECT id, client_id, scopes, created_at, expires_at
        FROM oauth_grants WHERE user_id = ? AND expires_at > ? ORDER BY created_at DESC, id
      `).all(userId, now)
    },
    revoke(userId, id) {
      return db.prepare('DELETE FROM oauth_grants WHERE id = ? AND user_id = ?').run(id, userId).changes > 0
    },
    revokeUser(userId) {
      db.prepare('DELETE FROM oauth_grants WHERE user_id = ?').run(userId)
      db.prepare('DELETE FROM oauth_codes WHERE user_id = ?').run(userId)
    },
  }
}
