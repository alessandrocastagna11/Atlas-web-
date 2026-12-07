(function(g){"use strict";
const KINDS=new Set(["EQUITY","ETF","CRYPTO","BTP","BOT","UNCLASSIFIED"]),MAX=20000,DAY=86400000;
function fail(s){throw Error(s)}
const str=(s,n=180)=>typeof s==="string"&&s.trim()&&s.length<=n?s.trim():null;
const num=x=>typeof x==="number"&&Number.isFinite(x)?x:null;
function decimal(x){if(typeof x==="string"&&/^-?\d+(?:\.\d+)?$/.test(x))x=Number(x);return num(x)}
function date(x){return typeof x==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x+"T00:00:00Z").toISOString().slice(0,10)===x?x:null}
function stamp(x){return typeof x==="string"&&/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d\d:\d\d)$/.test(x)&&Number.isFinite(Date.parse(x))?x:null}
function money(x){const n=decimal(x);return n!==null&&n>0?n:null}
function isin(x){if(typeof x!=="string"||!/^IT[A-Z0-9]{9}\d$/.test(x))return false;let s=x.replace(/[A-Z]/g,c=>String(c.charCodeAt(0)-55));let t=0;for(let i=s.length-1;i>=0;i--){let d=Number(s[i])*((s.length-1-i)%2?2:1);t+=d>9?d-9:d}return t%10===0}
function rows(x){if(!Array.isArray(x)||x.length>MAX)fail("Elenco non valido");return x}
function catalog(x){if(x?.schema!==1||x.kind!=="ATLAS_MARKETS_CATALOG")fail("Catalogo non valido");const seen=new Set();for(const r of rows(x.instruments)){if(!str(r.id)||!str(r.symbol)||!KINDS.has(r.kind)||seen.has(r.id))fail("Identità catalogo non valida");seen.add(r.id)}return x}
function history(x,asof=null){const seen=new Set();return rows(x??[]).map(r=>{let d=date(r.session),p=money(r.close);if(!d||p===null||seen.has(d)||(asof&&d>asof))fail("Serie storica non valida");seen.add(d);return {session:d,close:p}}).sort((a,b)=>a.session.localeCompare(b.session))}
function record(r){const id=str(r.id),symbol=str(r.symbol),kind=r.kind,ccy=str(r.currency,3),source=str(r.source,240),session=date(r.session),observed=stamp(r.observed_at),basis=str(r.basis,90);
if(!id||!symbol||!KINDS.has(kind)||!ccy||!/^[A-Z]{3}$/.test(ccy)||!source||!basis||(!session&&!observed))fail("Strumento o provenienza non validi");
if((kind==="BTP"||kind==="BOT")&&(!isin(symbol)||id!=="bond:"+symbol||ccy!=="EUR"||!date(r.maturity)))fail("Identità obbligazionaria non valida");
if((kind==="EQUITY"||kind==="ETF"||kind==="UNCLASSIFIED")&&id!=="listing:"+symbol)fail("Identità listing non valida");
if(kind==="CRYPTO"&&!id.startsWith("crypto:"))fail("Identità crypto non valida");
const price=r.price==null?null:money(r.price);if(r.price!=null&&price===null)fail("Prezzo non valido");
if(price!==null&&(kind==="BOT"||kind==="BTP")&&price>200)fail("Prezzo obbligazionario non valido");
if(basis.includes("AUCTION")&&price!==null)fail("Prezzo d’asta non ammesso come secondario");
const h=history(r.history,session);return {id,symbol,name:str(r.name),kind,currency:ccy,source,basis,session,observed_at:observed,price,price_unit:kind==="BTP"||kind==="BOT"?"PERCENT_NOMINAL":"CURRENCY_PER_UNIT",history:h,history_basis:str(r.history_basis,90),change_24h_pct:decimal(r.change_24h_pct),maturity:date(r.maturity),coupon_pct:decimal(r.coupon_pct),gross_yield_pct:decimal(r.gross_yield_pct),net_yield_pct:decimal(r.net_yield_pct),yield_basis:str(r.yield_basis,150),quality:str(r.quality,120)};
}
function auction(r){const s=r.isin,d=date(r.auction_date),m=date(r.maturity),settle=date(r.settlement);if(!isin(s)||!["BTP","BOT"].includes(r.kind)||!d||!m||!settle||d>settle||settle>=m)fail("Risultato asta non valido");let p=r.auction_price_source_value==null?null:money(r.auction_price_source_value),y=decimal(r.auction_yield_source_value);if((p!==null&&p>200)||(p===null&&y===null))fail("Prezzo o rendimento asta non valido");return {isin:s,kind:r.kind,description:str(r.description),auction_date:d,settlement:settle,maturity:m,tranche:str(String(r.tranche??""),30),category:str(r.category,20),auction_price:p,auction_yield_pct:y,yield_convention:str(r.yield_convention,60),basis:"AUCTION_RESULT_NOT_SECONDARY_QUOTE"}}
function bundle(x){if(x?.schema!==1||x.kind!=="ATLAS_MARKETS_PRIVATE"||x.mode!=="PRIVATE_SESSION_ONLY")fail("Formato o perimetro non riconosciuto");const seen=new Set();const instruments=rows(x.instruments??[]).map(record);for(const r of instruments){if(seen.has(r.id))fail("Identità duplicata");seen.add(r.id)}const auctions=rows(x.auctions??[]).map(auction);return {schema:1,kind:x.kind,mode:x.mode,instruments,auctions}}
function bondCombined(x){
 const c=x.catalog,f=x.feed,s=x.screener;
 if(!c||!f||!str(x.catalog_sha256,64)||!str(x.feed_sha256,64)||!/^([0-9a-f]{64})$/.test(x.catalog_sha256)||!/^([0-9a-f]{64})$/.test(x.feed_sha256)||f.catalog_sha256!==x.catalog_sha256||!date(f.expected_session)||!date(c.source?.publication_date)||c.source.publication_date>f.expected_session)fail("Snapshot obbligazionari non allineati");
 const refs=new Map();for(const r of rows(c.rows)){if(!isin(r.isin)||refs.has(r.isin)||!["BTP","BOT"].includes(r.kind)||!date(r.maturity))fail("Catalogo obbligazionario non valido");refs.set(r.isin,r)}
 const quotes=new Map();for(const r of rows(f.records)){const t=refs.get(r.isin);if(!t||quotes.has(r.isin)||t.kind!==r.kind||r.session!==f.expected_session||r.currency!=="EUR"||r.venue!=="MOTX"||r.basis!=="DELAYED_LAST_TRADE_UNQUALIFIED"||r.state!=="REFERENCE_ONLY"||!stamp(r.trade_at)||!stamp(r.publication_at)||Date.parse(r.trade_at)>Date.parse(r.publication_at)||money(r.price)===null)fail("Quotazione obbligazionaria non allineata");quotes.set(r.isin,r)}
 const yields=new Map();if(s!=null){if(s.state!=="INDICATIVE_SHADOW_ONLY"||s.catalog_sha256!==x.catalog_sha256||s.feed_sha256!==x.feed_sha256||s.screener?.state!=="SCENARIO_ONLY")fail("Rendimenti non allineati");for(const r of rows(s.screener.rows)){const q=quotes.get(r.isin),t=refs.get(r.isin);if(!q||!t||yields.has(r.isin)||r.kind!==t.kind||r.maturity!==t.maturity||r.quote_session!==f.expected_session||r.trade_at!==q.trade_at||r.price_basis!==q.basis)fail("Rendimento non allineato al prezzo");yields.set(r.isin,r)}}
 return [...refs.values()].map(r=>{const q=quotes.get(r.isin),y=yields.get(r.isin);return {id:"bond:"+r.isin,symbol:r.isin,name:r.description,kind:r.kind,currency:"EUR",source:q?"Euronext Milan — delayed last trade":"Banca d’Italia — catalogo",basis:q?q.basis:"CATALOG_ONLY",session:q?q.session:c.source.publication_date,observed_at:q?.trade_at??null,price:q?.price??null,maturity:r.maturity,coupon_pct:r.coupon_annual_pct,gross_yield_pct:y?.gross_xirr_pct??null,net_yield_pct:y?.net_xirr_pct??null,yield_basis:y?"SCENARIO_XIRR_SIMPLIFIED_TAX_NOT_CERTIFIED":null,quality:q?"REFERENCE_ONLY — NOT EXECUTABLE":r.status,history:[]}})
}
function adapt(x){
 if(x?.kind==="ATLAS_MARKETS_PRIVATE")return bundle(x);
 let instruments=[],auctions=[];
 if(x?.kind==="ATLAS_DATAHUB_BOND_PRIVATE"){instruments=bondCombined(x);auctions=x.auctions??[];}
 else if(Array.isArray(x)&&x.every(r=>typeof r.symbol==="string"&&Object.hasOwn(r,"daily_status")&&Object.hasOwn(r,"last_confirmed_daily_bar"))){
 instruments=x.map(r=>{const b=r.last_confirmed_daily_bar;return {id:"listing:"+r.symbol,symbol:r.symbol,kind:"UNCLASSIFIED",currency:r.currency,source:r.source_host,basis:"CONFIRMED_DAILY_CLOSE",session:b?.session??null,observed_at:r.observed_at_utc,price:b?.price??null,quality:r.daily_status,history:[]}}).filter(r=>r.currency&&r.source&&r.observed_at);
 }else if(Array.isArray(x?.coins)&&typeof x.provider==="string"){
 instruments=x.coins.map(r=>({id:r.asset_id,symbol:r.symbol,name:r.name,kind:"CRYPTO",currency:"EUR",source:x.provider,basis:"PROVIDER_SPOT_SNAPSHOT",observed_at:r.time,price:r.price,change_24h_pct:r.change,quality:x.state,history:[]}));
 }else if(Array.isArray(x?.rows)&&x.rows.length&&x.rows.every(r=>Object.hasOwn(r,"auction_date")&&r.basis==="AUCTION_RESULT_NOT_SECONDARY_QUOTE")){
 auctions=x.rows;
 }else if(Array.isArray(x?.rows)&&x.rows.length&&x.rows.every(r=>Object.hasOwn(r,"coupon_annual_pct")&&Object.hasOwn(r,"maturity"))){
 instruments=x.rows.map(r=>({id:"bond:"+r.isin,symbol:r.isin,name:r.description,kind:r.kind,currency:"EUR",source:"Banca d’Italia — catalogo",basis:"CATALOG_ONLY",session:x.source?.publication_date,price:null,maturity:r.maturity,coupon_pct:r.coupon_annual_pct,quality:r.status,history:[]}));
 }else if(x?.state==="INDICATIVE_SHADOW_ONLY"&&Array.isArray(x.screener?.rows)){
 instruments=x.screener.rows.map(r=>({id:"bond:"+r.isin,symbol:r.isin,kind:r.kind,currency:"EUR",source:r.price_source,basis:r.price_basis,session:r.quote_session,observed_at:r.trade_at,price:null,maturity:r.maturity,gross_yield_pct:r.gross_xirr_pct,net_yield_pct:r.net_xirr_pct,yield_basis:"SCENARIO_XIRR_SIMPLIFIED_TAX_NOT_CERTIFIED",quality:x.state,history:[]}));
 }else fail("Formato DataHub non riconosciuto");
 return bundle({schema:1,kind:"ATLAS_MARKETS_PRIVATE",mode:"PRIVATE_SESSION_ONLY",instruments,auctions})
}
function selectHistory(h,days){if(!h.length)return [];const end=Date.parse(h[h.length-1].session);return days===null?h:h.filter(r=>Date.parse(r.session)>=end-days*DAY)}
function performance(h){if(h.length<2)return null;return (h[h.length-1].close/h[0].close-1)*100}
function merge(base,privateRows){const map=new Map(base.map(r=>[r.id,{...r}]));for(const r of privateRows){const old=map.get(r.id);if(old&&old.currency&&old.currency!==r.currency)continue;
 // Latest complete record replaces prior financial fields. Never combine a
 // price from one source/session with yield or bars from another implicitly.
 if(old?.source&&old?.session&&r.session&&r.session<old.session)continue;
 const next={...old,...r,kind:r.kind==="UNCLASSIFIED"&&old?old.kind:r.kind,name:r.name??old?.name??null};
 if(old?.source&&old?.basis&&old?.history_basis&&old.source===r.source&&old.basis===r.basis&&old.history_basis===r.history_basis&&old.currency===r.currency){
 const h=new Map((old.history??[]).map(x=>[x.session,x.close]));let conflict=false;for(const x of r.history??[]){if(h.has(x.session)&&h.get(x.session)!==x.close){conflict=true;break}h.set(x.session,x.close)}if(!conflict)next.history=[...h].map(([session,close])=>({session,close})).sort((a,b)=>a.session.localeCompare(b.session));}
 map.set(r.id,next)}return [...map.values()]}
g.AtlasMarkets=Object.freeze({catalog,bundle,adapt,isin,history,selectHistory,performance,merge});
})(typeof globalThis!=="undefined"?globalThis:this);
