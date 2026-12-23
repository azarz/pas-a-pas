# Pas à Pas — simulateur de randonnée (moteur modulaire)

Prototype navigateur en **HTML, CSS et JavaScript natifs**, organisé en modules ES et compilé par Webpack. Webpack est à la fois le point d'entrée de l'application et le serveur de développement.

## Structure du projet

- `index.html` contient uniquement la structure de la page et charge le bundle Webpack.
- `src/index.js` est l'entrée unique : elle importe les données JSON, les moteurs, MapLibre et les styles, puis appelle `initializeApp()`.
- `src/main.mjs` expose l'API de diagnostic `window.PasAPas` et branche les interactions de l'interface.
- `src/core/` contient l'état partagé, les utilitaires DOM et le générateur pseudo-aléatoire.
- `src/game/` contient les règles de simulation, les déplacements, les événements, les incidents et l'inventaire.
- `src/network/trail-network.mjs` contient le graphe pédestre et les services IGN ; son API est importée explicitement par les modules qui en ont besoin.
- `src/map/` contient la carte MapLibre et les intégrations cartographiques.
- `src/ui/` contient le rendu et les interactions des écrans.
- `data/` contient les événements, le contenu de jeu et les lieux de secours. Les JSON sont importés par `src/data/content.cjs`, puis intégrés au bundle par Webpack.
- `webpack.config.cjs` configure le bundle, les styles CSS, le worker MapLibre et `webpack-dev-server`.
- `docs/` décrit l'architecture et les formats de données ; `tests/` contient les tests du moteur et les scénarios d'intégration.

Pour ajouter du contenu, modifier les fichiers de `data/`. Pour changer une règle, chercher le module du domaine concerné dans `src/`. Les JSON sont intégrés au bundle : le serveur de développement les recompilera automatiquement.

## Installer et lancer

Prérequis : Node.js **20.9 ou supérieur** et npm.

```bash
npm install
npm run dev
```

Webpack Dev Server sert le jeu sur <http://localhost:8080>, compile les modules en mémoire et recharge la page lors des modifications. Il n'est plus nécessaire de lancer un serveur Python ni de reconstruire manuellement le bundle pendant le développement.

Pour générer un bundle de production :

```bash
npm run build
```

Le bundle est généré dans `dist/`. Ce répertoire est ignoré par Git et ne doit pas être édité manuellement. Pour lancer un serveur qui reconstruit uniquement le bundle à chaque modification, `npm run build:watch` reste disponible.

MapLibre GL JS est une dépendance npm (`maplibre-gl`) ; Webpack compile sa bibliothèque, sa feuille de style et son worker avec l'application. Aucun fichier MapLibre n'est maintenu dans le dépôt et aucun CDN n'est utilisé.

## Ce qui change en v5 : plus d'itinéraire imposé

Avant, le jeu cherchait un chemin continu entre des points écrits à l'avance (Bedous → Bergout → Aydius…). Dès qu'un tronçon manquait ou qu'un point tombait hors du réseau, rien ne se chargeait.

Maintenant on décrit **la randonnée**, et le moteur propose des itinéraires :

1. **Point de départ** : n'importe quelle commune ou lieu, trouvé par le géocodeur IGN.
2. **Durée** (1 à 7 jours), **rythme**, **saison**, **forme** (boucle ou traversée).
3. **Objectif** facultatif : « laisse-moi surprendre » ou un lieu précis (ville, sommet, refuge, lac…).
4. Le jeu charge la zone utile, répare le graphe, puis affiche **jusqu'à trois itinéraires** (distance, dénivelé, temps, jour par jour, aperçu du tracé). Le meilleur est présélectionné.
5. En partie, l'itinéraire n'est qu'un fil conducteur : à chaque carrefour on peut prendre une autre branche, et le plan se recalcule depuis la position réelle.

### Comment la zone est choisie

L'emprise dépend du départ, de l'objectif et de la durée (marge de 4 km + 3 km par jour sans objectif, 5 km + 1,5 km par jour avec objectif). Elle est découpée en tuiles d'environ 4 × 4 km, chargées en parallèle, **les plus proches du départ d'abord**. Une tuile qui échoue n'empêche pas les autres ; une tuile dense (≥ 1 000 tronçons) est automatiquement subdivisée.

### Robustesse du chargement WFS

