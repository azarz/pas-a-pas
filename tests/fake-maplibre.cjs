/* Maquette minimale de MapLibre pour les tests jsdom (pas de WebGL dans jsdom) : elle enregistre ce que le jeu envoie.
   Le rendu réel est vérifié dans un vrai navigateur par tests/browser/smoke.py. */
function install(win) {
  const calls = [];
  class FakeMap {
    constructor(options) {
      this.options = options; this.sources = {}; this.layers = []; this.visibility = {}; this.zoom = 12; this.center = [-0.6, 43];
      this.touchZoomRotate = { disableRotation() {} }; this.dragRotate = { disable() {} };
      this.handlers = {}; FakeMap.last = this;
      setTimeout(() => (this.handlers.load || []).forEach(fn => fn()), 5);
    }
    on(name, fn) { (this.handlers[name] ||= []).push(fn); return this; }
    once(name, fn) { return this.on(name, fn); }
    addControl() {} resize() {} getContainer() { return { getBoundingClientRect: () => ({ width: 300, height: 300 }) }; }
    getCanvas() { return { clientWidth: 300, clientHeight: 300 }; }
    addSource(id, spec) { const source = { data: spec.data, setData(data) { this.data = data; this.updates = (this.updates || 0) + 1; } }; this.sources[id] = source; }
    getSource(id) { return this.sources[id]; }
    addLayer(layer, before) { const at = before ? this.layers.findIndex(l => l.id === before) : -1; if (at >= 0) this.layers.splice(at, 0, layer); else this.layers.push(layer); calls.push(['addLayer', layer.id, before]); }
    getLayer(id) { return this.layers.find(l => l.id === id); }
    removeLayer(id) { this.layers = this.layers.filter(l => l.id !== id); calls.push(['removeLayer', id]); }
    removeSource(id) { delete this.sources[id]; calls.push(['removeSource', id]); }
    setLayoutProperty(id, name, value) { this.visibility[id] = value; calls.push(['setLayoutProperty', id, name, value]); }
    fitBounds(bounds, options) { this.bounds = bounds; calls.push(['fitBounds', bounds, options]); }
    easeTo(options) { calls.push(['easeTo', options]); if (options.center) this.center = options.center; }
    zoomIn() { this.zoom += 1; calls.push(['zoomIn']); } zoomOut() { this.zoom -= 1; calls.push(['zoomOut']); }
    getZoom() { return this.zoom; }
    project() { return { x: 150, y: 150 }; }
    cameraForBounds() { return { center: this.center, zoom: this.zoom }; }
  }
  class FakeMarker {
    constructor(options) { this.element = options.element; this.removed = false; }
    setLngLat(lngLat) { this.lngLat = lngLat; return this; }
    addTo() { win.document.querySelector('#maplibre-map').appendChild(this.element); return this; }
    remove() { this.removed = true; this.element.remove(); } getElement() { return this.element; }
  }
  win.__PAS_TEST_MAPLIBRE__ = { Map: FakeMap, Marker: FakeMarker, ScaleControl: class {}, NavigationControl: class {} };
  win.maplibregl = win.__PAS_TEST_MAPLIBRE__;
  return { calls, map: () => FakeMap.last };
}
module.exports = { install };
