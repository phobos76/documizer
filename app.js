import * as T from './tresor.js';
import * as D from './dropbox.js';
import * as L from './speicher.js';
import * as F from './gesicht.js';
import { datumLesen } from './suche.js';

const $ = id => document.getElementById(id);
const el = (art, werte = {}, ...kinder) => { const e = Object.assign(document.createElement(art), werte); e.append(...kinder); return e; };
const zahl = n => n.toLocaleString('de-DE');
const VORGABE = { stufe: 1, farbe: '', sperre: '', bereich: 'dokumente', thema: 'standard', grundfarbe: '#7a4bc2', symbol: '' };

let box = null, schluessel = null, tresor = null, einst = { ...VORGABE }, namen = {}, ergebnis = null, gleicht = false, versteckt = 0, geladen = false;

// ---------------------------------------------------------------- Arbeiter

let arbeiter, laufnr = 0;
const offen = new Map();
function frage(befehl, werte = {}) {
  if (!arbeiter) {
    arbeiter = new Worker('arbeiter.js', { type: 'module' });
    arbeiter.onmessage = ({ data }) => { const [gut, schlecht] = offen.get(data.nr); offen.delete(data.nr); data.fehler ? schlecht(new Error(data.fehler)) : gut(data.antwort); };
    arbeiter.onerror = () => { for (const [, schlecht] of offen.values()) schlecht(new Error('Die Suche konnte nicht gestartet werden.')); offen.clear(); arbeiter = null; };
  }
  return new Promise((gut, schlecht) => { offen.set(++laufnr, [gut, schlecht]); arbeiter.postMessage({ nr: laufnr, befehl, ...werte }); });
}

// ---------------------------------------------------------------- Einrichtung

function startseite(titel, ...inhalt) {
  $('suche').hidden = true;
  $('start').hidden = false;
  $('s-titel').textContent = titel;
  $('s-fehler').textContent = '';
  $('s-inhalt').replaceChildren(...inhalt);
}
const fehlerZeigen = e => { $('s-fehler').textContent = e.message || String(e); };
const absatz = t => el('p', { textContent: t });

function installieren() {
  // iOS nimmt das Symbol, das beim Hinzufügen eingestellt ist. Später lässt es sich nicht mehr ändern
  const wahl = el('div', { className: 'symbolwahl', role: 'radiogroup', ariaLabel: 'Symbol auf dem Home-Bildschirm' });
  const knoepfe = [['', 'Dunkel'], ['hell', 'Hell']].map(([wert, name]) => {
    const b = el('button', { type: 'button', role: 'radio', onclick: () => { symbolStellen(wert); stand(); } }, el('img', { src: symboldatei(wert, 192), alt: '', width: 64, height: 64 }), name);
    b.wert = wert;
    return b;
  });
  const stand = () => knoepfe.forEach(b => b.setAttribute('aria-checked', String(b.wert === einst.symbol)));
  wahl.append(...knoepfe);
  stand();
  startseite('Auf den Home-Bildschirm', absatz('So läuft die App im Vollbild und behält ihre Daten. Wähle zuerst das Symbol:'), wahl,
    el('ol', {}, ...['Tippe in Safari auf „Teilen“. Je nach iOS-Fassung steckt es hinter den drei Punkten.', 'Wähle „Zum Home-Bildschirm“ und bestätige.', 'Öffne „Documizer iOS“ dort und mach dann in der App weiter.'].map(t => el('li', { textContent: t }))),
    el('button', { textContent: 'Hier im Browser fortfahren', onclick: () => anmelden() }));
}

async function anmelden(meldung = '') {
  const alt = (await L.lesen('werte', 'anmeldung')) || { appKey: '', geheim: D.zufall() };
  const key = el('input', { id: 'appkey', value: alt.appKey, autocomplete: 'off', autocapitalize: 'off', spellcheck: false });
  const link = el('a', { className: 'knopf', target: '_blank', rel: 'noopener', textContent: '1. Bei Dropbox anmelden' });
  const code = el('input', { id: 'code', autocomplete: 'off', autocapitalize: 'off', spellcheck: false });
  const los = el('button', { className: 'haupt', textContent: '2. Verbinden' });
  const adresse = async () => {
    const k = key.value.trim(), gut = /^[a-z0-9]{10,20}$/i.test(k);
    link.setAttribute('aria-disabled', String(!gut));
    if (gut) {
      link.href = await D.anmeldeadresse(k, alt.geheim);
      await L.schreiben('werte', 'anmeldung', { appKey: k, geheim: alt.geheim });
    } else link.removeAttribute('href');
  };
  key.oninput = adresse;
  los.onclick = async () => {
    los.disabled = true;
    try {
      const k = key.value.trim();
      if (!k || !code.value.trim()) throw new Error('Bitte App-Schlüssel und Code eingeben.');
      const t = await D.einloesen(k, alt.geheim, code.value.trim());
      await L.schreiben('werte', 'dropbox', { appKey: k, dauertoken: t.refresh_token });
      await L.loeschen('werte', 'anmeldung');
      box = new D.Dropbox(k, t.refresh_token);
      await weiter();
    } catch (e) {
      fehlerZeigen(e instanceof D.NeuAnmelden ? new Error('Der Code passt nicht oder ist abgelaufen. Hole dir mit Schritt 1 einen neuen.') : e);
      los.disabled = false;
    }
  };
  startseite('Mit Dropbox verbinden', absatz('Die App liest nur ihren eigenen Ordner und kann dort nichts ändern.'),
    el('label', {}, 'App-Schlüssel (App key)', key), link, el('p', { className: 'klein', textContent: 'Dropbox zeigt dir danach einen Code. Kopiere ihn, komm hierher zurück und füge ihn ein.' }),
    el('label', {}, 'Code von Dropbox', code), los);
  if (meldung) fehlerZeigen(meldung);
  await adresse();
}

