import { uploadFile, uploadJson } from './pinata.js'

export const LINK_FIELDS = ['website', 'twitter', 'telegram']

const FETCH_TIMEOUT_MS = 10_000

const uploads = new Map()

const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value)

export const isWebLink = (value) => /^https?:\/\//i.test(value)

export const textField = (json, key) => typeof json[key] === 'string' ? json[key] : ''

export const imageType = (json) => {
  const [file] = Array.isArray(json.properties?.files) ? json.properties.files : []

  return typeof file?.type === 'string' ? file.type : ''
}

export const fetchJson = async (uri) => {
  if (!isWebLink(uri)) return {}

  try {
    const res = await fetch(uri, {
      credentials: 'omit',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
    })

    const json = res.ok ? await res.json() : {}

    return isObject(json) ? json : {}
  } catch {
    return {}
  }
}

export const buildJson = (base, { name, symbol, description, image, type, links }) => {
  const json = { ...base, name, symbol, description, image }
  const file = type ? { uri: image, type } : { uri: image }
  const properties = isObject(base.properties) ? base.properties : {}

  LINK_FIELDS.forEach((field) => {
    if (links[field]) json[field] = links[field]
    else delete json[field]
  })

  json.properties = { ...properties, files: [file], category: 'image' }

  return json
}

const once = async (key, upload) => {
  if (!uploads.has(key)) uploads.set(key, await upload())

  return uploads.get(key)
}

export const uploadImage = (pinataKey, file) => once(
  `file:${ file.name }:${ file.size }:${ file.lastModified }`,
  () => uploadFile(pinataKey, file, file.name)
)

export const uploadMetadata = (pinataKey, json) => once(
  `json:${ JSON.stringify(json) }`,
  () => uploadJson(pinataKey, json, `${ json.symbol || 'token' }.json`)
)
