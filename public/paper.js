'use strict';
function paperPage(){view.innerHTML=heading('ATLAS QUANT · ANTEPRIMA','Monitoraggio dei motori','La connessione ai registri PAPER è riservata alla versione di collaudo con licenze verificate.')+`<div class="notice">Nessun ranking, NAV o ordine è distribuito in questa anteprima.</div><div class="card"><h2>Motori predisposti</h2>${table(['Motore','Stato'],['Confidence70','Top5 MOM10','Alpha V2','Hybrid V6.6','Ensemble40','Robust Allocation','ETF PAC V2.3'].map(n=>[n,'Feed non abilitato']))}</div>`;}
function dataHubPage(){
 view.innerHTML=heading('ATLAS DATAHUB · AUDIT PUBBLICO','Osservatorio dei dati','Controllo della copertura, delle sessioni e della qualità delle fonti. Nessuna quotazione grezza o autorizzazione operativa.')+`<div class="actions"><button id="dh-refresh" type="button">Aggiorna audit</button><a class="btn secondary" href="/api/datahub" target="_blank" rel="noopener">Dati JSON</a></div><p id="dh-status" role="status">Lettura del registro ufficiale…</p><div id="dh-body"></div>`;
 const root=view.querySelector('#dh-body'),status=view.querySelector('#dh-status'),btn=view.querySelector('#dh-refresh');
 const el=(tag,txt,cls)=>{const n=document.createElement(tag);if(txt!==undefined)n.textContent=String(txt);if(cls)n.className=cls;return n};
 const val=x=>x===null||x===undefined?'N/D':String(x);
 const yes=x=>x===true?'Sì':x===false?'No':'N/D';
 const date=x=>x?new Date(x).toLocaleString('it-IT',{timeZone:'Europe/Rome'}):'N/D';
 const card=(title,value,sub)=>{const c=el('div',undefined,'card');c.append(el('div',title,'sub'),el('div',val(value),'metric'),el('div',sub,'sub'));return c};
 let loading=false;
 async function refresh(){
 if(loading)return;loading=true;btn.disabled=true;root.replaceChildren();status.textContent='Lettura del registro ufficiale…';
 try{
 const r=await fetch('/api/datahub',{cache:'no-store',signal:AbortSignal.timeout(20000),credentials:'omit'});
 if(!r.ok)throw Error('unavailable');const d=await r.json();if(d.schema!==1||d.mode!=='PUBLIC_AUDIT_ONLY'||!Array.isArray(d.symbols))throw Error('schema');
 if(!root.isConnected)return;
 const elapsed=(Date.now()-Date.parse(d.finished_at_utc))/3600000;
 status.textContent='Sessione contabile: '+d.session+' · Fine audit: '+date(d.finished_at_utc)+' (ora italiana) · '+(elapsed<0?'Orologio da verificare':elapsed>72?'Audit oltre 72 ore — verificare calendario e aggiornamento':'Età audit: '+Math.max(0,Math.floor(elapsed))+' h')+'. Non è un feed in tempo reale.';
 const grid=el('div',undefined,'grid');
 grid.append(card('Serie di riferimento',d.reference_series,'Universo audit'),card('Acquisizioni native',val(d.native_received)+' / '+val(d.native_requested),'Sottoinsieme richiesto'),card('Cambi valutari',val(d.fx_received)+' / '+val(d.fx_expected),'Ricevuti / richiesti'),card('Strumenti confrontati',d.comparison_count,'Copertura del confronto'),card('Quarantena',d.quarantine_count,d.quarantine_aligned?'Stessa sessione e riferimento':'Non allineata / non disponibile'),card('Stato operativo',d.state,'DataHub SHADOW'));
 root.append(grid);
 const warning=el('div',undefined,'notice');warning.textContent='Parità finanziaria: '+val(d.financial_parity)+' · Finestra formale avviata: '+yes(d.formal_window_started)+' · Calendario FX certificato: '+yes(d.fx_calendar_certified)+' · Parità dati completa: '+yes(d.full_data_parity)+'. MATCH non equivale a idoneità operativa. '+(d.same_vendor===true?'Acquisizioni indipendenti dallo stesso fornitore. ':'')+'Nessuna operazione reale.';root.append(warning);
 const summary=el('section',undefined,'card');summary.append(el('h2','Esito dei confronti'));
 Object.entries(d.comparison_counts||{}).forEach(([name,n])=>{const p=el('p',name+': '+n);summary.append(p)});root.append(summary);
 const section=el('section',undefined,'card section');section.append(el('h2','Universo monitorato'));
 const label=el('label','Cerca ticker');const input=el('input');input.type='search';input.placeholder='Es. AAPL, EUNL, 0939.HK';label.append(input);
 const filterLabel=el('label','Filtro');const filter=el('select');[['all','Tutti'],['quarantine','In quarantena'],['other','Confronto diverso da MATCH']].forEach(([k,n])=>{const op=el('option',n);op.value=k;filter.append(op)});if(!d.quarantine_aligned)filter.options[1].disabled=true;filterLabel.append(filter);const fields=el('div',undefined,'fields');fields.append(label,filterLabel);section.append(fields);
 const hits=el('p',undefined,'sub'),wrap=el('div',undefined,'scroll'),t=el('table'),thead=el('thead'),tr=el('tr');['Ticker','Confronto','Quarantena','Acquisto in audit','Motivo'].forEach(s=>tr.append(el('th',s)));thead.append(tr);const tbody=el('tbody');t.append(thead,tbody);wrap.append(t);section.append(hits,wrap);root.append(section);
 function draw(){const search=input.value.trim().toUpperCase();const found=d.symbols.filter(s=>s.symbol.toUpperCase().includes(search)&&(filter.value==='all'||(filter.value==='quarantine'?!!s.quarantine:s.comparison!=='MATCH')));hits.textContent=found.length+' strumenti · '+(d.quarantine_aligned?'quarantena allineata':'quarantena non verificabile');tbody.replaceChildren();for(const s of found){const row=el('tr');const q=s.quarantine;const qs=!d.quarantine_aligned?'N/D':q?val(q.status):'Non in elenco';const buy=q?yes(q.buy_allowed):'N/D';[s.symbol,val(s.comparison),qs,buy,q?.reasons?.join(', ')||'—'].forEach(c=>row.append(el('td',c)));tbody.append(row)}}input.addEventListener('input',draw);filter.addEventListener('change',draw);draw();
 const foot=el('div',undefined,'card section');foot.append(el('h2','Fonti e limiti'),el('p','Audit pubblico SHADOW. Le quotazioni, i dividendi, le serie storiche grezze e i portafogli non vengono esposti. Nessun aggiornamento del patrimonio personale.'));[['Registro audit','https://github.com/alessandrocastagna11/atlas-top10-forward/blob/atlas-datahub-shadow-live/datahub_shadow/latest.json'],['Registro quarantena','https://github.com/alessandrocastagna11/atlas-top10-forward/blob/atlas-datahub-shadow-live/datahub_shadow/pairs/quarantine.json']].forEach(([n,url])=>{const a=el('a',n,'btn secondary');a.href=url;a.target='_blank';a.rel='noopener noreferrer';foot.append(a,document.createTextNode(' '))});root.append(foot);
 }catch(e){if(root.isConnected){status.textContent='Audit non disponibile. Nessun dato sostitutivo visualizzato.';root.append(el('div','Verifica la connessione o riprova con Aggiorna audit.','notice'));}}finally{loading=false;btn.disabled=false}
 }btn.onclick=refresh;refresh();
}
