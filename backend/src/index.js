import express from 'express';
import cors from 'cors';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { execFile } from 'child_process';
import { loadRoutesData } from './dataLoader.js';
import { runRaptor } from './raptor.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());

const dataDir = path.join(__dirname, '../data/routes-main');
const { routes, stopRoutes, footpaths } = loadRoutesData(dataDir);

// Haversine formula to compute distance in meters between two lat/lng coordinates
function getHaversineDistance(lat1, lon1, lat2, lon2) {
  const R = 6371000; // Earth radius in meters
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
            Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
            Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

// Slice polyline coordinates between boarding and alighting stop indices
function getSlicedLineCoordinates(route, origIndex, destIndex) {
  const stopsList = (route.namedStops && route.namedStops.length > 0) ? route.namedStops : route.rawStops;
  const slicedStops = stopsList.slice(origIndex, destIndex + 1);

  if (!route.shapeCoordinates || route.shapeCoordinates.length === 0) {
    return slicedStops.map(s => [s.lng, s.lat]);
  }

  // Find nearest shape coordinate index for start and end stops
  const origStop = stopsList[origIndex];
  const destStop = stopsList[destIndex];

  let startShapeIdx = 0;
  let endShapeIdx = route.shapeCoordinates.length - 1;

  let minStartDist = Infinity;
  let minEndDist = Infinity;

  route.shapeCoordinates.forEach((coord, idx) => {
    const dStart = getHaversineDistance(origStop.lat, origStop.lng, coord[1], coord[0]);
    if (dStart < minStartDist) {
      minStartDist = dStart;
      startShapeIdx = idx;
    }

    const dEnd = getHaversineDistance(destStop.lat, destStop.lng, coord[1], coord[0]);
    if (dEnd < minEndDist) {
      minEndDist = dEnd;
      endShapeIdx = idx;
    }
  });

  if (startShapeIdx <= endShapeIdx) {
    return route.shapeCoordinates.slice(startShapeIdx, endShapeIdx + 1);
  }

  return slicedStops.map(s => [s.lng, s.lat]);
}

function getAllStopsGeoJSON() {
  const stopsMap = new Map();

  Object.values(routes).forEach(route => {
    if (Array.isArray(route.rawStops)) {
      route.rawStops.forEach(stop => {
        if (!stopsMap.has(stop.id)) {
          stopsMap.set(stop.id, {
            type: "Feature",
            geometry: {
              type: "Point",
              coordinates: [stop.lng, stop.lat]
            },
            properties: {
              id: stop.id,
              name: stop.name,
              hasName: stop.hasName,
              desc: stop.desc || `Routes: ${(stopRoutes[stop.id] || []).join(', ')}`,
              routes: stopRoutes[stop.id] || []
            }
          });
        }
      });
    }
  });

  return {
    type: "FeatureCollection",
    features: Array.from(stopsMap.values())
  };
}

// Helper to construct multi-modal GeoJSON (Walk 1 + Bus Segment + Walk 2 + Pins)
function buildOptionGeoJSON(opt, origLat, origLng, destLat, destLng) {
  const features = [];

  // 1. Walk Path 1: Origin Location -> Boarding Bus Stop
  if (opt.walkToBoardingMeters > 5) {
    features.push({
      type: "Feature",
      geometry: {
        type: "LineString",
        coordinates: [
          [origLng, origLat],
          [opt.boardingStop.lng, opt.boardingStop.lat]
        ]
      },
      properties: { pathType: "walk_origin", title: `Walk ${opt.walkToBoardingMeters}m to ${opt.boardingStop.name}` }
    });
  }

  // 2. Bus Segment LineString (Sliced to exact boarding & alighting stops)
  features.push({
    type: "Feature",
    geometry: {
      type: "LineString",
      coordinates: opt.slicedCoordinates
    },
    properties: { pathType: "bus", title: `Bus ${opt.code} - ${opt.name}` }
  });

  // 3. Walk Path 2: Alighting Bus Stop -> Destination Location
  if (opt.walkToDestMeters > 5) {
    features.push({
      type: "Feature",
      geometry: {
        type: "LineString",
        coordinates: [
          [opt.alightingStop.lng, opt.alightingStop.lat],
          [destLng, destLat]
        ]
      },
      properties: { pathType: "walk_dest", title: `Walk ${opt.walkToDestMeters}m to destination` }
    });
  }

  // 4. Custom Location Pin Markers
  features.push({
    type: "Feature",
    geometry: { type: "Point", coordinates: [origLng, origLat] },
    properties: { pointType: "origin_pin", name: "Start Location" }
  });

  features.push({
    type: "Feature",
    geometry: { type: "Point", coordinates: [destLng, destLat] },
    properties: { pointType: "dest_pin", name: "Destination Location" }
  });

  // 5. Boarding & Alighting Bus Stop Circle Markers
  features.push({
    type: "Feature",
    geometry: { type: "Point", coordinates: [opt.boardingStop.lng, opt.boardingStop.lat] },
    properties: { id: opt.boardingStop.id, name: `Boarding Stop: ${opt.boardingStop.name}`, hasName: true, isStop: true }
  });

  features.push({
    type: "Feature",
    geometry: { type: "Point", coordinates: [opt.alightingStop.lng, opt.alightingStop.lat] },
    properties: { id: opt.alightingStop.id, name: `Alighting Stop: ${opt.alightingStop.name}`, hasName: true, isStop: true }
  });

  return {
    type: "FeatureCollection",
    features
  };
}

app.get('/api/stops', (req, res) => {
  res.json(getAllStopsGeoJSON());
});

app.get('/api/routes', (req, res) => {
  const groupedMap = new Map();

  Object.values(routes).forEach(r => {
    const baseCode = r.code || r.id;

    if (!groupedMap.has(baseCode)) {
      groupedMap.set(baseCode, {
        code: baseCode,
        name: r.name,
        variants: {},
        variantsList: [],
        id: r.id,
        defaultVariant: r.variant || 'AM',
        stopsCount: r.namedStops ? r.namedStops.length : r.stops.length,
        durationMinutes: r.durationMinutes,
        color: `hsl(${(groupedMap.size * 137.5) % 360}, 70%, 50%)`
      });
    }

    const group = groupedMap.get(baseCode);
    const variantKey = r.variant || 'PM';
    group.variants[variantKey] = r.id;

    if (!group.variantsList.includes(variantKey)) {
      group.variantsList.push(variantKey);
      group.variantsList.sort();
    }

    if (variantKey === 'AM' || !group.id) {
      group.id = r.id;
      group.defaultVariant = variantKey;
      group.stopsCount = r.namedStops ? r.namedStops.length : r.stops.length;
      group.durationMinutes = r.durationMinutes;
    }
  });

  res.json(Array.from(groupedMap.values()));
});

app.get('/api/routes/:id', (req, res) => {
  const route = routes[req.params.id];
  if (!route) return res.status(404).json({ error: "Route not found" });
  res.json(route);
});

app.get('/api/routes/:id/geojson', (req, res) => {
  const route = routes[req.params.id];
  if (!route) return res.status(404).json({ error: "Route not found" });

  const lineCoords = route.shapeCoordinates && route.shapeCoordinates.length > 0
    ? route.shapeCoordinates
    : route.rawStops.map(s => [s.lng, s.lat]);

  const stopsToRender = (route.namedStops && route.namedStops.length > 0)
    ? route.namedStops
    : route.rawStops.filter(s => s.hasName);

  const stopPointFeatures = stopsToRender.map(stop => ({
    type: "Feature",
    geometry: {
      type: "Point",
      coordinates: [stop.lng, stop.lat]
    },
    properties: {
      id: stop.id,
      name: stop.name,
      hasName: true,
      desc: stop.desc || '',
      isStop: true
    }
  }));

  res.json({
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        geometry: {
          type: "LineString",
          coordinates: lineCoords
        },
        properties: { routeId: route.id, name: route.name }
      },
      ...stopPointFeatures
    ]
  });
});

