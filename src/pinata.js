const UPLOAD_URL = 'https://uploads.pinata.cloud/v3/files'
const TIMEOUT_MS = 120_000
const REJECTED_KEY = 'Pinata did not accept the key. Check it in settings.'

export const IPFS_GATEWAY = 'https://ipfs.io/ipfs/'

const isRejectedKey = (status) => status === 401 || status === 403

export const uploadFile = async (key, file, name) => {
  const form = new FormData()

  form.append('network', 'public')
  form.append('name', name)
  form.append('file', file, name)

  const res = await fetch(UPLOAD_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${ key }` },
    body: form,
    credentials: 'omit',
    signal: AbortSignal.timeout(TIMEOUT_MS)
  })

  if (isRejectedKey(res.status)) throw new Error(REJECTED_KEY)
  if (!res.ok) throw new Error(`Upload to Pinata failed with HTTP ${ res.status }.`)

  const { data } = await res.json()

  if (!data?.cid) throw new Error('Pinata did not return a file link.')

  return `${ IPFS_GATEWAY }${ data.cid }`
}

export const uploadJson = (key, json, name) => {
  const file = new Blob([JSON.stringify(json, null, 2)], { type: 'application/json' })

  return uploadFile(key, file, name)
}
