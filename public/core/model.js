(function (root) {
  "use strict";
  const Catalog = typeof module === "object" && module.exports ? require("./catalog.js") : root.WealthCatalog;
  const categories = ["Conto corrente", "Liquidità remunerata", "BTP / BOT", "Obbligazioni", "ETF", "Azioni", "Fondi pensione", "Criptovalute", "Oro e metalli", "Immobili", "Altri beni", "Mutui", "Prestiti", "Altre passività"];
  const debts = new Set(categories.slice(11));
  const dayMs = 86400000;
  const euroLimit = 1e9;
  const name = value => String(value ?? "").trim().slice(0, 100);
  const number = (value, min, max) => {
    if (value==null || typeof value==="string" && !value.trim()) throw Error("Compila i campi numerici richiesti.");
    if (typeof value!=="number" && (typeof value!=="string" ||
        !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim()))) throw Error("Il campo richiede un valore numerico.");
    const parsed=Number(value);
    if (!Number.isFinite(parsed) || parsed < min || parsed > max) throw Error("Controlla gli intervalli dei valori inseriti.");
    return parsed;
  };
  const cents = (value, min = 0) => {
    const decimal = number(value, min, euroLimit);
    const absolute = Math.abs(decimal);
    return Math.sign(decimal) * Math.round((absolute + Number.EPSILON * Math.max(absolute,1)) * 100);
  };
  const clamp = value => Math.max(0, Math.min(1, value));
  const today = () => {
    const now = new Date();
    return [now.getFullYear(), String(now.getMonth()+1).padStart(2,"0"), String(now.getDate()).padStart(2,"0")].join("-");
  };
  const days = (from, to) => (Date.parse(to) - Date.parse(from)) / dayMs;
  function date(value) {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value))
      || new Date(value).toISOString().slice(0, 10) !== value) throw Error("Inserisci una data valida.");
    return value;
  }
  function required(value) {
    const result = name(value);
    if (!result) throw Error("Inserisci un nome.");
    return result;
  }

  function position(input) {
    if (!categories.includes(input.category)) throw Error("Categoria non valida.");
    const currency = String(input.currency).toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) throw Error("Inserisci il codice valuta di tre lettere.");
    const id=required(input.id), label=required(input.label), day=date(input.day);
    const value=input.value==null || input.value==="" ? null : cents(input.value);
    const rate=currency==="EUR" ? 1 : value==null && (input.rate==null || input.rate==="") ? null : number(input.rate,0.00000001,100000);
    const instrument=Catalog.metadata({...input.instrument,id:input.instrument?.id || id,
      label:input.instrument?.label || label,category:input.instrument?.category || input.category});
    if (instrument.category!==input.category) throw Error("La categoria deve corrispondere allo strumento associato.");
    const valuation=Catalog.valuation(input.valuation,day,currency,rate,value);
    return {id,label,category:input.category,broker:name(input.broker),account:name(input.account),currency,value,rate,
      day,instrument,valuation,basis:Catalog.basis(input.basis)};
  }
  function totals(positions) {
    const result = {assets:0, liabilities:0, liquid:0, investable:0, financial:0, illiquid:0, pension:0, net:0, valued:0, missing:0, allocation:{}};
    for (const item of positions) {
      if (item.value==null) {result.missing++;continue;}
      result.valued++;
      const converted = Math.round(item.value * item.rate);
      if (!Number.isSafeInteger(converted) || converted > euroLimit * 100) throw Error("Controvalore in euro fuori intervallo.");
      if (debts.has(item.category)) {
        result.liabilities += converted;
      } else {
        result.assets += converted;
        result.allocation[item.category] = (result.allocation[item.category] ?? 0) + converted;
        if (Catalog.cash.has(item.category) && !(item.instrument?.liquidityDays>3)) result.liquid += converted;
        if (Catalog.illiquid.has(item.category) || item.category==="Fondi pensione" || item.instrument?.liquidityDays>30) result.illiquid += converted;
        if (!Catalog.illiquid.has(item.category)) result.financial += converted;
        if (item.category === "Fondi pensione") result.pension += converted;
        if (!Catalog.illiquid.has(item.category) && item.category !== "Fondi pensione" && !(item.instrument?.liquidityDays>30)) result.investable += converted;
      }
    }
    result.net = result.assets - result.liabilities;
    return result;
  }

  function goalFunding(goals,positions) {
    const values=new Map(positions.filter(item=>!debts.has(item.category)).map(item=>[item.id,item.valuation.eur]));
    const funding=new Map();
    const reservations=new Map();
    for (const goal of goals) {
      let linked=0;
      for (const {positionId,amount} of goal.allocations ?? []) {
        const group=reservations.get(positionId) ?? [];
        group.push({goalId:goal.id,amount});
        reservations.set(positionId,group);
        linked+=amount;
      }
      const declared=goal.saved-linked;
      funding.set(goal.id,{declared,known:declared,missing:0,loss:0});
    }
    for (const [positionId,allocations] of reservations) {
      const current=values.get(positionId);
      if (current==null) {
        for (const item of allocations) funding.get(item.goalId).missing++;
        continue;
      }
      const reserved=allocations.reduce((sum,item)=>sum+item.amount,0);
      if (current>=reserved) {
        for (const item of allocations) funding.get(item.goalId).known+=item.amount;
        continue;
      }
      // Allocate the available euro cents proportionally. Largest remainders
      // settle fractional cents without over-counting the shared position.
      const total=BigInt(reserved);
      const shares=allocations.map(item=>{
        const weight=BigInt(current)*BigInt(item.amount);
        return {...item,covered:Number(weight/total),remainder:weight%total};
      });
      const remaining=current-shares.reduce((sum,item)=>sum+item.covered,0);
      shares.sort((a,b)=>a.remainder===b.remainder ? (a.goalId<b.goalId ? -1 : 1) : a.remainder>b.remainder ? -1 : 1);
      for (const [index,item] of shares.entries()) {
        const covered=item.covered+Number(index<remaining);
        const result=funding.get(item.goalId);
        result.known+=covered;
        result.loss+=item.amount-covered;
      }
    }
    for (const item of funding.values()) item.effective=item.missing ? null : item.known;
    return funding;
  }

  const dimensions = [
    {key:"liquid", label:"Resilienza e liquidità", weight:25, formula:"Mesi di spese essenziali coperti dalla liquidità ÷ 6."},
    {key:"saving", label:"Capacità di risparmio", weight:20, formula:"Risparmio mensile ÷ reddito netto ÷ 20%."},
    {key:"debt", label:"Sostenibilità dell’indebitamento", weight:15, formula:"(45% − rate mensili ÷ reddito netto) ÷ 35%."},
    {key:"risk", label:"Rischio e diversificazione", weight:15, formula:"(100% − peso del maggiore sottostante identificato) ÷ 80%. Richiede copertura economica completa."},
    {key:"goal", label:"Sostenibilità degli obiettivi", weight:15, formula:"Media del capitale accantonato disponibile ÷ capitale obiettivo. Richiede valutazioni delle posizioni collegate."},
    {key:"protection", label:"Protezione e previdenza", weight:10, formula:"Media dei due livelli dichiarati di copertura imprevisti e preparazione previdenziale."}
  ];
  const supplied = value => Number.isFinite(value);
  function health(profile, positions, goals, weights = {}) {
    const {liquid} = totals(positions);
    const risk=Catalog.allocations(positions);
    const income = profile.income;
    const cash=positions.filter(item=>Catalog.cash.has(item.category));
    const emergency=supplied(profile.emergencyCash) ? profile.emergencyCash :
      cash.length && cash.every(item=>item.value!=null) ? liquid/100 : null;
    const debtScore = profile.payments===0 ? 1 : supplied(profile.payments) && income>0 ? (.45-profile.payments/income)/.35 :
      supplied(profile.payments) && profile.payments>0 && income===0 ? 0 : null;
    const funding=goalFunding(goals,positions);
    const raw = {
      liquid:emergency!=null && profile.expenses>0 ? emergency/profile.expenses/6 : null,
      saving: income > 0 && supplied(profile.saving) ? profile.saving / income / .2 : null,
      debt:debtScore,
      risk:!risk.unvalued && risk.economic.coverage>=1-1e-10 ? (1-risk.economic.largest)/.8 : null,
      goal:goals.length && [...funding.values()].every(item=>item.effective!=null) ?
        goals.reduce((sum,goal)=>sum+clamp(funding.get(goal.id).effective/goal.target),0)/goals.length : null,
      protection: supplied(profile.cover) && supplied(profile.pension) ? (profile.cover + profile.pension) / 200 : null
    };
    const factors = dimensions.map(dimension => ({
      ...dimension, weight: weights[dimension.key] ?? dimension.weight,
      score: raw[dimension.key] == null ? null : clamp(raw[dimension.key]) * 100
    }));
    const total = factors.reduce((sum, factor) => sum + factor.weight, 0);
    const observed = factors.filter(factor => factor.score != null);
    const known = observed.reduce((sum, factor) => sum + factor.weight, 0);
    const vulnerable = factors.filter(factor => ["liquid", "debt"].includes(factor.key) && factor.score != null);
    const cap = Math.min(100, ...vulnerable.map(factor => 60 + 2 * factor.score));
    const status = !total || known / total < .5 ? "Dati insufficienti" : known < total ? "Provvisorio" : "Completo";
    const score = status === "Dati insufficienti" ? null : Math.min(cap, observed.reduce((sum, factor) => sum + factor.weight * factor.score, 0) / known);
    const contributions = score == null ? null : Object.fromEntries([
      ...observed.map(factor=>[factor.key, factor.weight * factor.score / known]),
      ["cap",score-observed.reduce((sum,factor)=>sum+factor.weight*factor.score,0)/known]
    ]);
    const reliability=score==null ? "Non valutabile" : (known<total || (risk.unvalued>0 || risk.total>0 && risk.economic.coverage<1-1e-10)
      || profile.incomeVariable===true || positions.some(item=>days(item.day,today())>30)) ? "Parziale" : "Dati dichiarati completi";
    return {methodology:"AFHI V2",factors,completeness:total ? known / total : 0,cap,status,reliability,score,contributions,risk,emergency};
  }

  const scenarioLimits = {
    capital:[0,euroLimit], monthly:[-1e6,1e6], years:[1,60], expected:[-95,100], volatility:[0,100],
    inflation:[-5,30], annualCost:[0,20], tax:[0,100], target:[0,euroLimit], seed:[0,4294967295],
    shock:[-99,0], paths:[100,3000]
  };
  const taxModes={gross:"Lorda",periodic:"Periodica legacy",realized:"Plusvalenze realizzate",
    terminal:"Liquidazione finale",custom:"Avanzata configurabile"};
  const taxClasses=["Azioni","ETF","Titoli di Stato","Obbligazioni","Altro"];
  const taxIncome=["Dividendi","Cedole","Interessi"];
  function scenario(input) {
    const method = input.method ?? "parametric";
    if (!["parametric","bootstrap"].includes(method)) throw Error("Metodo di simulazione non valido.");
    const taxMode=input.taxMode ?? "periodic";
    const expectedKind=input.expectedKind ?? "arithmetic";
    if (!Object.hasOwn(taxModes,taxMode) || !["arithmetic","geometric"].includes(expectedKind)) throw Error("Metodo fiscale o di rendimento non valido.");
    const assetWeights=input.assetWeights ?? [];
    if (!Array.isArray(assetWeights) || assetWeights.length>5) throw Error("Allocazione multi-asset non valida.");
    const allocation=assetWeights.map(item=>({label:required(item.label),weight:number(item.weight,.0001,100)}));
    if (allocation.length && (method!=="bootstrap" || allocation.length<2 ||
        new Set(allocation.map(item=>item.label)).size!==allocation.length ||
        Math.abs(allocation.reduce((sum,item)=>sum+item.weight,0)-100)>1e-8)) throw Error("Il bootstrap multi-asset richiede almeno due serie e pesi al 100%.");
    const terms=input.taxTerms ?? {};
    const taxClass=terms.assetClass ?? "Altro", incomeKind=terms.incomeKind ?? "Dividendi";
    if (!taxClasses.includes(taxClass) || !taxIncome.includes(incomeKind)) throw Error("Categoria fiscale non valida.");
    const versionedTax={model:"custom-v1",assetClass:taxClass,incomeKind,
      incomeYield:number(terms.incomeYield ?? 0,0,50),incomeTax:number(terms.incomeTax ?? 0,0,100),
      levy:number(terms.levy ?? 0,0,10),offsetLosses:terms.offsetLosses===true,
      capitalRates:Object.fromEntries(taxClasses.flatMap(label=>terms.capitalRates?.[label]==null || terms.capitalRates[label]==="" ?
        [] : [[label,number(terms.capitalRates[label],0,100)]])),
      incomeRates:Object.fromEntries(taxIncome.flatMap(label=>terms.incomeRates?.[label]==null || terms.incomeRates[label]==="" ?
        [] : [[label,number(terms.incomeRates[label],0,100)]]))};
    const config = {id:required(input.id), label:required(input.label), method, kind:name(input.kind) || "Libero", goalId:name(input.goalId), taxMode, expectedKind, taxTerms:versionedTax, assetWeights:allocation,
      block:input.block == null ? 3 : number(input.block,1,12)};
    if (!Number.isInteger(config.block)) throw Error("Usa un numero intero per la lunghezza del blocco.");
    for (const [key, [min, max]] of Object.entries(scenarioLimits)) config[key] = number(input[key],min,max);
    for (const key of ["years","seed","paths"]) {
      if (!Number.isInteger(config[key])) throw Error("Usa numeri interi per durata, seed e traiettorie.");
    }
    config.targetMonth=input.targetMonth==null || input.targetMonth==="" ? config.years*12 :
      number(input.targetMonth,1,config.years*12);
    if (!Number.isInteger(config.targetMonth)) throw Error("Il mese dell’obiettivo deve essere intero.");
    config.goalDay=input.goalDay ? date(input.goalDay) : "";
    config.baselineDay=input.baselineDay ? date(input.baselineDay) : "";
    config.events = (input.events ?? []).map(item => {
      const month = number(item.month, 1, config.years * 12);
      if (!Number.isInteger(month)) throw Error("Indica il mese del flusso con un numero intero.");
      return {month, amount:number(item.amount,-euroLimit,euroLimit)};
    });
    if (config.events.length > 120) throw Error("Limite di 120 flussi straordinari.");
    return config;
  }
  function generator(seed) {
    let state = seed >>> 0;
    return () => {
      state = (state + 0x6D2B79F5) >>> 0;
      let value = Math.imul(state ^ state >>> 15, state | 1);
      value ^= value + Math.imul(value ^ value >>> 7, value | 61);
      return (((value ^ value >>> 14) >>> 0) + .5) / 4294967296;
    };
  }
  function percentile(sorted, fraction) {
    const at = (sorted.length - 1) * fraction;
    const lower = Math.floor(at);
    return sorted[lower] + (sorted[Math.ceil(at)] - sorted[lower]) * (at - lower);
  }
  function sampleIsConsecutive(monthly) {
    if (monthly.length<24) return false;
    let previous;
    for (const item of monthly) {
      if (!Number.isFinite(item.change) || item.change<=-1) return false;
      const [year,month]=date(item.day).split("-").map(Number);
      const period=year*12+month;
      if (previous!=null && previous+1!==period) return false;
      previous=period;
    }
    return true;
  }
  function jointMonthly(assets, allocation) {
    const picked=allocation.map(({label,weight})=>({points:assets.find(item=>item.label===label)?.points,weight:weight/100}));
    if (picked.length<2 || picked.some(item=>!item.points?.length)) return [];
    const marks=picked.map(item=>new Map(item.points.map(point=>[point.day,point.nav])));
    const common=[...marks[0].keys()].sort().filter(day=>marks.every(map=>map.has(day)));
    const monthly=picked.map((_,index)=>monthlyReturns(common.map(day=>({day,nav:marks[index].get(day)}))));
    if (!monthly.length || !monthly[0].length || monthly.some(list=>list.length!==monthly[0].length ||
        list.some((item,index)=>item.day!==monthly[0][index].day))) return [];
    return monthly[0].map((item,month)=>({day:item.day,
      change:picked.reduce((sum,{weight},index)=>sum+weight*monthly[index][month].change,0)}));
  }
  function simulate(input, monthly = [], onProgress = null) {
    const config = scenario(input);
    const {years,paths,target,taxMode,taxTerms}=config;
    const bootstrap=config.method==="bootstrap";
    if (bootstrap && !sampleIsConsecutive(monthly)) throw Error("Il block bootstrap richiede 24 rendimenti mensili consecutivi con fonti complete.");
    const random=generator(config.seed), months=years*12;
    const cashflows=Array.from({length:months+1},()=>config.monthly ? [config.monthly] : []);
    for (const {month,amount} of config.events) cashflows[month].push(amount);
    const expected=Math.log1p(config.expected/100), sigma=config.volatility/100;
    const drift=expected-(config.expectedKind==="arithmetic" ? sigma**2/2 : 0);
    const monthlyCost=1-(1-config.annualCost/100)**(1/12);
    const deflator=year=>(1+config.inflation/100)**year;
    const custom=taxMode==="custom";
    const capitalTax=(custom ? taxTerms.capitalRates[taxTerms.assetClass] ?? config.tax : config.tax)/100;
    const incomeTax=(taxTerms.incomeRates[taxTerms.incomeKind] ?? taxTerms.incomeTax)/100;
    const monthlyIncome=Math.expm1(Math.log1p(taxTerms.incomeYield/100)/12);
    const monthlyLevy=1-(1-taxTerms.levy/100)**(1/12);
    const bands=Array.from({length:years+1},()=>[]);
    const deterministic=[],capitals=[];
    const costTotals=[],taxTotals=[],capitalLosses=[],strategyLosses=[],unmetTotals=[],taxOutstanding=[],sequence=[];
    let depleted=0,successful=0,terminalZero=0,negativeCapital=0,unpaidTax=0;
    const terminal=taxMode==="terminal";
    const realized=taxMode==="realized" || custom;
    function processPath(returns,onYear=null) {
      let atGoal=0;
      let balance=config.capital, paidOut=0, contributed=balance, unmet=0, cost=0, tax=0, basis=balance, carry=0, unit=1;
      let deferredGain=0, outstanding=0;
      onYear?.(0,balance,contributed);
      for (let month=1;month<=months;month+=1) {
        const before=balance;
        const multiplier=returns[month-1]*(month===1 ? 1+config.shock/100 : 1);
        unit*=multiplier*(1-monthlyCost);
        balance*=multiplier;
        const fee=balance*monthlyCost;
        balance-=fee;
        cost+=fee;
        let periodTax=0;
        if (taxMode==="periodic") periodTax=Math.max(0,balance-before)*capitalTax;
        if (custom) {
          const income=Math.min(balance,before*monthlyIncome);
          const withheld=income*incomeTax;
          basis+=income-withheld;
          periodTax=withheld+(balance-withheld)*monthlyLevy;
        }
        balance-=periodTax;
        tax+=periodTax;
        for (const cash of cashflows[month]) {
          if (cash>=0) {
            balance+=cash;
            basis+=cash;
            contributed+=cash;
            continue;
          }
          const requested=-cash;
          const gainRatio=balance>0 ? (balance-basis)/balance : 0;
          const taxableRatio=realized ? Math.max(0,gainRatio) : 0;
          let sale=requested;
          if (taxableRatio>0 && requested*taxableRatio>carry) {
            const netOfTax=1-taxableRatio*capitalTax;
            sale=netOfTax>0 ? (requested-carry*capitalTax)/netOfTax : balance;
          }
          sale=Math.min(balance,sale);
          const gain=sale*gainRatio;
          const saleTax=realized ? Math.max(0,gain-carry)*capitalTax : 0;
          if (terminal) deferredGain+=Math.max(0,gain);
          if (custom && taxTerms.offsetLosses) carry=Math.max(0,carry-gain);
          if (balance>0) basis*=1-sale/balance;
          const received=sale-saleTax;
          paidOut+=received;
          const shortfall=requested-received;
          if (shortfall>1e-8) unmet+=shortfall;
          tax+=saleTax;
          balance-=sale;
        }
        if (month===months && (terminal || custom)) {
          const liquidationDue=(deferredGain+Math.max(0,balance-basis-carry))*capitalTax;
          const paid=Math.min(balance,liquidationDue);
          tax+=paid;
          balance-=paid;
          outstanding=liquidationDue-paid;
        }
        if (month===config.targetMonth) {
          const reserve=terminal && month<months ? deferredGain*capitalTax : 0;
          atGoal=Math.max(0,balance-reserve);
        }
        if (month%12===0) onYear?.(month/12,balance,contributed-paidOut);
      }
      return {balance,atGoal,cost,tax,outstanding,unmet,capitalLoss:contributed-paidOut-balance+outstanding,strategyLoss:1-unit};
    }
    const deterministicRate=Math.exp(expected/12);
    processPath(Array(months).fill(deterministicRate),(year,balance,capital)=>{
      deterministic.push(balance);
      capitals.push(capital);
    });
    const progressStep=Math.max(1,Math.floor(paths/20));
    for (let path=0;path<paths;path+=1) {
      if (path%progressStep===0) onProgress?.(path,paths);
      let blockStart=0;
      const returns=Array.from({length:months},(_,index)=>{
        if (bootstrap) {
          const step=index%config.block;
          if (step===0) blockStart=Math.floor(random()*(monthly.length-config.block+1));
          return 1+monthly[blockStart+step].change;
        }
        const noise=sigma ? Math.sqrt(-2*Math.log(random()))*Math.cos(2*Math.PI*random()) : 0;
        return Math.exp(drift/12 + sigma/Math.sqrt(12)*noise);
      });
      const outcome=processPath(returns,(year,balance)=>bands[year].push(balance));
      if (path<Math.min(100,paths)) {
        const reversed=processPath(returns.slice().reverse());
        sequence.push(Math.abs(reversed.balance-outcome.balance));
      }
      depleted+=Number(outcome.unmet>0);
      terminalZero+=Number(outcome.balance<=1e-8);
      successful+=Number(outcome.atGoal>=target*deflator(config.targetMonth/12));
      negativeCapital+=Number(outcome.capitalLoss>1e-8);
      unpaidTax+=Number(outcome.outstanding>1e-8);
      taxOutstanding.push(outcome.outstanding);
      costTotals.push(outcome.cost);taxTotals.push(outcome.tax);unmetTotals.push(outcome.unmet);
      capitalLosses.push(outcome.capitalLoss);strategyLosses.push(outcome.strategyLoss);
    }
    const quantiles=[.05,.25,.5,.75,.95];
    const sorted=values=>values.sort((a,b)=>a-b);
    const median=values=>percentile(sorted(values),.5);
    function tail(values) {
      sorted(values);
      const width=values.length*.05;
      const whole=Math.floor(width);
      const start=values.length-whole;
      const weighted=values.slice(start).reduce((sum,value)=>sum+value,0)+(width-whole)*(values[start-1] ?? 0);
      return {var95:percentile(values,.95),cvar95:weighted/width};
    }
    const series=bands.map((band,year)=>{
      sorted(band);
      const results=quantiles.map(q=>percentile(band,q));
      return {year,band:results,real:results.map(value=>value/deflator(year)),
        deterministic:deterministic[year],capital:capitals[year],goal:target*deflator(year)};
    });
    const final=bands.at(-1),capitalRisk=tail(capitalLosses),returnRisk=tail(strategyLosses);
    return {series,final,success:target ? successful/paths : null,depletion:depleted/paths,terminalZero:terminalZero/paths,
      capitalLossProbability:negativeCapital/paths,capitalRisk,returnRisk,sequence:median(sequence),
      unmet:median(unmetTotals),cost:median(costTotals),tax:median(taxTotals),
      taxOutstanding:median(taxOutstanding),unpaidTaxProbability:unpaidTax/paths};
  }

  function flowAdjusted(observations) {
    let index = 100;
    const points = [];
    for (const [offset, observation] of observations.entries()) {
      if (!Number.isFinite(observation.value) || !(observation.value>0)
          || (offset && (!Number.isFinite(observation.flow) || observation.day<=observations[offset-1].day))) return [];
      if (offset) {
        const start=observations[offset-1].value;
        const gross=observation.flowTiming==="inizio" ? (start+observation.flow>0 ? observation.value/(start+observation.flow) : NaN) :
          (observation.value-observation.flow)/start;
        if (!(gross > 0)) return [];
        index *= gross;
        if (!Number.isFinite(index)) return [];
      }
      points.push({day:observation.day, nav:index});
    }
    return points;
  }
  function monthlyReturns(points) {
    const months = new Map();
    for (const point of points) {
      const [year,month] = point.day.split("-").map(Number);
      const end = new Date(Date.UTC(year,month,0)).toISOString().slice(0,10);
      if (days(point.day,end) <= 4) months.set(year*12+month,point);
    }
    let longest = [], contiguous = [];
    let prior;
    for (const [month,point] of months) {
      if (prior?.month === month-1) {
        contiguous.push({day:point.day,change:point.nav/prior.point.nav-1});
      } else {
        contiguous = [];
      }
      if (contiguous.length >= longest.length) longest = contiguous;
      prior = {month,point};
    }
    return longest.slice();
  }
  function rollingReturns(monthly, length = 12) {
    if (monthly.length < length) return [];
    return monthly.slice(length-1).map((item,i)=>({
      day:item.day, value:monthly.slice(i,i+length).reduce((gross,period)=>gross*(1+period.change),1)-1
    }));
  }

  function marketCadence(points) {
    if (points.length<21) return null;
    const gaps=points.slice(1).map((point,index)=>days(points[index].day,point.day));
    if (gaps.some(gap=>!Number.isInteger(gap) || gap<1)) return null;
    if (gaps.every(gap=>gap===1)) return 365;
    if (points.some(point=>[0,6].includes(new Date(point.day+"T00:00:00Z").getUTCDay()))) return null;
    // Infer a trading series only when almost all expected weekdays are present.
    const expected=1+gaps.reduce((sum,gap,index)=>{
      let count=0;
      for (let step=1;step<=Math.min(gap,5);step++) {
        const weekday=(new Date(points[index].day+"T00:00:00Z").getUTCDay()+step)%7;
        if (weekday>0 && weekday<6) count++;
      }
      return sum+count;
    },0);
    return gaps.every(gap=>gap<=4) && points.length/expected>=.92 ? 252 : null;
  }
  function frequencyRisk(points, rate) {
    const periods=marketCadence(points);
    if (!periods) return {volatility:null,sharpe:null,sortino:null,periods:null};
    const dailyRate=Math.expm1(Math.log1p(rate/100)/periods);
    const returns=points.slice(1).map((point,index)=>point.nav/points[index].nav-1);
    const mean=returns.reduce((a,b)=>a+b,0)/returns.length;
    const std=Math.sqrt(returns.reduce((sum,value)=>sum+(value-mean)**2,0)/(returns.length-1));
    const downside=Math.sqrt(returns.reduce((sum,value)=>sum+Math.min(0,value-dailyRate)**2,0)/returns.length);
    return {periods,volatility:100*std*Math.sqrt(periods),
      sharpe:std>0 ? (mean-dailyRate)*Math.sqrt(periods)/std : null,
      sortino:downside>0 ? (mean-dailyRate)*Math.sqrt(periods)/downside : null};
  }
  function bondDuration(flows, settlement, yieldPercent, key="gross") {
    if (!Number.isFinite(yieldPercent) || yieldPercent<=-100) return null;
    const rate=yieldPercent/100;
    let weighted=0,total=0;
    for (const flow of flows) {
      const t=days(settlement,flow.day)/365;
      if (!(t>0)) return null;
      const pv=Number(flow[key])/(1+rate)**t;
      if (!Number.isFinite(pv) || pv<0) return null;
      total+=pv;weighted+=t*pv;
    }
    return total>0 ? {macaulay:weighted/total,modified:weighted/total/(1+rate)} : null;
  }
  function crossAsset(series) {
    if (series.length<2 || series.length>5) return null;
    const tables=series.map(item=>new Map(item.points.map(point=>[point.day,point.nav])));
    const dated=[...tables[0].keys()].sort().filter(day=>tables.every(table=>table.has(day)));
    const periods=marketCadence(dated.map(day=>({day})));
    if (!periods) return null;
    const returns=tables.map(table=>dated.slice(1).map((day,i)=>table.get(day)/table.get(dated[i])-1));
    const means=returns.map(row=>row.reduce((a,b)=>a+b,0)/row.length);
    const cov=returns.map((row,i)=>returns.map((other,j)=>
      row.reduce((sum,value,k)=>sum+(value-means[i])*(other[k]-means[j]),0)/(row.length-1)));
    const correlations=cov.map((row,i)=>row.map((value,j)=>
      cov[i][i]>0 && cov[j][j]>0 ? Math.max(-1,Math.min(1,value/Math.sqrt(cov[i][i]*cov[j][j]))) : null));
    const weights=series.map(()=>1/series.length);
    const returnRisk=allocation=>{
      const marginal=cov.map(row=>row.reduce((sum,value,i)=>sum+value*allocation[i],0));
      const variance=allocation.reduce((sum,value,i)=>sum+value*marginal[i],0);
      return {risk:Math.sqrt(Math.max(0,variance)*periods),return:means.reduce((sum,value,i)=>sum+value*allocation[i],0)*periods,
        riskShare:variance>0 ? marginal.map((value,i)=>value*allocation[i]/variance) : null};
    };
    const candidates=[];
    function allocate(left,prefix) {
      if (prefix.length===series.length-1) {
        const weight=[...prefix,left].map(value=>value/10);
        candidates.push({...returnRisk(weight),weight});
        return;
      }
      for (let value=0; value<=left; value+=1) allocate(left-value,[...prefix,value]);
    }
    allocate(10,[]);
    const frontier=[];
    let best=-Infinity;
    candidates.sort((a,b)=>a.risk-b.risk || b.return-a.return);
    for (const point of candidates) {
      if (point.return>best+1e-10) {
        frontier.push(point);
        best=point.return;
      }
    }
    return {dated, correlations, frontier, equal:returnRisk(weights),
      assets:means.map((value,i)=>({risk:Math.sqrt(cov[i][i]*periods),return:value*periods}))};
  }

  function adjustedRisk(points, rate, descriptive) {
    return {...frequencyRisk(points,rate),
      calmar:descriptive.cagr!=null && descriptive.drawdown?.change<0 ? descriptive.cagr/-descriptive.drawdown.change : null};
  }
  function comparison(primary, benchmark) {
    if (primary.length < 2 || benchmark.length < 2) return [];
    const marks = new Map(benchmark.map(point=>[point.day,point.nav]));
    const shared = primary.filter(point=>marks.has(point.day));
    if (shared.length < 2) return [];
    return shared.map(point=>({day:point.day,primary:point.nav/shared[0].nav*100,
      benchmark:marks.get(point.day)/marks.get(shared[0].day)*100}));
  }

  function xirr(entries) {
    const grouped=new Map();
    for (const entry of entries) {
      try {date(entry.day);} catch {return null;}
      if (!Number.isFinite(entry.amount)) return null;
      grouped.set(entry.day,(grouped.get(entry.day) ?? 0)+entry.amount);
    }
    const flows=[...grouped].filter(([,amount])=>amount!==0)
      .sort(([a],[b])=>a.localeCompare(b)).map(([day,amount])=>({day,amount}));
    if (flows.length<2) return null;
    const changes = flows.slice(1).filter((entry, index) => Math.sign(entry.amount) !== Math.sign(flows[index].amount));
    if (changes.length !== 1) return null;
    const t = flows.map(entry => days(flows[0].day, entry.day) / 365);
    const npv=logRate=>{
      const shift=logRate<0 ? t.at(-1) : 0;
      return flows.reduce((sum,entry,index)=>sum+entry.amount*Math.exp(-logRate*(t[index]-shift)),0);
    };
    let lo=-36,hi=36;
    const initialSign = Math.sign(npv(lo));
    if (initialSign === Math.sign(npv(hi))) return null;
    for (let i=0; i<100; i+=1) {
      const mid = (lo+hi)/2;
      if (Math.sign(npv(mid)) === initialSign) lo = mid;
      else hi = mid;
    }
    const result=Math.expm1((lo+hi)/2);
    return Number.isFinite(result) && result>-1 ? result : null;
  }

  function csvRows(text) {
    const source = text.replace(/^\uFEFF/, "");
    const first = source.split(/\r?\n/,1)[0];
    const separator=first.includes("\t") ? "\t" : first.includes(";") ? ";" : ",";
    const rows = [];
    let row = [], field = "", quoted = false, closed = false;
    for (let index = 0; index < source.length; index += 1) {
      const ch = source[index];
      if (quoted) {
        if (ch === '"' && source[index+1] === '"') {field += '"'; index += 1;}
        else if (ch === '"') {quoted = false; closed = true;}
        else field += ch;
      } else if (ch === separator || ch === "\n" || ch === "\r") {
        row.push(field); field = ""; closed = false;
        if (ch !== separator) {
          if (row.some(Boolean)) rows.push(row);
          row = [];
          if (ch === "\r" && source[index+1] === "\n") index += 1;
        }
      } else if (ch === '"' && !field && !closed) {
        quoted = true;
      } else if (closed || ch === '"') {
        throw Error("CSV non valido.");
      } else field += ch;
    }
    if (quoted) throw Error("CSV con virgolette non chiuse.");
    if (field || row.length) rows.push([...row,field]);
    return rows;
  }

  const api = {categories, debts, dimensions, cents, date, days, today, clamp, number, name, required, taxModes, taxClasses, taxIncome, jointMonthly, sampleIsConsecutive,
    position, totals, goalFunding, health, scenario, simulate, percentile, flowAdjusted, monthlyReturns, rollingReturns, crossAsset, adjustedRisk, marketCadence, bondDuration, comparison, xirr, csvRows};
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.Assetto = api;
})(globalThis);
