// Appels à l'API Claude depuis le navigateur : histoire mnémotechnique et phrase d'exemple.
// Usage personnel uniquement : la clé est stockée sur l'appareil. Pour partager l'appli, passe par un petit serveur relais.

const MNEMO_SYSTEM = [
  "Tu aides un francophone à mémoriser des kanji.",
  "Écris en français une histoire mnémotechnique courte (2 à 4 phrases), visuelle et concrète,",
  "qui relie les composants au sens du kanji. Pas de préambule ni de titre.",
  "Si le sens est ambigu, privilégie le premier sens donné.",
  "Termine par une ligne commençant par « Lecture : » avec un jeu de mots en français pour retenir la lecture on'yomi principale, si elle existe."
].join(' ');

const SENTENCE_SYSTEM = [
  "Tu es professeur de japonais pour des francophones débutants.",
  "Réponds uniquement par trois lignes, sans numéro, sans étiquette et sans commentaire :",
  "1) une phrase japonaise courte et simple (niveau JLPT N5 ou N4) qui contient le kanji demandé, écrit en kanji ;",
  "2) la même phrase entièrement en hiragana ;",
  "3) sa traduction en français."
].join(' ');

const senseOf = (entry) => (entry.fr?.length ? entry.fr : entry.en || []).join(', ');

export function buildPrompt(entry, parts) {
  const lines = [
    `Kanji : ${entry.c} (${entry.s} traits)`,
    `Sens : ${senseOf(entry)}`,
  ];
  if (entry.on?.length) lines.push(`Lectures on : ${entry.on.join(', ')}`);
  if (entry.kun?.length) lines.push(`Lectures kun : ${entry.kun.join(', ')}`);
  if (parts.length) {
    lines.push('Composants : ' + parts.map((p) => p.gloss ? `${p.glyph} (${p.gloss})` : p.glyph).join(' + '));
  } else {
    lines.push('Composants : aucun (kanji simple, imagine le dessin ou le geste représenté)');
  }
  return lines.join('\n');
}

async function ask({ key, model }, system, user, maxTokens) {
  if (!key) throw new Error('Ajoute ta clé d\'API dans les réglages.');
  let res;
  try {
    res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': key,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: JSON.stringify({
        model: model || 'claude-haiku-5-5',
        max_tokens: maxTokens,
        system,
        messages: [{ role: 'user', content: user }],
      }),
    });
  } catch {
    throw new Error('Pas de connexion. La génération a besoin du réseau ; le reste de l\'appli fonctionne hors ligne.');
  }
  if (!res.ok) {
    if (res.status === 401) throw new Error('Clé d\'API refusée. Vérifie-la dans les réglages.');
    if (res.status === 404) throw new Error('Modèle introuvable. Vérifie son nom dans les réglages.');
    if (res.status === 429) throw new Error('Trop de requêtes, réessaie dans un instant.');
    throw new Error(`Erreur du service (${res.status}).`);
  }
  const data = await res.json();
  const text = (data.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
  if (!text) throw new Error('Réponse vide, réessaie.');
  return text;
}

export const proposeMnemonic = (entry, parts, settings) => ask(settings, MNEMO_SYSTEM, buildPrompt(entry, parts), 400);

// Retourne { ja, kana, fr }
export async function proposeSentence(entry, words, settings) {
  const lines = [`Kanji : ${entry.c}`, `Sens : ${senseOf(entry)}`];
  if (entry.on?.length || entry.kun?.length) lines.push(`Lectures : ${[...(entry.on || []), ...(entry.kun || [])].join(', ')}`);
  if (words.length) lines.push('Mots courants : ' + words.slice(0, 2).map((w) => `${w[0]} (${w[1]})`).join(', '));
  const text = await ask(settings, SENTENCE_SYSTEM, lines.join('\n'), 300);
  const rows = text.split('\n').map((l) => l.trim()).filter(Boolean)
    .map((l) => l.replace(/^(\d+[.)]|[-•*])\s*/, '').replace(/^(japonais|hiragana|lecture|français|francais|traduction)\s*:\s*/i, ''));
  if (rows.length < 3 || !rows[0].includes(entry.c)) throw new Error('Réponse inattendue, réessaie.');
  return { ja: rows[0], kana: rows[1], fr: rows.slice(2).join(' ') };
}