function nichtsDa() {
  const b = el('button', { className: 'haupt', textContent: 'Erneut nachsehen' });
  b.onclick = async () => { b.disabled = true; try { await weiter(); } catch (e) { fehlerZeigen(e); b.disabled = false; } };
  startseite('Verbunden', absatz('In deinem Dropbox-Ordner liegt noch nichts. So geht es am PC weiter:'),
    el('ol', {}, ...['Öffne in Documizer „Konfiguration“ und dort den Reiter „iOS-App“.', 'Wähle den Dropbox-Ordner der App und lege ein Passwort fest. Klicke dann auf „Speichern“.', 'Warte, bis Dropbox alles übertragen hat.'].map(t => el('li', { textContent: t }))),
    b, el('button', { textContent: 'Mit anderem App-Schlüssel anmelden', onclick: () => anmelden() }));
}

/** Mit Face ID öffnen. iOS fragt gleich beim Start danach, bei Abbruch bleiben Button und Passwort. */
function gesichtFragen(g) {
  const los = el('button', { className: 'haupt', textContent: 'Mit Face ID oder Touch ID entsperren' });
  const versuch = async () => {
    los.disabled = true;
    $('s-fehler').textContent = '';
    try {
      schluessel = await T.benutzbar(await F.entsperren(g));
      await sucheOeffnen();
    } catch (e) {
      if (los.isConnected && !$('start').hidden) fehlerZeigen(e);
      los.disabled = false;
    }
  };
  los.onclick = versuch;
  startseite('Documizer iOS', los, el('button', { textContent: 'Passwort verwenden', onclick: () => passwortFragen() }));
  versuch();
}

function passwortFragen() {
  const pw = el('input', { id: 'passwort', type: 'password', autocomplete: 'current-password' });
  const los = el('button', { className: 'haupt', textContent: 'Entsperren' });
  const f = el('form', {}, el('label', {}, 'Passwort aus Documizer', pw), los);
  f.onsubmit = async e => {
    e.preventDefault();
    los.disabled = true;
    los.textContent = 'Einen Moment …';
    try {
      schluessel = await T.aufschliessen(tresor, pw.value);
      // Neue Ablage oder gelöschter Eintrag: Face ID muss neu eingerichtet werden, bis dahin gilt das Passwort
      if (einst.sperre === 'gesicht' && (await L.lesen('werte', 'gesicht'))?.kennung !== tresor.kennung) { einst.sperre = 'passwort'; await sichern(); }
      if (!einst.sperre) await L.schreiben('werte', 'schluessel', { schluessel, kennung: tresor.kennung });
      await sucheOeffnen();
    } catch (x) {
      fehlerZeigen(x);
      los.disabled = false;
      los.textContent = 'Entsperren';
    }
  };
  startseite('Documizer iOS', f);
  pw.focus();
}

/** Nach der Anmeldung: Tresor holen, dann Passwort oder Suche. */
async function weiter() {
  if (!tresor) {
    try {
      tresor = await tresorHolen();
    } catch (e) {
      if (e instanceof D.Fehlt) return nichtsDa();
      if (e instanceof D.NeuAnmelden) return anmelden(e);
      throw e;
    }
  }
  const s = await L.lesen('werte', 'schluessel');
  if (s && s.kennung === tresor.kennung) { schluessel = s.schluessel; return sucheOeffnen(); }
  const g = einst.sperre === 'gesicht' && await L.lesen('werte', 'gesicht');
  if (g && g.kennung === tresor.kennung) return gesichtFragen(g);
  passwortFragen();
}

async function tresorHolen() {
  const t = JSON.parse(new TextDecoder().decode(await box.datei('/tresor.json')));
  await L.schreiben('werte', 'tresor', t);
  return t;
}

// ---------------------------------------------------------------- Abgleich

async function indexLaden() {
  const u = await frage('laden', { schluessel, teile: await L.alle('teile') });
  namen = u.namen;
  ausstehend = u.offen;
  geladen = u.anzahl > 0;
  const wahl = (id, werte, text = x => x) => {
    const alt = $(id).value;
    $(id).replaceChildren(el('option', { value: '', textContent: 'Alle' }), ...werte.map(w => el('option', { value: w, textContent: text(w) })));
    $(id).value = werte.includes(alt) ? alt : '';
  };
  wahl('f-person', [...u.personen, '-'], p => (p === '-' ? 'Ohne Person' : namen[p] || p));
  wahl('f-ordner', u.ordner);
  $('l-absender').replaceChildren(...u.absender.map(a => el('option', { value: a })));
}

async function sucheOeffnen() {
  $('start').hidden = true;
  $('suche').hidden = false;
  lage('Suchindex wird geladen …');
  try {
    await indexLaden();
    await suchen();
  } catch (e) {
    await L.leeren('teile');                 // unlesbarer Rest: gleich neu holen
    geladen = false;
  }
  abgleichen();
}

async function abgleichen() {
  if (gleicht || !schluessel) return;
  gleicht = true;
  $('b-neu').disabled = true;
  $('b-neu').classList.add('dreht');
  try {
    stand('Sucht nach Neuem …');
    const neu = await tresorHolen();
    if (neu.kennung !== tresor.kennung) {    // Ablage wurde neu angelegt
      tresor = neu;
      schluessel = null;
      await Promise.all([L.loeschen('werte', 'schluessel'), L.loeschen('werte', 'gesicht'), L.leeren('teile'), L.leeren('dateien'), frage('vergessen')]);
      return passwortFragen();
    }
    tresor = neu;
    const fern = (await box.liste('/i')).filter(e => /^([0-3][0-9a-f]|meta)\.dok$/.test(e.name)).map(e => ({ name: e.name.slice(0, -4), rev: e.rev }));
    const hier = new Map((await L.alle('teile')).map(t => [t.name, t.rev]));
    const holen = fern.filter(t => hier.get(t.name) !== t.rev), weg = [...hier.keys()].filter(n => !fern.some(t => t.name === n));
    let fertig = 0;
    const reihe = [...holen];
    await Promise.all(Array.from({ length: 4 }, async () => {
      for (let t; (t = reihe.pop());) {
        try {
          const daten = await box.datei(`/i/${t.name}.dok`);
          await L.schreiben('teile', t.name, { rev: t.rev, daten });
        } catch (e) {
          if (!(e instanceof D.Fehlt)) throw e;   // Documizer räumt gerade auf
        }
        stand(`Suchindex wird geladen, ${++fertig} von ${holen.length}`);
      }
    }));
    for (const n of weg) await L.loeschen('teile', n);
    if (holen.length || weg.length) {
      await indexLaden();
      await suchen();
    }
    await L.schreiben('werte', 'stand', Date.now());
    await standZeigen();
    if (!geladen) lage('Documizer hat noch keine Dokumente abgelegt, oder Dropbox überträgt sie noch.');
  } catch (e) {
    if (e instanceof D.NeuAnmelden) return anmelden(e);
    await standZeigen(e instanceof D.Offline ? 'Offline. ' : (e instanceof D.Fehlt ? 'Der Index ist noch nicht in der Dropbox. ' : e.message + ' '));
    if (!geladen) lage(e instanceof D.Offline ? 'Ohne Internet lässt sich der Suchindex nicht zum ersten Mal laden.' : 'Der Suchindex ist noch nicht vollständig. Versuche es gleich noch einmal.');
  } finally {
    gleicht = false;
    $('b-neu').disabled = false;
    $('b-neu').classList.remove('dreht');
  }
}

