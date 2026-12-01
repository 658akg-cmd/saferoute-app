/**
 * SafeRoute - Frontend Leaflet Safety Overlay Helper
 *
 * Renders the `mapOverlayGeojson` returned by /api/safety-analysis
 * (or `data/processed/phase5_map_summary.geojson`) onto an existing Leaflet map.
 */

function renderSafeRouteOverlay(map, mapOverlayGeojson, existingLayerGroup = null) {
  if (!map || !mapOverlayGeojson || !window.L) {
    throw new Error('Leaflet (window.L), map instance, and mapOverlayGeojson are required.');
  }

  const layerGroup = existingLayerGroup || window.L.layerGroup().addTo(map);
  layerGroup.clearLayers();

  window.L.geoJSON(mapOverlayGeojson, {
    style: function (feature) {
      if (feature.properties && feature.properties.featureType === 'route_segment') {
        return {
          color: feature.properties.color || '#3b82f6',
          weight: 6,
          opacity: 0.9,
        };
      }
      return {};
    },
    pointToLayer: function (feature, latlng) {
      const props = feature.properties || {};
      if (props.featureType === 'risk_hotspot') {
        return window.L.circleMarker(latlng, {
          radius: 8,
          fillColor: '#dc2626',
          color: '#ffffff',
          weight: 2,
          fillOpacity: 0.95,
        });
      }
      if (props.featureType === 'emergency_facility') {
        return window.L.circleMarker(latlng, {
          radius: 7,
          fillColor: '#2563eb',
          color: '#ffffff',
          weight: 2,
          fillOpacity: 0.95,
        });
      }
      return window.L.marker(latlng);
    },
    onEachFeature: function (feature, layer) {
      const p = feature.properties || {};
      if (p.featureType === 'route_segment') {
        layer.bindPopup(
          `<strong>${p.segmentId}</strong><br>` +
            `Score: <b>${p.safetyScore}/100</b> (${p.classification})<br>` +
            `Night: ${p.nightScore} | Day: ${p.dayScore}<br>` +
            `Length: ${p.lengthMeters} m`
        );
      } else if (p.featureType === 'risk_hotspot') {
        layer.bindPopup(
          `<strong>Risk Hotspot (${p.segmentRange})</strong><br>` +
            `Lowest Score: <b>${p.lowestScore}/100</b><br>` +
            `${p.advice || ''}`
        );
      } else if (p.featureType === 'emergency_facility') {
        layer.bindPopup(
          `<strong>${p.name}</strong><br>` +
            `Type: ${p.category}<br>` +
            `Distance from route (${p.nearestSegmentId}): ${p.distanceMeters} m`
        );
      }
    },
  }).addTo(layerGroup);

  return layerGroup;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { renderSafeRouteOverlay };
}
