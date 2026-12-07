(function (root) {
  "use strict";
  const cash = new Set(["Conto corrente","Liquidità remunerata"]);
  const illiquid = new Set(["Immobili","Altri beni"]);
  const pooled = new Set(["ETF","Fondi pensione"]);
  const classes = new Set(["BTP / BOT","Obbligazioni","ETF","Azioni","Fondi pensione","Criptovalute","Oro e metalli"]);
  const text = value => String(value ?? "").trim().slice(0,120);
  const code = value => text(value).toUpperCase();
  const currencies = value => /^[A-Z]{3}$/.test(value);
  function validIsin(value) {
    if (!/^[A-Z]{2}[A-Z0-9]{9}[0-9]$/.test(value)) return false;
    const digits = [...value].map(char=>char >= "A" ? char.charCodeAt(0)-55 : char).join("");
    return [...digits].reverse().reduce((sum,digit,index)=>{
      const value=Number(digit)*(index%2 ? 2 : 1);
      return sum+(value>9 ? value-9 : value);
    },0)%10===0;
  }
  function optional(value,min,max) {
    if (value==null || value==="") return null;
    const result=Number(value);
    if (!Number.isFinite(result) || result<min || result>max) throw Error("Metadati numerici fuori intervallo.");
    return result;
  }
  function metadata(input = {}) {
    const isin=code(input.isin), ticker=code(input.ticker), mic=code(input.mic), economicCurrency=code(input.economicCurrency),
      tradingCurrency=code(input.tradingCurrency);
    if (isin && !validIsin(isin)) throw Error("ISIN non valido (controlla anche la cifra finale).");
    if (ticker && !/^[A-Z0-9^][A-Z0-9.^=/_-]{0,31}$/.test(ticker)) throw Error("Ticker non valido.");
    if (mic && !/^[A-Z0-9]{4}$/.test(mic)) throw Error("Il MIC deve contenere quattro caratteri.");
    if ((economicCurrency && !currencies(economicCurrency)) || (tradingCurrency && !currencies(tradingCurrency))) {
      throw Error("Valuta dello strumento non valida.");
    }
    const credit=code(input.credit);
    if (credit && !/^(?:AAA|AA[+-]?|A[+-]?|BBB[+-]?|BB[+-]?|B[+-]?|CCC[+-]?|CC|C|D)$/.test(credit)) throw Error("Rating di credito non valido.");
    const source=text(input.source), lookSource=text(input.lookSource), lookDay=text(input.lookDay);
    const holdings=input.holdings ?? [];
    if (!Array.isArray(holdings) || holdings.length>400) throw Error("Massimo 400 sottostanti per strumento.");
    const known=holdings.map(item=>{
      const identifier=code(item.isin);
      if (!validIsin(identifier)) throw Error("Il sottostante richiede un ISIN valido.");
      const currency=code(item.currency);
      if (currency && !currencies(currency)) throw Error("Valuta del sottostante non valida.");
      const weight=optional(item.weight,.00000001,1);
      if (weight==null) throw Error("Inserisci il peso del sottostante.");
      return {isin:identifier,weight,issuer:text(item.issuer),country:code(item.country),sector:text(item.sector),currency};
    });
    const sum=known.reduce((total,row)=>total+row.weight,0);
    if (new Set(known.map(row=>row.isin)).size!==known.length || sum>1+1e-10
      || (known.length && (!lookSource || !/^\d{4}-\d{2}-\d{2}$/.test(lookDay) || !Number.isFinite(Date.parse(lookDay))
        || new Date(lookDay).toISOString().slice(0,10)!==lookDay || Date.parse(lookDay)>Date.now()))) {
      throw Error("Indica fonte e data della composizione, ISIN univoci e pesi complessivi entro il 100%.");
    }
    const marketRisk=optional(input.marketRisk,0,100);
    return {id:text(input.id), label:text(input.label), category:text(input.category), manualLink:input.manualLink===true,
      isin,ticker,mic,exchange:text(input.exchange),uniqueId:text(input.uniqueId),issuer:text(input.issuer),
      tradingCurrency,economicCurrency,country:code(input.country),sector:text(input.sector),underlying:text(input.underlying),
      source,credit,marketRisk,liquidityDays:optional(input.liquidityDays,0,36500),lookSource,lookDay,holdings:known};
  }
  function identity(item) {
    if (item.isin) return "isin:"+item.isin;
    if (item.ticker && item.mic) return "listing:"+item.mic+":"+item.ticker;
    if (item.uniqueId && item.source) return "id:"+item.source.toLowerCase()+":"+item.uniqueId;
    if (item.manualLink && item.id) return "manual:"+item.id;
    return null;
  }
  function valuation(input = {}, day, currency, rate, minor) {
    const timestamp=text(input.timestamp), source=text(input.source) || "Manuale";
    if (timestamp && (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(timestamp) || !Number.isFinite(Date.parse(timestamp))
      || Date.parse(timestamp)>Date.now())) throw Error("Data e ora della valutazione non valide.");
    const priceType=input.priceType ?? "indicativo";
    if (!["indicativo","definitivo"].includes(priceType)) throw Error("Tipo di prezzo non valido.");
    return {day,currency,rate,value:minor,eur:minor==null ? null : Math.round(minor*rate), timestamp,source,priceType,
      price:optional(input.price,0,1e9),method:text(input.method) || "Controvalore dichiarato",
      delayMinutes:optional(input.delayMinutes,0,10000000),coverage:optional(input.coverage,0,100),
      document:text(input.document),rowId:text(input.rowId)};
  }
  function basis(input = {}) {
    const acquired=text(input.acquired), maturity=text(input.maturity);
    for (const date of [acquired,maturity]) {
      if (date && (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) ||
          new Date(date).toISOString().slice(0,10)!==date)) throw Error("Data di posizione non valida.");
    }
    const lots=input.lots ?? [];
    if (!Array.isArray(lots) || lots.length>200) throw Error("Numero di lotti non valido.");
    return {quantity:optional(input.quantity,0,1e12),average:optional(input.average,0,1e9),
      invested:optional(input.invested,0,1e9),fees:optional(input.fees,0,1e9),acquired,maturity,
      lots:lots.map(lot=>{
        const item=basis({quantity:lot.quantity,average:lot.price,fees:lot.fees,acquired:lot.day});
        if (!item.acquired || !(item.quantity>0) || item.average==null) throw Error("Lotto incompleto.");
        return {day:item.acquired,quantity:item.quantity,price:item.average,fees:item.fees};
      })};
  }
  function allocations(positions) {
    const riskPositions=positions.filter(p=>classes.has(p.category));
    const items=riskPositions.filter(p=>p.value>0);
    const unvalued=riskPositions.filter(p=>p.value==null).length;
    const total=items.reduce((sum,item)=>sum+Math.round(item.value*item.rate),0);
    const groups=Object.fromEntries(["instrument","issuer","assetClass","country","sector","currency",
      "tradingCurrency","liquidity","credit","market","economic"].map(key=>[key,new Map()]));
    function add(key,label,amount) {
      if (!label || !amount) return;
      const map=groups[key];
      map.set(label,(map.get(label) ?? 0)+amount);
    }
    const aliases=new Map();
    for (const item of items) {
      const instrument=item.instrument ?? {};
      if (!(instrument.ticker && instrument.mic && instrument.isin)) continue;
      const listing=instrument.mic+":"+instrument.ticker;
      const matches=aliases.get(listing) ?? new Set();
      matches.add(instrument.isin);
      aliases.set(listing,matches);
    }
    function canonical(instrument) {
      const key=identity(instrument);
      if (!key?.startsWith("listing:")) return key;
      const matches=aliases.get(key.slice(8));
      return matches?.size===1 ? "isin:"+matches.values().next().value : matches?.size>1 ? null : key;
    }
    const compositions=new Map();
    for (const item of items) {
      const instrument=item.instrument ?? {};
      const key=canonical(instrument);
      if (!key || !pooled.has(item.category) || !instrument.holdings?.length) continue;
      const prior=compositions.get(key);
      const signature=JSON.stringify(instrument.holdings.slice().sort((a,b)=>a.isin.localeCompare(b.isin)));
      if (!prior || instrument.lookDay>prior.day) {
        compositions.set(key,{day:instrument.lookDay,holdings:instrument.holdings,signature,conflicting:false});
      } else if (instrument.lookDay===prior.day && signature!==prior.signature) {
        prior.conflicting=true;
      }
    }
    for (const item of items) {
      const exposure=Math.round(item.value*item.rate);
      const instrument=item.instrument ?? {};
      const key=canonical(instrument);
      add("instrument",key,exposure);
      add("assetClass",item.category,exposure);
      add("tradingCurrency",instrument.tradingCurrency || item.currency,exposure);
      add("liquidity",instrument.liquidityDays==null ? null : instrument.liquidityDays<=3 ? "Entro 3 giorni" : instrument.liquidityDays<=30 ? "Da 4 a 30 giorni" : "Oltre 30 giorni",exposure);
      add("credit",instrument.credit,exposure);
      add("market",instrument.marketRisk==null ? null : instrument.marketRisk<10 ? "Volatilità dichiarata <10%" : instrument.marketRisk<25 ? "Volatilità dichiarata 10–25%" : "Volatilità dichiarata ≥25%",exposure);
      if (pooled.has(item.category)) {
        const pooled=compositions.get(key);
        for (const row of pooled?.conflicting ? [] : pooled?.holdings ?? []) {
          const value=exposure*row.weight;
          add("economic","isin:"+row.isin,value);
          add("issuer",row.issuer,value);
          add("country",row.country,value);
          add("sector",row.sector,value);
          add("currency",row.currency,value);
        }
      } else {
        add("economic",key,exposure);
        add("issuer",instrument.issuer,exposure);
        add("country",instrument.country,exposure);
        add("sector",instrument.sector,exposure);
        add("currency",instrument.economicCurrency,exposure);
      }
    }
    const summary=Object.fromEntries(Object.entries(groups).map(([key,map])=>{
      const entries=[...map].sort((a,b)=>b[1]-a[1]);
      const known=entries.reduce((sum,[,amount])=>sum+amount,0);
      return [key,{entries,coverage:total ? Math.min(1,known/total) : null,
        largest:known ? entries[0][1]/known : null}];
    }));
    return {total,unvalued,...summary};
  }
  const api={validIsin,metadata,valuation,basis,identity,allocations,cash,illiquid};
  if (typeof module==="object" && module.exports) module.exports=api;
  else root.WealthCatalog=api;
})(globalThis);