- Plusieurs syntaxes de requête sont essayées (`CRS:84`, `EPSG:4326`, URN lat/lon, filtre CQL) ; celle qui renvoie des tronçons est mémorisée.
- L'ordre des axes (lon/lat ou lat/lon) est détecté dans la réponse.
- Si le catalogue `GetCapabilities` est indisponible, la couche `BDTOPO_V3:troncon_de_route` est utilisée directement.
- En cas d'échec, l'écran de préparation affiche un diagnostic (syntaxe essayée, code HTTP, zones manquantes).
- Cache IndexedDB par tuile (7 jours) : un second chargement de la même zone est instantané.

### Un graphe réparé plutôt qu'un graphe strict

- Les **routes à 2 chaussées** et rond-points sont conservés (très pénalisés) pour raccorder les villages ; les bretelles et voies de type autoroutier restent exclues.
- Les accès « restreint aux ayants droit » sont découragés au lieu d'être supprimés ; « physiquement impossible » reste exclu.
- Un sentier qui s'arrête à moins de 12 m du milieu d'un autre tronçon est raccordé (le tronçon est coupé) ; deux culs-de-sac à moins de 30 m sont reliés par une liaison virtuelle.
- Le départ et l'objectif sont accrochés **à la plus grande composante connexe**, jamais à un îlot isolé ; la distance d'accrochage est affichée.

### Planification

Le budget de marche vient de la durée, de la saison (lumière du jour), du rythme et du dénivelé (règle de Naismith adoucie). Sans objectif, le moteur cherche des points de rebroussement à la bonne distance, favorise les points hauts et les bouts de chemin, puis calcule un retour qui **évite les tronçons de l'aller**. Avec objectif, il propose le trajet direct, une boucle passant par l'objectif, ou un détour pour remplir la durée. Si le réseau ne permet pas de remplir la durée, le jeu le dit.

### Altitudes

Si les Z manquent dans la réponse WFS, ils sont calculés par l'API altimétrique IGN (échantillonnage tous les ~120 m, par lots), puis interpolés. Sans altitude, le dénivelé n'entre pas dans la planification et le profil est indiqué indisponible : aucune altitude n'est inventée.

## « Continuer à marcher » pendant un événement

Quand un événement te propose de poursuivre la marche (pluie, chaleur, vent, rencontre, obstacle…), le choix **fait avancer ton repère sur la carte** :

