#!/usr/bin/env python3
"""Associe chaque kanji de data/kanji.json à son radical Kangxi (numéro 1 à 214, KANJIDIC2).

Entrée : jamdict.db (paquet `jamdict-data`, KANJIDIC2 © EDRDG, CC BY-SA 4.0).
Sortie : data/radicals.json -> { "of": { "語": 149, ... }, "rad": { "149": ["言", "parole", "訁"], ... } }
Noms français écrits à la main ; 3e élément : variante courante quand le radical s'écrit autrement dans un kanji (氵, 扌…).
"""
import argparse, json, os, sqlite3, unicodedata


NOMS = "un|trait vertical|point|trait oblique|second|crochet|deux|couvercle|personne|jambes|entrer|huit|enclos|couronne|glace|table|boîte ouverte|couteau|force|envelopper|cuiller|coffre|cacher|dix|divination|sceau|falaise|privé|encore|bouche|enclos carré|terre|lettré|suivre|marcher lentement|soir|grand|femme|enfant|toit|pouce|petit|boiteux|cadavre|pousse|montagne|rivière|travail|soi|serviette|sec|fil fin|abri|longue foulée|deux mains|flèche|arc|tête de porc|poils|pas|cœur|hallebarde|porte|main|branche|frapper|écrit|boisseau|hache|direction|sans|jour|dire|lune|arbre|manquer|arrêter|mort|arme|ne pas|comparer|poil|clan|vapeur|eau|feu|griffe|père|croisement|planche (gauche)|planche (droite)|croc|vache|chien|sombre|jade|melon|tuile|doux|vie|usage|champ|pied|maladie|jambes écartées|blanc|peau|plat|œil|lance|flèche|pierre|autel|empreinte|céréale|trou|debout|bambou|riz|fil|jarre|filet|mouton|plume|vieux|et|charrue|oreille|pinceau|viande|ministre|soi-même|arriver|mortier|langue|opposé|bateau|limite|couleur|herbe|tigre|insecte|sang|aller|vêtement|couvrir|voir|corne|parole|vallée|haricot|cochon|félin|coquillage|rouge|courir|pied|corps|char|piquant|matin|marcher|ville|vin|distinguer|village|métal|long|porte|colline|atteindre|oiseau|pluie|bleu|non|visage|cuir|cuir tanné|poireau|son|page|vent|voler|manger|tête|parfum|cheval|os|haut|cheveux|combat|vin sacrificiel|trépied|démon|poisson|oiseau|sel|cerf|blé|chanvre|jaune|millet|noir|broderie|grenouille|chaudron|tambour|rat|nez|pareil|dent|dragon|tortue|flûte".split("|")
VARIANTES = {9: '亻', 18: '刂', 61: '忄', 64: '扌', 85: '氵', 86: '灬', 94: '犭', 96: '王', 113: '礻', 120: '糹', 130: '月', 140: '艹', 145: '衤', 149: '訁', 162: '辶', 163: '阝', 167: '釒', 170: '阝', 184: '飠'}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--jamdict", required=True)
    ap.add_argument("--kanji", default="data/kanji.json")
    ap.add_argument("--out", default="data/radicals.json")
    a = ap.parse_args()

    entries = json.load(open(a.kanji, encoding="utf-8"))["kanji"]
    by_char = {e["c"]: e for e in entries}
    db = sqlite3.connect(a.jamdict)

    of = {}
    for lit, val in db.execute("select c.literal, r.value from character c join radical r on r.cid=c.ID where r.rad_type='classical'"):
        if lit in by_char:
            of[lit] = int(val)

    rad = {}
    for n in sorted(set(of.values())):
        glyph = unicodedata.normalize("NFKC", chr(0x2F00 + n - 1))
        label = NOMS[n - 1]
        rad[str(n)] = [glyph, label, VARIANTES.get(n, "")]

    with open(a.out, "w", encoding="utf-8") as f:
        json.dump({"of": of, "rad": rad}, f, ensure_ascii=False, separators=(",", ":"))
    print(f"{len(of)} kanji sur {len(by_char)}, {len(rad)} radicaux, {os.path.getsize(a.out) / 1e3:.0f} ko")


if __name__ == "__main__":
    main()
