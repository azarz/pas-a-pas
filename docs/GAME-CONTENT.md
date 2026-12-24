# Modifier les autres données du jeu

Les données statiques et valeurs d'équilibrage sont dans `data/game-content.json`. Les lieux de secours du géocodeur sont dans `data/places.json`. Ces fichiers sont importés par `src/data/content.cjs`, puis intégrés au bundle par Webpack. Pendant le développement, `webpack-dev-server` relance automatiquement la compilation lorsqu'un JSON importé change.

## `data/game-content.json`

### Itinéraire de démonstration — `demoRoute`

Chaque point comprend notamment :

- `id` : identifiant technique stable ; certains identifiants sont utilisés par les scénarios procéduraux ;
- `name`, `short`, `description` : textes affichés ;
- `altitude`, `km`, `day` : données du profil de marche ;
- `forest`, `shelter`, `exposure` : propriétés utilisées par les événements et les conditions du terrain.

La route de démonstration est un scénario de repli / découverte. Le mode réseau réel planifie ses itinéraires à partir des données BD TOPO IGN et ne lit pas cette route.

### Profils journaliers — `demoProfileDays`

Objet indexé par jour (`"1"`, `"2"`, `"3"`), avec les libellés, altitudes, dénivelés et distances affichés dans le profil de la démonstration. Garder les clés cohérentes avec les jours du scénario.

### Sacs — `packs`

Chaque clé (`light`, `balanced`, `comfort`) correspond à la valeur `data-pack` du bouton de préparation dans `index.html`.

| Champ | Signification |
|---|---|
| `name` | Nom affiché. |
| `capacity` | Volume du sac en litres. |
| `targetWeight` | Poids cible de l'équipement chargé, hors eau et consommables calculés à part. |
| `water` | Quantité initiale d'eau en ml. |
| `food` | Nombre initial de rations / unités de nourriture. |
| `extras` | Paramètre de contenu conservé pour le profil du sac. |

Pour ajouter un pack, ajouter une entrée dans `packs` et un bouton correspondant dans `index.html` (`data-pack="<clé>"`). Vérifier ensuite le poids et le volume calculés dans l'inventaire.

### Équipement — `baseItems`

Objets présents quel que soit le sac. Chaque objet utilise :

- `id` (stable), `name`, `category` ;
- `weight` en kg et `volume` en litres ;
- `slot` (`quick`, `side`, `top`, `main`) et `icon`.

Pour ajouter un emplacement, mettre aussi à jour `slotLabels` et les options du sélecteur d'emplacement dans `index.html`. Les objets consommables et l'eau ont des traitements spécifiques dans `src/game/inventory.mjs` ; ne pas leur attribuer un `type` sans vérifier `itemCurrentWeight`, `itemCurrentVolume` et les fonctions de consommation.

### Scénario procédural — `procedural`

Ces tables servent à varier les aléas de la route de démonstration :

- `nodeIds` : points dont les paramètres de segment sont variés ;
- `moods` : ambiances possibles ;
- `hazards` : tirages d'aléas par point. Les tables pondérées utilisent des objets `{ "value": "...", "weight": 1.0 }` ; les tables simples utilisent un tableau de chaînes où les doublons jouent le rôle de poids.

Les clés telles que `poey`, `bergout`, `lourtica`, `waterLine`, `hourquetReservoir`, `hourquetOccupancy`, `aydiusFountain` et `aydiusWorks` sont consommées par `generateProceduralRoute()` dans `src/game/route-generation.mjs` et par la logique de simulation. Ajouter une nouvelle valeur à une table existante est généralement sûr ; ajouter un nouveau point de scénario nécessite aussi de vérifier la logique qui l’interprète dans les modules `src/game/`.

### Réglages du jeu libre — `freePlay`

- `initialMarginKm` : rayon initial téléchargé autour du départ.
- `prefetchDistanceM` : distance à partir de laquelle le jeu demande les tuiles voisines.

Ce sont des paramètres opérationnels : une valeur trop faible peut provoquer des chargements trop fréquents, une valeur trop grande peut augmenter le volume de données téléchargées.

## `data/places.json`

Ce fichier contient le tableau `places` utilisé lorsque le service de géocodage IGN est indisponible. Chaque lieu comprend `name`, `subtitle`, `lon`, `lat` et `kind` (`ville` ou `poi`).

Les coordonnées sont des suggestions approximatives de secours, pas des points de navigation précis. Garder les valeurs en longitude / latitude WGS84 et vérifier les coordonnées avant d'ajouter un lieu.

## Validation

Après modification d'un fichier JSON :

```bash
node tests/content-data.cjs
npm test
```

Pour les modifications qui touchent un écran ou une mécanique en partie, compléter avec les tests jsdom (`npm run test:dom`).

## Effets de statut (`data/status-effects.json`)

- `modifiers` : `effort` et `walkTime` (multiplicateurs), `vulnerability` (ajout au risque d’accident), `perHour` (variation de jauges par heure éveillée).
- `trigger` : `{ gauge, above | below }`. Sans `chancePerHour`, l’effet dure tant que le seuil est franchi, ou jusqu’à `until` s’il est précisé. Avec `chancePerHour`, il est tiré au sort puis suit `recovery`.
- `recovery` : `hours` (heures éveillées) et/ou `nights` (nuits à l’abri) ; le premier terme atteint guérit.
- `source` + `levels` : effet lu dans une valeur de la partie (la blessure, `game.injury`).
- Dans un choix de `events.json` : `"status": [{ "id": "malade", "chance": 0.08 }]` pour subir, `"cure": [{ "id": "pied_abime" }]` pour soigner. Sans `chance`, l’effet est certain.
