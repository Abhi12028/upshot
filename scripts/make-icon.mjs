// Renders resources/icon.svg to PNGs with Electron's own Chromium, so no image tooling is needed.
// Run: npx electron scripts/make-icon.mjs
import { app, BrowserWindow } from 'electron'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const dir = join(import.meta.dirname, '../resources')
const svg = readFileSync(join(dir, 'icon.svg'), 'utf8')
const SIZES = [16, 24, 32, 48, 64, 128, 256, 512]

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false })
  await win.loadURL('about:blank')
  for (const size of SIZES) {
    const png = await win.webContents.executeJavaScript(`new Promise((ok, fail) => {
      const img = new Image()
      img.onload = () => {
        const c = Object.assign(document.createElement('canvas'), { width: ${size}, height: ${size} })
        c.getContext('2d').drawImage(img, 0, 0, ${size}, ${size})
        ok(c.toDataURL('image/png').split(',')[1])
      }
      img.onerror = fail
      img.src = 'data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}'
    })`)
    writeFileSync(join(dir, size === 512 ? 'icon.png' : `icon-${size}.png`), Buffer.from(png, 'base64'))
  }
  console.log('wrote', SIZES.length, 'PNGs to resources/')
  app.quit()
})
