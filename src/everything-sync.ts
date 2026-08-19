export interface LiveOAuthTokens {
  access: string
  refresh: string | null
  expires: number
}

export function applyEverythingOAuthTokens(
  document: unknown,
  keys: readonly string[],
  tokens: LiveOAuthTokens,
): { version: unknown; credentials: Record<string, unknown>; routes: Record<string, unknown> } {
  const source = isRecord(document) ? document : {}
  const credentials = isRecord(source['credentials']) ? { ...source['credentials'] } : {}
  const routes = isRecord(source['routes']) ? { ...source['routes'] } : {}
  for (const key of keys) {
    const current = credentials[key]
    if (!isRecord(current) || current['type'] !== 'oauth') continue
    credentials[key] = {
      ...current,
      type: 'oauth',
      access: tokens.access,
      refresh: tokens.refresh ?? current['refresh'],
      expires: tokens.expires,
    }
  }
  return {
    version: source['version'] ?? 1,
    credentials,
    routes,
  }
}

export async function writeEverythingOAuthTokens(
  path: string,
  keys: readonly string[],
  tokens: LiveOAuthTokens,
  io: {
    readText: (path: string) => Promise<string>
    writeJson: (path: string, json: unknown, mode: number) => Promise<void>
  },
): Promise<void> {
  const document = JSON.parse(await io.readText(path)) as unknown
  await io.writeJson(path, applyEverythingOAuthTokens(document, keys, tokens), 0o600)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
