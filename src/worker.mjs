function normalize(a,q) {
 const obj=x=>x!==null&&typeof x==="object"&&!Array.isArray(x);
 const count=x=>Number.isSafeInteger(x)&&x>=0?x:null;
 const code=x=>typeof x==="string"&&/^[A-Za-z0-9_ .^=:/+-]{1,120}$/.test(x)?x:null;
 const date=x=>typeof x==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x))?x:null;
 const stamp=x=>typeof x==="string"&&/^\d{4}-\d{2}-\d{2}T/.test(x)&&Number.isFinite(Date.parse(x))?x:null;
 const bool=x=>typeof x==="boolean"?x:null;
 if(!obj(a)||a.public_audit_only!==true||!obj(a.comparison_by_symbol)||!date(a.session)||!stamp(a.finished_at_utc))throw Error("INVALID_PUBLIC_AUDIT");
 const rows=Object.entries(a.comparison_by_symbol);
 if(rows.length>20000||rows.some(([k,v])=>!code(k)||!code(v)))throw Error("INVALID_SYMBOL_REPORT");
 const comparable= obj(q)&&obj(q.instruments)&&date(q.session)===a.session&&typeof a.reference_sha256==="string"&&a.reference_sha256.length===64&&q.reference_sha256===a.reference_sha256&&stamp(q.checked_at_utc);
 const qr=comparable?Object.entries(q.instruments):[];
 if(qr.length>20000||qr.some(([k,v])=>!code(k)||!obj(v)))throw Error("INVALID_QUARANTINE");
 const qm=new Map(qr.map(([k,v])=>[k,{status:code(v.status),reasons:Array.isArray(v.reasons)?v.reasons.map(code).filter(Boolean).slice(0,20):[],buy_allowed:bool(v.buy_allowed)}]));
 const symbols=rows.map(([symbol,comparison])=>({symbol,comparison,quarantine:comparable?(qm.get(symbol)??null):null}));
 for(const [symbol,quarantine] of qm)if(!Object.hasOwn(a.comparison_by_symbol,symbol))symbols.push({symbol,comparison:null,quarantine});
 const comparisons=Object.create(null);for(const [,v] of rows)comparisons[v]=(comparisons[v]||0)+1;
 const coverage=obj(a.native_coverage)?a.native_coverage:{};
 return {schema:1,mode:"PUBLIC_AUDIT_ONLY",session:a.session,finished_at_utc:a.finished_at_utc,state:code(a.state),reference_series:count(a.reference_series_count),native_received:count(coverage.received),native_requested:count(coverage.requested),fx_received:count(a.fx_received),fx_expected:count(a.fx_expected),comparison_counts:comparisons,comparison_count:rows.length,financial_parity:code(a.financial_parity),fx_calendar_certified:bool(a.fx_calendar_certified),formal_window_started:bool(a.formal_30_session_window_started),same_vendor:bool(a.independent_acquisition_same_vendor),quarantine_aligned:!!comparable,quarantine_count:comparable?qr.length:null,quarantine_checked_at:comparable?q.checked_at_utc:null,full_data_parity:comparable?bool(q.full_data_parity):null,symbols, sources:["https://github.com/alessandrocastagna11/atlas-top10-forward/blob/atlas-datahub-shadow-live/datahub_shadow/latest.json","https://github.com/alessandrocastagna11/atlas-top10-forward/blob/atlas-datahub-shadow-live/datahub_shadow/pairs/quarantine.json"]};
}
const BASE="https://raw.githubusercontent.com/alessandrocastagna11/atlas-top10-forward/atlas-datahub-shadow-live/";
async function load(path) {
 const controller=new AbortController();
 const timer=setTimeout(()=>controller.abort(),8000);
 try {
 const r=await fetch(BASE+path,{headers:{Accept:"application/json"},redirect:"error",signal:controller.signal});
 if(!r.ok)throw Error("UPSTREAM_HTTP_"+r.status);
 const t=await r.text();if(t.length>8000000)throw Error("UPSTREAM_TOO_LARGE");
 return JSON.parse(t);
 }finally{clearTimeout(timer);}
}
function response(data,status=200){return new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff","X-Robots-Tag":"noindex, nofollow, noarchive","Referrer-Policy":"no-referrer"}})}
function diagnostic(e){const s=String(e?.message||"");return /^(UPSTREAM_HTTP_[0-9]{3}|UPSTREAM_TOO_LARGE|INVALID_PUBLIC_AUDIT|INVALID_SYMBOL_REPORT|INVALID_QUARANTINE)$/.test(s)?s:e?.name==="AbortError"?"UPSTREAM_TIMEOUT":"UPSTREAM_FETCH_OR_PARSE_FAILED"}
export default {async fetch(request,env){
 const url=new URL(request.url);
 if(!url.pathname.startsWith("/api/"))return env.ASSETS.fetch(request);
 if(url.pathname!=="/api/datahub")return response({error:"NOT_FOUND"},404);
 if(request.method!=="GET")return response({error:"METHOD_NOT_ALLOWED"},405);
 if(url.search)return response({error:"QUERY_NOT_SUPPORTED"},400);
 try{const [a,q]=await Promise.all([load("datahub_shadow/latest.json"),load("datahub_shadow/pairs/quarantine.json").catch(()=>null)]);return response({...normalize(a,q),delivery:"UPSTREAM_READ",delivery_warning:q?null:"Registro quarantena non disponibile"});}
 catch(e){
 const reason=diagnostic(e);
 try{const snap=await env.ASSETS.fetch(new Request(new URL("/data/datahub-snapshot.json",url.origin)));if(!snap.ok)throw Error("SNAPSHOT_HTTP");const d=await snap.json();if(d.schema!==1||d.mode!=="PUBLIC_AUDIT_ONLY"||d.delivery!=="VERIFIED_SNAPSHOT")throw Error("SNAPSHOT_SCHEMA");return response({...d,upstream_error:reason});}
 catch{return response({error:"AUDIT_UNAVAILABLE",reason},503);}
 }
}};
