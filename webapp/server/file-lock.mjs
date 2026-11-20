import fs from 'node:fs/promises'

const busy = () => Object.assign(new Error('文件正在更新，请稍后重试。'), { status: 409 })
const sameFile = (left, right) => left.dev === right.dev && left.ino === right.ino

async function owner(directory) {
  try {
    const value = JSON.parse(await fs.readFile(`${directory}/owner.json`, 'utf8'))
    if (Number.isSafeInteger(value.pid) && value.pid > 0) return value.pid
  } catch { /* A missing or unfinished owner must never be stolen. */ }
  throw busy()
}

function isDead(pid) {
  try { process.kill(pid, 0); return false } catch (error) {
    return error.code === 'ESRCH'
  }
}

async function reclaim(directory) {
  let identity
  try { identity = await fs.stat(directory) } catch { throw busy() }
  const pid = await owner(directory)
  if (!isDead(pid)) throw busy()

  // Serialize stale-owner cleanup too. Otherwise two reclaimers could remove
  // the live lock that the first one just recreated. Python uses this marker.
  const marker = `${directory}/.reclaim`
  let markerIdentity
  try {
    await fs.writeFile(marker, JSON.stringify({ pid: process.pid }), { flag: 'wx', mode: 0o600 })
    markerIdentity = await fs.stat(marker)
    if (!sameFile(identity, await fs.stat(directory)) || await owner(directory) !== pid || !isDead(pid)) throw busy()
    await fs.rm(directory, { recursive: true })
  } catch (error) {
    if (error.status === 409) throw error
    throw busy()
  } finally {
    if (markerIdentity) {
      try {
        if (sameFile(markerIdentity, await fs.stat(marker))) await fs.unlink(marker)
      } catch (error) { if (error.code !== 'ENOENT') throw error }
    }
  }
}

export async function withFileLock(target, callback) {
  const directory = `${target}.lock`
  let identity
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await fs.mkdir(directory, { mode: 0o700 })
      identity = await fs.stat(directory)
      break
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
      if (attempt !== 0) throw busy()
      await reclaim(directory)
    }
  }
  try {
    await fs.writeFile(`${directory}/owner.json`, JSON.stringify({ pid: process.pid }), { flag: 'wx', mode: 0o600 })
    return await callback()
  } finally {
    try {
      if (sameFile(identity, await fs.stat(directory))) await fs.rm(directory, { recursive: true })
    } catch (error) { if (error.code !== 'ENOENT') throw error }
  }
}
