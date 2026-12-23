# Ajouter et modifier des événements

Le catalogue se trouve dans [`../data/events.json`](../data/events.json). Il est importé par `src/data/content.cjs`, puis interprété par le module ES `src/game/event-catalog.mjs`. Le point d’entrée `src/index.js` assemble les deux avec Webpack.

L'objectif est qu'un nouvel événement ordinaire ne nécessite aucune modification de JavaScript. Le code est à toucher uniquement si l'on ajoute un nouveau type d'effet ou un nouvel opérateur de condition.

## Structure générale

Le fichier contient un objet racine :

```json
{
  "schemaVersion": 1,
  "description": "Catalogue des événements du jeu Pas à Pas.",
  "events": []
}
```

Chaque élément de `events` décrit un événement :

| Champ | Rôle |
|---|---|
| `id` | Identifiant stable et unique. Ne pas le renommer après publication : le moteur s'en sert pour éviter les répétitions rapprochées. |
| `contexts` | Terrains autorisés : `mountain`, `city`, `plain`. |
| `triggers` | `hourly` (tirage horaire) et/ou `encounter` (arrivée à un carrefour). |
| `weight` | Poids de tirage : nombre fixe ou expression décrite plus bas. Zéro signifie « impossible ». |
| `variants` | Contenu présenté au joueur. Chaque variante contient des conditions `whenAny` et un événement complet dans `event`. |

Le moteur fait d'abord le filtre contextes/déclencheurs, puis calcule les poids positifs, évite si possible les événements récents et effectue un tirage pondéré déterministe.

## Exemple minimal : un événement sans variantes

Copier cette structure dans le tableau `events` :

```json
{
  "id": "p-pause-ombre",
  "contexts": ["plain"],
  "triggers": ["hourly"],
  "weight": 0.8,
  "variants": [
    {
      "whenAny": [{}],
      "event": {
        "tag": "PAUSE · OMBRE",
        "title": "Un arbre offre un peu d'ombre",
        "description": "Après plusieurs minutes au soleil, un grand arbre borde le chemin.",
        "choices": [
          {
            "label": "S'asseoir quelques minutes",
            "detail": "Récupérer avant de repartir.",
            "meta": "pause · 10 min",
            "action": "event_effect",
            "minutes": 10,
            "effort": 0,
            "fx": {
              "add": {
                "mental": -4,
                "medium": 3
              }
            },
            "feedback": "La pause fait du bien.",
            "journal": "Pause à l'ombre."
          },
          {
            "label": "Continuer à marcher",
            "detail": "Garder le rythme.",
            "meta": "marche · 20 min",
            "action": "event_effect",
            "minutes": 20,
            "effort": 8,
            "walk": 1,
            "fx": {},
            "feedback": "Tu reprends ta marche.",
            "journal": "Passage sous un arbre."
          },
          {
            "label": "Ne pas s'arrêter",
            "detail": "Poursuivre sans ralentir.",
            "meta": "aucun effet · 1 min",
            "action": "event_effect",
            "minutes": 1,
            "effort": 0,
            "fx": {},
            "feedback": "Tu continues.",
            "journal": "Pause ignorée."
          }
        ]
      }
    }
  ]
}
```

`whenAny: [{}]` signifie que cette variante est toujours valable. Un événement doit avoir un `id` unique, au moins un contexte, au moins un déclencheur et au moins une variante.

## Poids conditionnels

`weight` accepte une constante ou une expression sous forme de tableau JSON. Le premier élément du tableau indique l'opération. Les chaînes qui commencent par `$` lisent une propriété du contexte.

Exemple : rendre une fontaine plus probable quand les gourdes sont presque vides :

```json
"weight": [
  "add",
  1,
  ["if", ["lt", "$waterMl", 800], 1.6, 0],
  ["if", ["lt", "$g.hydration", 55], 1, 0]
]
```

Opérateurs disponibles :

| Expression | Signification |
|---|---|
| `["if", condition, valeurSiVrai, valeurSinon]` | Condition. |
| `["and", a, b, ...]`, `["or", a, b, ...]`, `["not", a]` | Logique booléenne. |
| `["eq", a, b]`, `["neq", a, b]` | Égalité / différence stricte. |
| `["gt", a, b]`, `["gte", a, b]`, `["lt", a, b]`, `["lte", a, b]` | Comparaisons numériques. |
| `["in", valeur, ["a", "b"]]` | Appartenance à une liste. |
| `["add", a, b, ...]` | Addition. |
| `["daytime"]` | De jour, entre 7 h et 19 h 30. |
| `["daytime", début, fin]` | De jour, dans l'intervalle `[début, fin[`. |
| `["mild"]` | Printemps, été ou automne. |
| `["wetGround"]` | Pluie, automne, hiver ou printemps. |
| `["altitude"]` | Altitude du contexte, avec une valeur de repli si elle est absente. |

Les valeurs utilisables dans les expressions sont notamment :

- `$kind`, `$trigger`, `$season`, `$hour`, `$night`, `$day` ;
- `$weather.rain`, `$weather.wind`, `$weather.heat`, `$weather.cold` ;
- `$waterMl`, `$foodCount`, `$packWeight`, `$altitude`, `$exposure`, `$forest`, `$km` ;
- `$g.global`, `$g.medium`, `$g.short`, `$g.satiety`, `$g.hydration`, `$g.mental`, `$g.urine`, `$g.stool`, `$g.heat`, `$g.cold`.

