# Architecture et guide de reprise développeur

## Organisation générale

Le projet est organisé en domaines avec des dépendances explicites en modules ES :

1. **Données** (`data/`) : événements, contenu du scénario, objets, équipements et lieux de secours.
2. **Cœur** (`src/core/`) : état partagé, outils DOM et hasard déterministe.
3. **Moteur de jeu** (`src/game/`) : simulation, déplacements, inventaire, survie, événements et incidents.
4. **Réseau et carte** (`src/network/`, `src/map/`) : graphe pédestre IGN et rendu cartographique MapLibre.
5. **Interface** (`src/ui/`) : rendu des écrans et interactions utilisateur.

Webpack est l'unique point d'entrée de compilation et le serveur de développement. Le navigateur charge un seul bundle applicatif, référencé depuis `index.html`.

## Arborescence utile

```text
.
├── index.html                   # Structure de la page, charge le bundle Webpack
├── styles.css                   # Styles applicatifs, importés par src/index.js
├── data/
│   ├── events.json              # Catalogue des événements contextuels
│   ├── game-content.json        # Scénario, objets, sacs et réglages
│   └── places.json              # Lieux de secours du géocodeur
├── src/
│   ├── index.js                 # Entrée unique : données, moteurs, styles et démarrage
│   ├── main.mjs                 # initializeApp() et API de diagnostic
│   ├── data/
│   │   └── content.cjs          # Agrégateur des JSON importés par Webpack et Node
│   ├── core/
│   │   ├── state.mjs            # État mutable partagé appState
│   │   ├── dom.mjs              # Sélecteurs DOM, formatage et utilitaires
│   │   └── random.mjs           # Générateur pseudo-aléatoire déterministe
│   ├── game/
│   │   ├── actions.mjs          # Résolution des choix et fin de partie
│   │   ├── content.mjs          # Accès au contenu JSON
│   │   ├── context.mjs          # Horloge, saison, position et contexte courant
│   │   ├── route-generation.mjs # Variantes du scénario procédural
│   │   ├── network-plan.mjs     # Plan, progression et chemins réseau
│   │   ├── inventory.mjs        # Sac, poids, volume et consommables
│   │   ├── time.mjs             # Temps, survie, journée et sommeil
│   │   ├── walking.mjs          # Vitesse, marche et extension du réseau
│   │   ├── incidents.mjs        # Risques, blessures et incidents
│   │   ├── network-events.mjs   # Choix aux carrefours et aléas des tronçons
│   │   ├── demo-events.mjs      # Événements fixes du scénario de démonstration
│   │   ├── arrival-event.mjs    # Événement commun d’arrivée
│   │   ├── context-events.mjs   # Contexte et sélection d'événements JSON
│   │   ├── event-catalog.mjs    # Interpréteur des règles du catalogue JSON
│   │   ├── event-effects.mjs    # Effets génériques et événements horaires
│   │   ├── events.mjs           # Façade publique du domaine événementiel
│   │   └── session.mjs          # Création et initialisation d'une partie
│   ├── network/
│   │   └── trail-network.mjs    # Graphe BD TOPO, WFS, géocodage et altimétrie
│   ├── map/
│   │   ├── maplibre.mjs         # Import MapLibre, CSS et configuration du worker
│   │   ├── network-map.mjs      # Carte et couches GeoJSON
│   │   └── ign.mjs              # Couches IGN (GPX : network/gpx.mjs, traversées : game/offtrail.mjs)
│   └── ui/
│       ├── setup.mjs            # Préparation, formulaires et écouteurs
│       ├── game-render.mjs      # Affichage de l'état de jeu et des choix
│       └── inventory.mjs        # Profil, inventaire et notifications
├── webpack.config.cjs           # Build, règles CSS et webpack-dev-server
├── package.json                # Scripts et dépendances npm
├── tests/                       # Tests moteur, DOM et navigateur
└── docs/                         # Documentation de maintenance
```

## Démarrage de l'application

