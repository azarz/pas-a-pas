/**
 * Événements de la randonnée de démonstration : étapes scénarisées et arrivée.
 */
import { appState } from '../core/state.mjs';
import { fmt } from '../core/dom.mjs';
import { ROUTE } from './content.mjs';
import { clockFromMinute, clockString, currentNode, dayNumber, isNight, minutesUntilSunset, objectiveLabel, objectiveTargetIndex, sunsetMinute, terrainKindNow } from './context.mjs';
import { varyRouteChoices } from './route-generation.mjs';
import { makeNetworkJunctionEvent } from './network-events.mjs';
import { makeArrivalEvent } from './arrival-event.mjs';


function makeNodeEvent() {
  if (appState.game.network?.enabled) return makeNetworkJunctionEvent();
  const node = currentNode();
  const day = dayNumber();
  const isEnd = appState.game.nodeIndex >= objectiveTargetIndex();
  if (isEnd) return makeArrivalEvent();
  if (appState.game.nodeIndex === 0) {
    return {
      type: 'junction', kicker: 'DÉPART · CHOIX D’ITINÉRAIRE', tag: 'PREMIER EMBRANCHEMENT',
      title: 'Le sentier quitte le village',
      description: 'Le sac est prêt, les premières pentes se dessinent au-dessus de la vallée. Le balisage propose une montée régulière par Poey ; une ancienne sente coupe plus directement dans la pente.',
      context: 'La journée est longue. Économiser ses forces maintenant peut éviter de payer l’addition plus haut.',
      choices: varyRouteChoices([
        { label: 'Suivre le chemin balisé par Poey', detail: 'Une montée progressive à travers les pâturages et les lisières.', meta: '2,4 km · ~1 h 05', action: 'travel', target: 1, minutes: 65, effort: 18, risk: 0.02 },
        { label: 'Prendre l’ancienne sente directe', detail: 'Plus courte, mais raide, ravinée et peu lisible. Risque de chute.', meta: 'raccourci · ~45 min', action: 'shortcut', target: 2, minutes: 45, effort: 30, risk: 0.28, dangerous: true, forceOnMental: true },
        { label: 'S’asseoir et contrôler le sac', detail: 'Ajuster les bretelles et prendre un temps pour souffler avant la montée.', meta: 'pause · 15 min', action: 'rest', minutes: 15, effort: 0 }
      ], node.id)
    };
  }
  const routeEvents = {
    poey: {
      title: 'À la lisière de Poey', description: 'Les pâturages s’effacent derrière toi. Plusieurs sentes se rejoignent près d’un petit replat, avant que la pente ne se redresse vers le Soum.', context: 'Le terrain devient plus ouvert. Le soleil peut taper fort en milieu de journée.',
      choices: [
        { label: 'Continuer sur le sentier principal', detail: 'La montée est longue mais le chemin reste lisible.', meta: '3,6 km · ~1 h 45', action: 'travel', target: 2, minutes: 105, effort: 28, risk: 0.04 },
        { label: 'Couper par une sente raide', detail: 'Gain de temps incertain, pierres instables et pente soutenue.', meta: 'raccourci · ~1 h 10', action: 'shortcut', target: 2, minutes: 70, effort: 39, risk: 0.2, dangerous: true },
        { label: 'Faire une pause à l’ombre', detail: 'S’asseoir quelques minutes au bord de la forêt.', meta: 'pause · 20 min', action: 'rest', minutes: 20, effort: 0 }
      ]
    },
    bergout: {
      title: 'Au Soum de Bergout', description: 'Le panorama s’ouvre sur la vallée d’Aspe. Le chemin continue vers la cabane de Bergout, où tu pourras t’abriter pour la nuit.', context: 'Attention : le bac parfois présent au Soum peut être vide. Ne compte pas dessus pour refaire les réserves.',
      choices: [
        { label: 'Rejoindre la cabane de Bergout', detail: 'Un court passage exposé, puis un emplacement de bivouac près de la cabane.', meta: '0,1 km · ~15 min', action: 'travel', target: 3, minutes: 15, effort: 5, risk: 0.02 },
        { label: 'Chercher le bac d’eau', detail: 'Le bac peut être à sec ; l’exploration ne garantit aucun ravitaillement.', meta: 'recherche · 20 min', action: 'search_dry_tank', minutes: 20, effort: 3 },
        { label: 'S’installer à l’abri du vent', detail: 'Faire une pause avant la fin de journée.', meta: 'pause · 20 min', action: 'rest_sheltered', minutes: 20, effort: 0 }
      ]
    },
    'bergout-hut': {
      title: 'La cabane de Bergout', description: 'La première journée s’achève. La cabane offre un abri rudimentaire, mais il n’y a pas de source fiable sur ce secteur. Il faut préserver l’eau restante.', context: 'La lumière décline. Un bivouac réussi permet de récupérer, mais dormir dehors sans protection dans le froid peut devenir dangereux.',
      choices: [
        { label: 'Monter le bivouac près de la cabane', detail: 'Emplacement plutôt abrité. Une bonne nuit remettra une partie des réserves à niveau.', meta: 'installation + nuit', action: 'camp', shelter: 0.92 },
        { label: 'Chercher un emplacement plus abrité', detail: 'Quelques minutes de repérage dans les replis du terrain.', meta: 'repérage · 25 min', action: 'search_camp', minutes: 25, effort: 2 },
        { label: 'Continuer malgré la fatigue', detail: 'Tenter de gagner du terrain de nuit : visibilité et appuis dégradés.', meta: 'déconseillé · 50 min', action: 'night_push', minutes: 50, effort: 35, risk: 0.3, dangerous: true }
      ]
    },
    lourd: null,
    court: null,
    'lourtica': {
      title: 'La piste des Lourtica', description: 'La forêt enveloppe le sentier. La pente se calme par endroits et l’ombre apporte un peu de fraîcheur après les passages ouverts.', context: 'La forêt protège du soleil, mais les racines humides peuvent rendre les appuis glissants.',
      choices: [
        { label: 'Poursuivre sur la piste forestière', detail: 'Un chemin plus régulier pour rejoindre les hauteurs.', meta: '2,7 km · ~1 h 05', action: 'travel', target: 5, minutes: 65, effort: 19, risk: 0.03 },
        { label: 'Ralentir et ménager les genoux', detail: 'Adopter un pas court sur les racines et les dévers.', meta: '2,7 km · ~1 h 25', action: 'travel', target: 5, minutes: 85, effort: 13, risk: 0.01 },
        { label: 'Pause assise sous les arbres', detail: 'Récupérer l’endurance à moyen terme.', meta: 'pause · 25 min', action: 'rest', minutes: 25, effort: 0 }
      ]
    },
    'water-line': {
      title: 'Un tuyau sous le chemin', description: 'Un petit tuyau débouche sous le sentier. L’eau coule faiblement. C’est une occasion de refaire une partie des réserves, sans garantie sanitaire.', context: 'Dans une randonnée réelle, une eau de source non traitée doit être considérée avec prudence.',
      choices: [
        { label: 'Filtrer et remplir les gourdes', detail: 'Prendre le temps de filtrer et de refaire les niveaux.', meta: 'ravitaillement · 20 min', action: 'fill_water', minutes: 20, effort: 0 },
        { label: 'Boire un peu et repartir', detail: 'Une courte halte, sans remplir toutes les gourdes.', meta: 'boire · 5 min', action: 'drink_source', minutes: 5, effort: 0 },
        { label: 'Continuer vers Hourquet', detail: 'Poursuivre le chemin vers la cabane et son réservoir.', meta: '1,8 km · ~50 min', action: 'travel', target: 6, minutes: 50, effort: 15, risk: 0.03 },
        { label: 'Ne pas utiliser cette eau', detail: 'Rester sur le sentier et garder les réserves disponibles.', meta: 'aucune pause', action: 'skip_source', minutes: 0, effort: 0 }
      ]
    },
    'hourquet': {
      title: 'La cabane de Hourquet', description: 'Tu arrives dans un site ouvert, entouré de sommets. La cabane et un réservoir d’eau en font un point de bivouac intéressant avant la longue descente du troisième jour.', context: 'Le dernier jour est le plus long : il faudra préserver les jambes pour une longue descente vers Aydius et Bedous.',
      choices: [
        { label: 'S’installer pour la nuit', detail: 'Bivouac abrité et ravitaillement en eau.', meta: 'installation + nuit', action: 'camp', shelter: 0.96 },
        { label: 'Faire le plein avant le bivouac', detail: 'Remplir les gourdes au réservoir, puis monter le camp.', meta: 'eau + nuit', action: 'fill_water_camp', shelter: 0.96 },
        { label: 'Rester éveillé pour observer le ciel', detail: 'Un moment calme, mais une récupération plus courte.', meta: 'pause · 30 min', action: 'stargaze', minutes: 30, effort: 0 }
      ]
    },
    'aydius': {
      title: 'Une halte à Aydius', description: 'Le sentier rejoint les maisons et les granges du village. Tu peux te poser un instant avant le dernier tronçon en direction de Bedous.', context: 'La grande descente a sollicité les genoux. Une courte récupération est bienvenue.',
      choices: [
        { label: 'Repartir vers Bedous', detail: 'Dernier tronçon de la boucle, alternant sentier et petites routes.', meta: '5,4 km · ~1 h 45', action: 'travel', target: 8, minutes: 105, effort: 17, risk: 0.03 },
        { label: 'Faire une halte au village', detail: 'S’asseoir, boire et réduire la fatigue mentale.', meta: 'pause · 25 min', action: 'rest', minutes: 25, effort: 0 },
        { label: 'Chercher de l’eau', detail: 'Faire le plein si une fontaine est accessible.', meta: 'ravitaillement · 10 min', action: 'village_water', minutes: 10, effort: 0 }
      ]
    }
  };
  if (node.id === 'bergout-hut' && appState.game.lastCampNode === 'bergout-hut') {
    return { type: 'junction', kicker: 'JOUR 2 · DÉPART DU BIVOUAC', tag: 'REPRISE DU PARCOURS', title: 'Une nouvelle journée commence', description: 'La nuit est passée. Le sentier repart vers la forêt des Lourtica, puis vers le secteur de la source et la cabane de Hourquet.', context: 'La réserve d’eau doit couvrir la matinée : aucun point fiable n’est signalé autour de la cabane de Bergout.', choices: varyRouteChoices([
      { label: 'Partir vers la piste des Lourtica', detail: 'Descendre dans la forêt avant de reprendre de l’altitude.', meta: '3,4 km · ~1 h 20', action: 'travel', target: 4, minutes: 80, effort: 18, risk: 0.03 },
      { label: 'Prendre un petit-déjeuner', detail: 'Consommer une ration avant de reprendre le sentier.', meta: 'repas · 10 min', action: 'eat', minutes: 10, effort: 0 },
      { label: 'Faire une pause et vérifier l’eau', detail: 'Évaluer les réserves restantes avant le départ.', meta: 'pause · 10 min', action: 'rest', minutes: 10, effort: 0 }
    ], node.id) };
  }
  if (node.id === 'hourquet' && appState.game.lastCampNode === 'hourquet') {
    return { type: 'junction', kicker: 'JOUR 3 · GRANDE DESCENTE', tag: 'DERNIÈRE ÉTAPE', title: 'Le retour vers Aydius', description: 'Le troisième jour est le plus long. Le chemin descend fortement vers Aydius, puis rejoint Bedous par une succession de sentiers et de petites routes.', context: 'La descente sollicite les genoux. Une allure maîtrisée et des pauses courtes limitent les risques.', choices: varyRouteChoices([
      { label: 'Descendre tranquillement vers Aydius', detail: 'Garder des appuis sûrs et économiser les genoux.', meta: '10,2 km · ~3 h 30', action: 'travel', target: 7, minutes: 210, effort: 29, risk: 0.06 },
      { label: 'Partir à une allure soutenue', detail: 'Gagner du temps, avec davantage de fatigue et de contraintes articulaires.', meta: '10,2 km · ~2 h 50', action: 'travel', target: 7, minutes: 170, effort: 38, risk: 0.15, dangerous: true },
      { label: 'S’asseoir encore un peu', detail: 'Récupérer avant une longue descente.', meta: 'pause · 20 min', action: 'rest', minutes: 20, effort: 0 }
    ], node.id) };
  }
  if (routeEvents[node.id]) {
    const event = routeEvents[node.id];
    let choices = event.choices.map(choice => ({ ...choice }));
    let title = event.title;
    let description = event.description;
    let context = event.context;
    let kicker = `INTERSECTION · JOUR ${day}`;
    let tag = day === 1 ? 'VALLÉE D’ASPE' : `ÉTAPE ${day}`;

    // Les aléas d'intersection sont tirés une fois par passage et restent stables pendant les actions sur place.
    if (node.id === 'poey') {
      if (!appState.game.nodeHazards.poey) appState.game.nodeHazards.poey = appState.game.procedural.nodes.poey.hazard;
      if (appState.game.nodeHazards.poey === 'hunting') {
        title = 'Une chasse est signalée sur le chemin'; tag = 'ACCÈS MODIFIÉ'; kicker = 'INTERSECTION · CHASSE EN COURS';
        description = 'Un panneau temporaire signale une battue sur le tracé habituel. Le passage est déconseillé pendant l’opération ; une déviation plus longue est indiquée.';
        context = 'La fatigue mentale peut pousser à privilégier le raccourci le plus court, même s’il traverse la zone concernée.';
        choices = [
          { label: 'Suivre la déviation balisée', detail: 'Un détour plus long qui contourne la zone de chasse.', meta: 'détour · ~2 h 05', action: 'travel', target: 2, minutes: 125, effort: 24, risk: 0.03 },
          { label: 'Attendre la fin de la battue', detail: 'Faire une pause et vérifier si le chemin rouvre.', meta: 'attente · 1 h', action: 'wait_evening', minutes: 60, effort: 0 },
          { label: 'Couper par la sente directe', detail: 'Raccourci plus court, mais exposé et à proximité de la zone de chasse.', meta: 'raccourci risqué · ~1 h', action: 'shortcut', target: 2, minutes: 65, effort: 39, risk: 0.38, dangerous: true, forceOnMental: true }
        ];
      } else if (appState.game.nodeHazards.poey === 'badTrail') {
        title = 'Le chemin est mal entretenu'; tag = 'SENTIER DÉGRADÉ'; kicker = 'INTERSECTION · ÉTAT DU SENTIER';
        description = 'Des branches et des pierres encombrent le tracé. Le balisage reste visible, mais certains appuis sont instables.';
        context = 'Un détour par la sente ancienne paraît plus court, mais augmente nettement le risque de glissade.';
        choices = [
          { label: 'Progresser lentement sur le balisage', detail: 'Contourner les obstacles et garder trois points d’appui.', meta: 'prudence · ~2 h 10', action: 'travel', target: 2, minutes: 130, effort: 25, risk: 0.04 },
          { label: 'Prendre la sente courte', detail: 'Pente raide, terrain raviné et risque de chute.', meta: 'raccourci · ~1 h 15', action: 'shortcut', target: 2, minutes: 75, effort: 40, risk: 0.34, dangerous: true, forceOnMental: true },
          { label: 'Faire une pause avant la montée', detail: 'Reprendre ses esprits et vérifier les chaussures.', meta: 'pause · 20 min', action: 'rest', minutes: 20, effort: 0 }
        ];
      } else if (appState.game.nodeHazards.poey === 'washout') {
        title = 'Un ravinement coupe le sentier'; tag = 'SENTIER RAVINÉ'; kicker = 'INTERSECTION · ÉROSION';
        description = 'Les pluies récentes ont creusé une rigole dans le chemin. Le balisage propose de contourner la zone par une épaule herbeuse.';
        context = 'La traversée directe est courte, mais le sol meuble peut céder sous les pas.';
        choices = [
          { label: 'Contourner par l’épaule herbeuse', detail: 'Un léger détour sur un terrain plus stable.', meta: 'détour · 35 min', action: 'travel', target: 2, minutes: 135, effort: 27, risk: 0.035 },
          { label: 'Franchir le ravinement', detail: 'Passage direct à choisir seulement avec de bons appuis.', meta: 'direct · 25 min', action: 'shortcut', target: 2, minutes: 95, effort: 34, risk: 0.29, dangerous: true, forceOnMental: true },
          { label: 'Examiner le sol avant de décider', detail: 'Prendre quelques minutes pour repérer les zones portantes.', meta: 'repérage · 12 min', action: 'orient', minutes: 12, effort: 0 }
        ];
      } else if (appState.game.nodeHazards.poey === 'herd') {
        title = 'Un troupeau occupe le passage'; tag = 'ALÉA PASTORAL'; kicker = 'INTERSECTION · PATURAGE';
        description = 'Des brebis se regroupent dans un passage étroit. Le chien du berger surveille le troupeau et le chemin se libère par intermittence.';
        context = 'Rester calme et garder ses distances est préférable à une traversée précipitée.';
        choices = [
          { label: 'Attendre le passage du troupeau', detail: 'Laisser le berger déplacer les bêtes.', meta: 'attente · 20 min', action: 'pass_animals', minutes: 20, effort: 0 },
          { label: 'Contourner largement par la lisière', detail: 'Un détour hors du passage principal, sans approcher le troupeau.', meta: 'détour · 40 min', action: 'travel', target: 2, minutes: 145, effort: 28, risk: 0.04, distanceFactor: 1.12 },
          { label: 'Forcer le passage', detail: 'Risque de perturber le troupeau et de perdre l’équilibre.', meta: 'risqué · 15 min', action: 'shortcut', target: 2, minutes: 85, effort: 36, risk: 0.25, dangerous: true }
        ];
      }
    }
    if (node.id === 'lourtica') {
      if (!appState.game.nodeHazards.lourtica) appState.game.nodeHazards.lourtica = appState.game.procedural.nodes.lourtica.hazard;
      if (appState.game.nodeHazards.lourtica === 'bridge') {
        title = 'La passerelle est écroulée'; tag = 'OBSTACLE · PONT'; kicker = 'INTERSECTION · PASSAGE COUPÉ';
        description = 'Une passerelle en bois a cédé au-dessus du torrent. Le passage direct n’est plus possible ; un détour remonte dans la forêt.';
        context = 'Le franchissement improvisé est plus court, mais les rochers sont mouillés et les appuis peu sûrs.';
        choices = [
          { label: 'Suivre le détour en forêt', detail: 'Remonter par un chemin plus long mais stable.', meta: 'détour · ~1 h 35', action: 'travel', target: 5, minutes: 95, effort: 25, risk: 0.03 },
          { label: 'Tenter le franchissement près de la passerelle', detail: 'Rochers glissants et torrent rapide : risque de chute.', meta: 'court · ~1 h', action: 'shortcut', target: 5, minutes: 60, effort: 37, risk: 0.36, dangerous: true, forceOnMental: true },
          { label: 'Attendre et observer le torrent', detail: 'Prendre le temps de repérer un passage plus sûr.', meta: 'pause · 20 min', action: 'rest', minutes: 20, effort: 0 }
        ];
      } else if (appState.game.nodeHazards.lourtica === 'railing') {
        title = 'La rambarde du passage est abîmée'; tag = 'OBSTACLE · GARDE-CORPS'; kicker = 'INTERSECTION · PASSAGE EXPOSÉ';
        description = 'Le garde-corps d’un passage en dévers est endommagé. Le sentier est encore praticable, mais le vide est proche.';
        context = 'La voie directe est courte mais demande de bons appuis. Une variante forestière évite le passage exposé.';
        choices = [
          { label: 'Prendre la variante par la forêt', detail: 'Un détour plus long, avec un terrain moins exposé.', meta: 'détour · ~1 h 30', action: 'travel', target: 5, minutes: 90, effort: 23, risk: 0.03 },
          { label: 'Passer prudemment le long de la rambarde', detail: 'Ne pas s’appuyer sur le garde-corps endommagé.', meta: 'direct · ~1 h', action: 'shortcut', target: 5, minutes: 60, effort: 31, risk: 0.28, dangerous: true, forceOnMental: true },
          { label: 'S’asseoir et reprendre son calme', detail: 'Faire retomber la pression avant de décider.', meta: 'pause · 15 min', action: 'rest', minutes: 15, effort: 0 }
        ];
      } else if (appState.game.nodeHazards.lourtica === 'fallenTree') {
        title = 'Un arbre barre le chemin'; tag = 'OBSTACLE · CHABLIS'; kicker = 'INTERSECTION · FORÊT';
        description = 'Un arbre déraciné bloque le sentier. Une trace de contournement monte dans le sous-bois, mais elle est étroite.';
        context = 'Le contournement demande plus de temps ; passer sous le tronc expose à une mauvaise réception.';
        choices = [
          { label: 'Contourner par le sous-bois', detail: 'Suivre la trace visible et retrouver le balisage plus haut.', meta: 'détour · 30 min', action: 'travel', target: 5, minutes: 100, effort: 26, risk: 0.04, distanceFactor: 1.1 },
          { label: 'Passer sous le tronc', detail: 'Se baisser et franchir avec le sac : risque d’accrochage.', meta: 'direct · 15 min', action: 'shortcut', target: 5, minutes: 70, effort: 28, risk: 0.22, dangerous: true },
          { label: 'Déposer le sac et inspecter le passage', detail: 'Prendre le temps de choisir ses appuis.', meta: 'repérage · 10 min', action: 'orient', minutes: 10, effort: 0 }
        ];
      } else if (appState.game.nodeHazards.lourtica === 'mud') {
        title = 'La piste forestière est détrempée'; tag = 'TERRAIN · BOUE'; kicker = 'INTERSECTION · SOL GLISSANT';
        description = 'Une couche de boue recouvre les zones en dévers. Les bas-côtés sont plus fermes, mais étroits.';
        context = 'Un itinéraire prudent coûte quelques minutes mais limite les glissades.';
        choices = [
          { label: 'Suivre le bord ferme de la piste', detail: 'Allure lente et appuis courts.', meta: 'prudence · 35 min', action: 'travel', target: 5, minutes: 105, effort: 20, risk: 0.025 },
          { label: 'Couper par le talus', detail: 'Plus direct, mais la pente boueuse est instable.', meta: 'raccourci · 20 min', action: 'shortcut', target: 5, minutes: 65, effort: 32, risk: 0.27, dangerous: true, forceOnMental: true },
          { label: 'Nettoyer les semelles et repartir', detail: 'Retirer la boue accumulée sous les chaussures.', meta: 'pause · 8 min', action: 'check_gear', minutes: 8, effort: 0 }
        ];
      }
    }
    const proceduralNode = appState.game.procedural?.nodes?.[node.id];
    if (node.id === 'bergout' && proceduralNode?.hazard && proceduralNode.hazard !== 'none') {
      if (proceduralNode.hazard === 'crosswind') {
        title = 'Les rafales balayent la crête'; tag = 'ALÉA · VENT DE CRÊTE'; kicker = 'INTERSECTION · SOUM DE BERGOUT';
        description = 'Le vent accélère sur l’arête. Une variante descend légèrement sous le relief, tandis que le passage direct reste très exposé.';
        context = 'La variante abritée prend davantage de temps, mais réduit le refroidissement et le risque de déséquilibre.';
        choices = [
          { label: 'Contourner sous la crête', detail: 'Suivre une sente en léger contrebas, protégée des rafales.', meta: 'variante abritée', action: 'travel', target: 3, minutes: 25, effort: 7, risk: 0.025, distanceFactor: 1.16 },
          { label: 'Traverser directement le col', detail: 'Passage rapide, mais fortement exposé aux rafales.', meta: 'direct · risqué', action: 'shortcut', target: 3, minutes: 12, effort: 18, risk: 0.24, dangerous: true },
          { label: 'Attendre une accalmie', detail: 'Se protéger derrière un relief avant de repartir.', meta: 'pause · 15 min', action: 'rest_sheltered', minutes: 15, effort: 0 }
        ];
      } else if (proceduralNode.hazard === 'looseRock') {
        title = 'Des pierres roulent sous le sentier'; tag = 'ALÉA · PIERRES INSTABLES'; kicker = 'INTERSECTION · SOUM DE BERGOUT';
        description = 'Un petit couloir de pierres instables traverse la descente vers la cabane. Une sente herbeuse contourne le pierrier.';
        context = 'La fatigue des jambes et la précision des appuis déterminent le niveau de risque.';
        choices = [
          { label: 'Prendre la sente herbeuse', detail: 'Contourner le pierrier par une pente plus régulière.', meta: 'détour · 25 min', action: 'travel', target: 3, minutes: 25, effort: 8, risk: 0.02, distanceFactor: 1.14 },
          { label: 'Descendre dans le pierrier', detail: 'Passage direct, avec des pierres qui peuvent glisser.', meta: 'direct · 10 min', action: 'shortcut', target: 3, minutes: 10, effort: 17, risk: 0.22, dangerous: true },
          { label: 'Faire une pause avant la descente', detail: 'Relâcher les jambes et préparer les bâtons.', meta: 'pause · 12 min', action: 'rest', minutes: 12, effort: 0 }
        ];
      } else if (proceduralNode.hazard === 'flock') {
        title = 'Un troupeau traverse le versant'; tag = 'ALÉA PASTORAL'; kicker = 'INTERSECTION · ESTIVE';
        description = 'Un troupeau se déplace entre les replats. Le passage vers la cabane est momentanément encombré.';
        context = 'Le berger indique une petite variante qui évite de couper au milieu des bêtes.';
        choices = [
          { label: 'Suivre la variante indiquée', detail: 'Contourner le troupeau en restant à distance.', meta: 'détour · 20 min', action: 'travel', target: 3, minutes: 25, effort: 7, risk: 0.02, distanceFactor: 1.1 },
          { label: 'Attendre que le passage se libère', detail: 'Ne pas déranger les animaux.', meta: 'attente · 15 min', action: 'pass_animals', minutes: 15, effort: 0 },
          { label: 'Traverser au milieu du troupeau', detail: 'Passage déconseillé, qui risque de disperser les bêtes.', meta: 'risqué · 8 min', action: 'shortcut', target: 3, minutes: 8, effort: 9, risk: 0.18, dangerous: true }
        ];
      }
    }
    if (node.id === 'water-line' && proceduralNode) {
      if (proceduralNode.flow === 'dry') {
        title = 'Le tuyau est à sec'; tag = 'EAU · SOURCE TARIE'; kicker = 'INTERSECTION · POINT D’EAU';
        description = 'Le tuyau ne donne plus une goutte. Quelques traces humides indiquent qu’il a coulé récemment, mais il ne faut pas compter dessus.';
        context = 'Tu peux poursuivre vers Hourquet, où un réservoir est signalé, ou prendre le temps de réévaluer tes réserves.';
        choices = [
          { label: 'Poursuivre vers Hourquet', detail: 'Rejoindre le réservoir connu plus loin.', meta: '1,8 km · étape suivante', action: 'travel', target: 6, minutes: 50, effort: 15, risk: 0.03 },
          { label: 'Faire une pause et vérifier les réserves', detail: 'Évaluer l’eau restante avant de décider.', meta: 'pause · 10 min', action: 'rest', minutes: 10, effort: 0 },
          { label: 'Différer le ravitaillement et rejoindre Hourquet', detail: 'Poursuivre vers le réservoir connu, en surveillant strictement les réserves restantes.', meta: '1,8 km · ~50 min', action: 'travel', target: 6, minutes: 50, effort: 18, risk: 0.05, distanceFactor: 1.02 }
        ];
      } else if (proceduralNode.flow === 'weak') {
        description = 'Le tuyau coule au goutte-à-goutte. Il faudra patienter pour remplir les gourdes ; le débit est moins bon que prévu.';
        context = 'Le remplissage sera limité. Bois maintenant si tu en as besoin et conserve une marge pour la suite.';
        choices = event.choices.map(choice => ({ ...choice }));
        const fill = choices.find(choice => choice.action === 'fill_water');
        if (fill) { fill.minutes = 35; fill.meta = 'débit faible · 35 min'; fill.detail = 'Le remplissage prendra du temps et ne permettra peut-être pas de refaire toutes les réserves.'; }
      }
    }
    if (node.id === 'hourquet' && proceduralNode?.reservoir === 'low') {
      description = 'La cabane se trouve dans un site ouvert. Le niveau du réservoir est bas : il reste de l’eau, mais le remplissage sera limité.';
      context = 'Ne consomme pas toute ta marge avant la longue descente du lendemain.';
      choices = event.choices.filter(choice => choice.action !== 'fill_water_camp').map(choice => ({ ...choice }));
      choices.push({ label: 'Prélever un peu d’eau avant le bivouac', detail: 'Le réservoir est bas : quantité limitée.', meta: 'eau limitée + nuit', action: 'fill_water_camp', shelter: 0.96, waterLimit: 500 });
    }
    if (node.id === 'aydius' && proceduralNode) {
      if (proceduralNode.works === 'roadworks') {
        description = 'Des travaux occupent une partie de la sortie du village. Une déviation temporaire suit les petites rues avant de retrouver le chemin de Bedous.';
        context = 'La déviation ajoute quelques minutes, mais évite de marcher au milieu du chantier.';
        const onward = choices.find(choice => choice.action === 'travel' && choice.target === 8);
        if (onward) { onward.minutes += 15; onward.detail += ' Déviation temporaire dans le village.'; onward.meta += ' · travaux'; }
      }
      if (proceduralNode.fountain === 'dry') {
        const waterChoice = choices.findIndex(choice => choice.action === 'village_water');
        if (waterChoice >= 0) choices[waterChoice] = { label: 'Fontaine à sec', detail: 'La fontaine ne coule pas aujourd’hui ; mieux vaut préserver les réserves.', meta: 'aucun ravitaillement', action: 'skip_source', minutes: 3, effort: 0 };
      }
    }
    if (node.id === 'hourquet' && proceduralNode?.occupancy === 'occupied') {
      context += ' La cabane est déjà occupée : il faudra respecter l’espace des autres randonneurs.';
    }

    choices = varyRouteChoices(choices, node.id);
    if (!isNight() && node.id !== 'bedous' && node.id !== 'finish' && minutesUntilSunset() <= 180) {
      choices = choices.filter(choice => !['camp', 'fill_water_camp'].includes(choice.action));
      choices.push({ label: 'Attendre le coucher du soleil', detail: 'Se reposer ici jusqu’au crépuscule, sans déclencher d’événement intermédiaire.', meta: `jusqu’à ${clockFromMinute(sunsetMinute())}`, action: 'wait_sunset' });
    }
    return { type: 'junction', kicker, tag, title, description, context, choices };
  }
  const genericChoices = [
      { label: 'Continuer sur le chemin balisé', detail: 'Rester sur l’itinéraire préparé.', meta: 'étape suivante', action: 'travel', target: Math.min(appState.game.nodeIndex + 1, ROUTE.length - 1), minutes: 60, effort: 18, risk: 0.03 },
      { label: 'Faire une pause assise', detail: 'Récupérer l’endurance à moyen terme.', meta: 'pause · 20 min', action: 'rest', minutes: 20, effort: 0 },
      { label: 'Prendre le temps de s’orienter', detail: 'Consulter la carte et vérifier la suite du parcours.', meta: 'orientation · 10 min', action: 'orient', minutes: 10, effort: 0 }
    ];
  if (!isNight() && node.id !== 'bedous' && node.id !== 'finish' && minutesUntilSunset() <= 180) genericChoices.push({ label: 'Attendre le coucher du soleil', detail: 'Se reposer ici jusqu’au crépuscule, sans événement intermédiaire.', meta: `jusqu’à ${clockFromMinute(sunsetMinute())}`, action: 'wait_sunset' });
  return {
    type: 'junction', kicker: `INTERSECTION · JOUR ${day}`, tag: 'CHOIX DE SENTIER',
    title: `À l’approche de ${node.name}`, description: node.description,
    context: 'Observe le terrain et choisis ton allure. Un rythme régulier coûte moins cher qu’un effort brutal.',
    choices: genericChoices
  };
}

