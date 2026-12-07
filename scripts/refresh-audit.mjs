import {readFile,writeFile,rename} from "node:fs/promises";
import {normalize} from "../src/audit.mjs";
import {loadPublicAudit} from "../src/upstream.mjs";
const path="public/data/datahub-snapshot.json";
const old=JSON.parse(await readFile(path,"utf8"));
const [a,q]=await Promise.all([loadPublicAudit("datahub_shadow/latest.json"),loadPublicAudit("datahub_shadow/pairs/quarantine.json")]);
const d=normalize(a.data,q.data);
if(!d.quarantine_aligned)throw Error("Audit and quarantine are not aligned; preserving previous snapshot");
if(Date.parse(d.finished_at_utc)<Date.parse(old.finished_at_utc)||Date.parse(d.quarantine_checked_at)<Date.parse(old.quarantine_checked_at))throw Error("Refusing older audit");
const fields=x=>Object.fromEntries(Object.entries(x).filter(([k])=>!["delivery","delivery_warning","snapshot_provenance"].includes(k)));
if(JSON.stringify(fields(d))===JSON.stringify(fields(old))){console.log("Audit unchanged");process.exit(0);}
const next={...d,delivery:"VERIFIED_SNAPSHOT",snapshot_provenance:{audit_blob:a.blob,quarantine_blob:q.blob},delivery_warning:"Copia del registro pubblico acquisita automaticamente; non è una lettura live."};
await writeFile(path+".tmp",JSON.stringify(next,null,2)+"\n");
await rename(path+".tmp",path);
console.log("Updated audit:",d.finished_at_utc);