let ausstehend = 0;                           // so viele Dokumente muss Documizer noch ablegen
const stand = t => { $('stand').textContent = t; };
async function standZeigen(davor = '') {
  const s = await L.lesen('werte', 'stand');
  stand(davor + (s ? 'Stand: ' + new Date(s).toLocaleString('de-DE', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }) : '') + (ausstehend ? `. Documizer legt noch ${zahl(ausstehend)} Dateien ab, sie lassen sich erst danach öffnen.` : ''));
}

// ---------------------------------------------------------------- Suchen

const lage = t => { $('lage').textContent = t; };
let suchnr = 0, uhr;
const spaeter = (ms = 180) => { clearTimeout(uhr); uhr = setTimeout(() => suchen().catch(e => lage(e.message)), ms); };

async function suchen() {
  if (!geladen) return;
  const nr = ++suchnr, von = datumLesen($('f-von').value, false), bis = datumLesen($('f-bis').value, true);
  $('f-hinweis').classList.toggle('fehler', von === null || bis === null);
  const filter = { stufe: einst.stufe, person: $('f-person').value, absender: $('f-absender').value.trim(), ordner: $('f-ordner').value, ganz: $('f-ganz').checked, von: von || '', bis: bis || '' };
  const aktiv = [filter.person, filter.absender, filter.ordner, filter.von || filter.bis, filter.ganz, $('f-sortierung').value].filter(Boolean).length;
  $('f-zahl').textContent = aktiv || '';
  $('b-filter').setAttribute('aria-label', aktiv ? `Filter, ${aktiv} aktiv` : 'Filter');
  $('b-filter').classList.toggle('an', !!aktiv);
  const text = $('frage').value, e = await frage('suchen', { anfrage: text, filter });
  if (nr !== suchnr) return;
  ergebnis = e;
  const s = $('f-sortierung').value, nach = { neu: (a, b) => b.tag.localeCompare(a.tag), alt: (a, b) => a.tag.localeCompare(b.tag), name: (a, b) => a.name.localeCompare(b.name, 'de') }[s];
  if (nach) { e.dokumente.sort(nach); e.bilder.sort(nach); }
  // Gibt es nur im anderen Bereich Treffer, gleich dorthin wechseln
  if (text.trim()) {
    if (einst.bereich === 'dokumente' && !e.zahl.dokument && e.zahl.bild) einst.bereich = 'bilder';
    else if (einst.bereich === 'bilder' && !e.zahl.bild && e.zahl.dokument) einst.bereich = 'dokumente';
  }
  zeigen();
  scrollTo(0, 0);
}

function lageText() {
  const e = ergebnis, liste = e[einst.bereich], n = e.zahl[einst.bereich === 'bilder' ? 'bild' : 'dokument'];
  if (e.unbekannt.length) return `„${e.unbekannt[0]}“ kommt nirgends vor.` + ($('f-ganz').checked ? ' Im Filter ist „Nur ganze Wörter“ eingeschaltet.' : einst.stufe < 3 ? ' Unter Einstellungen kannst du ähnliche Schreibweisen weiter fassen.' : '');
  if (!n) return 'Nichts gefunden.';
  return [liste.length < n ? `Die ersten ${liste.length} von ${zahl(n)}` : '', e.aehnlich.length ? 'Auch gesucht: ' + e.aehnlich.slice(0, 6).join(', ') + (e.aehnlich.length > 6 ? ' …' : '') : ''].filter(Boolean).join('. ');
}

function markiert(text, marken) {
  const erg = document.createDocumentFragment(), da = new Set(marken);
  let ab = 0;
  if (da.size) for (const m of text.matchAll(/[\p{L}\p{N}]+/gu)) if (da.has(m[0])) {
    erg.append(text.slice(ab, m.index), el('mark', { textContent: m[0] }));
    ab = m.index + m[0].length;
  }
  erg.append(text.slice(ab));
  return erg;
}

function datumText(d) {
  if (!d.datum) return new Date(d.zeit * 1000).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });
  const [j, m, t] = [d.datum.slice(0, 4), d.datum.slice(4, 6), d.datum.slice(6)];
  return (t !== '00' && m !== '00' ? t + '.' : '') + (m !== '00' ? m + '.' : '') + j;
}

/** Blatt mit Eselsohr in der Farbe des Dateityps, darauf die Endung. */
const TYPEN = [['#c62828', 'pdf'], ['#1f5fbf', 'doc docx rtf'], ['#1b7a43', 'xls xlsx csv'], ['#c2540a', 'ppt pptx'], ['#7a3fb0', 'jpg jpeg png gif bmp tif tiff webp'], ['#0e7490', 'html htm eml']].map(([f, e]) => [f, e.split(' ')]);
function typbild(name) {
  const e = name.includes('.') ? name.split('.').pop().toLowerCase() : '', s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 36 44');
  s.setAttribute('class', 'typ');
  s.setAttribute('aria-hidden', 'true');
  s.style.setProperty('--typ', TYPEN.find(([, l]) => l.includes(e))?.[0] || '#5b6b73');
  s.innerHTML = '<path fill="currentColor" d="M5 0h18l13 13v26a5 5 0 0 1-5 5H5a5 5 0 0 1-5-5V5a5 5 0 0 1 5-5z"/><path fill="#fff" opacity=".45" d="M23 0l13 13H27a4 4 0 0 1-4-4z"/><text x="18" y="33"></text>';
  s.lastChild.textContent = e.slice(0, 4).toUpperCase();
  return s;
}

