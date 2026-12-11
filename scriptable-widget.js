// Виджет «Бюджет» для приложения Scriptable (iOS).
// Ничего в коде менять НЕ нужно: при первом запуске скрипт сам спросит Gist ID и запомнит его.
// 1) Вставь весь этот код в новый скрипт Scriptable и нажми ▶ — введи Gist ID.
// 2) Добавь на экран виджет Scriptable → долгое нажатие → Изменить → Script: этот скрипт.
const KEY = 'budget.gistId';
const CONFIG = {
  gistId: '',
  appUrl: 'https://dawruh.github.io/-budget/',
  token: ''
};
if (args.widgetParameter) CONFIG.gistId = args.widgetParameter.trim();
if (!CONFIG.gistId && Keychain.contains(KEY)) CONFIG.gistId = Keychain.get(KEY);
if (!config.runsInWidget && (!CONFIG.gistId || args.queryParameters.reset)) {
  const a = new Alert();
  a.title = 'Gist ID';
  a.message = 'Возьми в приложении: Настройки → Синхронизация → строка gistId (32 символа, НЕ токен ghp_)';
  a.addTextField('834429cb…', CONFIG.gistId || '');
  a.addAction('Сохранить'); a.addCancelAction('Отмена');
  if (await a.present() === 0) {
    CONFIG.gistId = a.textFieldValue(0).trim().replace(/^.*\//, '');
    Keychain.set(KEY, CONFIG.gistId);
  }
}

const fm = FileManager.local();
const dir = fm.joinPath(fm.documentsDirectory(), 'budget-widget');
if (!fm.fileExists(dir)) fm.createDirectory(dir);
const cachePath = n => fm.joinPath(dir, n);

async function loadText(url, name, headers) {
  try {
    const r = new Request(url);
    r.headers = Object.assign({ 'User-Agent': 'budget-widget' }, headers || {});
    r.timeoutInterval = 15;
    const t = await r.loadString();
    if (r.response && r.response.statusCode >= 400) throw new Error('HTTP ' + r.response.statusCode);
    fm.writeString(cachePath(name), t);
    return { text: t, cached: false };
  } catch (e) {
    if (fm.fileExists(cachePath(name))) return { text: fm.readString(cachePath(name)), cached: true };
    throw e;
  }
}

async function getData() {
  const h = { Accept: 'application/vnd.github+json' };
  if (CONFIG.token) h.Authorization = 'Bearer ' + CONFIG.token;
  const g = await loadText('https://api.github.com/gists/' + CONFIG.gistId, 'gist.json', h);
  const gist = JSON.parse(g.text);
  const f = gist.files['budget.json'];
  const content = f.truncated ? (await loadText(f.raw_url, 'raw.json')).text : f.content;
  return { state: JSON.parse(content), inbox: gist.files, cached: g.cached };
}

async function getCalc() {
  try {
    const c = await loadText(CONFIG.appUrl + 'calc.js?' + Date.now(), 'calc.js');
    return new Function(c.text + '\nreturn BudgetCalc;')();
  } catch (e) { return null; }
}

const fmt = n => Math.round(n).toLocaleString('ru-RU').replace(/ /g, ' ') + ' zł';
const GREEN = new Color('#2fbf71'), YELLOW = new Color('#e6b422'), RED = new Color('#e05252'), BLUE = new Color('#4a90e2');
const MUT = Color.dynamic(new Color('#6b7280'), new Color('#8b92a1'));
const FG = Color.dynamic(new Color('#14161b'), new Color('#eef0f4'));

function txt(stack, s, size, color, bold) {
  const t = stack.addText(s);
  t.font = bold ? Font.boldSystemFont(size) : Font.systemFont(size);
  t.textColor = color || FG;
  t.lineLimit = 1; t.minimumScaleFactor = 0.6;
  return t;
}

async function build() {
  const w = new ListWidget();
  w.backgroundColor = Color.dynamic(new Color('#ffffff'), new Color('#15181e'));
  w.url = CONFIG.appUrl;
  w.refreshAfterDate = new Date(Date.now() + 5 * 60 * 1000); // iOS всё равно решает сама, но просим почаще
  w.setPadding(14, 14, 14, 14);

  let S, cached = false;
  if (!CONFIG.gistId) { txt(w, 'Бюджет', 13, MUT, true); w.addSpacer(6); txt(w, 'Открой Scriptable и запусти скрипт ▶, чтобы ввести Gist ID', 11, RED); return w; }
  try {
    const d = await getData(); cached = d.cached;
    const C = await getCalc();
    if (C && C.inboxTxs) {
      const extra = C.inboxTxs(d.inbox, d.state, C.iso(new Date())).filter(t => !(d.state.txs || []).some(x => x.id === t.id));
      d.state.txs = (d.state.txs || []).concat(extra);
    }
    S = C ? C.compute(d.state, C.iso(new Date())) : d.state.summary;
    const lc = d.state.settings && d.state.settings.lastCheck;
    S.dataAt = d.state.summary && d.state.summary.computedAt;
    S.checkAgo = lc && C ? C.daysBetween(lc, C.iso(new Date())) : null;
    if (!S) throw new Error('Нет данных — открой приложение');
  } catch (e) {
    txt(w, 'Бюджет', 13, MUT, true); w.addSpacer(6);
    const t = w.addText('Ошибка: ' + e.message); t.font = Font.systemFont(11); t.textColor = RED;
    return w;
  }

  const fam = config.widgetFamily || 'medium';
  const main = w.addStack(); main.layoutHorizontally();
  const left = main.addStack(); left.layoutVertically();

  txt(left, 'Можно тратить', 12, MUT);
  txt(left, fmt(S.green), fam === 'small' ? 26 : 30, S.over > 0 ? RED : GREEN, true);
  txt(left, '≈ ' + fmt(S.perDay) + '/день · ' + S.daysLeft + ' дн.', 11, MUT);
  left.addSpacer(6);
  txt(left, '+ ' + fmt(S.yellow) + ' с зарплаты', 12, YELLOW, true);
  if (fam === 'small') {
    left.addSpacer(2);
    if (S.over > 0 || S.nearShort > 0) txt(left, '⚠ перерасход', 11, RED, true);
    else if (S.checkAgo == null || S.checkAgo >= 2) txt(left, '🏦 сверься с банком', 11, YELLOW);
    else txt(left, 'ВНЖ ' + (S.vnzhOk ? '✓' : '✗') + (cached ? ' · офлайн' : ''), 11, S.vnzhOk ? MUT : RED);
  }

  if (fam !== 'small') {
    main.addSpacer();
    const right = main.addStack(); right.layoutVertically();
    const row = (label, val, color) => { const r = right.addStack(); r.layoutHorizontally(); txt(r, label, 11, MUT); r.addSpacer(6); txt(r, val, 11, color || FG, true); right.addSpacer(3); };
    row('Копилка', fmt(S.savings), BLUE);
    row('Не трогать', fmt(S.red), RED);
    row('ВНЖ', S.vnzhOk ? 'ОК ✓' : 'не хватает', S.vnzhOk ? GREEN : RED);
    if (S.debt > 0) row('Вернуть', fmt(S.debt), YELLOW);
    if (S.checkAgo == null || S.checkAgo >= 2) row('Сверка', S.checkAgo == null ? 'не было' : S.checkAgo + ' дн. назад', YELLOW);
    const nx = S.upcoming && S.upcoming[0];
    if (nx) {
      const d = new Date(nx.due + 'T12:00:00');
      row(d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' }), fmt(nx.amount));
    }
    if (fam === 'large' && S.upcoming) {
      right.addSpacer(6);
      S.upcoming.slice(1, 6).forEach(o => row(o.name.slice(0, 22), fmt(o.amount)));
    }
  }
  w.addSpacer();
  const hm = d => d.toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  txt(w, (cached ? 'офлайн · ' : '') + 'виджет ' + hm(new Date()) + (S.dataAt ? ' · данные ' + hm(new Date(S.dataAt)) : ''), 9, MUT);
  return w;
}

const widget = await build();
if (config.runsInWidget) Script.setWidget(widget);
else await widget.presentMedium();
Script.complete();
