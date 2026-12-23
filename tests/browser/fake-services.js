/* Services IGN simulés pour le test navigateur : géocodeur, WFS (syntaxe URN lat/lon uniquement), altimétrie. */
(() => {
  const LON0 = -0.60, LAT0 = 43.00; let uid = 0;
  const pt = (i, j) => [LON0 + i * 0.004, LAT0 + j * 0.003];
  const feat = (n, c) => ({ type: 'Feature', id: 'F' + (++uid), properties: { cleabs: 'TR' + String(uid).padStart(6, '0'), nature: n, position_par_rapport_au_sol: '0' }, geometry: { type: 'LineString', coordinates: c } });
  const FEATS = [];
  for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) { FEATS.push(feat('Route à 1 chaussée', [pt(i, j), pt(i, j + 1)])); FEATS.push(feat('Route à 1 chaussée', [pt(j, i), pt(j + 1, i)])); }
  const w = [pt(0, 3), pt(0, 5), pt(0, 7), pt(0, 9)], e = [pt(3, 3), pt(3, 5), pt(3, 7), pt(3, 9)];
  for (let k = 0; k < 3; k++) { FEATS.push(feat('Sentier', [w[k], w[k + 1]])); FEATS.push(feat('Chemin', [e[k], e[k + 1]])); }
  FEATS.push(feat('Sentier', [pt(0, 9), pt(1, 9.2), pt(2, 9.2), pt(3, 9)]));
  FEATS.push(feat('Sentier', [pt(1, 9.2), pt(1, 10)]));
  // Long sentier vers l'est (≈ 19 km), pour que le jeu libre ait de quoi se prolonger.
  for (let i = 3; i < 60; i++) FEATS.push(feat('Sentier', [pt(i, 0), pt(i + 1, 0)]));
  for (let i = 6; i < 58; i += 6) FEATS.push(feat('Sentier', [pt(i, 0), pt(i, 1.2)]), feat('Sentier', [pt(i, 1.2), pt(i + 2, 1.2)]), feat('Sentier', [pt(i + 2, 1.2), pt(i + 2, 0)]));
  const json = body => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  const realFetch = window.fetch.bind(window);
  window.fetch = async (url, init = {}) => {
    const u = new URL(String(url), location.href); const p = u.searchParams;
    if (u.pathname.includes('geocodage')) {
      const q = (p.get('q') || '').toLowerCase();
      if (p.get('index') === 'address' && q.includes('bedous')) return json({ features: [{ geometry: { coordinates: [LON0, LAT0] }, properties: { city: 'Bedous', context: '64, Pyrénées-Atlantiques', score: .9 } }] });
      return json({ features: [] });
    }
    if (u.hostname === 'data.geopf.fr' && u.pathname.includes('wfs')) {
      if (p.get('REQUEST') === 'GetCapabilities') return new Response('', { status: 503 });
      if (p.get('SRSNAME') !== 'urn:ogc:def:crs:EPSG::4326') return json({ type: 'FeatureCollection', features: [] });
      const [s, wst, n, ea] = p.get('BBOX').split(',').slice(0, 4).map(Number);
      const inBox = c => c[0] >= wst && c[0] <= ea && c[1] >= s && c[1] <= n;
      return json({ type: 'FeatureCollection', features: FEATS.filter(f => f.geometry.coordinates.some(inBox)).map(f => ({ ...f, geometry: { ...f.geometry, coordinates: f.geometry.coordinates.map(c => [c[1], c[0]]) } })) });
    }
    if (u.hostname === 'data.geopf.fr' && u.pathname.includes('altimetrie')) {
      const lats = JSON.parse(init.body).lat.split('|').map(Number);
      return json({ elevations: lats.map(la => 400 + (la - LAT0) / 0.003 * 130) });
    }
    return realFetch(url, init);
  };
  window.PAS_TILE_URL = location.origin + '/_tiles/{z}/{x}/{y}.png';
  window.__errs = [];
  window.addEventListener('error', e => window.__errs.push(String(e.message)));
  const ce = console.error.bind(console); console.error = (...a) => { window.__errs.push(a.map(String).join(' ')); ce(...a); };
})();