let gezeigt = 0;
const nachladen = new IntersectionObserver(e => e.some(x => x.isIntersecting) && ergebnis && stapel(), { rootMargin: '800px' });
const bildSicht = new IntersectionObserver(e => { for (const x of e) if (x.isIntersecting) { bildSicht.unobserve(x.target); vorschau(x.target); } }, { rootMargin: '400px' });
let bildadressen = [];

function zeigen() {
  for (const [b, k] of [['dokumente', 'dokument'], ['bilder', 'bild']]) {
    $('r-' + b).textContent = `${b === 'bilder' ? 'Bilder' : 'Dokumente'} ${zahl(ergebnis.zahl[k])}`;
    $('r-' + b).setAttribute('aria-selected', String(einst.bereich === b));
  }
  bildadressen.forEach(URL.revokeObjectURL);
  bildadressen = [];
  $('treffer').className = einst.bereich;
  $('treffer').replaceChildren();
  gezeigt = 0;
  lage(lageText());
  stapel();
  nachladen.disconnect();
  nachladen.observe($('ende'));
}

function stapel() {
  const liste = ergebnis[einst.bereich].slice(gezeigt, gezeigt + 40), bilder = einst.bereich === 'bilder';
  gezeigt += liste.length;
  $('treffer').append(...liste.map(d => {
    const b = el('button', { onclick: () => oeffnen(d) });
    if (bilder) { const r = el('div', { className: 'bild', textContent: d.vorschau ? '' : 'Keine Vorschau' }); r.d = d; if (d.vorschau) bildSicht.observe(r); b.append(r); }
    else b.append(typbild(d.name));
    b.append(el('b', { textContent: d.name }), el('small', { textContent: (bilder ? [datumText(d)] : [datumText(d), namen[d.person] || d.person, d.absender, d.ordner.replaceAll('/', ' › ')]).filter(Boolean).join(' · ') }));
    const p = d.stelle || d.beschreibung || d.fehler;
    if (p) b.append(el('p', {}, markiert(p, d.marken)));
    const li = el('li', {}, b);
    if (d.zusammenfassung) {
      const i = el('button', { className: 'info', ariaLabel: 'Zusammenfassung', onclick: () => infoZeigen(d) });
      i.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.6v.1"/></svg>';
      li.className = 'mit-info';
      li.append(i);
    }
    return li;
  }));
}

function infoZeigen(d) {
  $('i-name').textContent = d.name;
  $('i-text').textContent = d.zusammenfassung;
  $('i-worte').textContent = d.schlagworte ? 'Schlagwörter: ' + d.schlagworte : '';
  $('i-oeffnen').onclick = () => { $('d-info').close(); oeffnen(d); };
  fensterZeigen('d-info');
}

/** Verschlüsselte Datei vom iPhone oder aus der Dropbox. */
async function dateiHolen(name, fortschritt) {
  const hier = await L.lesen('dateien', name).catch(() => null);
  const daten = hier ? hier.daten : await box.datei(`/${name}.dok`, fortschritt);
  const klar = await T.datei(schluessel, name, daten);
  if (!hier) L.dateiMerken(name, daten);
  return klar;
}

async function vorschau(r) {
  try {
    const url = URL.createObjectURL(new Blob([await dateiHolen('v/' + r.d.datei)], { type: 'image/jpeg' }));
    bildadressen.push(url);
    r.replaceChildren(el('img', { src: url, alt: '' }));
  } catch { r.textContent = 'Keine Vorschau'; }
}

// ---------------------------------------------------------------- Dokument ansehen

const ARTEN = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', tif: 'image/tiff', tiff: 'image/tiff',
  txt: 'text/plain', csv: 'text/csv', md: 'text/plain', html: 'text/html', htm: 'text/html', rtf: 'application/rtf', eml: 'message/rfc822', doc: 'application/msword', xls: 'application/vnd.ms-excel', ppt: 'application/vnd.ms-powerpoint',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' };
let blatt = null;                        // das offene Dokument

async function oeffnen(d) {
  const b = blatt = { d, zoom: 1, textzoom: 1, grenzen: [.25, 10], textAn: false, aufraeumen: [] }, inhalt = $('a-inhalt');
  $('a-name').textContent = d.name;
  $('a-seite').textContent = '';
  $('a-teilen').disabled = true;
  $('a-text').hidden = !d.hatText;
  $('a-text').textContent = 'Text';
  $('ansicht').hidden = false;
  document.body.style.overflow = 'hidden';
  history.pushState({ dok: 1 }, '');
  const warten = el('div', { className: 'warten', textContent: 'Wird geladen …' });
  inhalt.replaceChildren(warten);
  try {
    if (!d.datei) throw new Error(d.groesse > 100 * 1024 * 1024 ? 'Diese Datei ist größer als 100 MB und liegt nur auf dem PC.' : 'Diese Datei konnte Documizer noch nicht ablegen. Aktualisiere am PC den Index.');
    const daten = await dateiHolen('d/' + d.datei, n => { if (blatt === b) warten.textContent = `Wird geladen, ${zahl(Math.round(n / 1024))} KB …`; });
    if (blatt !== b) return;
    const endung = d.name.split('.').pop().toLowerCase(), typ = ARTEN[endung] || 'application/octet-stream';
    b.datei = new File([daten], d.name, { type: typ });
    $('a-teilen').disabled = false;
    if (endung === 'pdf') await pdfZeigen(b, daten);
    else if (typ.startsWith('image/')) {
      const url = URL.createObjectURL(b.datei), img = el('img', { src: url, alt: d.beschreibung || d.name });
      b.aufraeumen.push(() => URL.revokeObjectURL(url));
      b.grenzen = [.2, 15];
      b.zoomen = () => { img.style.width = b.zoom * 100 + '%'; };
      img.onerror = () => { inhalt.replaceChildren(el('div', { className: 'warten', textContent: 'Dieses Bildformat lässt sich hier nicht zeigen. Über „Teilen“ öffnest du es in einer anderen App.' })); };
      b.zoomen();
      inhalt.replaceChildren(img);
    } else await textZeigen(true);
  } catch (e) {
    if (blatt !== b) return;
    warten.textContent = e instanceof D.Fehlt ? 'Dieses Dokument wird noch vom PC übertragen oder liegt nicht mehr in der Dropbox. Versuche es später noch einmal.' : e instanceof D.Offline ? 'Ohne Internet lassen sich nur Dokumente öffnen, die du schon einmal geöffnet hast.' : e.message;
    inhalt.replaceChildren(warten);
  }
}