- Le joueur avance le long de **l'itinéraire prévu** (ou, s'il en est sorti, d'un raccord pour le rejoindre) ; en **jeu libre**, tout droit, sans faire demi-tour. Le temps écoulé, l'effort et les jauges sont ceux affichés sur le choix, comme avant.
- La distance dépend du temps et de la **vitesse relative** du choix : 1 en marchant normalement, 0,6 en marchant lentement, 1,1 à 1,2 en forçant l'allure, 0,3 à 0,5 pour un détour ou un passage délicat. Les choix qui s'arrêtent (pause, veste, discussion) ne déplacent pas.
- La position reste un nœud du graphe : on s'arrête au nœud le plus proche du temps de marche, et l'écart est **reporté** sur le prochain choix de marche (utile quand un tronçon dépasse l'heure de marche). Marcher au-delà du but s'arrête à l'arrivée. Les points de passage traversés sont enregistrés, le journal indique « Tu avances de 2,5 km ».
- **Avant de choisir**, l'option annonce « avance de 2,5 km » ; survoler l'option allume sur la carte le trajet qui sera parcouru, avec son numéro d'arrivée, comme pour les choix de carrefour.

Les vitesses sont déclarées par option (`walk` dans `data/events.json`) ou par action historique (`WALK_ACTIONS` dans `src/game/walking.mjs`).

## Jeu libre (sans limite de temps)

Dans l'écran de préparation, le mode **Jeu libre** ne demande qu'un point de départ : ni durée, ni forme d'itinéraire, ni objectif, et aucun itinéraire n'est proposé. Il suffit de charger la zone de départ, puis de partir.

- **En partie** : à chaque carrefour, les chemins sont proposés avec leur **cap** (« cap nord-est »), leur distance, leur durée et leur dénivelé. Les règles d'intersections décisionnelles (impasses écartées, quartiers denses traversés) s'appliquent comme en mode planifié. L'en-tête affiche « JOUR 03 » sans total, la carte ne trace ni itinéraire ni « reste à faire » (le bouton ⤢ cadre ce que tu as parcouru), et l'option **« Mettre fin à la randonnée ici »** est proposée à chaque carrefour : c'est la seule fin voulue de la partie, avec un bilan en kilomètres et en jours. Les autres fins (chute grave, déshydratation, hypothermie, épuisement) restent possibles.
- **Chargement au fil de la marche** : seule une zone de 7 km autour du départ est chargée au début (`FREE_INITIAL_MARGIN_KM`). Dès que des tuiles (≈ 4 km) manquent dans un rayon de 3 km autour de toi (`FREE_PREFETCH_M`), elles sont chargées en arrière-plan, **sans interrompre la partie**, puis fusionnées au graphe. Un seul chargement tourne à la fois ; le chemin est revérifié ensuite, car tu as pu avancer pendant ce temps.
- **Pas de faux cul-de-sac au bord** : un déplacement demandé pendant un chargement attend sa fin (15 s au plus) ; un « le chemin s'arrête ici » affiché au bord de la zone annonce que la suite se charge, puis se recalcule dès l'arrivée des tronçons. Une tuile qui échoue est retentée au bout de 20 s.
- **Fusion du graphe** (`extendArea` dans `src/network/trail-network.mjs`) : les identifiants des nœuds et tronçons déjà connus **ne changent jamais** (le journal, le tracé parcouru, la progression en dépendent). Un tronçon déjà connu n'est jamais découpé par une réparation ; les réparations de jonctions se font autour de la zone ajoutée. Les caches de contexte et d'impasses sont invalidés à chaque extension. L'altitude des nouveaux tronçons est calculée en arrière-plan si la case « Calculer le dénivelé » était cochée.
- **Carte** : chaque extension ajoute un lot de couches (`ext-N`) sous les tracés du jeu, sans recharger le réseau existant ; elles sont retirées quand on quitte la partie.

Limites : le graphe grandit sans être purgé (une très longue partie finit par peser) ; une jonction défectueuse qui toucherait l'intérieur d'un tronçon déjà connu, à la frontière de deux tuiles, n'est pas réparée ; le jeu ne garantit pas de point de ravitaillement : en pleine nature, nourriture et eau viennent des événements (sources, fermes, villages).

## Chutes, blessures et game over

Le « risque » d'une option est la probabilité d'un **incident**, pas d'un game over. Ce qui en découle dépend de ton état (`vulnerability()` dans `src/game/incidents.mjs`, de 0 en pleine forme à 1 au bout du rouleau : endurances, hydratation, fatigue mentale, température, blessures, nuit) :

| État | Conséquence d'un incident |
| --- | --- |
| en forme (< 0,22) | **faux pas** : 6 min, un peu d'énergie et de moral perdus |
| fatigué (0,22 – 0,62) | **blessure** (3 niveaux) : 25 min, énergie et moral entamés ; tout effort coûte 15 % de plus par niveau et la fatigue mentale monte plus vite |
| à bout (≥ 0,62), ou blessure grave déjà subie | **chute grave** : fin de la randonnée |

- La probabilité d'incident vaut 0,55 × le risque annoncé en pleine forme, jusqu'à environ 1,5 × quand on est à bout. Le risque cumulé d'un trajet réseau (pierres, boue, passage difficile signalé par l'IGN) est plafonné à 60 %.
- **Le niveau de risque est affiché sur l'option** avant que tu la choisisses : « faux pas possible », « blessure possible » ou « ⚠ chute grave possible », avec le pourcentage.
- Une pastille de blessure apparaît à côté du jour. **Une nuit de sommeil soigne un niveau**, un hébergement en soigne un de plus.
- Les autres fins de partie dépendent de l'état, pas du hasard : déshydratation prolongée, épuisement sans dormir dans l'heure, hypothermie, malaise.

Les seuils sont les constantes `VULNERABILITY_FATAL`, `VULNERABILITY_INJURY` et `MAX_INJURY` dans `src/game/incidents.mjs`.

## Quand le jeu demande-t-il un choix ? (intersections décisionnelles)

Toutes les intersections du graphe ne sont pas de vraies décisions. Les règles (`junctionBranches`, `decisionInfo`, `walkToDecision` dans `src/network/trail-network.mjs`) :

