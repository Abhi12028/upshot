import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { AiState, CalState, DetectEvent, Levels, Meeting, SearchHit, Settings, Template, TxState } from '../shared/types'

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
  onTheme: listen<'dark' | 'light'>('theme'),
  getTranscript: (id: string): Promise<TxState> => ipcRenderer.invoke('tx:get', id),
  transcribe: (id: string): Promise<void> => ipcRenderer.invoke('tx:transcribe', id),
  onTranscript: (cb: (id: string, state: TxState) => void) => {
    const handler = (_e: IpcRendererEvent, id: string, state: TxState) => cb(id, state)
    ipcRenderer.on('tx:update', handler)
    return () => { ipcRenderer.removeListener('tx:update', handler) }
  },
  getAi: (id: string): Promise<AiState> => ipcRenderer.invoke('ai:get', id),
  generateAi: (id: string, template?: Template): Promise<void> => ipcRenderer.invoke('ai:generate', id, template),
  setActionDone: (id: string, index: number, done: boolean): Promise<void> => ipcRenderer.invoke('ai:done', id, index, done),
  onAi: (cb: (id: string, state: AiState) => void) => {
    const handler = (_e: IpcRendererEvent, id: string, state: AiState) => cb(id, state)
    ipcRenderer.on('ai:update', handler)
    return () => { ipcRenderer.removeListener('ai:update', handler) }
  },
  getSettings: (): Promise<Settings> => ipcRenderer.invoke('settings:get'),
  setApiKey: (key: string | null): Promise<void> => ipcRenderer.invoke('settings:key', key),
  getCalendar: (): Promise<CalState> => ipcRenderer.invoke('cal:get'),
  setCalendarLink: (link: string | null): Promise<CalState> => ipcRenderer.invoke('cal:link', link),
  onCalendar: listen<CalState>('cal:update'),
  search: (q: string): Promise<SearchHit[]> => ipcRenderer.invoke('search', q),
  onDetect: listen<DetectEvent>('detect'),
  dismissDetect: (): Promise<void> => ipcRenderer.invoke('detect:dismiss'),
  onCommand: listen<'start' | 'stop'>('command')
}

contextBridge.exposeInMainWorld('api', api)
export type Api = typeof api
