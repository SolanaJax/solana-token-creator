import {
  AccountRole,
  addCodecSizePrefix,
  address,
  fetchEncodedAccount,
  getAddressCodec,
  getArrayCodec,
  getBooleanCodec,
  getOptionCodec,
  getProgramDerivedAddress,
  getStructCodec,
  getU16Codec,
  getU32Codec,
  getU64Codec,
  getU8Codec,
  getUtf8Codec
} from '@solana/kit'

export const METADATA_PROGRAM = address('metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s')

const SYSTEM_PROGRAM = address('11111111111111111111111111111111')
const RENT_SYSVAR = address('SysvarRent111111111111111111111111111111111')
const CREATE_V3 = 33
const UPDATE_V2 = 15
const METADATA_V1 = 4

const string = addCodecSizePrefix(getUtf8Codec(), getU32Codec())

const creator = getStructCodec([
  ['address', getAddressCodec()],
  ['verified', getBooleanCodec()],
  ['share', getU8Codec()]
])

const collection = getStructCodec([
  ['verified', getBooleanCodec()],
  ['key', getAddressCodec()]
])

const uses = getStructCodec([
  ['useMethod', getU8Codec()],
  ['remaining', getU64Codec()],
  ['total', getU64Codec()]
])

const dataFields = [
  ['name', string],
  ['symbol', string],
  ['uri', string],
  ['sellerFeeBasisPoints', getU16Codec()],
  ['creators', getOptionCodec(getArrayCodec(creator))]
]

const dataV2 = getStructCodec([
  ...dataFields,
  ['collection', getOptionCodec(collection)],
  ['uses', getOptionCodec(uses)]
])

const createArgs = getStructCodec([
  ['discriminator', getU8Codec()],
  ['data', dataV2],
  ['isMutable', getBooleanCodec()],
  ['collectionDetails', getOptionCodec(getU8Codec())]
])

const updateArgs = getStructCodec([
  ['discriminator', getU8Codec()],
  ['data', getOptionCodec(dataV2)],
  ['newUpdateAuthority', getOptionCodec(getAddressCodec())],
  ['primarySaleHappened', getOptionCodec(getBooleanCodec())],
  ['isMutable', getOptionCodec(getBooleanCodec())]
])

const metadataAccount = getStructCodec([
  ['key', getU8Codec()],
  ['updateAuthority', getAddressCodec()],
  ['mint', getAddressCodec()],
  ...dataFields,
  ['primarySaleHappened', getBooleanCodec()],
  ['isMutable', getBooleanCodec()],
  ['editionNonce', getOptionCodec(getU8Codec())],
  ['tokenStandard', getOptionCodec(getU8Codec())],
  ['collection', getOptionCodec(collection)],
  ['uses', getOptionCodec(uses)]
])

const addressBytes = getAddressCodec()

const withoutPadding = (text) => text.replace(/\0/g, '')

const signerMeta = (signer, role) => ({ address: signer.address, role, signer })

export const metadataAddress = async (mint) => {
  const [pda] = await getProgramDerivedAddress({
    programAddress: METADATA_PROGRAM,
    seeds: ['metadata', addressBytes.encode(METADATA_PROGRAM), addressBytes.encode(mint)]
  })

  return pda
}

export const fetchMetadata = async (rpc, mint) => {
  const account = await fetchEncodedAccount(rpc, await metadataAddress(mint), {
    commitment: 'confirmed'
  })
  const isMetadata = account.exists
    && account.programAddress === METADATA_PROGRAM
    && account.data[0] === METADATA_V1

  if (!isMetadata) return null

  const decoded = metadataAccount.decode(account.data)

  if (decoded.mint !== mint) return null

  return {
    ...decoded,
    address: account.address,
    name: withoutPadding(decoded.name),
    symbol: withoutPadding(decoded.symbol),
    uri: withoutPadding(decoded.uri)
  }
}

export const createMetadataInstruction = async (input) => {
  const { mint, authority, payer, name, symbol, uri, isMutable } = input

  return {
    programAddress: METADATA_PROGRAM,
    accounts: [
      { address: await metadataAddress(mint), role: AccountRole.WRITABLE },
      { address: mint, role: AccountRole.READONLY },
      signerMeta(authority, AccountRole.READONLY_SIGNER),
      signerMeta(payer, AccountRole.WRITABLE_SIGNER),
      signerMeta(authority, AccountRole.READONLY_SIGNER),
      { address: SYSTEM_PROGRAM, role: AccountRole.READONLY },
      { address: RENT_SYSVAR, role: AccountRole.READONLY }
    ],
    data: createArgs.encode({
      discriminator: CREATE_V3,
      data: {
        name,
        symbol,
        uri,
        sellerFeeBasisPoints: 0,
        creators: null,
        collection: null,
        uses: null
      },
      isMutable,
      collectionDetails: null
    })
  }
}

export const updateMetadataInstruction = ({ metadata, authority, changes, isMutable = null }) => ({
  programAddress: METADATA_PROGRAM,
  accounts: [
    { address: metadata.address, role: AccountRole.WRITABLE },
    signerMeta(authority, AccountRole.READONLY_SIGNER)
  ],
  data: updateArgs.encode({
    discriminator: UPDATE_V2,
    data: changes && {
      name: changes.name,
      symbol: changes.symbol,
      uri: changes.uri,
      sellerFeeBasisPoints: metadata.sellerFeeBasisPoints,
      creators: metadata.creators,
      collection: metadata.collection,
      uses: metadata.uses
    },
    newUpdateAuthority: null,
    primarySaleHappened: null,
    isMutable
  })
})
