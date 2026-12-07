/* A regular-coupon, hold-to-maturity scenario. All contract cash flows round to cents. */
((L) => {
  "use strict";

  const DAY = 86400000;
  const PERCENT = 1000000n; // Four decimal places, as a percentage.
  const rounding = (numerator, denominator) => (numerator + denominator / 2n) / denominator;
  const ymd = milliseconds => new Date(milliseconds).toISOString().slice(0, 10);
  const parseDate = value => Date.parse(L.validDate(value) + "T00:00:00Z");
  const years = (from, to) => (to - from) / (DAY * 365);
  const quantity = (raw, decimals, max, zero = false) => {
    const value = BigInt(L.units(raw, decimals, zero));
    if (value > max) throw Error("Il valore supera il limite del simulatore.");
    return value;
  };

  function couponDay(maturity, offset, endOfMonth) {
    const year = maturity.getUTCFullYear(), month = maturity.getUTCMonth(), day = maturity.getUTCDate();
    const lastOfMonth = (y, m) => {
      const date = new Date(0);
      date.setUTCFullYear(y, m + 1, 0);
      return date;
    };
    const last = lastOfMonth(year, month + offset);
    if (!endOfMonth) last.setUTCDate(Math.min(day, last.getUTCDate()));
    return +last;
  }

  function flowDates(settlement, maturity, frequency, endOfMonth) {
    if (!frequency) return {days: [maturity], accruedDays: 0n, periodDays: 1n};
    const anchor = new Date(maturity);
    const days = [maturity];
    const step = 12 / frequency;
    if (endOfMonth && couponDay(anchor, 0, true) !== maturity) throw Error("Per le cedole a fine mese, inserisci una scadenza a fine mese.");
    let previous = couponDay(anchor, -step, endOfMonth);
    while (previous > settlement) {
      days.push(previous);
      previous = couponDay(anchor, -step * days.length, endOfMonth);
    }
    days.reverse();
    return {days, accruedDays: BigInt((settlement - previous) / DAY),
      periodDays: BigInt((days[0] - previous) / DAY)};
  }

  function xirr(outlay, settlement, flows, field) {
    const payments = flows.map(flow => ({time: years(settlement, flow.time), amount: Number(flow[field])}))
      .filter(payment => payment.amount > 0);
    if (!payments.length) return null;
    const balance = logRate => payments.reduce((sum, payment) =>
      sum + payment.amount * Math.exp(-logRate * payment.time), -Number(outlay));
    let low = -700, high = 700;
    if (balance(low) < 0 || balance(high) > 0) return null;
    for (let i = 0; i < 80; i++) {
      const mid = (low + high) / 2;
      if (balance(mid) > 0) low = mid;
      else high = mid;
    }
    const result = Math.expm1((low + high) / 2) * 100;
    return result < -99.999999 || !Number.isFinite(result) ? null : result;
  }

  function simulate(input) {
    const settlement = parseDate(input.settlement), maturity = parseDate(input.maturity);
    if (maturity <= settlement) throw Error("La scadenza deve essere successiva alla data di regolamento.");
    if ((maturity - settlement) / DAY > 80 * 366) throw Error("L’orizzonte massimo è di 80 anni.");
    const frequency = Number(input.frequency);
    if (![0, 1, 2, 4].includes(frequency) || input.frequency === "") throw Error("Frequenza cedolare non valida.");
    const nominal = quantity(input.nominal, 2, 10000000000n);
    const price = quantity(input.price, 4, 10000000n);
    const redemption = quantity(input.redemption || "100", 4, 10000000n);
    const rate = frequency ? quantity(input.coupon, 4, PERCENT, true) : 0n;
    const tax = quantity(input.tax || "0", 4, PERCENT, true);
    const fee = quantity(input.fee || "0", 2, 10000000000n, true);
    const reinvest = Number(quantity(input.reinvest || "0", 4, 200000n, true)) / Number(PERCENT);
    const calendar = flowDates(settlement, maturity, frequency, input.endOfMonth === "yes");
    const clean = rounding(nominal * price, PERCENT);
    const principal = rounding(nominal * redemption, PERCENT);
    const perPeriod = PERCENT * BigInt(frequency || 1);
    const coupon = rounding(nominal * rate, perPeriod);
    const accrued = frequency && input.accrued !== "" && input.accrued != null ?
      rounding(nominal * quantity(input.accrued, 4, 1000000n, true), PERCENT) :
      rounding(nominal * rate * calendar.accruedDays, perPeriod * calendar.periodDays);
    const outlay = clean + accrued + fee;
    if (outlay <= 0n || principal <= 0n) throw Error("Esborso e rimborso devono valere almeno un centesimo.");
    const couponTax = rounding(coupon * tax, PERCENT);
    const gainTax = principal > clean ? rounding((principal - clean) * tax, PERCENT) : 0n;
    const netCoupon = coupon - couponTax;
    const netPrincipal = principal - gainTax;
    const flows = calendar.days.map(time => {
      const face = time === maturity ? principal : 0n;
      const principalNet = time === maturity ? netPrincipal : 0n;
      return {day: ymd(time), time, coupon, netCoupon, principal: face, principalNet,
        gross: coupon + face, net: netCoupon + principalNet};
    });
    let grossBalance = 0, netBalance = 0, previous = settlement;
    // The projected redemption is capital tied up in the bond until maturity.
    const points = [{day: ymd(settlement), nav: Number(netPrincipal) / 100}];
    for (const flow of flows) {
      const growth = (1 + reinvest) ** years(previous, flow.time);
      grossBalance = grossBalance * growth + Number(flow.gross);
      netBalance = netBalance * growth + Number(flow.net);
      const locked = flow.time < maturity ? Number(netPrincipal) : 0;
      points.push({day: flow.day, nav: Math.round(netBalance + locked) / 100});
      previous = flow.time;
    }
    if (![grossBalance, netBalance].every(balance => Number.isSafeInteger(Math.round(balance)))) {
      throw Error("Il capitale finale supera la precisione del simulatore. Riduci l’importo o il reinvestimento.");
    }
    const grossFinal = BigInt(Math.round(grossBalance)), netFinal = BigInt(Math.round(netBalance));
    const grossCoupons = coupon * BigInt(flows.length), netCoupons = netCoupon * BigInt(flows.length);
    return {
      outlay, clean, accrued, fee, principal, netPrincipal, gainTax, grossCoupons, netCoupons,
      grossFinal, netFinal, profit: netFinal - outlay,
      couponTax: couponTax * BigInt(flows.length),
      reinvested: netFinal - (netPrincipal + netCoupons),
      grossYield: xirr(outlay, settlement, flows, "gross"),
      netYield: xirr(outlay, settlement, flows, "net"),
      flows, points
    };
  }

  const bonds = {simulate};
  if (typeof module === "object" && module.exports) module.exports = bonds;
  else window.AtlasBonds = bonds;
})(typeof module === "object" && module.exports ? require("./ledger.js") : window.AtlasLedger);
