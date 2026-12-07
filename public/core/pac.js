/* Atlas Wealth PAC: plans reference the existing position and movement registries.
 * Money: integer euro cents; quote calculations reuse Atlas Quant fixed-point arithmetic.
 * No trade, deposit or market valuation is generated from a plan. */
(function(root){
  'use strict';
  const M=typeof module==='object'&&module.exports?require('./model.js'):root.Assetto;
  const L=typeof module==='object'&&module.exports?require('./recovered/ledger.js'):root.AtlasLedger;
  const Q=typeof module==='object'&&module.exports?require('./recovered/personal-finance.js'):root.AtlasPersonalFinance;
  const cap=100000000000;
  const minor=n=>{if(!Number.isSafeInteger(n)||n<0||n>cap)throw Error('Importo PAC in centesimi non valido.');return n;};
  const text=(v,max=100)=>{if(typeof v!=='string'||!v.trim()||v.length>max)throw Error('Identificativo o nome PAC non valido.');return v.trim();};
  const list=(a,max,fn,key)=>{if(!Array.isArray(a)||a.length>max)throw Error('Archivio PAC non valido.');const b=a.map(fn);if(key&&new Set(b.map(x=>x[key])).size!==b.length)throw Error('Riferimento PAC duplicato.');return b;};
  const day=v=>M.date(v);
  function shift(start,n){const d=new Date(start+'T00:00:00Z');d.setUTCDate(1);d.setUTCMonth(d.getUTCMonth()+n);const last=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0)).getUTCDate();d.setUTCDate(Math.min(Number(start.slice(8)),last));return d.toISOString().slice(0,10);}
  const next=(start,on)=>Q.nextPacDate(start,on);
  const following=(start,due)=>next(start,new Date(Date.parse(due)+86400000).toISOString().slice(0,10));
  const dueDate=(start,d)=>day(d)>=start && next(start,d)===d;
  function line(a){const base={id:text(a.id),label:text(a.label),positionId:a.positionId?text(a.positionId):null};if(a.mode==='quotes'){
      const quantity=String(a.quantity),price=String(a.price);if(!/^\d{1,19}$/.test(quantity)||!/^\d{1,19}$/.test(price)||BigInt(quantity)<=0n||BigInt(price)<=0n||BigInt(quantity)>1000000000000000000n||BigInt(price)>1000000000000000000n)throw Error('Quantità o prezzo PAC non valido.');
      const amount=minor(Number(L.gross(quantity,price)));if(!amount)throw Error('Acquisto stimato inferiore a un centesimo.');return {...base,mode:'quotes',quantity,price,amount};}
    return {...base,mode:'eur',amount:minor(a.amount)};}
  function allocation(a){const lines=list(a.lines??[],100,line,'id');const linked=lines.filter(x=>x.positionId).map(x=>x.positionId);if(new Set(linked).size!==linked.length)throw Error('Posizione ripetuta nella rata.');const cash=minor(a.cash??0);const purchases=minor(lines.reduce((s,x)=>s+x.amount,0));return {lines,cash,purchases,total:minor(purchases+cash)};}
  function normalize(p){const start=day(p.start);if(start<shift(M.today(),-599)||start>shift(M.today(),599))throw Error('Data PAC fuori dall’orizzonte di 50 anni.');const end=p.end?day(p.end):null;if(end&&end<start)throw Error('Fine PAC precedente all’inizio.');const state=p.state??'active';if(!['active','paused','ended'].includes(state))throw Error('Stato PAC non valido.');
    const versions=list(p.versions,601,x=>{const effective=day(x.effective);if(!dueDate(start,effective))throw Error('Decorrenza non coincidente con una rata.');return {effective,configured:x.configured!==false,...allocation(x)};},'effective').sort((a,b)=>a.effective.localeCompare(b.effective));
    if(!versions.length||versions[0].effective!==start)throw Error('Prima rata non definita.');
    const overrides=list(p.overrides??[],601,x=>{const due=day(x.due);if(!dueDate(start,due))throw Error('Scadenza PAC non valida.');return {due,skipped:x.skipped===true,...allocation(x)};},'due').sort((a,b)=>a.due.localeCompare(b.due));
    const statuses=list(p.statuses??[{effective:start,state}],601,x=>{const effective=day(x.effective);if(!dueDate(start,effective)||!['active','paused','ended'].includes(x.state))throw Error('Storia stato PAC non valida.');return {effective,state:x.state};},'effective').sort((a,b)=>a.effective.localeCompare(b.effective));if(!statuses.length||statuses[0].effective!==start)throw Error('Storia stato PAC incompleta.');
    const positions=list(p.positions??[],100,x=>({id:text(x.id),label:text(x.label)}),'id');
    const links=list(p.links??[],4000,x=>{const due=day(x.due);if(!dueDate(start,due))throw Error('Rata del movimento non valida.');return {id:text(x.id,2000),due};},'id');
    const marks=list(p.marks??[],1000,x=>{const at=day(x.day);if(at<start||at>M.today())throw Error('Data rilevazione PAC non valida.');return {day:at,value:minor(x.value),capital:x.capital==null?null:minor(x.capital),source:'Rilevazione confermata'};},'day').sort((a,b)=>a.day.localeCompare(b.day));
    const opening=p.opening==null?null:minor(p.opening);return {id:text(p.id),label:text(p.label),start,end,state,opening,flowsComplete:p.flowsComplete===true&&opening!=null,versions,overrides,positions,links,marks,statuses};}
  function validate(plans){const result=list(plans??[],30,normalize,'id');const assigned=new Set(),movements=new Set();for(const p of result){for(const x of p.positions){if(assigned.has(x.id))throw Error('Una posizione intera non può appartenere a due PAC.');assigned.add(x.id);}for(const l of p.links){if(movements.has(l.id))throw Error('Movimento già associato a un altro PAC.');movements.add(l.id);}}return result;}
  function rate(p,d){if(!dueDate(p.start,d))throw Error('Data non corrispondente a una rata.');const v=p.versions.filter(x=>x.effective<=d).at(-1);const o=p.overrides.find(x=>x.due===d);const a=allocation(o??v);const status=p.statuses.filter(x=>x.effective<=d).at(-1)?.state??'active';return {...a,due:d,configured:!!o||v.configured!==false,skipped:o?.skipped===true||status!=='active',status,overridden:!!o};}
  function schedule(p,on){const due=next(p.start,on);const last=p.end&&p.end<due?p.end:due;const rows=[];for(let i=0;i<601;i++){const d=shift(p.start,i);if(d>last)break;rows.push(rate(p,d));}if(rows.length===601&&rows.at(-1).due<last)throw Error('Orizzonte PAC oltre 50 anni.');return rows;}
  function movementEuro(m){if(!m||m.rate==null||!Number.isFinite(m.rate))return null;const v=Math.round(Math.abs(m.amount)*m.rate);return Number.isSafeInteger(v)&&v<=cap?v:null;}
  function metrics(p,positions,movements){const rows=p.positions.map(x=>({ref:x,position:positions.find(y=>y.id===x.id&&!M.debts.has(y.category))}));const unknown=rows.filter(x=>x.position?.valuation.eur==null).length;
    const marked=rows.length&&unknown===0?rows.reduce((s,x)=>s+x.position.valuation.eur,0):null;const knownValue=rows.reduce((s,x)=>s+(x.position?.valuation.eur??0),0);
    const links=p.links.map(x=>({...x,movement:movements.find(y=>y.id===x.id)}));const byType=type=>{const matching=links.filter(x=>x.movement?.type===type);return matching.some(x=>movementEuro(x.movement)==null)?null:matching.reduce((s,x)=>s+movementEuro(x.movement),0);};
    const deposits=byType('versamento'),withdrawals=byType('prelievo');const missing=links.filter(x=>!x.movement||movementEuro(x.movement)==null).length;
    const unclassifiedTransfers=links.some(x=>x.movement?.type.startsWith('trasferimento'));const capital=p.opening==null||missing||unclassifiedTransfers||deposits==null||withdrawals==null?null:p.opening+deposits-withdrawals;
    return {rows,marked,knownValue,unknown,links,missing,buys:byType('acquisto'),sells:byType('vendita'),deposits,withdrawals,capital};}
  function execution(p,r,movements,on,positions=[]){const records=p.links.filter(x=>x.due===r.due).map(x=>movements.find(m=>m.id===x.id));const bad=records.some(x=>!x||movementEuro(x)==null);const purchases=bad?null:records.filter(x=>x.type==='acquisto').reduce((s,x)=>s+movementEuro(x),0);
    const budget=r.skipped?0:r.configured===false?null:r.purchases;
    const norm=v=>String(v??'').trim().toUpperCase();const lines=(r.lines??[]).filter(l=>l.amount>0);const totals=lines.map(()=>0);let ambiguous=false;
    for(const m of records.filter(x=>x?.type==='acquisto')){const symbol=norm(m.symbol);const matches=lines.map((l,i)=>{const pos=positions.find(x=>x.id===l.positionId);const known=[l.label,pos?.label,pos?.instrument?.ticker,pos?.instrument?.isin].map(norm).filter(Boolean);return symbol&&known.includes(symbol)&&(!pos?.broker||norm(pos.broker)===norm(m.broker))&&(!pos?.account||norm(pos.account)===norm(m.account))?i:-1;}).filter(i=>i>=0);if(matches.length!==1||movementEuro(m)==null)ambiguous=true;else totals[matches[0]]+=movementEuro(m);}
    const complete=!ambiguous&&lines.length>0&&lines.every((l,i)=>totals[i]>=l.amount);const state=bad?'Da verificare':r.skipped?(purchases?'Non prevista · eseguiti presenti':r.status==='paused'?'Sospesa':r.status==='ended'?'Terminata':'Saltata'):budget==null?'Budget non dichiarato':ambiguous?'Da verificare · strumento non riconciliato':complete&&budget>0?'Acquisti completati':purchases>0?'Acquisti parziali':budget===0?'Nessun acquisto previsto':r.due<on?'Scaduta · nessun eseguito registrato':'Prevista';return {purchases,budget,state};}
  function updateVersion(p,d,a){if(!dueDate(p.start,d)||d<next(p.start,M.today()))throw Error('Puoi modificare solo una rata non ancora scaduta.');p.versions=p.versions.filter(x=>x.effective!==d);p.versions.push({effective:d,...allocation(a)});return normalize(p);}
  function setOverride(p,d,a,skipped=false){if(!dueDate(p.start,d)||d<next(p.start,M.today()))throw Error('Puoi modificare solo una rata non ancora scaduta.');p.overrides=p.overrides.filter(x=>x.due!==d);p.overrides.push({due:d,skipped,...allocation(a)});return normalize(p);}
  function comparison(p,movements,source){
    const marks=p.marks;if(marks.length<2)return {reason:'Servono almeno due rilevazioni PAC confermate.'};
    const nav=source?.nav??[],quotes=source?.quotes??{};const start=marks[0].day,end=marks.at(-1).day;
    const range=nav.filter(x=>x.date>=start&&x.date<=end);
    if(range.length<2||range[0].date!==start||range.at(-1).date!==end||range.some((x,i)=>!Number.isFinite(x.twr_index)||x.twr_index<=0||!Number.isFinite(quotes[x.date])||quotes[x.date]<=0||(i&&x.date<=range[i-1].date)))return {reason:'Le rilevazioni non rientrano interamente nelle sedute comuni del bundle PAPER / EUNL.DE.'};
    const days=new Set(range.map(x=>x.date));const flows=new Map();
    for(const l of p.links){const m=movements.find(x=>x.id===l.id);if(!m)return {reason:'Alcuni movimenti collegati non sono più presenti.'};if(m.day<=start||m.day>end)continue;
      if(m.type.startsWith('trasferimento'))return {reason:'Trasferimenti PAC da classificare come flussi di confine prima del confronto.'};
      if(!['versamento','prelievo'].includes(m.type))continue;const amt=movementEuro(m);if(amt==null||!days.has(m.day))return {reason:'Un flusso non ha un cambio valido o non coincide con una seduta comune.'};flows.set(m.day,(flows.get(m.day)??0)+(m.type==='versamento'?amt:-amt)/100);}
    const observations=new Map(marks.map(x=>[x.day,x.value/100]));if(marks.some(x=>!days.has(x.day)))return {reason:'Una rilevazione non coincide con una seduta comune.'};
    let atlas=marks[0].value/100,passive=atlas;const output=[];
    for(let i=0;i<range.length;i++){const x=range[i];if(i){atlas=atlas*x.twr_index/range[i-1].twr_index+(flows.get(x.date)??0);passive=passive*quotes[x.date]/quotes[range[i-1].date]+(flows.get(x.date)??0);if(atlas<0||passive<0)return {reason:'Un prelievo supera il patrimonio del modello di confronto.'};}if(observations.has(x.date))output.push({day:x.date,actual:observations.get(x.date),atlas,passive});}return {rows:output,start,end};
  }
  function owner(plans,id){return plans.find(p=>p.positions.some(x=>x.id===id))??null;}
  function membership(plans,position,target){
    if(target==="__keep"||target==null)return;
    if(target!=="__outside"&&M.debts.has(position.category))throw Error('Una passività non può essere associata a un PAC.');
    const current=owner(plans,position.id);
    const destination=target==="__outside"?null:plans.find(x=>x.id===target);
    if(target!=="__outside"&&!destination)throw Error('PAC non trovato.');
    if(current?.id===destination?.id)return;
    // Existing historical marks and movement links are not rewritten.
    if(current){current.positions=current.positions.filter(x=>x.id!==position.id);current.flowsComplete=false;}
    if(destination){destination.positions.push({id:position.id,label:position.label});destination.flowsComplete=false;}
  }
  function breakdown(plans,positions,excluded=[]){
    const assets=positions.filter(p=>!M.debts.has(p.category));
    const group=(rows)=>({count:rows.length,known:rows.reduce((s,p)=>s+(p.valuation.eur??0),0),missing:rows.filter(p=>p.valuation.eur==null).length});
    const outside=assets.filter(x=>!owner(plans,x.id));
    return {plans:plans.map(p=>({plan:p,...group(assets.filter(x=>owner(plans,x.id)?.id===p.id)),missingRefs:p.positions.filter(ref=>!assets.some(x=>x.id===ref.id)).length})),outside:group(outside),confirmedOutside:group(outside.filter(x=>excluded.includes(x.id))),unclassified:group(outside.filter(x=>!excluded.includes(x.id)))};
  }
  const api={minor,line,allocation,normalize,validate,next,following,shift,dueDate,rate,schedule,metrics,execution,updateVersion,setOverride,movementEuro,comparison,owner,membership,breakdown};
  if(typeof module==='object'&&module.exports)module.exports=api;else root.WealthPac=api;
})(typeof window==='undefined'?globalThis:window);
