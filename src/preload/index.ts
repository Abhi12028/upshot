import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { Levels, Meeting } from '../shared/types'

const listen = <T>(channel: string) => (cb: (value: T) => void) => {
  const handler = (_e: IpcRendererEvent, v: T) => cb(v)
  ipcRenderer.on(channel, handler)
  return () => { ipcRenderer.removeListener(channel, handler) }
}

const api = {
  list: (): Promise<Meeting[]> => ipcRenderer.invoke('meetings:list'),
  update: (id: string, patch: { title?: string; notes?: string }): Promise<Meeting | null> =>
    ipcRenderer.invoke('meetings:update', id, patch),
  start: (): Promise<Meeting> => ipcRenderer.invoke('rec:start'),
  stop: (): Promise<Meeting | null> => ipcRenderer.invoke('rec:stop'),
  onLevels: listen<Levels>('rec:levels'),
  onProblem: listen<string>('rec:problem'),
  onTheme: listen<'dark' | 'light'>('theme')
}

contextBridge.exposeInMainWorld('api', api)
export type Api = typeof api
