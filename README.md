# Solana Token Creator

- **Create a token:** classic SPL with Metaplex metadata, or Token-2022 with the metadata stored
  on the token itself. Set the name, symbol, description, image, decimals, supply and optional
  website, X and Telegram links. The whole supply is minted to your wallet.
- **Manage a token:** load any token by its address to see its supply and who controls it. If
  your wallet is the authority, you can change the name, symbol, image or links, give up the mint
  authority, remove the freeze authority or lock the metadata.

Everything runs in the browser and your wallet signs. There is no server and the site never sees
a private key. It works with any wallet that supports Wallet Standard, like Phantom, Solflare and
Backpack. On Android it also works with Mobile Wallet Adapter wallets, like the Seeker wallet.

## Run locally

Needs Node 20.19 or newer.

```sh
npm install
npm run dev
```

Open http://localhost:5173 and add your keys under **Settings**. The site starts on devnet, a
test network where SOL is free. Switch to mainnet in the network menu when you're ready.

## Keys

Both keys are saved in your browser's local storage only. Reset removes them.

- **Helius:** all chain lookups and transactions go through Helius. The URLs are set in
  [src/cluster.js](src/cluster.js), only the key changes. A free key from helius.dev works.
- **Pinata:** the image and the metadata file are uploaded to IPFS through Pinata. Make a free
  account at pinata.cloud and create an API key with only the "Files: Write" permission, then
  paste the JWT. Files are served from `https://ipfs.io/ipfs/`, set in
  [src/pinata.js](src/pinata.js).

## Cost

Measured on a copy of mainnet:

| Token type | Cost to create |
|---|---|
| Classic SPL | About 0.0186 SOL. Most of it is the Metaplex fee |
| Token-2022 | About 0.0055 SOL |

Changing metadata or giving up an authority costs a normal transaction fee. Token-2022 metadata
that gets longer needs a little more rent, which the site adds to the same transaction.

## Authorities

Giving up an authority can't be undone. The site asks before each one.

| Authority | What it controls | When given up |
|---|---|---|
| Mint | Minting more tokens | The supply is fixed forever |
| Freeze | Freezing tokens in any holder's wallet | No one can freeze tokens |
| Metadata | Changing the name, symbol, image and links | The metadata is locked forever |

Many trading sites warn about tokens that still have a mint or freeze authority.

## How it works

Built with [Solana Kit](https://github.com/anza-xyz/kit) and Vite.

| Step | Classic SPL | Token-2022 |
|---|---|---|
| Create | `@solana-program/token` create mint | `@solana-program/token-2022` create mint with the `MetadataPointer` and `TokenMetadata` extensions |
| Metadata | Metaplex `CreateMetadataAccountV3`, written in [src/metaplex.js](src/metaplex.js) | Stored on the mint |
| Update | Metaplex `UpdateMetadataAccountV2` | `UpdateTokenMetadataField` |
| Lock | Metaplex `is_mutable = false` | Remove the metadata and metadata pointer authorities |

A new token is created in one transaction: the mint, the metadata, minting the supply and any
authorities you chose to give up. If one step fails, nothing is created.

Metaplex's own Kit library is built for an older Kit version, so the two Metaplex instructions
are encoded by hand in [src/metaplex.js](src/metaplex.js).

## Deploy

`npm run build` writes the site to `dist/`. Publish that folder on any static host.

Everything you publish is public. If you put a Helius key in [config.js](config.js), everyone can
see it, so restrict it to your domain in the Helius dashboard first. Never put a Pinata key in the
code. Each visitor adds their own in settings.