async function pdfZeigen(b, daten) {
  const pdf = await import('./pdf/pdf.js');
  pdf.GlobalWorkerOptions.workerSrc = new URL('pdf/pdf.worker.js', location.href).href;
  const auftrag = pdf.getDocument({ data: new Uint8Array(daten.slice(0)), isEvalSupported: false, standardFontDataUrl: new URL('pdf/schriften/', location.href).href });
  b.aufraeumen.push(() => auftrag.destroy());
  let doc;
  try {
    doc = await auftrag.promise;
  } catch (e) {
    throw new Error(e?.name === 'PasswordException' ? 'Dieses PDF ist selbst mit einem Passwort geschützt. Über „Teilen“ öffnest du es in einer anderen App.' : 'Das PDF lässt sich hier nicht anzeigen. Über „Teilen“ öffnest du es in einer anderen App.');
  }
  if (blatt !== b) return;
  const inhalt = $('a-inhalt'), erste = (await doc.getPage(1)).getViewport({ scale: 1 });
  const seiten = Array.from({ length: doc.numPages }, (_, i) => { const s = el('div', { className: 'seite' }); s.nr = i + 1; s.mass = erste; return s; });
  const breite = s => { const w = Math.min(inhalt.clientWidth, 900) * b.zoom; s.style.width = w + 'px'; s.style.height = w * s.mass.height / s.mass.width + 'px'; };
  const dichte = Math.min(devicePixelRatio || 1, 3), pixel = s => Math.min(2400, s.clientWidth * dichte);
  const malen = async s => {
    if (s.dran === pixel(s)) return;
    s.dran = pixel(s);
    const seite = await doc.getPage(s.nr);
    s.mass = seite.getViewport({ scale: 1 });
    breite(s);
    // Safari begrenzt den Speicher für Zeichenflächen, deshalb höchstens 2400 Punkte breit
    const px = pixel(s), sicht = seite.getViewport({ scale: px / s.mass.width });
    const c = el('canvas', { width: Math.round(sicht.width), height: Math.round(sicht.height) });
    const lauf = seite.render({ canvasContext: c.getContext('2d'), viewport: sicht });
    s.lauf = lauf;
    try { await lauf.promise; } catch { return; }
    if (s.lauf !== lauf) return;
    s.replaceChildren(c, ...await fundstellen(pdf, seite, b.d.marken));
    schaerfen();
  };
  // Stark vergrößert reicht das nicht: den sichtbaren Ausschnitt dann eigens in voller Schärfe darüberlegen
  let uhr;
  const schaerfen = () => { clearTimeout(uhr); uhr = setTimeout(() => seiten.forEach(s => lupe(s).catch(() => {})), 180); };
  const lupe = async s => {
    const r = s.getBoundingClientRect(), k = inhalt.getBoundingClientRect();
    const x = Math.max(0, k.left - r.left), y = Math.max(0, k.top - r.top), w = Math.min(r.width, k.right - r.left) - x, h = Math.min(r.height, k.bottom - r.top) - y;
    if (!s.dran || r.width * dichte <= 2500 || w <= 0 || h <= 0) { s.lupe?.cancel(); s.lupe = null; s.querySelector('.lupe')?.remove(); return; }
    const seite = await doc.getPage(s.nr), sicht = seite.getViewport({ scale: r.width * dichte / s.mass.width });
    const c = el('canvas', { className: 'lupe', width: Math.round(w * dichte), height: Math.round(h * dichte) });
    Object.assign(c.style, { left: x / r.width * 100 + '%', top: y / r.height * 100 + '%', width: w / r.width * 100 + '%', height: h / r.height * 100 + '%' });
    s.lupe?.cancel();
    const lauf = s.lupe = seite.render({ canvasContext: c.getContext('2d'), viewport: sicht, transform: [1, 0, 0, 1, -x * dichte, -y * dichte] });
    try { await lauf.promise; } catch { return; }
    if (s.lupe !== lauf || !s.dran) return;
    const alt = s.querySelector('.lupe');
    if (alt) { alt.replaceWith(c); alt.width = alt.height = 0; } else s.querySelector('canvas')?.after(c);
  };
  const leeren = s => { s.lauf?.cancel(); s.lupe?.cancel(); s.lauf = s.lupe = s.dran = null; for (const c of s.querySelectorAll('canvas')) c.width = c.height = 0; s.replaceChildren(); };
  const sicht = new IntersectionObserver(e => { for (const x of e) x.isIntersecting ? malen(x.target).catch(() => {}) : leeren(x.target); }, { root: inhalt, rootMargin: '900px' });
  const zaehlen = () => {
    const mitte = inhalt.scrollTop + inhalt.clientHeight / 3, s = seiten.findLast(x => x.offsetTop - inhalt.offsetTop <= mitte) || seiten[0];
    if (!b.textAn) $('a-seite').textContent = `Seite ${s.nr} von ${seiten.length}`;
  };
  const gescrollt = () => { zaehlen(); schaerfen(); };
  inhalt.addEventListener('scroll', gescrollt, { passive: true });
  b.aufraeumen.push(() => { clearTimeout(uhr); inhalt.removeEventListener('scroll', gescrollt); sicht.disconnect(); seiten.forEach(leeren); });
  b.zeigen = () => { seiten.forEach(breite); inhalt.replaceChildren(...seiten); seiten.forEach(s => sicht.observe(s)); };
  b.zoomen = fertig => {
    seiten.forEach(breite);
    if (!fertig) return;                 // während der Geste nur die Größe ändern
    for (const s of seiten) if (s.dran) malen(s).catch(() => {});
    schaerfen();
  };
  b.zeigen();
  seiten[Math.min(b.d.seite, seiten.length - 1)].scrollIntoView();
  zaehlen();
}