- **Culs-de-sac écartés** : une branche qui est une poche fermée et courte (moins de 600 m de réseau, sans rejoindre le chemin d'où tu viens) n'est jamais proposée. Elle redevient une option dès qu'elle contient un point de passage ou le reste de l'itinéraire prévu (objectif au bout d'une impasse). Un chemin long (plus de 600 m) reste une vraie branche ; s'il ne reste aucune branche utile, toutes sont montrées plutôt que de bloquer le joueur.
- **Intersection sans alternative** : si, une fois les culs-de-sac écartés, il ne reste qu'une direction, l'intersection est traversée sans question.
- **Réseau peu dense** (moins de 2,2 carrefours par km de réseau) : chaque intersection offrant au moins deux directions utiles est une décision.
- **Réseau dense** (ville) : on ne redemande un choix qu'après une distance minimale : 500 m à partir de 3,2 carrefours/km, 200 m entre 2,2 et 3,2. Entre-temps, les intersections sont traversées **en suivant l'itinéraire prévu** quand on est dessus, **tout droit** sinon (branche la plus dans l'axe, à nature de voie égale). Le texte du carrefour l'indique, et chaque option précise combien d'intersections secondaires seront traversées.
- Les segments s'arrêtent toujours aux points de passage, aux bouts de chemin (demi-tour) et à l'arrivée.

### Ronds-points, boucles et demi-tour

Traverser « tout droit » les intersections d'un quartier dense a un piège : sur un rond-point, le plus droit est de continuer à tourner, et dans un petit réseau de rues bouclées, de repasser par les mêmes rues. Le pilote automatique applique donc ces règles :

- **Ronds-points** (arcs de nature « Rond-point » de la BD TOPO) : sur l'anneau, tout nœud qui offre une sortie est une décision. Les options sont libellées « Sortir du rond-point » (avec son cap, en jeu libre), « Continuer sur le rond-point » et, à l'entrée, « Prendre le rond-point ». En jeu libre, « continuer à marcher » traverse le rond-point en sortant dans l'axe de l'entrée. Quand le plan indique la sortie, il est suivi sans question supplémentaire.
- **Rues déjà parcourues** : le pilote automatique les évite (pénalité équivalente à un virage de 90°) et préfère une rue nouvelle ; et **un carrefour déjà traversé redevient une décision**, ce qui permet de sortir d'un sous-réseau de rues bouclées par n'importe quelle rue qui en part.
- **Demi-tour** : l'option « Faire demi-tour » revient jusqu'au premier carrefour déjà traversé, c'est-à-dire là où l'on voulait peut-être tourner avant que le pilote automatique ne le dépasse.

`node tests/loops.cjs` mesure l'effet sur 60 quartiers aléatoires (rues supprimées, ronds-points, rocade, sorties dans toutes les directions) avec un joueur qui cherche la sortie : l'ancienne logique le laissait bloqué dans 15 quartiers sur 60 et cachait la bonne première rue dans 9 % des décisions ; la logique actuelle ne bloque dans aucun quartier et propose toujours la bonne première rue.

Les seuils sont les constantes `POCKET_BUDGET_M` et `DENSITY_STEPS` (`src/network/trail-network.mjs`). La densité compte aussi les carrefours qui mènent à des impasses : un réseau riche en petites impasses peut paraître plus dense qu'il n'est utile.

## Événements selon le contexte : montagne, ville, plaine

Le jeu reconnaît le terrain où tu te trouves et en tire ses événements.

**Reconnaissance du contexte** (`terrainContext` dans `src/network/trail-network.mjs`) : calculée sur le voisinage de ta position (700 m le long du réseau), avec les seuils de `CONTEXT_THRESHOLDS` :

- **ville** : surtout des rues (≥ 60 % de routes) et beaucoup de carrefours rapprochés (≥ 3,2 par km de réseau). Les points d'étape habités (départ, objectif « commune ») sont toujours en ville ;
- **montagne** : altitude ≥ 1 000 m, pente moyenne ≥ 10 % ou dénivelé local ≥ 140 m. Sans altitude disponible, un réseau de sentiers seuls compte comme montagne ;
- **plaine** : tout le reste (campagne, périphérie, grandes vallées).

Le contexte est affiché sous la carte et agit aussi sur l'exposition au soleil et au vent, les abris et les aléas de tronçon (circulation sur les routes passantes, boue des chemins agricoles quand il pleut).

**Catalogue** (`data/events.json`, 41 événements) :

- **Communs** (texte adapté au contexte) : pluie, chaleur, fatigue, sac, ampoule, objet trouvé, rencontres.
- **Montagne** : brume, vent, pierrier, panorama, berger, faune (marmottes, isards), torrent à traverser, orage, névé, cabane, balisage perdu, battue de chasse.
- **Plaine** : chien de ferme, clôture électrique, chemin boueux, étal de la ferme, tracteur, route ou passage à niveau, monotonie, taons, vent sans abri, oiseaux, cavalier, grand ciel, battue de chasse.
- **Ville** : fontaine, boulangerie, terrasse, carrefour, toilettes publiques, marché, touristes perdus, chantier, pharmacie, musicien de rue ; la nuit, la possibilité de prendre une chambre dans un gîte ou un hôtel.

Chaque événement a des **conditions** : saison (orage l'été, neige l'hiver, chasse à l'automne), heure (commerces ouverts le jour), météo, altitude, et état du joueur (la boulangerie est plus probable quand tu as faim, les toilettes quand tu en as besoin, la fontaine quand tes gourdes sont presque vides).

**Déclenchement** : un événement par heure de marche (météo, corps, ambiance) et des **rencontres en arrivant à un carrefour**, plus fréquentes en ville (environ une toutes les 90 minutes de marche) qu'en montagne ou en plaine (environ une toutes les 140 minutes). Un délai minimal de 25 minutes sépare deux événements, et les derniers tirés sont écartés pour varier.

**Ajouter un événement** : ajouter un objet dans `events` de `data/events.json`. Le poids peut être une constante ou une expression JSON déclarative ; le contenu est défini dans `variants`. Les choix peuvent réutiliser les actions historiques du jeu ou l'action générique `event_effect`, dont les effets sont décrits à plat (`fx` : jauges, eau, nourriture, objets, soulagement des besoins ; `roll` : issue aléatoire). Le guide complet, les opérateurs de condition et un exemple prêt à copier sont dans [`docs/EVENTS.md`](docs/EVENTS.md). `node tests/events.test.cjs` vérifie le catalogue.

## Suivi de l'itinéraire prévu

Le jeu sait où tu en es **sur le plan**, pas seulement quel est le prochain point de passage :

- Il garde un indice de progression le long de l'itinéraire proposé. Il avance quand tu suis le plan, ou quand un tronçon nouveau te ramène sur un nœud du plan situé plus loin (raccourci) : les points de passage sautés sont alors marqués comme dépassés, et le journal le signale.
- L'option « Suivre l'itinéraire prévu » est la suite du plan depuis ta position réelle. Si tu en es sorti, elle devient « Rejoindre l'itinéraire prévu » et propose le meilleur raccord (chemin pour y retourner + reste du plan jusqu'au prochain repère), jamais un simple demi-tour.
- Revenir sur ses pas (tronçons déjà parcourus) n'est pas une progression, et revenir au point de départ trop tôt ne termine pas une boucle : l'arrivée n'est prise en compte que lorsqu'elle est le prochain objectif.
- La ligne pointillée de la carte et le profil montrent le reste du plan depuis ta position.

## La carte interactive (MapLibre GL JS)

La carte du mode réseau repose sur **MapLibre GL JS 6.23.1** (BSD-3), rendu WebGL : zoom, déplacement, tactile, clavier et inertie sont fournis par la bibliothèque, et le jeu ne lui envoie que des données.

- **Fond** : tuiles raster WMTS PLAN IGN V2 (source `ign`), masquables.
- **Couches GeoJSON** : réseau BD TOPO, itinéraire proposé, tronçons parcourus, reste du plan, tronçon survolé, intersections. Elles sont dessinées par le GPU dans la même projection que le fond : le graphe se superpose exactement, quel que soit le zoom.
- **Marqueurs HTML** : position, points de passage, numéros des options.
- **Surbrillance des options** : chaque option qui suit un tronçon a une couleur et un numéro (celui du bouton). Survoler une option, ou la sélectionner au clavier, allume son tronçon.
- **Contrôles** : molette, double-clic, glisser, pincement, flèches et `+`/`−` ; boutons `+`, `−`, `◎` (cadrer ma position et les options) et `⤢` (tout l'itinéraire). La carte ne te suit que si tu sors du cadre.
- Relancer une partie (« Recommencer », « Nouvelle partie » ou nouveau départ) remet la carte à zéro : repères retirés, sources vidées, caméra recadrée sur le nouvel itinéraire (`resetNetworkMap` dans `src/map/network-map.mjs`).
- La démo hors-ligne garde sa carte schématique SVG (non géoréférencée).
- Exigence : un navigateur récent avec **WebGL 2**. Sans WebGL, un message l'indique et le jeu reste jouable sans carte.

### MapLibre via npm

MapLibre est installé comme dépendance d'exécution dans `package.json` (`maplibre-gl`). Le point d'import dédié est [`src/map/maplibre.mjs`](src/map/maplibre.mjs) : il importe l'API, la feuille de style et configure le worker via `setWorkerUrl()`. Webpack émet le worker dans `dist/` et gère son URL ; il ne faut donc pas copier manuellement les fichiers de la bibliothèque.

Pour mettre à jour MapLibre, modifier sa version dans `package.json`, puis lancer `npm install`. Le code applicatif l'utilise via des imports ES ; `window.maplibregl` n'est conservé que comme point de diagnostic et compatibilité.

### Vers la 3D

La carte est une `maplibregl.Map` standard. Pour la 3D : ajouter une source `raster-dem` et `map.setTerrain(...)`, puis lever `dragRotate: false`, `pitchWithRotate: false` et `touchPitch: false` dans `createNetworkMap()` (`src/map/network-map.mjs`) et appeler `touchZoomRotate.enableRotation()`.

## Limites connues

- La BD TOPO n'est pas un état des lieux en temps réel : arrêtés, fermetures, météo et travaux sont à vérifier sur le terrain. Les aléas du jeu (boue, troupeau, arbre tombé…) sont simulés, tirés de la graine.
- Le géocodeur peut proposer des homonymes : choisir dans la liste. Hors-ligne, seuls quelques lieux de repli sont connus (positions approximatives).
- Une zone très étendue (> 140 tuiles) est refusée : rapprocher l'objectif ou réduire la durée.
- Les appels réels aux services IGN n'ont pas pu être testés depuis l'environnement de développement (pas d'accès sortant) : voir les tests ci-dessous, qui simulent ces services.

## Tests

Installer les dépendances une fois, puis lancer les tests :

```bash
npm install
npm test                 # build Webpack puis tests du cœur et du graphe de modules
npm run test:dom         # scénarios jsdom (intégration, jeu libre, blessures, etc.)
```

Les tests unitaires peuvent aussi être lancés séparément :

```bash
node tests/network.test.cjs
node tests/events.test.cjs
node tests/content-data.cjs
node tests/loops.cjs
```

`tests/modules.test.cjs` est exécuté par `npm test` après la compilation Webpack ; il vérifie le bundle complet dans jsdom.

Les tests jsdom injectent une maquette MapLibre via `window.__PAS_TEST_MAPLIBRE__` (`tests/fake-maplibre.cjs`) : ils vérifient les données envoyées à la carte, pas le rendu. Le rendu est vérifié par `tests/browser/smoke.py` (Selenium + Firefox ou Chrome avec WebGL ; `pip install selenium`) : il démarre `webpack-dev-server` avec un middleware Node qui sert des fausses tuiles, simule les services IGN, puis contrôle le canvas WebGL, les sources, le survol, le zoom, le glisser et le tracé parcouru, avec des captures dans `$SHOTS` (défaut `/tmp/shots`).

Le test d'intégration simule un serveur WFS qui n'accepte que la syntaxe URN avec coordonnées lat/lon, pour vérifier le repli et la correction d'axes, puis joue une partie jusqu'à l'arrivée.

## Sources techniques

- WFS Géoplateforme : <https://cartes.gouv.fr/aide/fr/guides-utilisateur/utiliser-les-services-de-la-geoplateforme/diffusion/wfs/>
- Géocodage : <https://geoservices.ign.fr/documentation/services/services-geoplateforme/geocodage>
- Calcul altimétrique : <https://cartes.gouv.fr/aide/fr/guides-utilisateur/utiliser-les-services-de-la-geoplateforme/calcul-altimetrique/>
- Descriptif BD TOPO V3.5 : <https://geoservices.ign.fr/sites/default/files/2025-08/DC_BDTOPO_3-5.pdf>
- Itinéraire d'inspiration : <https://getloomi.com/3-jours-de-trek-autour-du-pic-de-bergon-depuis-bedous>