function makeEndOfDayEvent() {
  const node = currentNode();
  const choices = [];
  if (node.id === 'hourquet') {
    choices.push({ label: 'Remplir les gourdes puis bivouaquer', detail: 'Le réservoir permet de refaire les réserves avant la nuit.', meta: 'eau + installation', action: 'fill_water_camp', shelter: node.shelter });
  }
  const kind = terrainKindNow();
  if (kind === 'city') {
    choices.unshift({ label: 'Prendre une chambre dans un gîte ou un hôtel', detail: 'Un vrai lit, un repas chaud et de l’eau : la meilleure nuit possible.', meta: 'hébergement · nuit', action: 'inn' });
  }
  choices.push(
    { label: kind === 'city' ? 'Dormir discrètement dans un parc ou sous un porche' : 'Installer le bivouac ici', detail: 'Monter l’abri et récupérer jusqu’au lendemain.', meta: 'installation + nuit', action: 'camp', shelter: node.shelter },
    { label: 'Chercher un emplacement plus abrité', detail: 'Repérer un repli du terrain avant de s’arrêter.', meta: 'repérage · 25 min', action: 'search_camp', minutes: 25, effort: 2 },
    { label: 'Poursuivre encore 45 minutes', detail: 'Marcher dans la pénombre : la visibilité et les appuis se dégradent.', meta: 'risqué · 45 min', action: 'night_push', minutes: 45, effort: 34, risk: 0.22, dangerous: true }
  );
  return {
    type: 'endofday', kicker: 'FIN DE JOURNÉE · ' + clockString(), tag: 'CRÉPUSCULE',
    title: ({ city: 'La nuit tombe sur la ville', plain: 'Le jour décline sur la plaine' })[kind] || 'Le soleil passe derrière les crêtes',
    description: kind === 'city'
      ? 'Les lampadaires s’allument et les terrasses se vident. Une chambre est peut-être possible : sinon, il faudra trouver un coin discret.'
      : 'La journée de marche est terminée. Avant la nuit, il faut décider où dormir et comment protéger tes réserves.',
    context: 'La qualité du bivouac dépend du couvert, du relief, du vent et de la pluie. Prends aussi en compte la fatigue accumulée.',
    choices
  };
}


export { makeNodeEvent, makeEndOfDayEvent };
