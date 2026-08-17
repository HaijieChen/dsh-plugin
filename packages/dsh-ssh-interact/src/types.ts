export type SessionStatus = 'connecting' | 'awaiting-sms' | 'awaiting-host' | 'ready' | 'closed'

export interface InteractHost {
  alias: string
  host: string
  port: number
  user: string
  keyPath?: string
  passphrase?: string
  defaultTarget?: string
  createdAt: number
  updatedAt: number
}

export interface InteractFile {
  version: 1
  hosts: InteractHost[]
}
