const assert = require('assert');
(async () => {
  const { TrailNetwork } = await import('../src/network/trail-network.mjs');
  const { parseGpx, resample, matchTrace } = await import('../src/network/gpx.mjs');
  const way = coords => ({ type: 'Feature', properties: { nature: 'Sentier' }, geometry: { type: 'LineString', coordinates: coords } });
  // Deux sentiers disjoints, reliés seulement par un long détour au nord.
  TrailNetwork.buildFromFeatures([way([[0, 45], [0.005, 45]]), way([[0.01, 45], [0.015, 45]]), way([[0.005, 45], [0.005, 45.004], [0.01, 45.004], [0.01, 45]])]);
  const xml = `\uFEFF <?xml version="1.0"?><g:gpx><g:trk><g:trkseg>${[[0.0002, 45], [0.005, 45], [0.01, 45], [0.0148, 45]].map(([lon, lat]) => `<g:trkpt lat='${lat}' lon='${lon}'/>`).join('')}</g:trkseg></g:trk></g:gpx>`;
  const { points } = parseGpx(xml);
  assert.strictEqual(points.length, 4);
  const { path, offEdges } = matchTrace(resample(points));
  assert.strictEqual(offEdges.length, 1);
  assert(offEdges[0].distance > 300 && offEdges[0].distance < 450);
  assert(path.edgeIds.includes(offEdges[0].id));
  const detour = TrailNetwork.shortestPath(offEdges[0].from, offEdges[0].to, 'time');
  assert(detour && !detour.edgeIds.includes(offEdges[0].id));
  // Chemin droit bordé d'impasses, GPS bruité : aucun zigzag, longueur fidèle, aller-retour conservé.
  const features = [];
  for (let i = 0; i < 40; i++) {
    const x = i * 0.0005;
    features.push(way([[x, 46], [x + 0.0005, 46]]), way([[x, 46], [x, 46.0002]]));
  }
  TrailNetwork.buildFromFeatures(features);
  const noisy = Array.from({ length: 41 }, (_, i) => [i * 0.0005, 46 + Math.sin(i * 2.3) * 0.00012, null]);
  const one = matchTrace(resample(noisy));
  assert.strictEqual(one.offEdges.length, 0);
  assert.strictEqual(new Set(one.path.edgeIds).size, one.path.edgeIds.length);
  assert(Math.abs(one.path.distance - 1550) < 80, `longueur ${one.path.distance}`);
  TrailNetwork.buildFromFeatures(features);
  const back = matchTrace(resample([...noisy, ...[...noisy].reverse()]));
  assert(Math.abs(back.path.distance - 3100) < 160, `aller-retour ${back.path.distance}`);
  console.log('Recalage GPX : OK');
})().catch(error => { console.error(error); process.exit(1); });