// Multi-Modal Trip Planner Endpoint
app.post('/api/plan-trip', (req, res) => {
  const { originLocation, destinationLocation } = req.body;

  if (!originLocation || !destinationLocation) {
    return res.status(400).json({ error: 'Origin and destination locations are required.' });
  }

  const origLat = parseFloat(originLocation.lat);
  const origLng = parseFloat(originLocation.lng);
  const destLat = parseFloat(destinationLocation.lat);
  const destLng = parseFloat(destinationLocation.lng);

  const matchedOptions = [];

  Object.values(routes).forEach(r => {
    const stopsList = (r.namedStops && r.namedStops.length > 0) ? r.namedStops : r.rawStops;
    if (!stopsList || stopsList.length === 0) return;

    let bestOrigIndex = -1;
    let minOrigDist = Infinity;
    let bestOrigStop = null;

    let bestDestIndex = -1;
    let minDestDist = Infinity;
    let bestDestStop = null;

    stopsList.forEach((s, idx) => {
      const dOrig = getHaversineDistance(origLat, origLng, s.lat, s.lng);
      if (dOrig < minOrigDist && dOrig <= 1500) {
        minOrigDist = dOrig;
        bestOrigIndex = idx;
        bestOrigStop = s;
      }

      const dDest = getHaversineDistance(destLat, destLng, s.lat, s.lng);
      if (dDest < minDestDist && dDest <= 1500) {
        minDestDist = dDest;
        bestDestIndex = idx;
        bestDestStop = s;
      }
    });

    if (bestOrigIndex !== -1 && bestDestIndex !== -1 && bestOrigIndex < bestDestIndex) {
      const walkToBoardingMeters = Math.round(minOrigDist);
      const walkToBoardingMins = Math.max(1, Math.ceil(walkToBoardingMeters / 84));

      const walkToDestMeters = Math.round(minDestDist);
      const walkToDestMins = Math.max(1, Math.ceil(walkToDestMeters / 84));

      const busStopsCount = bestDestIndex - bestOrigIndex;
      const busDurationMins = Math.max(5, busStopsCount * 3);
      const totalDurationMins = walkToBoardingMins + busDurationMins + walkToDestMins;

      const slicedCoords = getSlicedLineCoordinates(r, bestOrigIndex, bestDestIndex);

      matchedOptions.push({
        routeId: r.id,
        code: r.code || r.id,
        variant: r.variant || 'AM',
        name: r.name,
        operatingHours: r.operatingHours,
        startTime: r.variant === 'PM' ? '04:00 PM' : '06:00 AM',
        durationMinutes: busDurationMins,
        totalDurationMinutes: totalDurationMins,
        stopsCount: busStopsCount,
        boardingStop: bestOrigStop,
        alightingStop: bestDestStop,
        walkToBoardingMeters,
        walkToBoardingMins,
        walkToDestMeters,
        walkToDestMins,
        slicedCoordinates: slicedCoords
      });
    }
  });

  matchedOptions.sort((a, b) => a.totalDurationMinutes - b.totalDurationMinutes);

  if (matchedOptions.length > 0) {
    const minTime = matchedOptions[0].totalDurationMinutes;
    matchedOptions.forEach(opt => {
      if (opt.totalDurationMinutes <= minTime + 3) {
        opt.isFastest = true;
      }
    });
  }

  if (matchedOptions.length === 0) {
    return res.status(404).json({
      error: `No transit routes found connecting ${originLocation.name || 'Origin'} to ${destinationLocation.name || 'Destination'}.`
    });
  }

  const primaryGeoJSON = buildOptionGeoJSON(matchedOptions[0], origLat, origLng, destLat, destLng);

  // Attach individual GeoJSON to each option so clicking an option renders its walking + sliced bus paths
  matchedOptions.forEach(opt => {
    opt.geojson = buildOptionGeoJSON(opt, origLat, origLng, destLat, destLng);
  });

  res.json({
    recommendedOptions: matchedOptions,
    geojson: primaryGeoJSON
  });
});

app.listen(PORT, () => {
  console.log(`RAPTOR Engine running on http://localhost:${PORT}`);
});