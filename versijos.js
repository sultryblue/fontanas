(() => {
  const box = document.getElementById('versijos');
  const status = document.getElementById('public-theories-status');
  const list = document.getElementById('public-theories-list');
  if (!box || !status || !list) return;
  const format = new Intl.DateTimeFormat('lt-LT', {day:'numeric', month:'long', timeZone:'Europe/Vilnius'});
  let updated = 0, pending = false;
  async function load() {
    if (box.hidden || pending || Date.now() - updated < 60_000) return;
    pending = true;
    try {
      const response = await fetch('./public-theories.json', {cache:'no-store', credentials:'omit'});
      if (!response.ok) throw Error();
      const payload = await response.json();
      if (!Array.isArray(payload.theories)) throw Error();
      const seen = new Set(), rows = [];
      for (const row of payload.theories.slice(0, 100)) {
        if (!row || typeof row.text !== 'string' || row.text.length > 500 ||
            typeof row.day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(row.day)) continue;
        const text = row.text.normalize('NFC').trim();
        const reason = typeof row.reason === 'string' && row.reason.length <= 500 ? row.reason.normalize('NFC').trim() : '';
        const normalize = value => value.replace(/\s+/gu,' ').toLocaleLowerCase('lt').replace(/[.!?…]+$/u,'');
        const key = normalize(text);
        const rowKey = JSON.stringify([key, normalize(reason)]);
        const date = new Date(row.day + 'T12:00:00+02:00');
        if (!key || seen.has(rowKey) || !Number.isFinite(date.getTime())) continue;
        seen.add(rowKey);
        const item = document.createElement('li');
        const guess = document.createElement('p');
        appendField(guess, 'Įtariamasis:', text);
        item.append(guess);
        const time = document.createElement('time');
        time.dateTime = row.day;
        time.textContent = format.format(date);
        if (typeof row.author === 'string') {
          const author = row.author.trim();
          if (author && author.length <= 60) {
            const byline = document.createElement('p');
            byline.className = 'theory-author';
            appendField(byline, 'Įtarinėtojas:', author);
            item.append(byline);
          }
        }
        if (reason) {
          const explanation = document.createElement('p');
          explanation.className = 'theory-reason';
          appendField(explanation, 'Įtarimo priežastis:', reason);
          item.append(explanation);
        }
        item.append(time);
        rows.push(item);
      }
      list.replaceChildren(...rows);
      list.hidden = !rows.length;
      status.hidden = Boolean(rows.length);
      status.textContent = 'Dar nėra paskelbtų spėjimų.';
      updated = Date.now();
    } catch {
      status.hidden = false;
      status.textContent = 'Versijų šiuo metu nepavyko įkelti. Pabandyk vėliau.';
    } finally { pending = false; }
  }
  function appendField(node, title, value) {
    const label = document.createElement('strong');
    label.textContent = title;
    node.append(label, document.createTextNode(' ' + value));
  }
  document.addEventListener('fontano-theories-open', load);
  load();
  setInterval(load, 60_000);
})();
