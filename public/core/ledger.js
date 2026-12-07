/* Money is stored in cents and share quantities in 1e-8 units. */
(() => {
  "use strict";
  const SCALE = 100000000n;
  const EUR = 100n;
  const empty = () => ({version: 1, orders: [], entries: [], marks: {}});
  const maximum = 1000000000000000000n;

  function units(value, decimals, allowZero = false) {
    const parts = String(value).trim().replace(",", ".").match(/^(\d+)(?:\.(\d+))?$/);
    if (!parts || (parts[2] || "").length > decimals) throw Error("Inserisci un numero valido.");
    const amount = BigInt(parts[1]) * (10n ** BigInt(decimals)) + BigInt((parts[2] || "").padEnd(decimals, "0") || "0");
    if ((!allowZero && amount === 0n) || amount > maximum) throw Error("Importo fuori intervallo.");
    return amount.toString();
  }

  function validDate(value) {
    const date = new Date(value + "T00:00:00Z");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(+date) || date.toISOString().slice(0, 10) !== value) {
      throw Error("Inserisci una data valida.");
    }
    return value;
  }

  function gross(quantity, price) {
    const denominator = SCALE * (SCALE / EUR);
    return (BigInt(quantity) * BigInt(price) + denominator / 2n) / denominator;
  }

  function change(book, action) {
    const next = JSON.parse(JSON.stringify(book));
    action(next);
    calculate(next);
    return next;
  }

  function calculate(book) {
    let cash = 0n, deposits = 0n, withdrawals = 0n, fees = 0n, realized = 0n, couponIncome = 0n;
    const positions = new Map();
    const executed = new Map();
    const paidCoupons = new Set();
    const orders = new Map(book.orders.map(order => [order.id, order]));
    const entries = book.entries.slice().sort((left, right) => left.date.localeCompare(right.date));
    for (const entry of entries) {
      validDate(entry.date);
      if (entry.type === "coupon") {
        const amount = BigInt(entry.amount);
        if (amount <= 0n || typeof entry.instrument !== "string" || !entry.instrument) throw Error("Indica il titolo e l’incasso netto.");
        if (entry.dueDate) {
          validDate(entry.dueDate);
          const paid = JSON.stringify([entry.instrument, entry.dueDate]);
          if (paidCoupons.has(paid)) throw Error("La cedola prevista è già stata registrata.");
          paidCoupons.add(paid);
        }
        cash += amount;
        couponIncome += amount;
      } else if (entry.type === "deposit" || entry.type === "withdrawal") {
        const amount = BigInt(entry.amount);
        if (amount <= 0n) throw Error("Inserisci un importo maggiore di zero.");
        if (entry.type === "deposit") { cash += amount; deposits += amount; }
        else { cash -= amount; withdrawals += amount; }
      } else {
        const order = orders.get(entry.orderId);
        if (!order || entry.date < order.date) throw Error("L’eseguito deve appartenere a un ordine già inserito a quella data.");
        const quantity = BigInt(entry.quantity);
        const filled = (executed.get(order.id) || 0n) + quantity;
        if (quantity <= 0n || filled > BigInt(order.quantity)) throw Error("La quantità eseguita supera quella dell’ordine.");
        executed.set(order.id, filled);
        const cost = gross(entry.quantity, entry.price);
        const fee = BigInt(entry.fee);
        fees += fee;
        const key = order.isin || order.symbol;
        const position = positions.get(key) || {key, symbol: order.symbol, isin: order.isin, quantity: 0n, basis: 0n};
        if (order.side === "buy") {
          cash -= cost + fee;
          position.quantity += quantity;
          position.basis += cost + fee;
        } else {
          if (quantity > position.quantity) throw Error("Quantità venduta superiore a quella disponibile.");
          const basisSold = position.basis * quantity / position.quantity;
          position.quantity -= quantity;
          position.basis -= basisSold;
          cash += cost - fee;
          realized += cost - fee - basisSold;
        }
        position.lastPrice = entry.price;
        position.lastDate = entry.date;
        positions.set(key, position);
      }
      if (cash < 0n) throw Error("Liquidità insufficiente alla data del movimento.");
    }
    const open = Array.from(positions.values()).filter(position => position.quantity > 0n);
    const invested = open.reduce((sum, position) => {
      const manual = book.marks[position.key];
      const mark = manual && manual.date >= position.lastDate ? manual : null;
      position.markPrice = mark?.price || position.lastPrice;
      position.value = gross(position.quantity, position.markPrice);
      position.markDate = mark?.date || position.lastDate;
      position.manualMark = Boolean(mark);
      return sum + position.value;
    }, 0n);
    return {cash, deposits, withdrawals, fees, realized, invested, open, executed, couponIncome};
  }

  function editOrder(book, item) {
    return change(book, next => {
      validDate(item.date);
      const index = next.orders.findIndex(order => order.id === item.id);
      if (index < 0) next.orders.push(item);
      else {
        const before = next.orders[index];
        const hasFills = next.entries.some(entry => entry.orderId === item.id);
        if (hasFills && ["side", "symbol", "isin"].some(key => before[key] !== item[key])) {
          throw Error("Per cambiare il titolo o il tipo, correggi prima gli eseguiti.");
        }
        next.orders[index] = item;
      }
    });
  }

  function editEntry(book, item) {
    return change(book, next => {
      const index = next.entries.findIndex(entry => entry.id === item.id);
      if (index < 0) next.entries.push(item);
      else next.entries[index] = item;
    });
  }

  function removeEntry(book, id) {
    return change(book, next => { next.entries = next.entries.filter(entry => entry.id !== id); });
  }

  function stateOf(order, result) {
    const done = result.executed.get(order.id) || 0n;
    if (done === BigInt(order.quantity)) return "Eseguito";
    if (order.cancelled) return done ? "Residuo annullato" : "Annullato";
    return done ? "Parziale" : "In attesa";
  }

  const decimal = (value, places) => {
    const base = 10n ** BigInt(places);
    const n = BigInt(value);
    const suffix = (n % base).toString().padStart(places, "0").replace(/0+$/, "");
    return (n / base).toString() + (suffix ? "," + suffix : "");
  };

  const atlasLedger = {empty, units, validDate, calculate, change, editOrder, editEntry, removeEntry, stateOf, decimal, gross};
  if (typeof module === "object" && module.exports) module.exports = atlasLedger;
  else window.AtlasLedger = atlasLedger;
})();
