// Private export converter: does not publish or send any source data.
import "../public/markets/core.js";
import {readFile,writeFile} from "node:fs/promises";
const A=globalThis.AtlasMarkets;
const args=process.argv.slice(2);
if(args.length<2){console.error("Usage: node scripts/markets-private-export.mjs output.json input1.json [input2.json ...]");process.exit(2);}
const [out,...inputs]=args;let instruments=[],auctions=[];
for(const path of inputs){const raw=JSON.parse(await readFile(path,"utf8"));const b=A.adapt(raw);instruments=A.merge(instruments,b.instruments);if(b.auctions.length)auctions=b.auctions;}
const result={schema:1,kind:"ATLAS_MARKETS_PRIVATE",mode:"PRIVATE_SESSION_ONLY",instruments,auctions:auctions.map(r=>({...r,auction_price_source_value:r.auction_price,auction_yield_source_value:r.auction_yield_pct}))};
A.bundle(result);await writeFile(out,JSON.stringify(result,null,2)+"\n",{flag:"wx",mode:0o600});console.log("Private local export created; do not commit to a public repository.");
