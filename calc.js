// Общая логика расчёта. Используется и приложением (index.html), и виджетом Scriptable.
// Не использовать здесь DOM — файл выполняется и в браузере, и в Scriptable.
var BudgetCalc = (function () {
  function pad(n) { return String(n).padStart(2, '0'); }
  function iso(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function parse(s) { var p = String(s).split('-').map(Number); return new Date(p[0], p[1] - 1, p[2]); }
  function daysInMonth(y, m) { return new Date(y, m + 1, 0).getDate(); }
  function daysBetween(a, b) { return Math.round((parse(b) - parse(a)) / 86400000); }

  // Ближайшая зарплата строго ПОСЛЕ сегодняшнего дня
  function nextSalary(day, todayStr) {
    var t = parse(todayStr), y = t.getFullYear(), m = t.getMonth();
    var c = new Date(y, m, Math.min(day, daysInMonth(y, m)));
    if (c <= t) { m++; if (m > 11) { m = 0; y++; } c = new Date(y, m, Math.min(day, daysInMonth(y, m))); }
    return iso(c);
  }

  function live(arr) { return (arr || []).filter(function (x) { return !x.del; }); }
  function num(x) { var n = +x; return isFinite(n) ? n : 0; }

  function balances(state) {
    var b = {};
    live(state.envs).forEach(function (e) { b[e.id] = 0; });
    live(state.txs).forEach(function (t) {
      var a = num(t.amount);
      if (t.type === 'in') b[t.env] = (b[t.env] || 0) + a;
      else if (t.type === 'out') b[t.env] = (b[t.env] || 0) - a;
      else if (t.type === 'move') { b[t.env] = (b[t.env] || 0) - a; b[t.to] = (b[t.to] || 0) + a; }
    });
    return b;
  }

  // Неоплаченные обязательства (оплачено = есть живая операция paidTx)
  function unpaid(state) {
    var ids = {};
    live(state.txs).forEach(function (t) { ids[t.id] = 1; });
    return live(state.obligations)
      .filter(function (o) { return !(o.paidTx && ids[o.paidTx]); })
      .sort(function (a, b) { return a.due < b.due ? -1 : a.due > b.due ? 1 : 0; });
  }

  function sum(arr) { return arr.reduce(function (s, o) { return s + num(o.amount); }, 0); }

  function compute(state, todayStr) {
    var s = state.settings || {};
    var envs = live(state.envs);
    var bal = balances(state);
    var ns = nextSalary(num(s.salaryDay) || 10, todayStr);
    var ob = unpaid(state);
    var envName = {};
    envs.forEach(function (e) { envName[e.id] = e.name; });

    var freeBal = 0, freeNear = 0, savings = 0, locked = 0;
    var extra = 0, borrow = 0, short = 0, nearReserved = 0, nearShort = 0;
    var shortByEnv = {}, coverage = [];

    envs.forEach(function (e) {
      var b = bal[e.id] || 0;
      var eo = ob.filter(function (o) { return o.env === e.id; });
      var near = sum(eo.filter(function (o) { return o.due <= ns; }));
      var all = sum(eo);
      if (e.type === 'free') { freeBal += b; freeNear += near; }
      else if (e.type === 'savings') { savings += b; }
      else if (e.type === 'locked') { locked += b; }
      else if (e.type === 'target') {
        extra += Math.max(0, b - all);                         // лишнее сверх всех платежей
        borrow += Math.max(0, Math.min(b, all) - near);        // отложено на будущие месяцы
        var sh = Math.max(0, all - b);                         // уже не хватает
        short += sh; if (sh > 0) shortByEnv[e.id] = sh;
        nearReserved += Math.min(Math.max(b, 0), near);
        nearShort += Math.max(0, near - Math.max(b, 0));
        // до какого платежа хватает
        var cum = 0, last = null, firstUncovered = null;
        eo.forEach(function (o) {
          cum += num(o.amount);
          if (cum <= b + 0.001) last = o; else if (!firstUncovered) firstUncovered = o;
        });
        coverage.push({
          env: e.id, name: e.name, balance: b, needed: all, surplus: b - all,
          coveredUntil: last ? last.due : null, coveredName: last ? last.name : null,
          firstUncovered: firstUncovered ? { name: firstUncovered.name, due: firstUncovered.due } : null
        });
      }
    });

    var F = freeBal - freeNear + extra;
    var green = Math.max(0, F);
    var over = Math.max(0, -F);
    var debt = over + short;
    var salary = num(s.salary);
    var room = Math.max(0, salary - debt);
    var yellow = Math.max(0, Math.min(borrow - over, room));
    nearShort += Math.max(0, over - borrow);
    var daysLeft = Math.max(1, daysBetween(todayStr, ns));
    var total = 0; Object.keys(bal).forEach(function (k) { total += bal[k]; });
    var usd = num(s.usd), rate = num(s.usdRate);
    var usdPln = usd * rate;
    var vnzhHave = locked + usdPln, vnzhNeed = num(s.vnzhTotal);

    return {
      today: todayStr, nextSalary: ns, daysLeft: daysLeft,
      green: green, perDay: green / daysLeft, yellow: yellow, savings: savings,
      locked: locked, nearReserved: nearReserved, red: locked + nearReserved,
      over: over, debt: debt, short: short, shortByEnv: shortByEnv, nearShort: nearShort,
      borrow: borrow, salary: salary, salaryRoom: room,
      freeBal: freeBal, freeNear: freeNear, extra: extra,
      total: total, usd: usd, usdPln: usdPln, vnzhHave: vnzhHave, vnzhNeed: vnzhNeed,
      vnzhOk: vnzhHave >= vnzhNeed,
      coverage: coverage, balances: bal,
      upcoming: ob.slice(0, 6).map(function (o) {
        return { id: o.id, name: o.name, amount: num(o.amount), due: o.due, env: o.env, envName: envName[o.env] || '?' };
      }),
      computedAt: Date.now()
    };
  }

  // Траты, присланные командой Apple Pay в файлы inbox-*.json gist'а
  function parseAmount(v) {
    var t = String(v == null ? '' : v).replace(/\s|\u00a0/g, '').replace(/[^0-9,.\-]/g, '');
    if (t.indexOf(',') >= 0 && t.indexOf('.') >= 0) t = t.lastIndexOf(',') > t.lastIndexOf('.') ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '');
    else t = t.replace(',', '.');
    var n = Math.abs(parseFloat(t));
    return isFinite(n) ? Math.round(n * 100) / 100 : 0;
  }
  function inboxTxs(files, state, todayStr) {
    var own = 'own', envs = live(state.envs);
    if (!envs.some(function (e) { return e.id === 'own'; })) { var f = envs.filter(function (e) { return e.type === 'free'; })[0]; own = f ? f.id : (envs[0] || {}).id; }
    var out = [];
    Object.keys(files || {}).forEach(function (name) {
      if (!/^inbox-/.test(name)) return;
      var d = {}; var raw = files[name].content || '';
      if (raw.indexOf('|') >= 0 && raw.trim()[0] !== '{') { var parts = raw.split('|'); d = { amount: parts[0], merchant: parts.slice(1).join('|') }; }
      else try { d = JSON.parse(raw); } catch (e) {
        var m = raw.match(/amount"?\s*[:=]\s*"?([^",}]+)/i), mm = raw.match(/merchant"?\s*[:=]\s*"?([^"}]*)/i);
        d = { amount: m ? m[1] : raw, merchant: mm ? mm[1] : '' };
      }
      var a = parseAmount(d.amount);
      if (!a) return;
      var ts = name.match(/(\d{4})(\d{2})(\d{2})/);
      out.push({ id: 'ap-' + name.replace(/\.json$/, ''), type: 'out', amount: a, env: own, cat: d.category || 'Другое',
        note: (d.merchant || 'Apple Pay').toString().trim().slice(0, 60), date: ts ? ts[1] + '-' + ts[2] + '-' + ts[3] : todayStr, auto: 'applepay', u: 2 });
    });
    return out;
  }

  return { inboxTxs: inboxTxs, parseAmount: parseAmount, compute: compute, balances: balances, unpaid: unpaid, nextSalary: nextSalary, iso: iso, parse: parse, daysBetween: daysBetween, live: live };
})();
if (typeof module !== 'undefined') module.exports = BudgetCalc;
