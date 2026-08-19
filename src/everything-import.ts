export const EVERYTHING_IMPORT_PATH = '/plugins/dsh-everything-oauth/auth/import'

export async function importEverythingOAuth(
  sourceId: string,
  deps: { origin: string; fetchImpl: typeof fetch },
): Promise<boolean> {
  try {
    const response = await deps.fetchImpl(`${deps.origin}${EVERYTHING_IMPORT_PATH}`, {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ ids: [sourceId] }),
    })
    return response.ok
  } catch {
    return false
  }
}
