import { address, isAddress } from '@solana/kit'
import {
  createDefaultAuthorizationCache,
  createDefaultChainSelector,
  createDefaultWalletNotFoundHandler,
  registerMwa
} from '@solana-mobile/wallet-standard-mobile'
import { DEFAULT_CLUSTER, HELIUS_KEY } from '../config.js'
import { CLUSTERS, createWalletClient, explorerUrl, heliusUrl } from './cluster.js'
import { $, button, el, infoTable, setStatus, showPreview, store, stored } from './dom.js'
import {
  buildJson,
  fetchJson,
  imageType,
  isWebLink,
  LINK_FIELDS,
  textField,
  uploadImage,
  uploadMetadata
} from './offchain.js'
import {
  createToken,
  fromBaseUnits,
  loadToken,
  lockMetadata,
  MAX_DECIMALS,
  metadataProblem,
  revokeAuthority,
  toBaseUnits,
  updateMetadata
} from './token.js'

const MAX_IMAGE_BYTES = 5 * 1024 * 1024
const NO_HELIUS = 'Add a Helius API key in settings at the bottom first.'
const NO_PINATA = 'Add a Pinata key in settings at the bottom first.'
const NO_WALLET = 'Connect a wallet first.'
const BAD_DECIMALS = `Decimals must be a whole number from 0 to ${ MAX_DECIMALS }.`
const NO_WALLETS = 'No Solana wallet found. Install Phantom, Solflare or Backpack, '
  + 'or open this page in your wallet app.'

const KIND_LABELS = {
  classic: 'Classic SPL (Metaplex metadata)',
  token2022: 'Token-2022'
}

const COSTS = {
  classic: 'About 0.02 SOL, most of it is the Metaplex fee',
  token2022: 'About 0.006 SOL'
}

const ERRORS = [
  [/reject|denied|cancel|declin/i, 'You cancelled in your wallet.'],
  [/insufficient|debit an account|prior credit/i, 'Not enough SOL in your wallet for fees and rent.'],
  [/blockhash|expired/i, 'The network took too long to confirm. Check the explorer, then try again.']
]

const SETTINGS = [
  {
    name: 'helius',
    label: 'Helius key',
    storage: 'heliusKey',
    fallback: HELIUS_KEY,
    reload: true
  },
  {
    name: 'pinata',
    label: 'Pinata key',
    storage: 'pinataKey',
    fallback: '',
    reload: false
  }
]

const savedCluster = stored('cluster')
const cluster = CLUSTERS[savedCluster] ? savedCluster : DEFAULT_CLUSTER

let client = null
let draft = null
let token = null
let tokenJson = {}

const pinataKey = () => stored('pinataKey')

const connected = () => client?.wallet.getState().connected ?? null

const walletAddress = () => connected()?.account.address ?? null

const short = (value) => `${ value.slice(0, 4) }...${ value.slice(-4) }`

const masked = (key) => `${ key.slice(0, 4) }...${ key.slice(-4) }`

const linkTo = (path, text) => el('a', { text, href: explorerUrl(cluster, path) })

const errorMessages = (error) => {
  const messages = []

  for (let current = error; current; current = current.cause) {
    messages.push(current.message ?? '', ...(current.context?.logs ?? []))
  }

  return messages.join(' ')
}

const errorText = (error) => {
  const match = ERRORS.find(([pattern]) => pattern.test(errorMessages(error)))

  return match ? match[1] : error.message || 'Something went wrong.'
}

const busy = async (container, task) => {
  const buttons = [...container.querySelectorAll('button')]

  buttons.forEach((node) => { node.disabled = true })

  try {
    return await task()
  } finally {
    buttons.forEach((node) => { node.disabled = false })
  }
}

const showDone = (selector, text, signature) => {
  const node = $(selector)

  node.className = 'status done'
  node.replaceChildren(`${ text } `, linkTo(`tx/${ signature }`, 'View transaction'))
}

const readLinks = (prefix) => Object.fromEntries(
  LINK_FIELDS.map((field) => [field, $(`#${ prefix }-${ field }`).value.trim()])
)

const isValidDecimals = (decimals) => Number.isInteger(decimals)
  && decimals >= 0
  && decimals <= MAX_DECIMALS

const imageProblem = (file) => file && file.size > MAX_IMAGE_BYTES
  ? 'The image is over 5 MB. Use a smaller one.'
  : null

