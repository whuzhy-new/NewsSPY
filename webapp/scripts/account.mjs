import { createInterface } from 'node:readline/promises'
import { Writable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { openAccounts } from '../server/accounts.mjs'

const [action, username] = process.argv.slice(2)
if (!['create-admin', 'reset-password'].includes(action) || !username || !process.stdin.isTTY) {
  console.error('用法：npm run account -- create-admin <用户名> 或 npm run account -- reset-password <用户名>。请在交互式终端运行。')
  process.exit(1)
}

const output = new Writable({ write(_chunk, _encoding, done) { done() } })
const input = createInterface({ input: process.stdin, output, terminal: true, historySize: 0 })
input.on('SIGINT', () => process.exit(130))
async function readPassword(prompt) {
  process.stderr.write(prompt)
  try { return await input.question('') } finally { process.stderr.write('\n') }
}

try {
  const password = await readPassword('新密码（输入不回显）：')
  if (password !== await readPassword('确认密码：')) throw new Error('两次密码不一致。')
  const root = process.env.NEWSSPY_DATA_ROOT || fileURLToPath(new URL('../../', import.meta.url))
  const accounts = openAccounts(root)
  try {
    if (action === 'create-admin') await accounts.create(username, password, 'admin')
    else await accounts.changePassword(username, password)
  } finally { accounts.close() }
  console.log(action === 'create-admin' ? '管理员已创建。' : '密码已重置，旧会话已退出。')
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
} finally { input.close() }
