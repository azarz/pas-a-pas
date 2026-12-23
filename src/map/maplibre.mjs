/**
 * Point d'import unique pour MapLibre GL JS.
 * Le worker est émis par Webpack et chargé depuis le bundle compilé.
 * Les tests d'intégration peuvent injecter une implémentation de remplacement.
 */
import * as installedMapLibre from 'maplibre-gl';
import { setWorkerUrl } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';

setWorkerUrl(new URL('maplibre-gl/dist/maplibre-gl-worker.mjs', import.meta.url).toString());

export const maplibregl = globalThis.window?.__PAS_TEST_MAPLIBRE__ || installedMapLibre;
