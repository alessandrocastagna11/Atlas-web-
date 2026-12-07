/* Private planning inputs and projections share the local journal with the real portfolio. */
((L) => {
  "use strict";

  const money = (input, zero = true) => L.units(input, 2, zero);
  const numberOf = cents => Number(cents) / 100;
  const validText = (value, limit = 64) => typeof value === "string" && value.trim().length > 0 && value.length <= limit;
  const validCents = (value, zero = true) => typeof value === "string" && /^\d{1,19}$/.test(value) &&
    BigInt(value) <= 1000000000000000000n && (zero || BigInt(value) > 0n);
  const pacName = value => String(value).normalize("NFC").trim().replace(/\s+/gu," ").toLocaleLowerCase("it");
  const snapshotPacId = position => "snapshot:" + JSON.stringify(
    [position.broker,position.account,position.name].map(pacName));
  const pacNextKey = day => "pac-next:" + day.slice(0,7);

  function pacNextAmount(asset) {
    return asset.amount === undefined ? L.gross(asset.quantity,asset.price) : BigInt(asset.amount);
  }

  function pacNextTotal(plan) {
    return plan.assets.reduce((total,asset) => total + pacNextAmount(asset),BigInt(plan.cash));
  }

  function validatePacNext(key,plan) {
    const invalid = () => Error("Controlla importi, quantità e prezzi della prossima rata.");
    if (key !== pacNextKey(L.validDate(plan.day)) || !Array.isArray(plan.assets) || !validCents(plan.cash)) throw invalid();
    const ids = new Set();
    for (const asset of plan.assets) {
      if (!validText(asset?.id,480) || !validText(asset.name,100) || ids.has(asset.id)) throw invalid();
      if (asset.amount !== undefined) {
        if (!validCents(asset.amount) || asset.quantity !== undefined || asset.price !== undefined) throw invalid();
      } else if (!validCents(asset.quantity,false) || !validCents(asset.price,false)) throw invalid();
      ids.add(asset.id);
    }
    if (!validCents(pacNextTotal(plan).toString())) throw invalid();
  }

  function allocationTotal(assets) {
    if (!Array.isArray(assets) || !assets.length) throw Error("Inserisci almeno una rata per titolo.");
    const ids = new Set(), manualNames = new Set();
    let total = 0n;
    for (const asset of assets) {
      if (!validText(asset?.id,480) || !validText(asset.name,100) || !validCents(asset.monthly,false)) {
        throw Error("Controlla i nomi e gli importi dei titoli del PAC.");
      }
      const manual = asset.id.startsWith("manual:");
      const name = pacName(asset.name);
      if (ids.has(asset.id) || manual && manualNames.has(name)) throw Error("Controlla i titoli ripetuti nel piano.");
      ids.add(asset.id);
      if (manual) manualNames.add(name);
      total += BigInt(asset.monthly);
    }
    return total.toString();
  }

  function rate(input, min, max) {
    const text = String(input).trim();
    const negative = text.startsWith("-");
    const result = Number(L.units(negative ? text.slice(1) : text, 2, true)) / (negative ? -10000 : 10000);
    if (result < min || result > max) throw Error("Controlla i valori percentuali.");
    return result;
  }

  function goalValues(plan) {
    const years = Number(plan.years);
    if (!Number.isInteger(years) || years < 1 || years > 60) throw Error("Scegli un orizzonte da 1 a 60 anni.");
    if (!validText(plan.name) || !validCents(plan.target, false) || !validCents(plan.initial) || !validCents(plan.monthly)) {
      throw Error("Completa nome e importi dell’obiettivo.");
    }
    const rates = [plan.cautious, plan.central, plan.optimistic].map(value => rate(value, -.95, 1));
    if (rates[0] > rates[1] || rates[1] > rates[2]) throw Error("Ordina i rendimenti dal più prudente al più favorevole.");
    if (plan.coupons !== undefined && (!Array.isArray(plan.coupons) || plan.coupons.length > 5000 ||
        plan.coupons.some(flow => !flow || !validCents(flow.amount) || !L.validDate(flow.day)))) {
      throw Error("Le cedole dello scenario non sono valide.");
    }
    return {years, rates, inflation: rate(plan.inflation, -.2, 1)};
  }

  function validatePlan(key, plan) {
    if (!plan || typeof plan !== "object" || Array.isArray(plan)) throw Error("Il piano ha un formato non valido.");
    if (key === "pac" && plan.kind === "pac" && validText(plan.name) && validCents(plan.monthly, false)) {
      L.validDate(plan.start);
      if (plan.assets !== undefined && allocationTotal(plan.assets) !== plan.monthly) {
        throw Error("La rata del PAC deve coincidere con il totale dei titoli.");
      }
      if (plan.budgetHistory !== undefined) {
        const history = plan.budgetHistory;
        if (!Array.isArray(history) || history.length < 2 || history[0]?.day !== plan.start ||
            history.at(-1)?.monthly !== plan.monthly || history.some((rate,index) =>
              !rate || !validCents(rate.monthly,false) || !L.validDate(rate.day) ||
              (index > 0 && rate.day <= history[index-1].day) || nextPacDate(plan.start,rate.day) !== rate.day)) {
          throw Error("Lo storico delle rate del PAC non è valido.");
        }
      }
      return;
    }
    if (plan.kind === "pac-next") {
      validatePacNext(key,plan);
      return;
    }
    if ((key === "goal" || /^goal:[a-z0-9-]{1,64}$/i.test(key)) && plan.kind === "goal") {
      goalValues(plan);
      L.validDate(plan.start);
      return;
    }
    if (plan.kind === "coupons" && validText(plan.instrument) && validText(plan.symbol) &&
        key === "coupons:" + plan.instrument && Array.isArray(plan.coupons) && plan.coupons.length > 0 && plan.coupons.length <= 324) {
      let previous = "";
      for (const flow of plan.coupons) {
        if (!flow || !validCents(flow.amount) || L.validDate(flow.day) <= previous) throw Error("Il calendario delle cedole non è valido.");
        previous = flow.day;
      }
      return;
    }
    throw Error("Il piano ha un formato non valido.");
  }

  function savePlan(book, key, plan) {
    validatePlan(key, plan);
    return L.change(book, next => {
      if (!next.plans) next.plans = {};
      next.plans[key] = plan;
    });
  }

  function removePlan(book, key) {
    return L.change(book, next => {delete next.plans[key];});
  }

  function calendar(book) {
    const payments = new Map(
      book.entries.filter(entry => entry.type === "coupon" && entry.dueDate)
        .map(entry => [JSON.stringify([entry.instrument, entry.dueDate]), entry])
    );
    return Object.values(book.plans || {}).filter(plan => plan.kind === "coupons")
      .flatMap(plan => plan.coupons.map(flow => ({
        ...flow, symbol: plan.symbol, instrument: plan.instrument,
        receipt: payments.get(JSON.stringify([plan.instrument, flow.day]))
      }))).sort((a, b) => a.day.localeCompare(b.day) || a.symbol.localeCompare(b.symbol));
  }

  function shiftMonth(day, months) {
    const base = new Date(L.validDate(day) + "T00:00:00Z");
    const start = new Date(0);
    start.setUTCFullYear(base.getUTCFullYear(), base.getUTCMonth() + months, 1);
    const end = new Date(+start);
    end.setUTCMonth(end.getUTCMonth() + 1, 0);
    start.setUTCDate(Math.min(base.getUTCDate(), end.getUTCDate()));
    return start.toISOString().slice(0, 10);
  }

  function nextPacDate(start,day) {
    if (start >= day) return start;
    const [year,month] = day.split("-").map(Number);
    const [startYear,startMonth] = start.split("-").map(Number);
    const months = (year - startYear) * 12 + month - startMonth;
    const date = shiftMonth(start,months);
    return date >= day ? date : shiftMonth(start,months + 1);
  }

  function pacNextDay(start,day) {
    const nextMonth = shiftMonth(day.slice(0,7) + "-01",1);
    return start ? nextPacDate(start,nextMonth) : nextMonth;
  }

  function savePacPlan(book,input,day) {
    const previous = book.plans?.pac;
    const plan = {kind:"pac",name:input.name.trim(),start:L.validDate(input.start),
      monthly:input.assets ? allocationTotal(input.assets) : money(input.monthly,false)};
    if (input.assets) plan.assets = input.assets;
    if (previous?.start === plan.start) {
      if (previous.monthly === plan.monthly) {
        if (previous.budgetHistory) plan.budgetHistory = previous.budgetHistory;
      } else {
        const effective = nextPacDate(plan.start,L.validDate(day));
        if (effective > plan.start) {
          const history = (previous.budgetHistory || [{day:plan.start,monthly:previous.monthly}])
            .filter(rate => rate.day < effective);
          if (history.at(-1).monthly !== plan.monthly) history.push({day:effective,monthly:plan.monthly});
          if (history.length > 1) plan.budgetHistory = history;
        }
      }
    }
    return savePlan(book,"pac",plan);
  }

  function pac(book, today, actualTotals) {
    const orders = book.orders.filter(order => order.pac);
    const byId = new Map(orders.map(order => [order.id, order]));
    const allFills = book.entries.filter(entry => entry.type === "fill" && byId.has(entry.orderId) && entry.date <= today)
      .sort((a, b) => a.date.localeCompare(b.date))
      .map(entry => ({entry, order: byId.get(entry.orderId), gross: L.gross(entry.quantity, entry.price), fee: BigInt(entry.fee)}));
    const plan = book.plans?.pac;
    const fills = plan ? allFills.filter(({entry}) => entry.date >= plan.start) : allFills;
    const buys = fills.filter(({order}) => order.side === "buy");
    const sells = fills.filter(({order}) => order.side === "sell");
    const spent = buys.reduce((sum, trade) => sum + trade.gross + trade.fee, 0n);
    const proceeds = sells.reduce((sum, trade) => sum + trade.gross - trade.fee, 0n);
    let account = null;
    const livePositions = new Map(actualTotals.open.map(position => [position.key, position]));
    try {
      const shadowEntries = fills.flatMap(({entry, order, gross, fee}, index) => {
        if (order.side === "sell" || gross + fee === 0n) return [entry];
        return [{id: "pac-cash-" + index, type:"deposit", date:entry.date, amount:(gross + fee).toString()}, entry];
      });
      const shadow = L.calculate({...L.empty(), orders, entries: shadowEntries});
      const positions = shadow.open.map(position => {
        const actual = livePositions.get(position.key);
        if (!actual || actual.quantity < position.quantity) throw Error("Le quote PAC superano le quote registrate.");
        return {...position, markDate: actual.markDate, markPrice: actual.markPrice, manualMark: actual.manualMark,
          value: L.gross(position.quantity, actual.markPrice)};
      });
      const value = positions.reduce((sum, position) => sum + position.value, 0n);
      account = {positions, value, profit: value + proceeds - spent};
    } catch { /* Unlinked purchases/sales can make the PAC sub-ledger incomplete. */ }

    const months = new Map();
    for (const trade of buys) {
      const month = trade.entry.date.slice(0, 7);
      months.set(month, (months.get(month) || 0n) + trade.gross + trade.fee);
    }
    const currentMonth = today.slice(0, 7);
    const actual = [], expected = [], monthly = [];
    if (plan && plan.start <= today) {
      const begin = plan.start.slice(0, 7) + "-01";
      let running = 0n, target = 0n;
      const rates = plan.budgetHistory || [{day:plan.start,monthly:plan.monthly}];
      let rateIndex = 0;
      for (let i = 0; i <= 1440; i++) {
        const day = shiftMonth(begin, i);
        const month = day.slice(0, 7);
        if (month > currentMonth) break;
        const actualMonth = months.get(month) || 0n;
        const due = shiftMonth(plan.start, i);
        while (rates[rateIndex+1]?.day <= due) rateIndex++;
        const instalment = book.plans?.[pacNextKey(due)];
        const budget = (instalment?.day || due) <= today ?
          instalment ? pacNextTotal(instalment) : BigInt(rates[rateIndex].monthly) : 0n;
        target += budget;
        running += actualMonth;
        const endOfPeriod = month === currentMonth ? today :
          new Date(Date.parse(shiftMonth(begin, i + 1)) - 86400000).toISOString().slice(0, 10);
        actual.push({day:endOfPeriod, nav:numberOf(running)});
        expected.push({day:endOfPeriod, nav:numberOf(target)});
        monthly.push({day, amount:actualMonth, budget});
      }
    }
    return {orders, fills, buys, sells, spent, proceeds, account, plan,
      actual, expected, monthly, monthSpent: months.get(currentMonth) || 0n};
  }

  function passiveEunl(pac, quotes, today) {
    if (!pac.buys.length || pac.sells.length) return null;
    const match = order => order.isin ? order.isin === "IE00B4L5Y983" : order.symbol === "EUNL.DE";
    if (!pac.buys.every(({order}) => match(order))) return null;
    let shares = 0;
    for (const {entry, gross} of pac.buys) {
      const close = quotes?.[entry.date];
      if (!Number.isFinite(close) || close <= 0) return null;
      shares += numberOf(gross) / close;
    }
    const lastBuy = pac.buys.at(-1).entry.date;
    const days = Object.keys(quotes).filter(day => day >= lastBuy && day <= today &&
      Number.isFinite(quotes[day]) && quotes[day] > 0).sort();
    const date = days.at(-1);
    if (!date) return null;
    const actualShares = pac.buys.reduce((sum, {entry}) => sum + Number(entry.quantity) / 1e8, 0);
    return {date, actual: actualShares * quotes[date], passive: shares * quotes[date]};
  }

  function project(plan) {
    const {years, rates, inflation} = goalValues(plan);
    const initial = numberOf(plan.initial), monthly = numberOf(plan.monthly), target = numberOf(plan.target);
    const periods = years * 12;
    const goalDay = shiftMonth(plan.start, periods);
    const coupons = (plan.coupons || []).filter(flow => flow.day > plan.start && flow.day <= goalDay)
      .sort((a,b) => a.day.localeCompare(b.day));
    const schedule = [];
    let cursor = 0;
    for (let month = 1; month <= periods; month++) {
      const day = shiftMonth(plan.start, month);
      let extra = 0n;
      while (cursor < coupons.length && coupons[cursor].day <= day) extra += BigInt(coupons[cursor++].amount);
      schedule.push({day, extra:numberOf(extra)});
    }
    const series = rates.map(annual => {
      const factor = (1 + annual) ** (1 / 12);
      let value = initial;
      const points = [{day:plan.start, nav:initial}];
      for (const [index, {day, extra}] of schedule.entries()) {
        value = value * factor + monthly + extra;
        const month = index + 1;
        if (month % 12 === 0) points.push({day, nav:value / (1 + inflation) ** (month / 12)});
      }
      return {annual, points, nominal:value, real:points.at(-1).nav};
    });
    const monthlyRate = Math.expm1(Math.log1p(rates[1]) / 12);
    const annuity = monthlyRate === 0 ? periods : Math.expm1(Math.log1p(rates[1]) * years) / monthlyRate;
    const futureCoupons = schedule.reduce((balance, {extra}) => balance * (1 + monthlyRate) + extra, 0);
    const required = Math.max(0, (target * (1 + inflation) ** years - initial * (1 + rates[1]) ** years - futureCoupons) / annuity);
    if (![required, ...series.map(line => line.nominal), ...series.map(line => line.real)].every(Number.isFinite)) {
      throw Error("Gli importi proiettati superano la capacità del simulatore.");
    }
    return {series, target, required, goalDay, coupons:schedule.reduce((sum, payment) => sum + payment.extra, 0)};
  }

  const finance = {money, validatePlan, savePlan, removePlan, calendar, pac, passiveEunl, project,
    snapshotPacId, nextPacDate, savePacPlan, pacNextDay, pacNextKey, pacNextAmount, pacNextTotal};
  if (typeof module === "object" && module.exports) module.exports = finance;
  else window.AtlasPersonalFinance = finance;
})(typeof module === "object" && module.exports ? require("./ledger.js") : window.AtlasLedger);
