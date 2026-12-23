// MapLibre v6 is ES-module only; this small loader keeps it off every other page.
const el = document.getElementById('map'), status = document.getElementById('map-status');
const fail = () => { status.textContent = 'The map could not load. The projects are listed below.'; el.hidden = true; };
// Tiles come from a third party, so never leave a spinner: give up after 12 seconds.
const timer = setTimeout(fail, 12000);
(async () => {
  if (!document.createElement('canvas').getContext('webgl2')) throw new Error('no webgl2');
  const lib = await import('/vendor/maplibre-gl.mjs');
  const maplibregl = lib.default || lib;
  maplibregl.setWorkerUrl?.('/vendor/maplibre-gl-worker.mjs');
  const data = await (await fetch('/api/map?' + el.dataset.query)).json();
  const map = new maplibregl.Map({ container: el, style: 'https://tiles.openfreemap.org/styles/liberty', center: [-1.3, 53.05], zoom: 8.5 });
  map.addControl(new maplibregl.NavigationControl());
  map.on('load', () => {
    map.addSource('p', { type: 'geojson', cluster: data.member, clusterRadius: 40, data: { type: 'FeatureCollection', features: data.points.map(p => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [p.lon, p.lat] }, properties: p })) } });
    map.addLayer({ id: 'dots', type: 'circle', source: 'p', paint: { 'circle-color': '#ff5c00', 'circle-stroke-color': '#101114', 'circle-stroke-width': 2, 'circle-radius': ['case', ['has', 'point_count'], 18, ['has', 'count'], ['min', 26, ['+', 9, ['sqrt', ['get', 'count']]]], 8] } });
    map.addLayer({ id: 'numbers', type: 'symbol', source: 'p', filter: ['any', ['has', 'point_count'], ['has', 'count']], layout: { 'text-field': ['to-string', ['coalesce', ['get', 'point_count'], ['get', 'count']]], 'text-size': 12, 'text-font': ['Noto Sans Regular'] }, paint: { 'text-color': '#101114' } });
    map.on('click', 'dots', async e => {
      const f = e.features[0];
      if (f.properties.cluster_id != null) return map.easeTo({ center: f.geometry.coordinates, zoom: await map.getSource('p').getClusterExpansionZoom(f.properties.cluster_id) });
      if (!f.properties.id) return;
      const a = document.createElement('a'); a.href = '/projects/' + f.properties.id; a.textContent = f.properties.title;
      new maplibregl.Popup().setLngLat(f.geometry.coordinates).setDOMContent(a).addTo(map);
    });
    if (data.focus) map.jumpTo({ center: [data.focus.lon, data.focus.lat], zoom: 14 });
    clearTimeout(timer); el.hidden = false;
    status.textContent = data.total + ' matching records.';
  });
})().catch(() => { clearTimeout(timer); fail(); });