const readDraft = () => {
  const decimals = Number($('#create-decimals').value)
  const [image] = $('#create-image').files
  const supply = $('#create-supply').value

  return {
    kind: $('#create-kind').value,
    name: $('#create-name').value.trim(),
    symbol: $('#create-symbol').value.trim(),
    description: $('#create-description').value.trim(),
    links: readLinks('create'),
    image,
    decimals,
    amount: isValidDecimals(decimals) ? toBaseUnits(supply, decimals) : null,
    revokeMint: $('#create-revoke-mint').checked,
    noFreeze: $('#create-no-freeze').checked,
    lockMetadata: $('#create-lock').checked
  }
}

const DRAFT_CHECKS = [
  () => !client && NO_HELIUS,
  () => !connected()?.signer && NO_WALLET,
  () => !pinataKey() && NO_PINATA,
  (d) => !isValidDecimals(d.decimals) && BAD_DECIMALS,
  (d) => d.amount === null && 'The supply is not a valid number for these decimals.',
  (d) => !d.image && 'Choose an image.',
  (d) => imageProblem(d.image),
  (d) => metadataProblem({ ...d, uri: '' })
]

const draftProblem = (d) => DRAFT_CHECKS.map((check) => check(d)).find(Boolean) ?? null

const hideReview = () => {
  draft = null
  $('#create-review').hidden = true
}

const renderCreated = (mint, signature) => {
  const actions = el('div', { className: 'row' }, [
    button('Copy address', () => navigator.clipboard.writeText(mint)),
    button('Manage this token', () => {
      $('#load-mint').value = mint
      loadMint(mint)
    }),
    linkTo(`address/${ mint }`, 'View token'),
    linkTo(`tx/${ signature }`, 'View transaction')
  ])

  $('#create-result').replaceChildren(el('div', { className: 'card' }, [
    infoTable([['Token address', mint, 'address']]),
    actions
  ]))
}

const confirmCreate = async () => {
  const current = draft
  const key = pinataKey()

  await busy($('#create-review'), async () => {
    try {
      setStatus('#create-status', 'Uploading the image...')

      const image = await uploadImage(key, current.image)

      setStatus('#create-status', 'Uploading the metadata...')

      const json = buildJson({}, { ...current, image, type: current.image.type })
      const uri = await uploadMetadata(key, json)

      setStatus('#create-status', 'Confirm in your wallet...')

      const { mint, signature } = await createToken(client, { ...current, uri })

      hideReview()
      showDone('#create-status', 'Token created.', signature)
      renderCreated(mint, signature)
    } catch (error) {
      setStatus('#create-status', errorText(error), 'error')
    }
  })
}

const renderReview = () => {
  const rows = [
    ['Network', CLUSTERS[cluster].label],
    ['Paid by', walletAddress(), 'address'],
    ['Type', KIND_LABELS[draft.kind]],
    ['Name', draft.name],
    ['Symbol', draft.symbol],
    ['Supply', fromBaseUnits(draft.amount, draft.decimals)],
    ['Decimals', String(draft.decimals)],
    ['Mint authority', draft.revokeMint ? 'Given up right after minting' : 'Your wallet'],
    ['Freeze authority', draft.noFreeze ? 'None' : 'Your wallet'],
    ['Metadata', draft.lockMetadata ? 'Locked' : 'Your wallet can change it'],
    ['Cost', COSTS[draft.kind]]
  ]

  const create = button('Create token', confirmCreate)

  create.className = 'primary'

  $('#create-review').replaceChildren(
    el('h3', { text: 'Check before you sign' }),
    infoTable(rows),
    el('p', {
      className: 'hint',
      text: 'The image and metadata are uploaded to IPFS first, then your wallet asks you to sign.'
    }),
    el('div', { className: 'row' }, [create, button('Edit', hideReview)])
  )

  $('#create-review').hidden = false
}

const onCreateSubmit = (event) => {
  event.preventDefault()

  const next = readDraft()
  const problem = draftProblem(next)

  $('#create-result').replaceChildren()

  if (problem) {
    hideReview()
    setStatus('#create-status', problem, 'error')

    return
  }

  draft = next
  setStatus('#create-status', '')
  renderReview()
}

const authorityLabel = (value, none) => {
  if (!value) return none

  return value === walletAddress() ? `You (${ short(value) })` : value
}

