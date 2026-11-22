// Lecture à voix haute avec la synthèse vocale du navigateur (Web Speech API).
// Rien n'est téléchargé par l'appli : on utilise les voix japonaises installées sur l'appareil.
// On fait lire les lectures en kana plutôt que les kanji : le moteur vocal ne devine pas la bonne lecture d'un kanji seul.

const available = typeof window !== 'undefined' && 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;
let jaVoices = [], total = 0;

function refresh() {
  const all = speechSynthesis.getVoices();
  total = all.length;
  jaVoices = all.filter((v) => /^ja([-_]|$)/i.test(v.lang));
}
if (available) {
  refresh();
  speechSynthesis.addEventListener?.('voiceschanged', refresh);   // la liste arrive souvent après le chargement de la page
}

export const supported = available;

// Vrai seulement si la liste des voix est chargée et ne contient aucune voix japonaise.
export const noJapaneseVoice = () => available && total > 0 && jaVoices.length === 0;

// Lecture KANJIDIC2 -> texte à prononcer : « か.く » -> « かく », « -び » -> « び »
export const toKana = (reading) => String(reading || '').replace(/[.\-‐()（）\s]/g, '');

// texts : une chaîne ou une liste (lues l'une après l'autre). Retourne { ok } ou { ok: false, reason }.
export function speak(texts, { rate = 0.85 } = {}) {
  if (!available) return { ok: false, reason: 'unsupported' };
  const list = (Array.isArray(texts) ? texts : [texts]).map((t) => String(t || '').trim()).filter(Boolean);
  if (!list.length) return { ok: false, reason: 'empty' };
  if (noJapaneseVoice()) return { ok: false, reason: 'novoice' };
  if (speechSynthesis.speaking || speechSynthesis.pending) speechSynthesis.cancel();
  const voice = jaVoices.find((v) => v.localService) || jaVoices[0];
  for (const t of list) {
    const u = new SpeechSynthesisUtterance(t);
    u.lang = 'ja-JP';
    u.rate = rate;            // un peu plus lent que la normale, pour bien entendre
    if (voice) u.voice = voice;
    speechSynthesis.speak(u);
  }
  return { ok: true };
}