/** Misst, bei welchem Anteil der Zeilenbreite ein Zeichen beginnt; schmale und breite Buchstaben zählen dabei unterschiedlich. */
const messblatt = document.createElement('canvas').getContext('2d');
function messer(seite, inhalt) {
  const schriften = new Map();
  return (s, bis) => {
    if (!schriften.has(s.fontName)) {
      let f = {};
      try { f = seite.commonObjs.get(s.fontName) || {}; } catch { /* Schrift nicht geladen: Grundform genügt */ }
      const n = f.name || '', art = inhalt.styles[s.fontName]?.fontFamily || 'sans-serif';
      const familie = /times|serif(?!.*sans)|georgia|garamond|cambria|roman/i.test(n) && !/sans/i.test(n) || art === 'serif' ? '"Times New Roman", Times, serif' : /courier|mono|consol/i.test(n) || art === 'monospace' ? '"Courier New", Courier, monospace' : 'Helvetica, Arial, sans-serif';
      schriften.set(s.fontName, `${f.italic || /ital|obli/i.test(n) ? 'italic ' : ''}${f.bold || f.black || /bold|black|heavy/i.test(n) ? 'bold ' : ''}100px ${familie}`);
    }
    messblatt.font = schriften.get(s.fontName);
    return messblatt.measureText(s.str.slice(0, bis)).width / (messblatt.measureText(s.str).width || 1);
  };
}

/** Gelbe Flächen über den gefundenen Wörtern, in Prozent der Seite. */
async function fundstellen(pdf, seite, marken) {
  if (!marken.length) return [];
  const da = new Set(marken), v = seite.getViewport({ scale: 1 }), erg = [], inhalt = await seite.getTextContent(), anteil = messer(seite, inhalt);
  for (const s of inhalt.items) {
    if (!s.str || !s.width) continue;
    for (const m of s.str.matchAll(/[\p{L}\p{N}]+/gu)) {
      if (!da.has(m[0]) || erg.length > 200) continue;
      const h = Math.hypot(s.transform[2], s.transform[3]), [a, b] = [s.transform[0], s.transform[1]], l = Math.hypot(a, b) || 1;
      const punkt = (weg, hoch) => v.convertToViewportPoint(s.transform[4] + a / l * weg - b / l * hoch, s.transform[5] + b / l * weg + a / l * hoch);
      const p = punkt(s.width * anteil(s, m.index), -h * .22), q = punkt(s.width * anteil(s, m.index + m[0].length), h * .92);
      const i = el('i');
      Object.assign(i.style, { left: Math.min(p[0], q[0]) / v.width * 100 + '%', top: Math.min(p[1], q[1]) / v.height * 100 + '%', width: Math.abs(q[0] - p[0]) / v.width * 100 + '%', height: Math.abs(q[1] - p[1]) / v.height * 100 + '%' });
      erg.push(i);
    }
  }
  return erg;
}

async function textZeigen(nurText) {
  const b = blatt, text = await frage('text', { id: b.d.id });
  if (blatt !== b) return;
  b.textAn = true;
  $('a-seite').textContent = nurText ? 'Nur Text, Original über „Teilen“' : 'Erkannter Text';
  const pre = el('pre', {}, text.trim() ? markiert(text.replaceAll('\f', '\n\n'), b.d.marken) : 'Zu dieser Datei gibt es keinen Text. Über „Teilen“ öffnest du sie in einer anderen App.');
  if (nurText) $('a-text').hidden = true;
  b.textgroesse = () => { pre.style.fontSize = 16 * b.textzoom + 'px'; };
  b.textgroesse();
  $('a-inhalt').replaceChildren(pre);
  pre.querySelector('mark')?.scrollIntoView({ block: 'center' });
}

function schliessen() {
  if (!blatt) return;
  blatt.aufraeumen.forEach(f => f());
  blatt = null;
  $('a-inhalt').replaceChildren();
  $('ansicht').hidden = true;
  document.body.style.overflow = '';
}

$('a-zurueck').onclick = () => history.back();
addEventListener('popstate', schliessen);
$('a-text').onclick = async () => {
  const b = blatt;
  if (!b.textAn) { await textZeigen(false); $('a-text').textContent = 'Original'; return; }
  $('a-text').textContent = 'Text';
  b.textAn = false;
  const d = b.d;
  if (b.zeigen) { b.zeigen(); $('a-inhalt').scrollTop = 0; $('a-inhalt').dispatchEvent(new Event('scroll')); } else { schliessen(); history.replaceState(null, ''); oeffnen(d); }
};
/** Größe ändern, der Punkt (x, y) des Bildschirms bleibt dabei an seinem Platz. */
function zoomen(f, x, y, fertig = true) {
  const b = blatt, i = $('a-inhalt'), r = i.getBoundingClientRect();
  if (!b) return;
  if (b.textAn) { b.textzoom = Math.min(5, Math.max(.6, b.textzoom * f)); return b.textgroesse(); }
  if (!b.zoomen) return;
  x ??= r.left + r.width / 2;
  y ??= r.top + r.height / 2;
  const teile = [...i.children], t = teile.find(e => e.getBoundingClientRect().bottom >= y) || teile.at(-1), a = t.getBoundingClientRect();
  const [u, v] = [(x - a.left) / a.width, (y - a.top) / a.height];
  b.zoom = Math.min(b.grenzen[1], Math.max(b.grenzen[0], b.zoom * f));
  b.zoomen(fertig);
  const n = t.getBoundingClientRect();
  i.scrollLeft += n.left + u * n.width - x;
  i.scrollTop += n.top + v * n.height - y;
}
$('a-groesser').onclick = () => zoomen(1.5);
$('a-kleiner').onclick = () => zoomen(1 / 1.5);

