#!/usr/bin/env python3
"""Test de la synchronisation GitHub avec un faux serveur d'API (aucun appel réseau réel).
Deux « appareils » = deux contextes de navigateur au stockage isolé.
usage : python3 tests/sync_e2e.py   (serveur de l'appli sur http://localhost:8765)"""
import base64, json, sys
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright

URL = 'http://localhost:8765/'
REPO, PATH, TOKEN = 'Catapoule/tegaki-data', 'tegaki-notes.json', 'github_pat_test'
checks, errors = [], []


def ok(name, cond, extra=''):
    checks.append(bool(cond))
    print(('OK   ' if cond else 'ECHEC'), name, extra)


class FakeGitHub:
    def __init__(self):
        self.content = None          # texte JSON du fichier, ou None s'il n'existe pas
        self.sha = None
        self.n = 0
        self.offline = False
        self.conflict_once = None    # notes qu'un « appareil C » écrit juste avant notre envoi
        self.repo_exists = True
        self.puts = 0
        self.last_auth = None

    def notes(self):
        return json.loads(self.content)['notes'] if self.content else {}

    def _write(self, text):
        self.n += 1; self.sha = f'sha{self.n}'; self.content = text

    def handle(self, route):
        req = route.request
        cors = {'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*'}
        if self.offline:
            return route.abort()
        self.last_auth = req.headers.get('authorization')
        if self.last_auth != f'Bearer {TOKEN}':
            return route.fulfill(status=401, headers=cors, content_type='application/json', body='{"message":"Bad credentials"}')
        path = urlparse(req.url).path
        if not self.repo_exists:
            return route.fulfill(status=404, headers=cors, content_type='application/json', body='{"message":"Not Found"}')
        if path == f'/repos/{REPO}':
            return route.fulfill(status=200, headers=cors, content_type='application/json', body='{"name":"tegaki-data","private":true}')
        if path == f'/repos/{REPO}/contents/{PATH}':
            if req.method == 'GET':
                if self.content is None:
                    return route.fulfill(status=404, headers=cors, content_type='application/json', body='{"message":"Not Found"}')
                b64 = base64.b64encode(self.content.encode('utf-8')).decode()
                b64 = '\n'.join(b64[i:i + 60] for i in range(0, len(b64), 60))   # GitHub coupe les lignes à 60 caractères
                return route.fulfill(status=200, headers=cors, content_type='application/json',
                                     body=json.dumps({'sha': self.sha, 'content': b64, 'encoding': 'base64'}))
            if req.method == 'PUT':
                body = json.loads(req.post_data)
                if self.conflict_once:   # un autre appareil écrit entre notre lecture et notre envoi
                    other = self.notes(); other.update(self.conflict_once); self.conflict_once = None
                    self._write(json.dumps({'app': 'tegaki', 'version': 1, 'notes': other}))
                have_sha = body.get('sha')
                if self.content is not None and not have_sha:
                    return route.fulfill(status=422, headers=cors, content_type='application/json', body='{"message":"sha wasn\'t supplied"}')
                if have_sha != self.sha:
                    return route.fulfill(status=409, headers=cors, content_type='application/json', body='{"message":"does not match"}')
                self._write(base64.b64decode(body['content']).decode('utf-8')); self.puts += 1
                return route.fulfill(status=200, headers=cors, content_type='application/json', body=json.dumps({'content': {'sha': self.sha}}))
        return route.fulfill(status=404, headers=cors, content_type='application/json', body='{"message":"Not Found"}')


gh = FakeGitHub()


def new_device(browser):
    ctx = browser.new_context(viewport={'width': 1280, 'height': 800}, locale='fr-FR', accept_downloads=True)
    ctx.route('https://api.github.com/**', gh.handle)
    page = ctx.new_page()
    page.on('console', lambda m: errors.append(m.text) if m.type == 'error' and 'Failed to load resource' not in m.text else None)
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto(URL)
    page.wait_for_function("document.querySelector('#pad-status').textContent.includes('Prêt')")
    return ctx, page


def configure(page, token=TOKEN, repo=REPO):
    page.click('#btn-settings')
    page.fill('#set-repo', repo); page.fill('#set-gh', token)
    page.click('#btn-sync-test')
    page.wait_for_function("!document.querySelector('#dlg-sync-status').textContent.includes('Synchronisation…') && document.querySelector('#dlg-sync-status').textContent.length > 0", timeout=10000)
    txt = page.inner_text('#dlg-sync-status')
    page.click('#dlg-settings button[value=cancel]')
    return txt


def set_note(page, ch, text):
    page.click('#tab-search'); page.fill('#q', ch)
    page.locator('#search-results .row').first.click()
    page.wait_for_selector('#d-mnemo'); page.fill('#d-mnemo', text); page.wait_for_timeout(700)


def manual_sync(page):
    page.click('#tab-mine'); page.wait_for_timeout(100)
    page.click('#btn-sync'); page.wait_for_timeout(250)
    page.wait_for_function("document.querySelector('#btn-sync').disabled === false", timeout=15000)
    page.wait_for_timeout(250)
    return page.inner_text('#sync-status')


