"""Test de bout en bout dans un vrai navigateur (WebGL requis) : MapLibre, sources GeoJSON, survol, zoom, déplacement.
Usage : xvfb-run -a python3 tests/browser/smoke.py        (Firefox + geckodriver ; variables FIREFOX_BIN, GECKODRIVER)
Les services IGN sont simulés (fake-services.js) ; webpack-dev-server sert des tuiles de test."""
import os, subprocess, sys, time, json, urllib.request
from selenium import webdriver
from selenium.webdriver.common.action_chains import ActionChains
from selenium.webdriver.common.by import By
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..'))
PORT = 8766
OUT = os.environ.get('SHOTS', '/tmp/shots'); os.makedirs(OUT, exist_ok=True)
env = os.environ.copy(); env['PAS_TEST_TILES'] = '1'
server = subprocess.Popen(['npm', 'run', 'dev', '--', '--no-open', '--host', '127.0.0.1', '--port', str(PORT)], cwd=ROOT, env=env)
for _ in range(80):
    if server.poll() is not None: raise RuntimeError('webpack-dev-server s’est arrêté avant de démarrer')
    try:
        urllib.request.urlopen(f'http://127.0.0.1:{PORT}/index.html', timeout=1).close(); break
    except Exception: time.sleep(0.25)
else: raise RuntimeError('webpack-dev-server ne répond pas')
o = Options()
if os.environ.get('FIREFOX_BIN'): o.binary_location = os.environ['FIREFOX_BIN']
for k, v in {'webgl.force-enabled': True, 'webgl.disabled': False, 'webgl.forbid-software': False, 'webgl.enable-webgl2': True, 'gfx.webrender.software': True, 'layers.acceleration.disabled': True}.items(): o.set_preference(k, v)
svc = Service(os.environ['GECKODRIVER']) if os.environ.get('GECKODRIVER') else Service()
d = webdriver.Firefox(options=o, service=svc)
d.set_window_size(1280, 900)
ok = 0; failed = []
def check(name, cond, detail=''):
    global ok
    if cond: ok += 1; print('  ✓', name)
    else: failed.append(name); print('  ✗', name, detail)
def wait(fn, timeout=30, step=0.25):
    t0 = time.time()
    while time.time() - t0 < timeout:
        try:
            v = fn()
            if v: return v
        except Exception: pass
        time.sleep(step)
    return None
