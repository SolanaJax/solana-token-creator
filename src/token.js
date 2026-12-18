import {
  fetchEncodedAccount,
  generateKeyPairSigner,
  getUtf8Encoder,
  sequentialInstructionPlan,
  unwrapOption
} from '@solana/kit'
import { getTransferSolInstruction } from '@solana-program/system'
import * as classic from '@solana-program/token'
import * as token2022 from '@solana-program/token-2022'
import { createMetadataInstruction, fetchMetadata, updateMetadataInstruction } from './metaplex.js'

export const MAX_DECIMALS = 9
export const LIMITS = { name: 32, symbol: 10, uri: 200 }

const MINT_SIZE = 82
const ACCOUNT_TYPE_OFFSET = 165
const MINT_ACCOUNT_TYPE = 1
const U64_MAX = 2n ** 64n - 1n
const FIELDS = ['name', 'symbol', 'uri']
const FIELD_KINDS = { name: 'Name', symbol: 'Symbol', uri: 'Uri' }

const PROGRAMS = {
  classic: { module: classic, address: classic.TOKEN_PROGRAM_ADDRESS },
  token2022: { module: token2022, address: token2022.TOKEN_2022_PROGRAM_ADDRESS }
}

const utf8 = getUtf8Encoder()

export const byteLength = (text) => utf8.encode(text).length

const kindOfProgram = (programAddress) => Object.keys(PROGRAMS)
  .find((kind) => PROGRAMS[kind].address === programAddress)

const isMintData = (kind, data) => data.length === MINT_SIZE || (
  kind === 'token2022'
  && data.length > ACCOUNT_TYPE_OFFSET
  && data[ACCOUNT_TYPE_OFFSET] === MINT_ACCOUNT_TYPE
)

export const toBaseUnits = (text, decimals) => {
  const [whole, fraction = '', ...rest] = text.trim().replace(/[,_\s]/g, '').split('.')
  const valid = !rest.length && /^\d+$/.test(whole) && /^\d*$/.test(fraction)

  if (!valid || fraction.length > decimals) return null

  const amount = BigInt(whole + fraction.padEnd(decimals, '0'))

  return amount <= U64_MAX ? amount : null
}

export const fromBaseUnits = (amount, decimals) => {
  const digits = amount.toString().padStart(decimals + 1, '0')
  const split = digits.length - decimals
  const whole = BigInt(digits.slice(0, split)).toLocaleString('en-US')
  const fraction = digits.slice(split).replace(/0+$/, '')

  return fraction ? `${ whole }.${ fraction }` : whole
}

export const metadataProblem = ({ name, symbol, uri }) => {
  const tooLong = FIELDS.find((field) => byteLength({ name, symbol, uri }[field]) > LIMITS[field])

  if (tooLong) return `The ${ tooLong } is too long (max ${ LIMITS[tooLong] } bytes).`
  if (!name.trim()) return 'Add a name.'
  if (!symbol.trim()) return 'Add a symbol.'

  return null
}

const revokeInstruction = (kind, mint, owner, authorityType) => {
  const { module } = PROGRAMS[kind]

  return module.getSetAuthorityInstruction({
    owned: mint,
    owner,
    authorityType: module.AuthorityType[authorityType],
    newAuthority: null
  })
}

const send = async (client, steps) => {
  const result = await client.sendTransaction(sequentialInstructionPlan(steps.filter(Boolean)))

  return result.context.signature
}

const classicSetup = async (client, mint, input) => {
  const owner = client.payer
  const { name, symbol, uri, decimals } = input

  const createMint = await classic.getCreateMintInstructionPlan(client, {
    payer: owner,
    newMint: mint,
    decimals,
    mintAuthority: owner.address,
    freezeAuthority: input.noFreeze ? null : owner.address
  })

  const createMetadata = await createMetadataInstruction({
    mint: mint.address,
    authority: owner,
    payer: owner,
    name,
    symbol,
    uri,
    isMutable: !input.lockMetadata
  })

  return [createMint, createMetadata]
}

const token2022Setup = async (client, mint, input) => {
  const owner = client.payer
  const { name, symbol, uri, decimals } = input

  const extensions = [
    token2022.extension('MetadataPointer', {
      authority: input.lockMetadata ? null : owner.address,
      metadataAddress: mint.address
    }),
    token2022.extension('TokenMetadata', {
      updateAuthority: owner.address,
      mint: mint.address,
      name,
      symbol,
      uri,
      additionalMetadata: new Map()
    })
  ]

  const createMint = await token2022.getCreateMintInstructionPlan(client, {
    payer: owner,
    newMint: mint,
    decimals,
    mintAuthority: owner,
    freezeAuthority: input.noFreeze ? null : owner.address,
    extensions
  })

  const lock = input.lockMetadata && token2022.getUpdateTokenMetadataUpdateAuthorityInstruction({
    metadata: mint.address,
    updateAuthority: owner,
    newUpdateAuthority: null
  })

  return [createMint, lock]
}