def mine_glyphs(page):
    page.click('#tab-mine'); page.wait_for_timeout(150)
    return page.locator('#mine-results .row-glyph').all_inner_texts()


def wait_for(cond, timeout=15000, step=250):
    waited = 0
    while waited < timeout:
        if cond(): return True
        gh_wait(step); waited += step
    return False


with sync_playwright() as p:
    b = p.chromium.launch()
    gh_wait = lambda ms: ctxA_page.wait_for_timeout(ms)

    ctxA, A = new_device(b); ctxA_page = A
    st = configure(A)
    ok('A : configuration acceptée sur un dépôt vide', st.startswith('Synchronisé'), st)

    # 1. envoi automatique après une modification (délai de 5 s)
    set_note(A, '語', 'Histoire écrite sur A — « ゴ » é à ñ')
    ok('A : envoi automatique après modification', wait_for(lambda: '語' in gh.notes(), 12000))
    ok('A : texte accentué et japonais intact côté GitHub', gh.notes().get('語', {}).get('m') == 'Histoire écrite sur A — « ゴ » é à ñ')
    ok('A : le jeton est envoyé en Bearer', gh.last_auth == f'Bearer {TOKEN}')

    # 2. un second appareil récupère tout
    ctxB, B = new_device(b)
    configure(B)
    ok('B : reçoit la fiche de A', mine_glyphs(B) == ['語'], str(mine_glyphs(B)))
    B.locator('#mine-results .row').first.click(); B.wait_for_selector('#d-mnemo')
    ok('B : le texte est dans la fiche', B.input_value('#d-mnemo') == 'Histoire écrite sur A — « ゴ » é à ñ')

    # 3. B ajoute un kanji, A le reçoit (union des deux appareils)
    set_note(B, '水', 'Histoire écrite sur B'); manual_sync(B)
    ok('B → GitHub : les deux fiches', set(gh.notes()) == {'語', '水'}, str(list(gh.notes())))
    manual_sync(A)
    ok('A : reçoit la fiche de B', set(mine_glyphs(A)) == {'語', '水'}, str(mine_glyphs(A)))

    # 4. conflit : un appareil C écrit entre la lecture et l'envoi de A
    gh.conflict_once = {'日': {'m': 'Histoire écrite sur C', 'fav': False, 't': 1730000000000}}
    set_note(A, '語', 'Histoire A, version 2'); st = manual_sync(A)
    ok('A : conflit résolu par relecture et fusion', st.startswith('Synchronisé'), st)
    ok('GitHub : contient la version 2 ET la fiche de C', gh.notes().get('語', {}).get('m') == 'Histoire A, version 2' and '日' in gh.notes())
    ok('A : a récupéré la fiche de C', '日' in mine_glyphs(A))

    # 5. suppression : une fiche vidée disparaît aussi des autres appareils
    set_note(A, '日', ''); manual_sync(A)
    ok('GitHub : la suppression est enregistrée', gh.notes()['日']['m'] == '' and not gh.notes()['日']['fav'])
    manual_sync(B)
    ok('B : la fiche supprimée disparaît', '日' not in mine_glyphs(B), str(mine_glyphs(B)))
    manual_sync(A)
    ok('A : la fiche supprimée ne ressuscite pas', '日' not in mine_glyphs(A))

    # 6. hors ligne puis retour du réseau
    gh.offline = True
    set_note(A, '水', 'Histoire modifiée hors ligne'); st = manual_sync(A)
    ok('A hors ligne : message clair', 'Pas de connexion' in st, st)
    puts = gh.puts
    gh.offline = False
    A.evaluate("dispatchEvent(new Event('online'))")
    ok('A : envoi au retour du réseau', wait_for(lambda: gh.notes().get('水', {}).get('m') == 'Histoire modifiée hors ligne', 8000))

    # 7. jeton absent des sauvegardes
    A.click('#tab-mine')
    with A.expect_download() as dl:
        A.click('#btn-backup')
    backup = open(dl.value.path(), encoding='utf-8').read()
    ok('sauvegarde JSON : ni jeton ni clé d\'API', TOKEN not in backup and 'ghToken' not in backup)

    # 8. erreurs lisibles
    ctxC, C = new_device(b)
    st = configure(C, token='mauvais_jeton')
    ok('jeton refusé : message explicite', 'Jeton refusé' in st, st)
    gh.repo_exists = False
    st = configure(C, token=TOKEN)
    ok('dépôt inaccessible : message explicite', 'Dépôt introuvable' in st, st)
    gh.repo_exists = True
    before = gh.content
    gh.content = 'ceci n\'est pas du JSON'; saved = gh.content
    st = configure(C, token=TOKEN)
    ok('fichier distant invalide : refus de l\'écraser', 'pas un fichier Tegaki' in st and gh.content == saved, st)

    ok('aucune erreur console', not errors, str(errors[:3]))
    b.close()

print(f"\n{sum(checks)}/{len(checks)} vérifications réussies")
sys.exit(0 if all(checks) else 1)