const ACTIONS = [
  {
    label: 'Give up mint authority',
    authority: (t) => t.mintAuthority,
    warning: 'No one will ever be able to mint more of this token.',
    run: (t) => revokeAuthority(client, t, 'MintTokens')
  },
  {
    label: 'Remove freeze authority',
    authority: (t) => t.freezeAuthority,
    warning: 'No one will be able to freeze holders\' tokens.',
    run: (t) => revokeAuthority(client, t, 'FreezeAccount')
  },
  {
    label: 'Lock metadata',
    authority: (t) => t.metadata?.updateAuthority,
    warning: 'No one will be able to change the name, symbol or image.',
    run: (t) => lockMetadata(client, t)
  }
]

const sendAndReload = async (send) => {
  setStatus('#load-status', 'Confirm in your wallet...')

  const signature = await send()

  await loadMint(token.address)
  showDone('#load-status', 'Done.', signature)
}

const runAction = async (action) => {
  const sure = confirm(`${ action.label }? ${ action.warning } This can't be undone.`)

  if (!sure) return

  await busy($('#token-actions'), async () => {
    try {
      await sendAndReload(() => action.run(token))
    } catch (error) {
      setStatus('#load-status', errorText(error), 'error')
    }
  })
}

const actionsHint = (wallet, owned) => {
  if (!wallet) return 'Connect the wallet that controls this token to change it.'
  if (!owned.length) return 'Your wallet has no authority over this token.'

  return ''
}

const renderActions = () => {
  const wallet = walletAddress()
  const owned = ACTIONS.filter((action) => wallet && action.authority(token) === wallet)
  const hint = actionsHint(wallet, owned)
  const buttons = owned.map((action) => button(action.label, () => runAction(action)))

  $('#update-form').hidden = !wallet || token.metadata?.updateAuthority !== wallet
  $('#token-actions').replaceChildren(
    ...buttons,
    ...(hint ? [el('p', { className: 'hint', text: hint })] : [])
  )
}

const renderToken = () => {
  const { metadata } = token
  const locked = 'Locked, no one can change it'
  const image = textField(tokenJson, 'image')
  const supply = fromBaseUnits(token.supply, token.decimals)

  const rows = [
    ['Type', KIND_LABELS[token.kind]],
    ['Name', metadata?.name ?? 'No metadata found'],
    metadata && ['Symbol', metadata.symbol],
    ['Supply', supply],
    ['Decimals', String(token.decimals)],
    ['Mint authority', authorityLabel(token.mintAuthority, 'None, the supply is fixed')],
    ['Freeze authority', authorityLabel(token.freezeAuthority, 'None')],
    metadata && ['Metadata', authorityLabel(metadata.updateAuthority, locked)]
  ].filter(Boolean)

  const picture = isWebLink(image) ? [el('img', { className: 'preview' })] : []

  picture.forEach((node) => { node.src = image })

  $('#token-info').replaceChildren(
    ...picture,
    infoTable(rows),
    linkTo(`address/${ token.address }`, 'View on explorer')
  )

  renderActions()
  $('#token').hidden = false
}

const fillUpdateForm = () => {
  if (!token.metadata) return

  $('#update-name').value = token.metadata.name
  $('#update-symbol').value = token.metadata.symbol
  $('#update-description').value = textField(tokenJson, 'description')
  $('#update-image').value = ''
  showPreview($('#update-image'), $('#update-preview'))

  LINK_FIELDS.forEach((field) => {
    $(`#update-${ field }`).value = textField(tokenJson, field)
  })
}

const loadMint = async (text) => {
  if (!client) return setStatus('#load-status', NO_HELIUS, 'error')
  if (!isAddress(text)) return setStatus('#load-status', 'That is not a Solana address.', 'error')

  setStatus('#load-status', 'Loading...')

  try {
    token = await loadToken(client.rpc, address(text))
    tokenJson = token.metadata ? await fetchJson(token.metadata.uri) : {}

    setStatus('#load-status', '')
    renderToken()
    fillUpdateForm()
  } catch (error) {
    token = null
    $('#token').hidden = true
    setStatus('#load-status', errorText(error), 'error')
  }
}

const updateProblem = (fields, file) => {
  if (!pinataKey()) return NO_PINATA

  return imageProblem(file) ?? metadataProblem({ ...fields, uri: '' })
}

