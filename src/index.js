/**
 * Entrée unique de l'application.
 * Webpack regroupe les modules, les styles et les données du jeu.
 */
import '../styles.css';
import APP_DATA from './data/content.cjs';
import { TrailNetwork } from './network/trail-network.mjs';
import { PasEvents } from './game/event-catalog.mjs';
import { maplibregl } from './map/maplibre.mjs';
import { initializeApp } from './main.mjs';

function showStartupError(error) {
  console.error('Démarrage de Pas à Pas impossible :', error);
  window.PasAPasReady = false;
  document.body.dataset.startupReady = 'false';
  document.body.dataset.startupError = 'true';
  const status = document.querySelector('#network-setup-status');
  if (status) {
    status.textContent = `Le jeu n’a pas pu démarrer. ${error?.message || error}`;
    status.classList.add('error');
  }
}

try {
  // Les données sont importées par Webpack : aucun préchargement HTTP ni script injecté.
  window.PasAPasData = APP_DATA;

  // API de compatibilité pour les outils de diagnostic et les anciens tests.
  window.TrailNetwork = TrailNetwork;
  window.PasEvents = PasEvents;
  window.maplibregl = maplibregl;

  initializeApp();
  window.PasAPasReady = true;
  document.body.dataset.startupReady = 'true';
} catch (error) {
  showStartupError(error);
}