Les opérateurs sont interprétés par `src/game/event-catalog.mjs`. Pour en ajouter un, documenter son comportement et ajouter un test dans `tests/events.test.cjs`.

## Variantes de texte ou de choix

Une variante est choisie lorsque l'une des conditions de son tableau `whenAny` correspond au contexte :

```json
"variants": [
  {
    "whenAny": [
      { "kind": "city" }
    ],
    "event": {
      "tag": "RENCONTRE",
      "title": "Un passant te salue",
      "description": "La rencontre se déroule dans une rue animée.",
      "choices": []
    }
  },
  {
    "whenAny": [
      { "kind": "plain" },
      { "kind": "mountain" }
    ],
    "event": {
      "tag": "RENCONTRE",
      "title": "Un marcheur te salue",
      "description": "La rencontre a lieu sur un chemin.",
      "choices": []
    }
  }
]
```

Les champs pris en charge dans les conditions d'une variante sont `kind`, `season`, `forest`, `weather.rain`, `g.stool`, `altitude` et `random`. Une valeur simple signifie une égalité. Pour une comparaison, utiliser un objet :

```json
{ "g.stool": { "op": "gt", "value": 33 } }
```

Les opérateurs de comparaison disponibles dans ces conditions sont `gt`, `gte`, `lt`, `lte`, `eq` et `neq`. Une liste de valeurs signifie « l'une de ces valeurs ».

`altitude` utilise la valeur réelle du contexte ; si elle est absente, le moteur applique la même valeur de repli que la règle `["altitude"]` (1 100 m en montagne, 250 m ailleurs).

### Variantes aléatoires

Une condition `random` consomme une valeur du générateur pseudo-aléatoire de la partie. Le moteur ne consomme qu'une valeur pour construire l'événement :

```json
{ "random": { "op": "lt", "value": 0.4 } }
```

À réserver aux événements dont la structure change réellement au hasard. Pour une simple conséquence incertaine d'un choix, préférer `roll` (voir ci-dessous).

## Choix et effets

Chaque choix doit avoir `label`, `detail`, `meta`, `action`, `minutes` et `effort`.

Deux familles d'actions sont possibles :

1. Une action historique déjà gérée par `performChoice()` dans `src/game/actions.mjs` (par exemple `shelter`, `rest`, `eat`, `scenic_pause`, `wind_walk`). C'est utile pour réutiliser un comportement complexe déjà présent.
2. `event_effect`, l'action générique recommandée pour un nouvel effet simple. Les effets sont décrits en JSON dans `fx`.

Effets acceptés dans `fx` :

| Propriété | Effet |
|---|---|
| `add` | Ajoute ou retire des points à une jauge : `global`, `medium`, `short`, `satiety`, `hydration`, `mental`, `urine`, `stool`, `heat`, `cold`. |
| `set` | Fixe directement une jauge. |
| `relieve` | Soulage un tableau de besoins : `urine`, `stool`. |
| `sip` | Boit gratuitement la quantité indiquée (ml). |
| `drink` | Boit depuis les gourdes. |
| `fill` | Ajoute de l'eau aux gourdes (ml). |
| `eat` | `true` consomme une ration. |
| `give` | Ajoute un objet à l'inventaire. |
| `style` | Style d'effort : `rest`, `walk`, `hard` ou `shelter`. |

Exemple de choix avec une issue aléatoire :

```json
{
  "label": "Demander un peu d'eau",
  "detail": "La personne peut accepter ou refuser.",
  "meta": "demande · 5 min",
  "action": "event_effect",
  "minutes": 5,
  "effort": 0,
  "fx": {},
  "roll": {
    "p": 0.6,
    "fx": { "sip": 250, "add": { "mental": -2 } },
    "feedback": "La personne partage sa gourde.",
    "elseFx": { "add": { "mental": 2 } },
    "elseFeedback": "La personne n'a rien à offrir."
  },
  "journal": "Demande d'eau à un passant."
}
```

Autres propriétés facultatives d'un choix :

- `risk` : probabilité de base d'un incident ; `dangerous: true` active l'indication de risque dans l'interface.
- `walk` : vitesse relative pour les choix `event_effect` qui font avancer sur le réseau (1 = allure normale, 0.5 = demi-vitesse, 1.2 = allure rapide). Sans `walk`, le choix n'avance pas.
- `feedback` et `journal` : retour affiché au joueur et entrée de journal.

La propriété facultative `wx` au niveau de l'événement peut ajuster la météo (par exemple `label`, `icon`, `rain`, `heat`, `wind`, `cold`). Voir l'événement `m-storm` comme exemple.

## Ajouter un événement : procédure conseillée

1. Choisir un identifiant neuf, court et stable (`p-`, `m-`, `c-` pour aider à repérer le contexte n'est qu'une convention).
2. Ajouter le contexte et le ou les déclencheurs adaptés. Ne pas ajouter un événement de montagne à `plain` pour compenser une absence de contenu : la séparation des contextes est volontaire.
3. Définir un poids simple au début. Ajouter des conditions seulement si elles améliorent réellement le rythme ou la cohérence.
4. Ajouter une variante unique avec `whenAny: [{}]`, puis des variantes seulement lorsque le texte ou les options doivent changer.
5. Donner trois choix lisibles, dont au moins une option sans risque majeur. Vérifier les jauges et les effets.
6. Lancer `node tests/events.test.cjs`, puis `node tests/context-events.cjs` si `jsdom` est installé.

Conserver les identifiants déjà présents : ils sont utilisés pour l'historique anti-répétition. Préférer un nouvel identifiant à la réutilisation d'un ancien.
