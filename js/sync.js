// Synchronisation des histoires et favoris avec un dépôt GitHub privé (API « Contents »).
// Le navigateur lit puis écrit un seul fichier JSON. La fusion se fait fiche par fiche : la plus récente gagne.
// Le jeton (fine-grained, limité à ce dépôt) reste dans le stockage local de l'appareil.
import * as store from './store.js';

const API = 'https://api.github.com';
const DELAY = 5000;   // attente après la dernière modification avant d'envoyer

class SyncError extends Error {
  constructor(kind, message) { super(message); this.kind = kind; }
}

/* ---------------------------------------------------------------- état */

let state = { status: 'off', at: 0, message: '' };   // off | syncing | ok | pending | error
let running = false, rerun = false, timer = 0;
const listeners = new Set();
const setState = (s) => { state = { ...state, ...s }; listeners.forEach((cb) => cb(state)); };
export const onStatus = (cb) => { listeners.add(cb); cb(state); };

/* ---------------------------------------------------------------- réglages */

export function parseRepo(input) {
  const m = String(input || '').trim().match(/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/);
  return m ? { owner: m[1], repo: m[2] } : null;
}

export function config() {
  const s = store.getSettings(), r = parseRepo(s.ghRepo), token = String(s.ghToken || '').trim();
  if (!r || !token) return null;
  return { ...r, token, path: String(s.ghPath || 'tegaki-notes.json').trim().replace(/^\/+/, '') || 'tegaki-notes.json' };
}
export const isConfigured = () => !!config();

/* ---------------------------------------------------------------- GitHub */

const b64encode = (str) => {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
};
const b64decode = (b64) => {
  const bin = atob(b64.replace(/\s/g, ''));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
};

async function gh(cfg, method, path, body) {
  try {
    return await fetch(API + path, {
      method,
      cache: 'no-store',   // l'API GitHub autorise la mise en cache 60 s : on veut toujours la version à jour
      headers: {
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
        authorization: 'Bearer ' + cfg.token,
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new SyncError('offline', 'Pas de connexion : les modifications partiront au retour du réseau.');
  }
}

function httpError(status) {
  if (status === 401) return new SyncError('auth', 'Jeton refusé ou expiré. Crée-en un nouveau sur GitHub.');
  if (status === 403) return new SyncError('auth', 'Accès refusé. Le jeton doit avoir le droit « Contents » en lecture et écriture sur ce dépôt (ou la limite d\'appels est atteinte).');
  if (status === 404) return new SyncError('repo', 'Dépôt introuvable. Vérifie son nom et que le jeton y a accès.');
  return new SyncError('http', `Erreur GitHub (${status}).`);
}

const fileUrl = (cfg) => `/repos/${cfg.owner}/${cfg.repo}/contents/${cfg.path.split('/').map(encodeURIComponent).join('/')}`;

async function fetchRemote(cfg) {
  const res = await gh(cfg, 'GET', fileUrl(cfg));
  if (res.status === 200) {
    const j = await res.json();
    if (!j.content) throw new SyncError('format', 'Fichier distant vide ou trop volumineux.');
    let data;
    try { data = JSON.parse(b64decode(j.content)); } catch { data = null; }
    if (!data || typeof data.notes !== 'object') throw new SyncError('format', 'Le fichier distant n\'est pas un fichier Tegaki valide : je ne l\'écrase pas.');
    const notes = {};
    for (const [c, v] of Object.entries(data.notes)) if (v && typeof v === 'object') notes[c] = { m: String(v.m || ''), fav: !!v.fav, t: Number(v.t) || 0 };
    return { sha: j.sha, notes };
  }
  if (res.status === 404) {
    // 404 = fichier absent, mais GitHub répond aussi 404 si le dépôt est inaccessible : on distingue.
    const repo = await gh(cfg, 'GET', `/repos/${cfg.owner}/${cfg.repo}`);
    if (repo.status === 200) return { sha: null, notes: {} };
    throw httpError(repo.status);
  }
  throw httpError(res.status);
}

/* ---------------------------------------------------------------- fusion */

function mergeMaps(local, remote) {
  const out = { ...remote };
  for (const [c, v] of Object.entries(local)) {
    const r = out[c];
    if (!r || (v.t || 0) > (r.t || 0)) out[c] = v;
  }
  return out;
}
function same(a, b) {
  const ka = Object.keys(a);
  if (ka.length !== Object.keys(b).length) return false;
  return ka.every((c) => b[c] && a[c].t === b[c].t && a[c].m === b[c].m && !!a[c].fav === !!b[c].fav);
}

/* ---------------------------------------------------------------- synchronisation */

export async function syncNow() {
  const cfg = config();
  if (!cfg) { setState({ status: 'off', message: '', changed: false }); return { ok: false, error: new SyncError('config', 'Dépôt ou jeton manquant.') }; }
  if (running) { rerun = true; return { ok: false, busy: true }; }
  running = true;
  setState({ status: 'syncing', message: '', changed: false });
  try {
    let result = null;
    for (let attempt = 0; attempt < 4 && !result; attempt++) {
      const remote = await fetchRemote(cfg);
      const all = mergeMaps(store.snapshot(), remote.notes);
      if (same(all, remote.notes)) { result = all; break; }   // rien à envoyer
      const put = await gh(cfg, 'PUT', fileUrl(cfg), {
        message: `Tegaki : ${Object.keys(all).length} fiches`,
        content: b64encode(JSON.stringify({ app: 'tegaki', version: 1, updated: new Date().toISOString(), notes: all }, null, 1)),
        ...(remote.sha ? { sha: remote.sha } : {}),
      });
      if (put.ok) { result = all; break; }
      if (put.status === 409 || put.status === 422) continue;   // un autre appareil a écrit entre-temps : on relit et on refusionne
      throw httpError(put.status);
    }
    if (!result) throw new SyncError('conflict', 'Conflit répété avec un autre appareil, réessaie dans un instant.');
    const changed = store.mergeNotes(result);   // on fusionne avec l'état *actuel* : une saisie faite pendant la synchro n'est pas perdue
    setState({ status: 'ok', at: Date.now(), message: '', changed });
    return { ok: true, changed };
  } catch (e) {
    setState({ status: e.kind === 'offline' ? 'pending' : 'error', message: e.message || 'Erreur de synchronisation.', changed: false });
    return { ok: false, error: e };
  } finally {
    running = false;
    if (rerun) { rerun = false; schedule(500); }
  }
}

export function schedule(delay = DELAY) {
  clearTimeout(timer);
  if (!isConfigured()) return;
  if (state.status !== 'syncing') setState({ status: 'pending', message: 'Modifications à envoyer…', changed: false });
  timer = setTimeout(syncNow, delay);
}

export function start() {
  store.onChange(() => schedule());
  addEventListener('online', () => schedule(500));
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') schedule(500); });
  if (isConfigured()) syncNow(); else setState({ status: 'off' });
}
