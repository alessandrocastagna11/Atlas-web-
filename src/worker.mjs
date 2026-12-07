import {normalize} from "./audit.mjs";
import {loadPublicAudit,safeDiagnostic} from "./upstream.mjs";
function response(data,status=200){return new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff","X-Robots-Tag":"noindex, nofollow, noarchive","Referrer-Policy":"no-referrer"}})}
export default {async fetch(request,env){
 const url=new URL(request.url);
 if(!url.pathname.startsWith("/api/"))return env.ASSETS.fetch(request);
 if(url.pathname!=="/api/datahub")return response({error:"NOT_FOUND"},404);
 if(request.method!=="GET")return response({error:"METHOD_NOT_ALLOWED"},405);
 if(url.search)return response({error:"QUERY_NOT_SUPPORTED"},400);
 try{
 const [a,q]=await Promise.all([loadPublicAudit("datahub_shadow/latest.json"),loadPublicAudit("datahub_shadow/pairs/quarantine.json").catch(()=>null)]);
 return response({...normalize(a.data,q?.data??null),delivery:"UPSTREAM_READ",upstream_channel:a.channel,quarantine_channel:q?.channel??null,delivery_warning:q?null:"Registro quarantena non disponibile"});
 }catch(e){
 const reason=safeDiagnostic(e);
 try{const snap=await env.ASSETS.fetch(new Request(new URL("/data/datahub-snapshot.json",url.origin)));if(!snap.ok)throw Error("SNAPSHOT_HTTP");const d=await snap.json();if(d.schema!==1||d.mode!=="PUBLIC_AUDIT_ONLY"||d.delivery!=="VERIFIED_SNAPSHOT")throw Error("SNAPSHOT_SCHEMA");return response({...d,upstream_error:reason});}
 catch{return response({error:"AUDIT_UNAVAILABLE",reason},503);}
 }
}};
