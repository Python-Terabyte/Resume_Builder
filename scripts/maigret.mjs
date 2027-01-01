// Starts the username search service on this computer: npm run maigret
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'maigret')
const python = ['.venv/Scripts/python.exe', '.venv/bin/python'].map((p) => path.join(dir, p)).find(existsSync)
if (!python) {
  console.error("Set maigret up first:\n  cd maigret\n  python -m venv .venv\n  then, with that environment active: pip install -e '.[pdf]'")
  process.exit(1)
}
spawn(python, ['-m', 'maigret', '--web', process.env.MAIGRET_PORT || '5000'], { cwd: dir, stdio: 'inherit' })
  .on('exit', (code) => process.exit(code ?? 0))