js = d.execute_script
try:
    d.get(f'http://127.0.0.1:{PORT}/index.html')
    check('MapLibre chargé depuis npm et intégré au bundle', wait(lambda: js('return typeof window.maplibregl === "object" && !window.maplibreFailed')), js('return String(window.maplibreFailed)'))
    check('données JSON et moteur du jeu chargés', wait(lambda: js('return window.PasAPasReady === true')), js('return [window.PasAPasReady, document.body.dataset.startupError]'))
    js(open(os.path.join(HERE, 'fake-services.js'), encoding='utf-8').read())
    js('document.querySelector("#days-select").value="2"; document.querySelector("#scenario-seed").value="smoke"')
    d.find_element(By.ID, 'start-input').send_keys('Bedous')
    wait(lambda: d.find_elements(By.CSS_SELECTOR, '.place-option'))
    d.find_elements(By.CSS_SELECTOR, '.place-option')[0].click()
    d.find_element(By.ID, 'prepare-routes').click()
    check('itinéraires proposés', wait(lambda: d.find_elements(By.CSS_SELECTOR, '.proposal') and not d.find_element(By.ID, 'prepare-routes').get_attribute('disabled')), js('return document.querySelector("#network-setup-status").textContent'))
    d.find_element(By.ID, 'start-game').click()
    check('carte MapLibre prête', wait(lambda: js('return PasAPas.mapState.ready && PasAPas.mapState.net !== null')))
    wait(lambda: js('return PasAPas.mapState.map.loaded()'), 20)
    time.sleep(1.5)
    M = 'PasAPas.mapState.map'
    size = js(f'const c={M}.getCanvas(); return [c.width, c.height, c.clientWidth, c.clientHeight]')
    check('canvas WebGL dimensionné', size[0] > 100 and size[1] > 100, size)
    check('contexte de terrain affiché', js('return document.querySelector("#map-terrain").textContent') in ('Ville', 'Montagne', 'Plaine'), js('return document.querySelector("#map-terrain").textContent'))
    check('réseau BD TOPO chargé dans la source GeoJSON', js(f'return {M}.querySourceFeatures("network").length') > 10)
    check('itinéraire prévu dans la source', js(f'return {M}.querySourceFeatures("plan").length') >= 1)
    check('marqueurs : position + points de passage', js('return document.querySelectorAll(".mk-current").length') == 1 and js('return document.querySelectorAll(".mk-wp").length') >= 2)
    check('numéros des options sur la carte', js('return document.querySelectorAll(".mk-badge").length') >= 1)
    d.find_element(By.ID, 'map-wrap').screenshot(f'{OUT}/1-depart.png')
    # Tuiles : le fond est bien demandé et dessiné
    check('tuiles du fond demandées', js(f'return {M}.isSourceLoaded("ign")') or js('return PasAPas.mapState.tileLoads') > 0, js('return [PasAPas.mapState.tileLoads, PasAPas.mapState.tileErrors]'))
    # Survol d'une option (vrai survol souris) : le tronçon s'allume
    btn = d.find_elements(By.CSS_SELECTOR, '.choice-button.has-route')[0]
    d.execute_script('arguments[0].scrollIntoView({block:"center"})', btn)
    ActionChains(d).move_to_element(btn).perform()
    time.sleep(0.8)
    check('surbrillance : tronçon de l’option survolée rendu', js(f'return {M}.queryRenderedFeatures({{layers:["highlight-line"]}}).length') > 0)
    check('surbrillance : badge agrandi', js('return document.querySelectorAll(".mk-badge.on").length') == 1)
    d.find_element(By.ID, 'map-wrap').screenshot(f'{OUT}/2-survol.png')
    ActionChains(d).move_by_offset(-400, 0).perform(); time.sleep(0.5)
    check('surbrillance retirée quand on quitte l’option', js(f'return {M}.queryRenderedFeatures({{layers:["highlight-line"]}}).length') == 0)
    # Zoom et déplacement
    z0 = js(f'return {M}.getZoom()')
    d.find_element(By.CSS_SELECTOR, '#map-controls [data-map="in"]').click(); time.sleep(0.9)
    z1 = js(f'return {M}.getZoom()')
    check('bouton + : zoom avant', z1 > z0 + 0.5, (z0, z1))
    d.find_element(By.CSS_SELECTOR, '#map-controls [data-map="out"]').click(); time.sleep(0.9)
    check('bouton − : zoom arrière', js(f'return {M}.getZoom()') < z1 - 0.5)
    c0 = js(f'return {M}.getCenter().toArray()')
    canvas = d.find_element(By.CSS_SELECTOR, '#maplibre-map canvas')
    ActionChains(d).move_to_element(canvas).click_and_hold().move_by_offset(90, 40).release().perform(); time.sleep(0.8)
    c1 = js(f'return {M}.getCenter().toArray()')
    check('glisser : la carte se déplace', abs(c1[0] - c0[0]) + abs(c1[1] - c0[1]) > 1e-4, (c0, c1))
    d.find_element(By.CSS_SELECTOR, '#map-controls [data-map="all"]').click(); time.sleep(1.0)
    b = js(f'return {M}.getBounds().toArray()'); pb = js('return PasAPas.mapState.planBounds')
    check('⤢ : tout l’itinéraire est visible', b[0][0] <= pb[0][0] and b[0][1] <= pb[0][1] and b[1][0] >= pb[1][0] and b[1][1] >= pb[1][1], (b, pb))
    # Jouer : le tronçon parcouru apparaît, la position suit
    before = js('return PasAPas.getGame().network.currentNodeId')
    ActionChains(d).move_by_offset(0, 0).perform()
    d.find_elements(By.CSS_SELECTOR, '.choice-button.has-route')[0].click(); time.sleep(1.2)
    check('après un choix : tronçon parcouru dessiné', js(f'return {M}.querySourceFeatures("walked").length') >= 1 and js('return PasAPas.getGame().network.currentNodeId') != before)
    d.find_element(By.ID, 'map-wrap').screenshot(f'{OUT}/3-apres-un-pas.png')
    # Événement avec un choix « continuer à marcher » : la position avance sur la carte
    js("const g = PasAPas.getGame(); g.lastEventMinute = 1e9; g.activeEvent = PasAPas.makeContextEvent('hourly', 'rain'); PasAPas.renderAll();")
    time.sleep(0.6)
    walkers = [b for b in d.find_elements(By.CSS_SELECTOR, '.choice-button') if 'Poursuivre sans' in b.text]
    check('événement : l’option de marche annonce la distance dont on avance', bool(walkers) and 'avance de' in walkers[0].text, [b.text for b in d.find_elements(By.CSS_SELECTOR, '.choice-button')])
    if walkers:
        node0 = js('return PasAPas.getGame().network.currentNodeId'); pos0 = js('return PasAPas.mapState.current'); km0 = js('return PasAPas.getGame().network.distanceKm')
        walkers[0].click(); time.sleep(1.5)
        check('événement : choisir de continuer à marcher fait avancer le joueur', js('return PasAPas.getGame().network.currentNodeId') != node0 and js('return PasAPas.getGame().network.distanceKm') > km0 + 0.3)
        check('événement : le repère de position bouge sur la carte', js('return PasAPas.mapState.current') != pos0)
    # Fond masquable
    d.find_element(By.ID, 'toggle-ign').click(); time.sleep(0.4)
    check('fond IGN masquable', js(f'return {M}.getLayoutProperty("ign","visibility")') == 'none')
    # Relancer une partie après avoir zoomé et joué : tout doit repartir de zéro (régression)
    js(f'{M}.jumpTo({{zoom: 15.5}})'); time.sleep(0.5)
    d.find_element(By.ID, 'restart-top').click(); time.sleep(0.3)
    try: d.switch_to.alert.accept()
    except Exception: pass
    time.sleep(0.4)
    check('quitter la partie : repères retirés', js('return document.querySelectorAll(".mk").length') == 0)
    d.find_element(By.ID, 'start-game').click()
    check('2e partie : carte synchronisée', wait(lambda: js('return PasAPas.mapState.net !== null && PasAPas.mapState.net === PasAPas.getGame().network')))
    time.sleep(1.2)
    check('2e partie : aucun tronçon parcouru hérité', js(f'return {M}.querySourceFeatures("walked").length') == 0 and js('return PasAPas.getGame().network.visitedEdgeIds.length') == 0)
    check('2e partie : un seul repère de position, repères de passage sans doublon', js('return document.querySelectorAll(".mk-current").length') == 1 and js('return document.querySelectorAll(".mk-wp").length') == js('return PasAPas.getGame().network.waypoints.length'))
    b2 = js(f'return {M}.getBounds().toArray()'); pb2 = js('return PasAPas.mapState.planBounds')
    check('2e partie : caméra recadrée sur l’itinéraire (zoom utilisateur oublié)', b2[0][0] <= pb2[0][0] and b2[0][1] <= pb2[0][1] and b2[1][0] >= pb2[1][0] and b2[1][1] >= pb2[1][1], (b2, pb2))
    check('2e partie : réseau et itinéraire rechargés', js(f'return {M}.querySourceFeatures("network").length') > 10 and js(f'return {M}.querySourceFeatures("plan").length') >= 1)
    d.find_element(By.ID, 'map-wrap').screenshot(f'{OUT}/4-seconde-partie.png')
    # Jeu libre : zone de départ seule, puis le réseau se charge à l'approche du bord et s'affiche (régression : rendu des lots)
    d.find_element(By.ID, 'restart-top').click(); time.sleep(0.3)
    try: d.switch_to.alert.accept()
    except Exception: pass
    time.sleep(0.4)
    js('document.querySelector("input[name=play-mode][value=free]").click()')
    check('jeu libre : l\'écran masque durée et objectif', js('return document.querySelector("#setup-grid").classList.contains("free-mode") && getComputedStyle(document.querySelector(".duration-group")).display === "none"'))
    d.find_element(By.ID, 'prepare-routes').click()
    check('jeu libre : zone de départ chargée, aucune proposition', wait(lambda: js('return !!PasAPas.setup.freeStart') and not d.find_element(By.ID, 'prepare-routes').get_attribute('disabled')) and not d.find_elements(By.CSS_SELECTOR, '.proposal'), js('return document.querySelector("#network-setup-status").textContent'))
    d.find_element(By.ID, 'start-game').click()
    check('jeu libre : carte prête', wait(lambda: js('return PasAPas.mapState.ready && PasAPas.mapState.net !== null && PasAPas.mapState.net === PasAPas.getGame().network')))
    time.sleep(1.5)
    check('jeu libre : aucun itinéraire tracé, un seul repère', js(f'return {M}.querySourceFeatures("plan").length') == 0 and js('return document.querySelectorAll(".mk-wp").length') == 1)
    check('jeu libre : option « mettre fin à la randonnée »', 'Mettre fin' in d.find_element(By.ID, 'choices').text if d.find_elements(By.ID, 'choices') else 'Mettre fin' in d.find_element(By.TAG_NAME, 'body').text)
    tiles0 = js('return TrailNetwork.loadedTileCount()')
    # On amène le joueur au bord est de la zone chargée : le jeu doit charger la suite sans intervention.
    js("""const G = TrailNetwork.getGraph(); const east = Object.values(G.nodes).sort((a, b) => b.lon - a.lon)[0];
          const g = PasAPas.getGame(); g.network.currentNodeId = east.id; g.network.arrivalEdgeId = east.edges[0]; g.lastEventMinute = 1e9; window.__eastLon = east.lon;
          g.activeEvent = PasAPas.makeNodeEvent(); PasAPas.ensureFreeCoverage();""")
    check('jeu libre : un chargement démarre à l\'approche du bord', js('return TrailNetwork.isLoading() || TrailNetwork.loadedTileCount() > %d' % tiles0))
    check('jeu libre : le chargement se termine et des tuiles sont ajoutées', wait(lambda: not js('return TrailNetwork.isLoading()') and js('return TrailNetwork.loadedTileCount()') > tiles0, 40), js('return TrailNetwork.loadedTileCount()'))
    check('jeu libre : un lot de réseau est ajouté à la carte', wait(lambda: js(f'return PasAPas.mapState.batches.length >= 1 && !!{M}.getLayer(PasAPas.mapState.batches[0] + "-line")')))
    # Le nouveau réseau est réellement dessiné par WebGL : on regarde là où il vient d'apparaître.
    js(f"""const G = TrailNetwork.getGraph(); const east = Object.values(G.nodes).sort((a, b) => b.lon - a.lon)[0]; {M}.jumpTo({{center: [east.lon - 0.01, east.lat], zoom: 13.5}});""")
    time.sleep(2.0)
    check('jeu libre : les tronçons chargés en cours de partie sont rendus', js(f'return {M}.queryRenderedFeatures({{layers: [PasAPas.mapState.batches[0] + "-line"]}}).length') > 0)
    d.find_element(By.ID, 'map-wrap').screenshot(f'{OUT}/5-jeu-libre.png')
    errs = js('return window.__errs')
    check('aucune erreur JS', not errs, errs)
finally:
    d.quit(); server.terminate(); server.wait(timeout=10)
print(f'\n{ok} vérification(s) réussie(s)' + (f', ÉCHECS : {failed}' if failed else ''))
sys.exit(1 if failed else 0)
