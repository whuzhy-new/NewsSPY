import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
const root = fileURLToPath(new URL('../', import.meta.url))
const hasUv = spawnSync('uv', ['--version'], { stdio: 'ignore' }).status === 0
const installer = hasUv ? ['uv', ['pip', 'install', '--python', '.venv/bin/python', '-r', 'requirements-crawler.txt']] : ['.venv/bin/python', ['-m', 'pip', 'install', '-r', 'requirements-crawler.txt']]
for (const [command, args] of [['python3', ['-m', 'venv', '.venv']], installer]) {
  const result = spawnSync(command, args, { cwd: root, stdio: 'inherit' })
  if (result.status !== 0) process.exit(result.status || 1)
}
console.log('采集环境已就绪，服务会自动使用 webapp/.venv 中的 Python。')
