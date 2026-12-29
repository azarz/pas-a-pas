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
  console.log('Recalage GPX : OK');
})().catch(error => { console.error(error); process.exit(1); });
