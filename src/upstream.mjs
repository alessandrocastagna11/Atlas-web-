const RAW="https://raw.githubusercontent.com/alessandrocastagna11/atlas-top10-forward/atlas-datahub-shadow-live/";
const API="https://api.github.com/repos/alessandrocastagna11/atlas-top10-forward/contents/";
const REF="atlas-datahub-shadow-live";
const PATHS=["datahub_shadow/latest.json","datahub_shadow/pairs/quarantine.json"];
function errCode(e){const s=String(e?.message||"");return /^(HTTP_[0-9]{3}|TOO_LARGE|INVALID_JSON|INVALID_ENVELOPE|FETCH_FAILED|BODY_FAILED|TIMEOUT)$/.test(s)?s:e?.name==="AbortError"?"TIMEOUT":"FETCH_FAILED";}
async function fetchJSON(url,accept){
 const ctl=new AbortController(),timer=setTimeout(()=>ctl.abort(),5000);
 try{
  let r;try{r=await fetch(url,{headers:{"Accept":accept,"User-Agent":"Atlas-Web-DataHub/0.6.2"},redirect:"follow",signal:ctl.signal});}catch(e){throw Error(e?.name==="AbortError"?"TIMEOUT":"FETCH_FAILED");}
  if(!r.ok)throw Error("HTTP_"+r.status);
  let t;try{t=await r.text()}catch(e){throw Error(e?.name==="AbortError"?"TIMEOUT":"BODY_FAILED");}
  if(t.length>8000000)throw Error("TOO_LARGE");
  try{return JSON.parse(t)}catch{throw Error("INVALID_JSON")}
 }finally{clearTimeout(timer)}
}
export async function loadPublicAudit(path){
 if(!PATHS.includes(path))throw Error("INVALID_PATH");
 const failures=[];
 for(const [name,url,accept] of [["RAW",RAW+path,"application/json"],["CONTENTS_RAW",API+path+"?ref="+REF,"application/vnd.github.raw+json"],["CONTENTS_JSON",API+path+"?ref="+REF,"application/vnd.github+json"]]){
 try{
 let data=await fetchJSON(url,accept),blob=null;
 if(name==="CONTENTS_JSON"){if(data?.encoding!=="base64"||typeof data.content!=="string")throw Error("INVALID_ENVELOPE");try{blob=typeof data.sha==="string"?data.sha:null;data=JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(data.content.replace(/\s/g,"")),c=>c.charCodeAt(0))))}catch{throw Error("INVALID_ENVELOPE")}}
 if(!data||typeof data!=="object"||Array.isArray(data)||!(path===PATHS[0]?data.public_audit_only===true&&typeof data.comparison_by_symbol==="object":typeof data.instruments==="object"&&typeof data.session==="string"))throw Error("INVALID_ENVELOPE");
 return {data,channel:name,blob};
 }catch(e){failures.push(name+":"+errCode(e))}
 }
 throw Error(failures.join(";"));
}
export function safeDiagnostic(e){const s=String(e?.message||"");return /^[A-Z0-9_:;]{1,250}$/.test(s)?s:"UNEXPECTED_UPSTREAM_ERROR";}
