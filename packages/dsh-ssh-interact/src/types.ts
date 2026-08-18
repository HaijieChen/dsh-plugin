export type SessionStatus = 'connecting' | 'awaiting-sms' | 'awaiting-host' | 'ready' | 'closed'

export interface BastionAsset {
  name: string
  ip?: string
  index?: string
}

export interface InteractHost {
  alias: string
  host: string
  port: number
  user: string
  keyPath?: string
  passphrase?: string
  defaultTarget?: string
  assets?: BastionAsset[]
  createdAt: number
  updatedAt: number
}

export interface InteractFile {
  version: 1
  hosts: InteractHost[]
}
