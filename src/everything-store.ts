import { join } from 'node:path'

export function everythingOAuthPath(): string {
  const home = process.env['DSH_HOME']
  if (home !== undefined && home.length > 0) return join(home, '.everything-oauth.json')
  return join(process.env['HOME'] ?? '', '.dsh', '.everything-oauth.json')
}
