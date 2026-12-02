import { app, safeStorage } from 'electron'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

// Secrets (Claude API key, private calendar link) are encrypted with the desktop keyring
// (GNOME Keyring / KWallet) via Electron's safeStorage. One JSON file, one base64 blob per name.
type Name = 'anthropic' | 'calendar'
const file = () => join(app.getPath('userData'), 'secrets.json')

function all(): Partial<Record<Name, string>> {
  try { return JSON.parse(readFileSync(file(), 'utf8')) } catch { return {} }
}

export function getSecret(name: Name): string | null {
  const v = all()[name]
  if (!v) return null
  try { return safeStorage.decryptString(Buffer.from(v, 'base64')) } catch { return null }
}

export function setSecret(name: Name, value: string | null) {
  const s = all()
  if (value) s[name] = safeStorage.encryptString(value).toString('base64')
  else delete s[name]
  if (Object.keys(s).length) writeFileSync(file(), JSON.stringify(s), { mode: 0o600 })
  else rmSync(file(), { force: true })
}

export function apiKey(): { key: string; source: 'saved' | 'environment' } | null {
  const k = getSecret('anthropic')
  if (k) return { key: k, source: 'saved' }
  return process.env.ANTHROPIC_API_KEY ? { key: process.env.ANTHROPIC_API_KEY, source: 'environment' } : null
}
export const setApiKey = (key: string | null) => setSecret('anthropic', key)

/** "gnome_libsecret", "kwallet5"... or "basic_text" when no keyring is running (weak obfuscation only). */
export const keyring = () => (process.platform === 'linux' ? safeStorage.getSelectedStorageBackend() : 'os')