// Zwei Finger: Größe ändern und verschieben. Den Zoom der ganzen Seite dabei unterdrücken
let griff = null;
const finger = e => { const [a, b] = e.touches; return { weite: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) || 1, x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 }; };
$('a-inhalt').addEventListener('touchstart', e => { if (e.touches.length === 2) { e.preventDefault(); griff = finger(e); } }, { passive: false });
$('a-inhalt').addEventListener('touchmove', e => {
  if (!griff || e.touches.length !== 2) return;
  e.preventDefault();
  const n = finger(e);
  $('a-inhalt').scrollLeft -= n.x - griff.x;
  $('a-inhalt').scrollTop -= n.y - griff.y;
  zoomen(n.weite / griff.weite, n.x, n.y, false);
  griff = n;
}, { passive: false });
for (const art of ['touchend', 'touchcancel']) $('a-inhalt').addEventListener(art, e => { if (griff && e.touches.length < 2) { griff = null; zoomen(1); } });
for (const art of ['gesturestart', 'gesturechange']) $('ansicht').addEventListener(art, e => e.preventDefault());
$('a-teilen').onclick = async () => {
  const f = blatt?.datei;
  if (!f) return;
  try {
    if (navigator.canShare?.({ files: [f] })) return await navigator.share({ files: [f] });
  } catch (e) {
    if (e.name === 'AbortError') return;
  }
  const url = URL.createObjectURL(f);
  el('a', { href: url, download: f.name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
};

// ---------------------------------------------------------------- Bedienung

const sichern = () => L.schreiben('werte', 'einstellungen', einst);
const dunkel = matchMedia('(prefers-color-scheme: dark)');
// Dieselben Farbthemen wie in Documizer am PC (gemeinsam.py)
const THEMEN = { standard: ['Standard', ''], violett: ['Violett', '#7a4bc2'], blau: ['Blau', '#2f62d9'], gruen: ['Grün', '#1d8a55'], gelb: ['Gelb', '#e0b400'], orange: ['Orange', '#e07414'], rot: ['Rot', '#cf3a3a'], eigene: ['Eigene Farbe', ''] };

/** Buntheit und Farbton einer Farbe im Farbraum OKLCH, in dem gleiche Helligkeit auch gleich gut lesbar heißt. */
function buntheit(farbe) {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(farbe.slice(i, i + 2), 16) / 255).map(c => (c > .04045 ? ((c + .055) / 1.055) ** 2.4 : c / 12.92));
  const [l, m, s] = [.4122214708 * r + .5363325363 * g + .0514459929 * b, .2119034982 * r + .6806995451 * g + .1073969566 * b, .0883024619 * r + .2817188376 * g + .6299787005 * b].map(Math.cbrt);
  const x = 1.9779984951 * l - 2.428592205 * m + .4505937099 * s, y = .0259040371 * l + .7827717662 * m - .808675766 * s;
  return [Math.min(1, Math.hypot(x, y) / .1), Math.atan2(y, x) * 180 / Math.PI];      // eine graue Grundfarbe färbt auch nur grau
}

const symboldatei = (wert, px) => `icon-${wert ? wert + '-' : ''}${px}.png`;
function symbolStellen(wert) {
  einst.symbol = wert;
  for (const i of document.querySelectorAll('img.symbol')) i.src = symboldatei(wert, 192);
  document.querySelector('link[rel=apple-touch-icon]').href = symboldatei(wert, 180);
}

function faerben() {
  const w = document.documentElement, farbe = einst.thema === 'eigene' ? einst.grundfarbe : THEMEN[einst.thema]?.[1];
  w.style.colorScheme = einst.farbe;       // leer: wie im System
  w.classList.toggle('bunt', !!farbe);
  if (farbe) {
    const [kraft, ton] = buntheit(farbe);
    w.style.setProperty('--kraft', kraft.toFixed(3));
    w.style.setProperty('--ton', ton.toFixed(1));
  }
  // Safari braucht hier eine schlichte Farbangabe, deshalb über einen gemalten Punkt umrechnen
  const c = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d');
  c.fillStyle = getComputedStyle($('rand')).backgroundColor;
  c.fillRect(0, 0, 1, 1);
  document.querySelector('meta[name=theme-color]').content = '#' + [...c.getImageData(0, 0, 1, 1).data].slice(0, 3).map(x => x.toString(16).padStart(2, '0')).join('');
}

function themenZeigen() {
  $('e-thema-name').textContent = THEMEN[einst.thema][0];
  for (const b of $('e-themen').querySelectorAll('[role=radio]')) b.setAttribute('aria-checked', String(b.dataset.thema === einst.thema));
  $('e-eigene').value = einst.grundfarbe;
  $('e-eigene').parentElement.style.background = einst.grundfarbe;
}
function themaWaehlen(name) {
  einst.thema = name;
  faerben();
  themenZeigen();
  farbeMerken();
  sichern();
}
const farbeMerken = () => { try { localStorage.farbe = einst.farbe; localStorage.thema = einst.thema; localStorage.grundfarbe = einst.grundfarbe; } catch { /* dann erst nach dem Laden */ } };
for (const [k, [name, farbe]] of Object.entries(THEMEN)) {
  if (k === 'eigene') {                    // der Farbwähler von iOS liegt unsichtbar über dem Feld
    const wahl = el('input', { type: 'color', id: 'e-eigene', ariaLabel: 'Eigene Farbe wählen', value: einst.grundfarbe });
    wahl.oninput = () => { einst.grundfarbe = wahl.value; themaWaehlen('eigene'); };
    wahl.onclick = () => { if (einst.thema !== 'eigene') themaWaehlen('eigene'); };
    const l = el('label', { className: 'eigen' }, '+', wahl);
    l.dataset.thema = k;
    l.setAttribute('role', 'radio');
    $('e-themen').append(l);
  } else {
    const b = el('button', { type: 'button', ariaLabel: name, onclick: () => themaWaehlen(k) });
    b.dataset.thema = k;
    b.setAttribute('role', 'radio');
    b.style.background = farbe || '#0b5c73';
    $('e-themen').append(b);
  }
}

/** Fenster öffnen, ohne dass Safari gleich das erste Feld antippt und dessen Auswahlliste aufklappt. */
function fensterZeigen(id) {
  const d = $(id), f = d.querySelector('form');
  f.inert = true;                          // was nicht ansprechbar ist, bekommt beim Öffnen auch nicht den Fokus
  d.showModal();
  f.inert = false;
  d.querySelector('h2').focus({ preventScroll: true });
  d.scrollTop = 0;
}
dunkel.addEventListener('change', faerben);
$('e-farbe').onchange = () => {
  einst.farbe = $('e-farbe').value;
  farbeMerken();
  faerben();
  sichern();
};
$('e-symbol').onchange = () => { symbolStellen($('e-symbol').value); sichern(); };
$('frage').oninput = () => { $('b-leeren').hidden = !$('frage').value; spaeter(); };
$('b-leeren').onclick = () => { $('frage').value = ''; $('b-leeren').hidden = true; $('frage').focus(); spaeter(0); };
$('frage').onkeydown = e => { if (e.key === 'Enter') e.target.blur(); };
for (const b of ['dokumente', 'bilder']) $('r-' + b).onclick = () => { einst.bereich = b; sichern(); if (ergebnis) { zeigen(); scrollTo(0, 0); } };
$('b-filter').onclick = () => fensterZeigen('d-filter');
$('b-mehr').onclick = () => { $('e-farbe').value = einst.farbe; $('e-stufe').value = einst.stufe; $('e-symbol').value = einst.symbol; themenZeigen(); $('e-sperre').value = einst.sperre; $('e-abmelden').textContent = 'Abmelden und alles hier löschen'; fensterZeigen('d-mehr'); };
for (const d of document.querySelectorAll('dialog')) d.onclick = e => { if (e.target === d) d.close(); };
for (const id of ['f-person', 'f-ordner', 'f-sortierung', 'f-ganz']) $(id).onchange = () => spaeter(0);
for (const id of ['f-absender', 'f-von', 'f-bis']) $(id).oninput = () => spaeter(300);
$('f-leeren').onclick = () => { for (const id of ['f-person', 'f-absender', 'f-ordner', 'f-von', 'f-bis', 'f-sortierung']) $(id).value = ''; $('f-ganz').checked = false; spaeter(0); };
$('b-neu').onclick = abgleichen;
$('e-stufe').onchange = () => { einst.stufe = +$('e-stufe').value; sichern(); spaeter(0); };
$('e-sperre').onchange = async () => {
  const neu = $('e-sperre').value;
  if (neu === 'gesicht') { $('e-sperre').value = einst.sperre; return gesichtEinrichten(); }
  await sperreSetzen(neu);
};
async function sperreSetzen(neu, gesicht = null) {
  if (gesicht) await L.schreiben('werte', 'gesicht', gesicht);
  einst.sperre = neu;
  await sichern();
  if (!gesicht) await L.loeschen('werte', 'gesicht');
  if (neu) await L.loeschen('werte', 'schluessel');
  else await L.schreiben('werte', 'schluessel', { schluessel, kennung: tresor.kennung });
  $('e-sperre').value = neu;
}
async function gesichtEinrichten() {
  $('g-passwort').value = '';
  $('g-fehler').textContent = await F.moeglich() ? '' : 'Face ID oder Touch ID ist auf diesem Gerät nicht eingerichtet.';
  $('g-los').disabled = !!$('g-fehler').textContent;
  fensterZeigen('d-gesicht');
}
$('g-abbrechen').onclick = () => $('d-gesicht').close();
$('d-gesicht').querySelector('form').onsubmit = async e => {
  e.preventDefault();
  if ($('g-los').disabled) return;
  $('g-los').disabled = true;
  $('g-fehler').textContent = '';
  try {
    await sperreSetzen('gesicht', await F.einrichten(await T.schluesselBytes(tresor, $('g-passwort').value), tresor.kennung));
    $('d-gesicht').close();
  } catch (x) {
    $('g-fehler').textContent = x.message;
  } finally {
    $('g-los').disabled = false;
    $('g-passwort').value = '';
  }
};
$('e-puffer').onclick = async () => { await L.leeren('dateien'); $('e-puffer').textContent = 'Entfernt'; setTimeout(() => { $('e-puffer').textContent = 'Geöffnete Dokumente vom Gerät entfernen'; }, 1500); };
$('e-abmelden').onclick = async () => {
  if (!$('e-abmelden').textContent.startsWith('Wirklich')) { $('e-abmelden').textContent = 'Wirklich abmelden? Noch einmal tippen'; return; }
  await Promise.all(['werte', 'teile', 'dateien'].map(L.leeren));
  location.reload();
};

document.addEventListener('visibilitychange', async () => {
  if (document.hidden) { versteckt = Date.now(); return; }
  if (!schluessel) return;
  if (einst.sperre && Date.now() - versteckt > 60000) return location.reload();
  const s = await L.lesen('werte', 'stand');
  if (!s || Date.now() - s > 5 * 60000) abgleichen();
});

async function los() {
  try { einst.farbe = localStorage.farbe || ''; einst.thema = THEMEN[localStorage.thema] ? localStorage.thema : 'standard'; einst.grundfarbe = localStorage.grundfarbe || einst.grundfarbe; } catch { /* gesperrt */ }
  faerben();                             // vor dem ersten Bild, sonst blitzt es hell auf
  await L.oeffnen();
  einst = { ...VORGABE, ...(await L.lesen('werte', 'einstellungen')) };
  if (!THEMEN[einst.thema]) einst.thema = 'standard';
  if (einst.sperre === true) einst.sperre = 'passwort';      // bis Fassung 9 nur an oder aus
  einst.sperre ||= '';
  faerben();
  symbolStellen(einst.symbol);
  navigator.storage?.persist?.().catch(() => {});
  if ('serviceWorker' in navigator) {
    // Eine neue Fassung der App gleich zeigen, außer beim Lesen oder Tippen
    if (navigator.serviceWorker.controller) navigator.serviceWorker.addEventListener('controllerchange', () => { if (!blatt && !document.activeElement?.matches('input')) location.reload(); });
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
  const zugang = await L.lesen('werte', 'dropbox');
  tresor = (await L.lesen('werte', 'tresor')) || null;
  if (zugang) { box = new D.Dropbox(zugang.appKey, zugang.dauertoken); return weiter(); }
  // iPads geben sich in Safari als Mac aus, haben aber einen Touchscreen
  const iphone = /iP(hone|ad|od)/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1), app = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
  return iphone && !app ? installieren() : anmelden();
}
los().catch(e => { startseite('Das hat nicht geklappt', el('button', { textContent: 'Erneut versuchen', onclick: () => location.reload() })); fehlerZeigen(e); });