const SETUP = { classic: classicSetup, token2022: token2022Setup }

export const createToken = async (client, input) => {
  const owner = client.payer
  const mint = await generateKeyPairSigner()
  const setup = await SETUP[input.kind](client, mint, input)

  const mintSupply = input.amount > 0n && await PROGRAMS[input.kind].module
    .getMintToATAInstructionPlanAsync({
      payer: owner,
      owner: owner.address,
      mint: mint.address,
      mintAuthority: owner,
      amount: input.amount,
      decimals: input.decimals
    })

  const revokeMint = input.revokeMint && revokeInstruction(
    input.kind,
    mint.address,
    owner,
    'MintTokens'
  )

  const signature = await send(client, [...setup, mintSupply, revokeMint])

  return { mint: mint.address, signature }
}

const token2022Metadata = (extensions, mint) => {
  const found = extensions.find((extension) => extension.__kind === 'TokenMetadata')

  if (!found || found.mint !== mint) return null

  return {
    source: 'token2022',
    name: found.name,
    symbol: found.symbol,
    uri: found.uri,
    updateAuthority: unwrapOption(found.updateAuthority)
  }
}

const metaplexMetadata = async (rpc, mint) => {
  const found = await fetchMetadata(rpc, mint)

  if (!found) return null

  return {
    source: 'metaplex',
    name: found.name,
    symbol: found.symbol,
    uri: found.uri,
    updateAuthority: found.isMutable ? found.updateAuthority : null,
    raw: found
  }
}

export const loadToken = async (rpc, mint) => {
  const account = await fetchEncodedAccount(rpc, mint, { commitment: 'confirmed' })

  if (!account.exists) throw new Error('Nothing found at this address on this network.')

  const kind = kindOfProgram(account.programAddress)

  if (!kind || !isMintData(kind, account.data)) throw new Error('This address is not a token mint.')

  const { data } = PROGRAMS[kind].module.decodeMint(account)
  const extensions = data.extensions ? unwrapOption(data.extensions) ?? [] : []
  const pointer = extensions.find((extension) => extension.__kind === 'MetadataPointer')
  const metadata = token2022Metadata(extensions, mint) ?? await metaplexMetadata(rpc, mint)

  return {
    address: mint,
    kind,
    lamports: account.lamports,
    size: account.data.length,
    decimals: data.decimals,
    supply: data.supply,
    mintAuthority: unwrapOption(data.mintAuthority),
    freezeAuthority: unwrapOption(data.freezeAuthority),
    pointerAuthority: pointer ? unwrapOption(pointer.authority) : null,
    metadata
  }
}

const token2022Updates = async (client, token, changes) => {
  const owner = client.payer
  const changed = FIELDS.filter((field) => changes[field] !== token.metadata[field])

  const growth = changed
    .map((field) => byteLength(changes[field]) - byteLength(token.metadata[field]))
    .filter((bytes) => bytes > 0)
    .reduce((sum, bytes) => sum + bytes, 0)

  const rent = await client.getMinimumBalance(token.size + growth)
  const topUp = BigInt(rent) - BigInt(token.lamports)

  const transfer = topUp > 0n && getTransferSolInstruction({
    source: owner,
    destination: token.address,
    amount: topUp
  })

  const updates = changed.map((field) => token2022.getUpdateTokenMetadataFieldInstruction({
    metadata: token.address,
    updateAuthority: owner,
    field: { __kind: FIELD_KINDS[field] },
    value: changes[field]
  }))

  return updates.length ? [transfer, ...updates] : []
}

const metaplexUpdates = (client, token, changes) => [
  updateMetadataInstruction({ metadata: token.metadata.raw, authority: client.payer, changes })
]

export const updateMetadata = async (client, token, changes) => {
  const steps = token.metadata.source === 'metaplex'
    ? metaplexUpdates(client, token, changes)
    : await token2022Updates(client, token, changes)

  if (!steps.length) throw new Error('Nothing changed.')

  return send(client, steps)
}

export const revokeAuthority = (client, token, authorityType) => send(client, [
  revokeInstruction(token.kind, token.address, client.payer, authorityType)
])

export const lockMetadata = (client, token) => {
  const owner = client.payer

  if (token.metadata.source === 'metaplex') {
    return send(client, [
      updateMetadataInstruction({
        metadata: token.metadata.raw,
        authority: owner,
        changes: null,
        isMutable: false
      })
    ])
  }

  const lock = token2022.getUpdateTokenMetadataUpdateAuthorityInstruction({
    metadata: token.address,
    updateAuthority: owner,
    newUpdateAuthority: null
  })

  const ownsPointer = token.pointerAuthority === owner.address

  return send(client, [
    lock,
    ownsPointer && revokeInstruction('token2022', token.address, owner, 'MetadataPointer')
  ])
}
