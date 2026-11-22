#!/usr/bin/env python3
"""Extrait de JMdict quelques mots courants pour chaque kanji de data/kanji.json.

Entrée : jamdict.db (JMdict + KANJIDIC2, paquet `jamdict-data`). JMdict n'y contient que des sens anglais.
Sortie : data/words.json  ->  { "日": [["日本", "にほん", "Japan"], ...] }  (mot, lecture en hiragana, sens en anglais)

Choix des mots : seulement des mots « courants » (balises de priorité JMdict : nfNN, news1/2, ichi1/2, spec1/2, gai1/2),
les composés avant le kanji seul, les plus fréquents (bande nfNN) d'abord, les plus courts d'abord.
Licence : JMdict © EDRDG, CC BY-SA 4.0.
"""
import argparse, json, re, sqlite3
from collections import defaultdict

MAX_WORDS = 3
BAD_INFO = ("irregular", "rarely used", "out-dated", "outdated", "search-only", "ateji", "word containing")
KANJI = re.compile(r"[㐀-鿿々]")


def band(tags):
    """Plus petit = plus courant."""
    best = 99
    for t in tags:
        m = re.fullmatch(r"nf(\d+)", t)
        if m:
            best = min(best, int(m.group(1)))
        elif t in ("news1", "ichi1", "spec1", "gai1"):
            best = min(best, 30)
        elif t in ("news2", "ichi2", "spec2", "gai2"):
            best = min(best, 50)
    return best


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--jamdict", required=True)
    ap.add_argument("--kanji", default="data/kanji.json")
    ap.add_argument("--out", default="data/words.json")
    a = ap.parse_args()

    wanted = {k["c"] for k in json.load(open(a.kanji, encoding="utf-8"))["kanji"]}
    db = sqlite3.connect(a.jamdict)

    pri = defaultdict(list)                  # kid kanji -> balises
    for kid, t in db.execute("select kid,text from KJP"):
        pri[kid].append(t)
    bad = {kid for kid, t in db.execute("select kid,text from KJI") if any(b in t.lower() for b in BAD_INFO)}
    bad_kana = {kid for kid, t in db.execute("select kid,text from KNI") if any(b in t.lower() for b in BAD_INFO + ("obsolete",))}

    kana = defaultdict(list)                 # idseq -> lectures valables, dans l'ordre JMdict
    for kid, idseq, text, nokanji in db.execute("select ID,idseq,text,nokanji from Kana order by ID"):
        if kid not in bad_kana:
            kana[idseq].append(text)

    gloss = {}                               # idseq -> premiers sens du premier Sense
    first_sense = {}
    for sid, idseq in db.execute("select ID,idseq from Sense order by ID"):
        first_sense.setdefault(idseq, sid)
    by_sense = defaultdict(list)
    for sid, text in db.execute("select sid,text from SenseGloss order by rowid"):
        by_sense[sid].append(text)
    for idseq, sid in first_sense.items():
        gs = [g for g in by_sense[sid] if len(g) <= 34][:2]
        if gs:
            gloss[idseq] = "; ".join(gs)

    cands = defaultdict(list)                # kanji -> [(clé de tri, mot, lecture, sens)]
    for kid, idseq, text in db.execute("select ID,idseq,text from Kanji order by ID"):
        if kid in bad or kid not in pri or idseq not in kana or idseq not in gloss:
            continue
        b = band(pri[kid])
        if b == 99 or len(text) > 4 or re.search(r"prefecture|surname|given name|\bcity\b|\bcities\b", gloss[idseq]):
            continue   # trop rare, trop long, ou nom propre
        chars = set(KANJI.findall(text))
        if not (chars & wanted):
            continue
        for ch in chars & wanted:
            single = 1 if len(text) == 1 else 0
            # tri : composés avant le kanji seul ; ensuite fréquence (bande nfNN) avec un malus de 6 bandes quand le mot
            # ne commence pas par le kanji (plus dur à rattacher), puis les mots courts
            cands[ch].append(((single, b + (0 if text[0] == ch else 6), len(text)), text, kana[idseq][0], gloss[idseq]))

    out = {}
    for ch, lst in cands.items():
        lst.sort(key=lambda x: x[0])
        seen, words = set(), []
        for _, w, r, g in lst:
            if w in seen:
                continue
            seen.add(w); words.append([w, r, g])
            if len(words) == MAX_WORDS:
                break
        out[ch] = words

    with open(a.out, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, separators=(",", ":"))
    import os
    print(f"{len(out)} kanji sur {len(wanted)} ont au moins un mot ; {os.path.getsize(a.out) / 1e3:.0f} ko")


if __name__ == "__main__":
    main()
