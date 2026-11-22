// Stockage local : histoires mnémotechniques, favoris (sauvegardables) et réglages (jamais exportés).
const NOTES_KEY = 'tegaki:notes:v1';
const SETTINGS_KEY = 'tegaki:settings:v1';

function read(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}
function write(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
}

// { "語": { m: "histoire", fav: true, t: 1730000000000 } }
// Une fiche vidée (plus d'histoire, plus de favori) reste enregistrée avec sa date : c'est ce qui permet
// à une suppression de se propager aux autres appareils au lieu d'être « ressuscitée » par leur copie.
let notes = read(NOTES_KEY, {});
let settings = {
  key: '', model: 'claude-haiku-5-5',                 // API Claude
  ghRepo: '', ghToken: '', ghPath: 'tegaki-notes.json', // synchronisation GitHub
  ...read(SETTINGS_KEY, {}),
};

const listeners = new Set();
export const onChange = (cb) => listeners.add(cb);
const emit = () => listeners.forEach((cb) => { try { cb(); } catch { /* un écouteur défaillant ne bloque pas les autres */ } });

const isEmpty = (n) => !n.m && !n.fav;
const clean = (v, t) => ({ m: String(v?.m || ''), fav: !!v?.fav, t: Number(v?.t) || t });

export const getNote = (c) => (notes[c] && !isEmpty(notes[c]) ? notes[c] : { m: '', fav: false });

export function setNote(c, patch) {
  const next = { ...getNote(c), ...patch };
  notes[c] = { m: String(next.m || ''), fav: !!next.fav, t: Date.now() };
  const ok = write(NOTES_KEY, notes);
  emit();
  return ok;
}

export const listNotes = () => Object.entries(notes)
  .filter(([, v]) => !isEmpty(v))
  .map(([c, v]) => ({ c, ...v }))
  .sort((a, b) => (b.t || 0) - (a.t || 0));

export const snapshot = () => JSON.parse(JSON.stringify(notes));

// Fusionne des fiches venues d'ailleurs : pour chaque kanji, la version la plus récente gagne.
// Retourne true si quelque chose a changé ici. N'émet pas d'évènement (la synchro appelle cette fonction elle-même).
export function mergeNotes(incoming) {
  let changed = false;
  for (const [c, v] of Object.entries(incoming || {})) {
    if (!v || typeof v !== 'object') continue;
    const rec = clean(v, 0), mine = notes[c];
    if (!mine || rec.t > (mine.t || 0)) { notes[c] = rec; changed = true; }
  }
  if (changed) write(NOTES_KEY, notes);
  return changed;
}

// Phrases d'exemple générées par Claude : gardées sur l'appareil, non synchronisées.
const EXAMPLES_KEY = 'tegaki:examples:v1';
const examples = read(EXAMPLES_KEY, {});   // { "語": { ja, kana, fr } }
export const getExample = (c) => examples[c] || null;
export function setExample(c, v) { examples[c] = v; return write(EXAMPLES_KEY, examples); }

export const getSettings = () => ({ ...settings });
export function setSettings(patch) {
  settings = { ...settings, ...patch };
  return write(SETTINGS_KEY, settings);
}

// Les réglages (clé d'API, jeton GitHub) ne sont jamais inclus.
export const exportBackup = () => JSON.stringify({ app: 'tegaki', version: 1, notes }, null, 2);

export function importBackup(text) {
  const data = JSON.parse(text);
  if (!data || data.app !== 'tegaki' || typeof data.notes !== 'object') throw new Error('Fichier non reconnu');
  const now = Date.now();
  const incoming = {};
  for (const [c, v] of Object.entries(data.notes)) incoming[c] = clean(v, now);   // anciennes sauvegardes sans date : considérées comme récentes
  const before = JSON.parse(JSON.stringify(notes));
  mergeNotes(incoming);
  const n = Object.keys(incoming).filter((c) => !before[c] || incoming[c].t > (before[c].t || 0)).length;
  if (n) emit();   // une importation doit aussi partir vers la synchro
  return n;
}
