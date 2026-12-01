import { app, safeStorage } from 'electron'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

// The API key is encrypted with the desktop keyring (GNOME Keyring / KWallet) via Electron's safeStorage.
const file = () => join(app.getPath('userData'), 'secrets.json')

function saved(): string | null {
  try {
    const { anthropic } = JSON.parse(readFileSync(file(), 'utf8'))
    return safeStorage.decryptString(Buffer.from(anthropic, 'base64'))
  } catch { return null }
}

export function apiKey(): { key: string; source: 'saved' | 'environment' } | null {
  const k = saved()
  if (k) return { key: k, source: 'saved' }
  return process.env.ANTHROPIC_API_KEY ? { key: process.env.ANTHROPIC_API_KEY, source: 'environment' } : null
}

export function setApiKey(key: string | null) {
  if (!key) return rmSync(file(), { force: true })
  writeFileSync(file(), JSON.stringify({ anthropic: safeStorage.encryptString(key).toString('base64') }), { mode: 0o600 })
}

/** "gnome_libsecret", "kwallet5"... or "basic_text" when no keyring is running (weak obfuscation only). */
export const keyring = () => (process.platform === 'linux' ? safeStorage.getSelectedStorageBackend() : 'os')