L'ordre est géré par le graphe d'import Webpack :

1. `index.html` charge `dist/game.bundle.js`.
2. Webpack a suivi les imports depuis `src/index.js` et a regroupé les modules ES, les fichiers JSON, les styles applicatifs, MapLibre et son worker.
3. `src/index.js` récupère les données dans `src/data/content.cjs`, expose les quelques alias de compatibilité sur `window`, puis appelle `initializeApp()`.
4. `src/main.mjs` construit `window.PasAPas` pour le diagnostic et appelle `wireEvents()` afin de brancher l'interface.
5. `window.PasAPasReady` passe à `true` quand l'initialisation est terminée.

Il n'y a plus de `bootstrap.js`, de chargement dynamique de scripts ni de préchargement manuel des JSON par `fetch`. Il ne faut donc pas ajouter de balise `<script>` séparée pour un module du jeu : ajouter un import depuis `src/index.js` ou depuis un module déjà dans son graphe.

## Installer, développer et construire

Prérequis : Node.js **20.9 ou supérieur** et npm.

```bash
npm install
npm run dev
```

`webpack-dev-server` sert le projet sur <http://localhost:8080>. Le bundle est compilé en mémoire ; les changements des modules importés (JavaScript, CSS, JSON) déclenchent une recompilation et un rechargement du navigateur. Il n'est pas nécessaire de lancer un serveur Python ni `build:watch` pour le développement quotidien.

Build de production :

```bash
npm run build
```

Le bundle est généré dans `dist/`. Ce répertoire est ignoré par Git et ne doit pas être édité manuellement. Pour compiler en continu sans serveur HTTP, la commande `npm run build:watch` reste disponible.

## Point d'entrée et compatibilité

`src/index.js` est le seul point d'entrée Webpack. Il importe directement :

- les données agrégées par `src/data/content.cjs` ;
- le moteur de graphe `TrailNetwork` depuis `src/network/trail-network.mjs` ;
- le catalogue `PasEvents` depuis `src/game/event-catalog.mjs` ;
- MapLibre depuis `src/map/maplibre.mjs` ;
- `initializeApp()` depuis `src/main.mjs` ;
- `styles.css` et la feuille de style MapLibre.

`src/data/content.cjs` centralise les `require()` des trois JSON. Cette petite façade CommonJS est volontaire : Webpack sait empaqueter les JSON et les tests Node peuvent les charger sans dépendre de la syntaxe d'import JSON propre aux versions récentes de Node.

Les modules de l'application importent directement `TrailNetwork` et `PasEvents` là où ils en ont besoin. Les propriétés `window.TrailNetwork`, `window.PasEvents`, `window.PasAPasData` et `window.maplibregl` sont conservées uniquement pour les outils de diagnostic, les tests navigateur et la compatibilité ; ne pas les utiliser comme mécanisme de dépendance entre modules.

## Responsabilités des domaines

### `core/`

- `state.mjs` expose l'unique objet mutable `appState`. Il regroupe l'état de partie, les réglages de préparation et l'état de la carte.
- `dom.mjs` centralise les sélecteurs, le formatage et l'échappement HTML.
- `random.mjs` centralise le générateur pseudo-aléatoire de la partie. Utiliser `random()` plutôt que `Math.random()` pour que les scénarios restent reproductibles avec une même graine.

### `game/`

Les modules de jeu sont regroupés par domaine. Un changement d'inventaire devrait rester dans `inventory.mjs`, une règle de marche dans `walking.mjs`, un incident dans `incidents.mjs`, etc. Les dépendances se déclarent au début du fichier avec des imports nommés.

Le sous-domaine événementiel est séparé en responsabilités :

- `network-events.mjs` : carrefours du réseau réel, choix d'itinéraires et aléas des tronçons ;
- `demo-events.mjs` : étapes fixes de la démo et fin de journée ;
- `arrival-event.mjs` : événement de fin d'itinéraire commun aux modes démo et réseau ;
- `context-events.mjs` : construction du contexte transmis au catalogue et sélection des événements ;
- `event-catalog.mjs` : validation, interprétation des conditions et tirage pondéré depuis `data/events.json` ;
- `event-effects.mjs` : application des effets décrits dans les choix et événements horaires.