const saveMetadata = async (fields, file) => {
  const key = pinataKey()
  const currentImage = textField(tokenJson, 'image')

  if (!file && !currentImage) throw new Error('Choose an image, the current metadata has none.')

  setStatus('#load-status', file ? 'Uploading the image...' : 'Uploading the metadata...')

  const image = file ? await uploadImage(key, file) : currentImage
  const type = file ? file.type : imageType(tokenJson)
  const uri = await uploadMetadata(key, buildJson(tokenJson, { ...fields, image, type }))

  await sendAndReload(() => updateMetadata(client, token, { ...fields, uri }))
}

const onUpdateSubmit = async (event) => {
  event.preventDefault()

  const [file] = $('#update-image').files

  const fields = {
    name: $('#update-name').value.trim(),
    symbol: $('#update-symbol').value.trim(),
    description: $('#update-description').value.trim(),
    links: readLinks('update')
  }

  const problem = updateProblem(fields, file)

  if (problem) return setStatus('#load-status', problem, 'error')

  await busy($('#update-form'), async () => {
    try {
      await saveMetadata(fields, file)
    } catch (error) {
      setStatus('#load-status', errorText(error), 'error')
    }
  })
}

const renderWallet = () => {
  const { wallets } = client.wallet.getState()
  const current = connected()

  const connect = (wallet) => client.wallet.connect(wallet)
    .catch((error) => setStatus('#wallet-status', errorText(error), 'error'))

  const buttons = current
    ? [button('Disconnect', () => client.wallet.disconnect())]
    : wallets.map((wallet) => button(`Connect ${ wallet.name }`, () => connect(wallet)))

  const status = current
    ? `Connected: ${ current.wallet.name }, ${ current.account.address }`
    : wallets.length ? '' : NO_WALLETS

  $('#wallets').replaceChildren(...buttons)
  setStatus('#wallet-status', status)
  hideReview()

  if (token) renderActions()
}

const setupCluster = () => {
  const select = $('#cluster')

  const options = Object.entries(CLUSTERS).map(([value, { label }]) => {
    const option = el('option', { text: label })

    option.value = value

    return option
  })

  select.replaceChildren(...options)
  select.value = cluster

  select.addEventListener('change', () => {
    store('cluster', select.value)
    location.reload()
  })
}

const setupSetting = (setting) => {
  const input = $(`#${ setting.name }-key`)
  const current = `#${ setting.name }-current`

  const show = () => {
    const saved = stored(setting.storage)
    const fallback = setting.fallback ? 'from config.js' : null

    const text = saved
      ? `Using your ${ setting.label } ${ masked(saved) }.`
      : fallback ? `Using the ${ setting.label } ${ fallback }.` : `No ${ setting.label } saved.`

    setStatus(current, text)
  }

  const save = (value) => {
    store(setting.storage, value)

    if (setting.reload) location.reload()
    else show()
  }

  $(`#${ setting.name }-form`).addEventListener('submit', (event) => {
    event.preventDefault()

    const value = input.value.trim()

    if (!value) return

    input.value = ''
    save(value)
  })

  $(`#${ setting.name }-reset`).addEventListener('click', () => save(null))
  show()
}

const setupForms = () => {
  $('#create-form').addEventListener('submit', onCreateSubmit)
  $('#create-form').addEventListener('input', hideReview)
  $('#update-form').addEventListener('submit', onUpdateSubmit)

  $('#load-form').addEventListener('submit', (event) => {
    event.preventDefault()
    loadMint($('#load-mint').value.trim())
  })

  $('#create-image').addEventListener('change', () => {
    showPreview($('#create-image'), $('#create-preview'))
  })

  $('#update-image').addEventListener('change', () => {
    showPreview($('#update-image'), $('#update-preview'))
  })
}

const start = async () => {
  registerMwa({
    appIdentity: { name: 'Solana Token Creator', uri: location.origin, icon: 'icon.svg' },
    authorizationCache: createDefaultAuthorizationCache(),
    chains: Object.values(CLUSTERS).map(({ chain }) => chain),
    chainSelector: createDefaultChainSelector(),
    onWalletNotFound: createDefaultWalletNotFoundHandler()
  })

  setupCluster()
  SETTINGS.forEach(setupSetting)
  setupForms()

  const heliusKey = stored('heliusKey') || HELIUS_KEY

  if (!heliusKey) {
    setStatus('#wallet-status', NO_HELIUS)
    $('#settings').open = true

    return
  }

  client = await createWalletClient(cluster, heliusUrl(cluster, heliusKey))
  client.wallet.subscribe(renderWallet)
  renderWallet()
}

start()