`events.mjs` ne contient que des réexports de compatibilité. Pour une nouvelle dépendance dans le moteur, préférer l'import du sous-module précis plutôt que d'ajouter un import global à cette façade.

### `network/`

`trail-network.mjs` concentre le graphe pédestre BD TOPO et les appels WFS, géocodage et altimétrie. Il s'agit d'un module ES isolé de l'interface. Les tests réseau l'importent directement, sans démarrer le navigateur.

### `map/`

- `maplibre.mjs` est le seul point d'import de la dépendance npm MapLibre. Il configure le worker via `setWorkerUrl()` et importe sa feuille de style.
- `network-map.mjs` crée la carte et synchronise ses sources et couches avec l'état du jeu.
- `ign.mjs` gère les couches IGN.

MapLibre est une dépendance npm (`maplibre-gl`), pas un dossier de fichiers vendored. Webpack traite sa CSS et émet le worker dans `dist/` ; ne pas recopier ces fichiers manuellement.

### `ui/`

- `setup.mjs` orchestre la préparation et relie les interactions du DOM aux fonctions de domaine.
- `game-render.mjs` affiche l'état de la partie et les choix disponibles.
- `inventory.mjs` gère les panneaux d'inventaire, le profil, les notifications et les éléments liés au sac.

Les règles de simulation ne devraient pas être ajoutées dans les modules `ui/` : l'interface appelle les fonctions de `game/` et affiche leur résultat.

## Conventions de maintenance

- **Contenu avant code** : un changement de texte, de poids d'événement, d'option ou de valeur de sac doit d'abord être recherché dans `data/*.json`.
- **Petit module, responsabilité claire** : ajouter une fonction au domaine qui la possède déjà. Créer un nouveau module lorsqu'une responsabilité commence à devenir autonome, puis importer explicitement ses fonctions.
- **Pas de dépendance cachée** : éviter d'accéder à une variable d'un autre module sans import ou à un nouvel état global.
- **Identifiants stables** : ne pas renommer un identifiant d'événement ou d'objet déjà utilisé dans une partie ou un scénario.
- **Hasard reproductible** : utiliser le générateur fourni dans `core/random.mjs` pour les tirages de simulation.
- **Régression couverte** : ajouter un test ciblé pour toute nouvelle règle de sélection, de déplacement, de survie ou d'incident.
- **JSON valides** : lancer `npm test` après une modification de contenu ou de règle.

## Tests

```bash
npm test            # build Webpack puis tests du réseau, du catalogue, de l'entrée et des boucles
npm run test:dom    # scénarios jsdom (intégration, jeu libre, blessures, etc.)
```

Le test navigateur réel nécessite Selenium et Firefox ou Chrome ; voir `tests/browser/`. Il démarre lui aussi `webpack-dev-server`, avec un middleware Node activé par `PAS_TEST_TILES=1` qui sert les fausses tuiles IGN. Pour travailler sur l'application, utiliser `npm run dev`.

## Dépendances et état partagé

`appState` est un objet singleton importé depuis `core/state.mjs`. Il permet de partager les valeurs qui étaient auparavant des variables globales dans l'ancien moteur monolithique, sans réintroduire un grand nombre de globals dans `window`.

Quelques dépendances se croisent encore entre domaines (choix, marche, incidents, temps et rendu), héritage du moteur initial. Le graphe d'import a été conçu pour que les fonctions de ces domaines soient appelées après l'initialisation du bundle : éviter d'appeler une fonction importée au niveau supérieur d'un module si elle déclenche un autre domaine.

Les prochains découpages éventuels devraient viser les parties les plus denses de `trail-network.mjs` (géocodage, chargement WFS, graphe et planification) sans modifier le contrat fonctionnel du moteur en une seule fois.
