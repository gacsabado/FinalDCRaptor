import express from 'express';
import cors from 'cors';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { performance } from 'perf_hooks';
import { loadRoutesData } from './dataLoader.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());

const dataDir = path.join(__dirname, '../data/routes-main');
const { routes, stopRoutes } = loadRoutesData(dataDir);

// -------------------------------------------------------------------
// 1. TIME HELPERS
// -------------------------------------------------------------------
function addMinutes(date, minutes) {
  return new Date(date.getTime() + minutes * 60000);
}

function formatTime(date) {
  return date.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true });
}

// -------------------------------------------------------------------
// 2. FAST HAVERSINE & BOUNDING BOX PRE-FILTER
// -------------------------------------------------------------------
function getHaversineDistance(lat1, lon1, lat2, lon2) {
  const dLatDeg = Math.abs(lat2 - lat1);
  const dLonDeg = Math.abs(lon2 - lon1);

  if (dLatDeg > 0.015 || dLonDeg > 0.015) return Infinity;

  const R = 6371000;
  const dLat = dLatDeg * Math.PI / 180;
  const dLon = dLonDeg * Math.PI / 180;
  const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
            Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
            Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

function calculateWalkingMinutes(distanceMeters) {
  if (distanceMeters <= 5) return 0;
  return Math.max(1, Math.ceil((distanceMeters / 100) * 2));
}

// -------------------------------------------------------------------
// 3. PARALLELIZED OSRM ROUTING WITH STRICT 250ms TIMEOUT & CACHE
// -------------------------------------------------------------------
const osrmCache = new Map();

async function fetchWalkingGeometry(lat1, lon1, lat2, lon2) {
  const cacheKey = `${lat1.toFixed(4)},${lon1.toFixed(4)}->${lat2.toFixed(4)},${lon2.toFixed(4)}`;
  if (osrmCache.has(cacheKey)) {
    return osrmCache.get(cacheKey);
  }

  const dist = getHaversineDistance(lat1, lon1, lat2, lon2);
  const fallbackDistanceMeters = dist === Infinity ? 0 : Math.round(dist);
  const fallbackResult = {
    coordinates: [[lon1, lat1], [lon2, lat2]],
    distanceMeters: fallbackDistanceMeters,
    durationMins: calculateWalkingMinutes(fallbackDistanceMeters)
  };

  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 250); 

    const url = `https://router.project-osrm.org/route/v1/foot/${lon1},${lat1};${lon2},${lat2}?overview=full&geometries=geojson`;
    const response = await fetch(url, { signal: controller.signal });
    clearTimeout(timeoutId);

    if (response.ok) {
      const data = await response.json();
      if (data.routes && data.routes.length > 0) {
        const distanceMeters = Math.round(data.routes[0].distance);
        const durationMins = calculateWalkingMinutes(distanceMeters);
        const result = {
          coordinates: data.routes[0].geometry.coordinates,
          distanceMeters,
          durationMins
        };
        osrmCache.set(cacheKey, result);
        return result;
      }
    }
  } catch (err) {
    // Instant fallback on network latency
  }

  osrmCache.set(cacheKey, fallbackResult);
  return fallbackResult;
}

// -------------------------------------------------------------------
// 4. SPATIAL INDEXING & PRE-COMPUTED TRANSFER GRAPH
// -------------------------------------------------------------------
const allStopsMap = new Map();
const stopTransfersIndex = new Map();

function buildSpatialIndexes() {
  console.log('Building spatial indexes & pre-calculating transfer map...');
  const allStops = [];

  Object.values(routes).forEach(route => {
    const stopsList = (route.namedStops && route.namedStops.length > 0) ? route.namedStops : route.rawStops;
    stopsList.forEach(s => {
      if (!allStopsMap.has(s.id)) {
        allStopsMap.set(s.id, s);
        allStops.push(s);
      }
    });
  });

  allStops.forEach(s1 => {
    const nearby = [];
    allStops.forEach(s2 => {
      if (s1.id !== s2.id) {
        const dist = getHaversineDistance(s1.lat, s1.lng, s2.lat, s2.lng);
        if (dist <= 400) {
          nearby.push({ stop: s2, dist });
        }
      }
    });
    stopTransfersIndex.set(s1.id, nearby);
  });

  console.log(`Pre-indexed ${allStops.length} stops and built transfer graph.`);
}

buildSpatialIndexes();

function getSlicedLineCoordinates(route, origIndex, destIndex) {
  const stopsList = (route.namedStops && route.namedStops.length > 0) ? route.namedStops : route.rawStops;
  const origStop = stopsList[origIndex];
  const destStop = stopsList[destIndex];

  const rawStops = route.rawStops || [];
  let rawOrigIdx = rawStops.findIndex(s => s.id === origStop.id);
  let rawDestIdx = rawStops.findIndex(s => s.id === destStop.id);

  if (rawOrigIdx === -1) rawOrigIdx = 0;
  if (rawDestIdx === -1) rawDestIdx = rawStops.length - 1;

  if (!route.shapeCoordinates || route.shapeCoordinates.length === 0) {
    const subStops = (rawStops.length > 0 && rawOrigIdx <= rawDestIdx)
      ? rawStops.slice(rawOrigIdx, rawDestIdx + 1)
      : stopsList.slice(origIndex, destIndex + 1);
    return subStops.map(s => [s.lng, s.lat]);
  }

  let startShapeIdx = 0;
  let minStartDist = Infinity;
  route.shapeCoordinates.forEach((coord, idx) => {
    const dStart = getHaversineDistance(origStop.lat, origStop.lng, coord[1], coord[0]);
    if (dStart < minStartDist) {
      minStartDist = dStart;
      startShapeIdx = idx;
    }
  });

  let endShapeIdx = startShapeIdx;
  let minEndDist = Infinity;
  for (let idx = startShapeIdx; idx < route.shapeCoordinates.length; idx++) {
    const coord = route.shapeCoordinates[idx];
    const dEnd = getHaversineDistance(destStop.lat, destStop.lng, coord[1], coord[0]);
    if (dEnd < minEndDist) {
      minEndDist = dEnd;
      endShapeIdx = idx;
    }
  }

  let sliced = route.shapeCoordinates.slice(startShapeIdx, endShapeIdx + 1);

  if (sliced.length < 2) {
    const subStops = rawStops.slice(rawOrigIdx, rawDestIdx + 1);
    return subStops.map(s => [s.lng, s.lat]);
  }

  return [
    [origStop.lng, origStop.lat],
    ...sliced,
    [destStop.lng, destStop.lat]
  ];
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

function buildOptionGeoJSON(opt, origLat, origLng, destLat, destLng) {
  const features = [];

  opt.timelineSteps.forEach((step) => {
    if (step.type === 'walk' && step.coordinates && step.coordinates.length > 0) {
      features.push({
        type: "Feature",
        geometry: {
          type: "LineString",
          coordinates: step.coordinates
        },
        properties: { pathType: step.walkType || "walk", title: step.title, color: step.color || '#3b82f6' }
      });
    }
  });

  opt.legs.forEach((leg) => {
    features.push({
      type: "Feature",
      geometry: {
        type: "LineString",
        coordinates: leg.slicedCoordinates
      },
      properties: { pathType: "bus", title: `Bus ${leg.code}\n${leg.name}`, color: leg.color }
    });

    features.push({
      type: "Feature",
      geometry: { type: "Point", coordinates: [leg.boardingStop.lng, leg.boardingStop.lat] },
      properties: { id: leg.boardingStop.id, name: leg.boardingStop.name, hasName: true, isStop: true }
    });

    features.push({
      type: "Feature",
      geometry: { type: "Point", coordinates: [leg.alightingStop.lng, leg.alightingStop.lat] },
      properties: { id: leg.alightingStop.id, name: leg.alightingStop.name, hasName: true, isStop: true }
    });
  });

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

// -------------------------------------------------------------------
// HIGH-PERFORMANCE TRIP PLANNER ENDPOINT
// -------------------------------------------------------------------
app.post('/api/plan-trip', async (req, res) => {
  const heapBefore = process.memoryUsage();
  const startTimePerf = performance.now();
  const cpuStart = process.cpuUsage();

  const { originLocation, destinationLocation } = req.body;

  if (!originLocation || !destinationLocation) {
    return res.status(400).json({ error: 'Origin and destination locations are required.' });
  }

  const origLat = parseFloat(originLocation.lat);
  const origLng = parseFloat(originLocation.lng);
  const destLat = parseFloat(destinationLocation.lat);
  const destLng = parseFloat(destinationLocation.lng);

  const routeList = Object.values(routes);

  const nearbyOriginStops = new Set();
  const nearbyDestStops = new Set();
  const candidateRoutes = new Set();
  let candidateOptionsFound = 0;
  let duplicateOptionsRemoved = 0;
  let stopsUpdated = 0;
  let roundsProcessed = 1;

  const rawCandidates = [];

  routeList.forEach(r => {
    const stopsList = (r.namedStops && r.namedStops.length > 0) ? r.namedStops : r.rawStops;
    stopsList.forEach(s => {
      if (getHaversineDistance(origLat, origLng, s.lat, s.lng) <= 1500) {
        nearbyOriginStops.add(s.id);
      }
      if (getHaversineDistance(destLat, destLng, s.lat, s.lng) <= 1500) {
        nearbyDestStops.add(s.id);
      }
    });
  });

  // 1. Direct Routes
  routeList.forEach(r => {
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
      const routeCode = `Bus ${r.code || r.id}`;
      const isDuplicate = rawCandidates.some(opt => 
        opt.transfersCount === 0 && opt.code === routeCode
      );

      if (!isDuplicate) {
        candidateOptionsFound++;
        candidateRoutes.add(r.id);
        stopsUpdated += (bestDestIndex - bestOrigIndex + 1);

        const slicedCoords = getSlicedLineCoordinates(r, bestOrigIndex, bestDestIndex);
        const busStopsCount = bestDestIndex - bestOrigIndex;
        const busDurationMins = Math.max(5, busStopsCount * 7);

        rawCandidates.push({
          transfersCount: 0,
          transfersLabel: "Direct Ride",
          code: routeCode,
          titleCode: routeCode,
          name: r.name,
          legs: [
            {
              routeId: r.id,
              code: routeCode,
              name: r.name,
              variant: r.variant || 'AM',
              boardingStop: bestOrigStop,
              alightingStop: bestDestStop,
              durationMinutes: busDurationMins,
              stopsCount: busStopsCount,
              slicedCoordinates: slicedCoords,
              color: "#4c1d95"
            }
          ]
        });
      }
    }
  });

  // 2. Double Ride Search via Transfer Graph
  for (let i = 0; i < routeList.length; i++) {
    const r1 = routeList[i];
    const stops1 = (r1.namedStops && r1.namedStops.length > 0) ? r1.namedStops : r1.rawStops;
    if (!stops1 || stops1.length === 0) continue;

    let origIdx = -1;
    let minOrigDist = Infinity;
    let origStop = null;

    stops1.forEach((s, idx) => {
      const d = getHaversineDistance(origLat, origLng, s.lat, s.lng);
      if (d < minOrigDist && d <= 1500) {
        minOrigDist = d;
        origIdx = idx;
        origStop = s;
      }
    });

    if (origIdx === -1) continue;

    for (let j = 0; j < routeList.length; j++) {
      if (i === j) continue;
      const r2 = routeList[j];
      const stops2 = (r2.namedStops && r2.namedStops.length > 0) ? r2.namedStops : r2.rawStops;
      if (!stops2 || stops2.length === 0) continue;

      let destIdx = -1;
      let minDestDist = Infinity;
      let destStop = null;

      stops2.forEach((s, idx) => {
        const d = getHaversineDistance(destLat, destLng, s.lat, s.lng);
        if (d < minDestDist && d <= 1500) {
          minDestDist = d;
          destIdx = idx;
          destStop = s;
        }
      });

      if (destIdx === -1) continue;

      let bestT1Idx = -1;
      let bestT2Idx = -1;
      let minTransferDist = Infinity;

      for (let t1 = origIdx + 1; t1 < stops1.length; t1++) {
        const s1 = stops1[t1];
        const nearbyTransfers = stopTransfersIndex.get(s1.id) || [];

        for (const tr of nearbyTransfers) {
          const t2Idx = stops2.findIndex(s2 => s2.id === tr.stop.id);
          if (t2Idx !== -1 && t2Idx < destIdx) {
            if (tr.dist < minTransferDist) {
              minTransferDist = tr.dist;
              bestT1Idx = t1;
              bestT2Idx = t2Idx;
            }
          }
        }
      }

      if (bestT1Idx !== -1 && bestT2Idx !== -1) {
        roundsProcessed = 2;
        candidateOptionsFound++;
        candidateRoutes.add(r1.id);
        candidateRoutes.add(r2.id);
        stopsUpdated += (bestT1Idx - origIdx + 1) + (destIdx - bestT2Idx + 1);

        const leg1Stops = bestT1Idx - origIdx;
        const leg1Duration = Math.max(5, leg1Stops * 7);

        const leg2Stops = destIdx - bestT2Idx;
        const leg2Duration = Math.max(5, leg2Stops * 7);

        const slicedCoords1 = getSlicedLineCoordinates(r1, origIdx, bestT1Idx);
        const slicedCoords2 = getSlicedLineCoordinates(r2, bestT2Idx, destIdx);

        const isDuplicate = rawCandidates.some(opt => 
          opt.transfersCount === 1 &&
          opt.legs[0].routeId === r1.id &&
          opt.legs[1].routeId === r2.id
        );

        if (isDuplicate) {
          duplicateOptionsRemoved++;
        } else {
          rawCandidates.push({
            transfersCount: 1,
            transfersLabel: "1 Transfer",
            code: `Bus ${r1.code || r1.id} → Bus ${r2.code || r2.id}`,
            titleCode: `Bus ${r1.code || r1.id} → Bus ${r2.code || r2.id}`,
            name: `${r1.name} to ${r2.name}`,
            legs: [
              {
                routeId: r1.id,
                code: `Bus ${r1.code || r1.id}`,
                name: r1.name,
                variant: r1.variant || 'AM',
                boardingStop: origStop,
                alightingStop: stops1[bestT1Idx],
                durationMinutes: leg1Duration,
                stopsCount: leg1Stops,
                slicedCoordinates: slicedCoords1,
                color: "#4c1d95"
              },
              {
                routeId: r2.id,
                code: `Bus ${r2.code || r2.id}`,
                name: r2.name,
                variant: r2.variant || 'AM',
                boardingStop: stops2[bestT2Idx],
                alightingStop: destStop,
                durationMinutes: leg2Duration,
                stopsCount: leg2Stops,
                slicedCoordinates: slicedCoords2,
                color: "#2563eb"
              }
            ]
          });
        }
      }
    }
  }

  rawCandidates.sort((a, b) => a.transfersCount - b.transfersCount);
  const selectedCandidates = rawCandidates.slice(0, 4);

  // -------------------------------------------------------------------
  // FULLY PARALLELIZED OSRM WALK FETCHES ACROSS ALL TOP CANDIDATES
  // -------------------------------------------------------------------
  const walkPromises = [];

  selectedCandidates.forEach(cand => {
    walkPromises.push(
      fetchWalkingGeometry(
        origLat, origLng,
        cand.legs[0].boardingStop.lat, cand.legs[0].boardingStop.lng
      )
    );

    if (cand.legs.length > 1) {
      walkPromises.push(
        fetchWalkingGeometry(
          cand.legs[0].alightingStop.lat, cand.legs[0].alightingStop.lng,
          cand.legs[1].boardingStop.lat, cand.legs[1].boardingStop.lng
        )
      );
    }

    const lastLeg = cand.legs[cand.legs.length - 1];
    walkPromises.push(
      fetchWalkingGeometry(
        lastLeg.alightingStop.lat, lastLeg.alightingStop.lng,
        destLat, destLng
      )
    );
  });

  const walkGeometries = await Promise.all(walkPromises);

  // -------------------------------------------------------------------
  // DYNAMIC TIME CALCULATION & TIMELINE BUILDER
  // -------------------------------------------------------------------
  let walkIdx = 0;
  const requestTime = new Date(); // Dynamic start time for the trip

  const processedOptions = selectedCandidates.map(cand => {
    const timelineSteps = [];
    let totalTime = 0;
    let currentStepTime = new Date(requestTime.getTime());

    // Leg 1 Walk
    const walk1 = walkGeometries[walkIdx++];
    totalTime += walk1.durationMins;
    const walk1StartTime = formatTime(currentStepTime);
    currentStepTime = addMinutes(currentStepTime, walk1.durationMins);
    const walk1EndTime = formatTime(currentStepTime);

    timelineSteps.push({
      type: 'walk',
      walkType: 'walk_origin',
      title: `Walk ${walk1.durationMins} min`,
      subtitle: `${originLocation.name || 'Origin'} → ${cand.legs[0].boardingStop.name}`,
      distanceMeters: walk1.distanceMeters,
      durationMins: walk1.durationMins,
      coordinates: walk1.coordinates,
      startTime: walk1StartTime,
      endTime: walk1EndTime,
      color: '#3b82f6'
    });

    // Leg 1 Bus
    const bus1StartTime = formatTime(currentStepTime);
    totalTime += cand.legs[0].durationMinutes;
    currentStepTime = addMinutes(currentStepTime, cand.legs[0].durationMinutes);
    const bus1EndTime = formatTime(currentStepTime);

    cand.legs[0].startTime = bus1StartTime;
    cand.legs[0].endTime = bus1EndTime;

    timelineSteps.push({
      type: 'bus',
      code: cand.legs[0].code,
      name: cand.legs[0].name,
      boardingStop: cand.legs[0].boardingStop.name,
      alightingStop: cand.legs[0].alightingStop.name,
      stopsCount: cand.legs[0].stopsCount,
      durationMins: cand.legs[0].durationMinutes,
      startTime: bus1StartTime,
      endTime: bus1EndTime,
      color: cand.legs[0].color
    });

    // Transfer Walk (Double Ride)
    if (cand.legs.length > 1) {
      const transferWalk = walkGeometries[walkIdx++];
      totalTime += transferWalk.durationMins;
      const tWalkStartTime = formatTime(currentStepTime);
      currentStepTime = addMinutes(currentStepTime, transferWalk.durationMins);
      const tWalkEndTime = formatTime(currentStepTime);

      timelineSteps.push({
        type: 'walk',
        walkType: 'walk_transfer',
        title: `Walk ${transferWalk.durationMins} min`,
        subtitle: `${cand.legs[0].alightingStop.name} → ${cand.legs[1].boardingStop.name}`,
        distanceMeters: transferWalk.distanceMeters,
        durationMins: transferWalk.durationMins,
        coordinates: transferWalk.coordinates,
        startTime: tWalkStartTime,
        endTime: tWalkEndTime,
        color: '#d97706'
      });

      // Leg 2 Bus
      const bus2StartTime = formatTime(currentStepTime);
      totalTime += cand.legs[1].durationMinutes;
      currentStepTime = addMinutes(currentStepTime, cand.legs[1].durationMinutes);
      const bus2EndTime = formatTime(currentStepTime);

      cand.legs[1].startTime = bus2StartTime;
      cand.legs[1].endTime = bus2EndTime;

      timelineSteps.push({
        type: 'bus',
        code: cand.legs[1].code,
        name: cand.legs[1].name,
        boardingStop: cand.legs[1].boardingStop.name,
        alightingStop: cand.legs[1].alightingStop.name,
        stopsCount: cand.legs[1].stopsCount,
        durationMins: cand.legs[1].durationMinutes,
        startTime: bus2StartTime,
        endTime: bus2EndTime,
        color: cand.legs[1].color
      });
    }

    // Final Walk to Destination
    const walkDest = walkGeometries[walkIdx++];
    totalTime += walkDest.durationMins;
    const destWalkStartTime = formatTime(currentStepTime);
    currentStepTime = addMinutes(currentStepTime, walkDest.durationMins);
    const destWalkEndTime = formatTime(currentStepTime);

    timelineSteps.push({
      type: 'walk',
      walkType: 'walk_dest',
      title: `Walk ${walkDest.durationMins} min`,
      subtitle: `${cand.legs[cand.legs.length - 1].alightingStop.name} → ${destinationLocation.name || 'Destination'}`,
      distanceMeters: walkDest.distanceMeters,
      durationMins: walkDest.durationMins,
      coordinates: walkDest.coordinates,
      startTime: destWalkStartTime,
      endTime: destWalkEndTime,
      color: '#f43f5e'
    });

    const optionObj = {
      ...cand,
      totalDurationMinutes: totalTime,
      timelineSteps,
      startTime: formatTime(requestTime),
      endTime: formatTime(currentStepTime)
    };

    optionObj.geojson = buildOptionGeoJSON(optionObj, origLat, origLng, destLat, destLng);
    return optionObj;
  });

  processedOptions.sort((a, b) => a.totalDurationMinutes - b.totalDurationMinutes);
  if (processedOptions.length > 0) {
    processedOptions[0].isFastest = true;
  }

  // Execution Performance Metrics
  const endTimePerf = performance.now();
  const cpuDiff = process.cpuUsage(cpuStart);
  const heapAfter = process.memoryUsage();

  const executionTime = (endTimePerf - startTimePerf).toFixed(3);
  const cpuTime = ((cpuDiff.user + cpuDiff.system) / 1000).toFixed(3);
  const departureTimeLog = requestTime.toTimeString().slice(0, 5);

  const directCount = processedOptions.filter(o => o.transfersCount === 0).length;
  const doubleRideCount = processedOptions.filter(o => o.transfersCount === 1).length;

  console.log(`\n---RAPTOR SEARCH SUMMARY---`);
  console.log(`Options found: ${processedOptions.length}`);
  console.log(`Performance stats: {`);
  console.log(`  roundsProcessed: ${roundsProcessed},`);
  console.log(`  routesScanned: ${routeList.length},`);
  console.log(`  stopsUpdated: ${stopsUpdated},`);
  console.log(`  candidateRoutesFound: ${candidateRoutes.size},`);
  console.log(`  candidateOptionsFound: ${candidateOptionsFound},`);
  console.log(`  uniqueOptionsFound: ${processedOptions.length},`);
  console.log(`  directOptionsFound: ${directCount},`);
  console.log(`  doubleRideOptionsFound: ${doubleRideCount},`);
  console.log(`  transfersPerDoubleRide: 1,`);
  console.log(`  nearbyOriginStopsFound: ${nearbyOriginStops.size},`);
  console.log(`  nearbyDestinationStopsFound: ${nearbyDestStops.size},`);
  console.log(`  destinationStopsExamined: ${nearbyDestStops.size},`);
  console.log(`  duplicateOptionsRemoved: ${duplicateOptionsRemoved}`);
  console.log(`}`);
  console.log(`---------------------------------------------\n`);

  console.log(`---RAPTOR BENCHMARK---\n`);
  console.log(`--- Trip Information ---`);
  console.log(`Origin: Latitude ${origLat}, Longitude ${origLng}`);
  console.log(`Destination: Latitude ${destLat}, Longitude ${destLng}`);
  console.log(`Departure Time: ${departureTimeLog}\n`);

  console.log(`--- Algorithm Metrics ---`);
  console.log(`Rounds Processed: ${roundsProcessed}`);
  console.log(`Routes Scanned: ${routeList.length}`);
  console.log(`Stops Updated: ${stopsUpdated}\n`);

  console.log(`--- Additional Algorithm Metrics ---`);
  console.log(`Candidate Routes Found: ${candidateRoutes.size}`);
  console.log(`Candidate Options Found: ${candidateOptionsFound}`);
  console.log(`Recommended Options Found: ${processedOptions.length}`);
  console.log(`Direct Ride Options (0 transfers): ${directCount}`);
  console.log(`Double Ride Options (1 transfer): ${doubleRideCount}\n`);

  console.log(`--- Execution Performance ---`);
  console.log(`Execution Time: ${executionTime} ms`);
  console.log(`CPU Time: ${cpuTime} ms\n`);

  console.log(`--- Memory Usage ---`);
  console.log(`Heap Used Before: ${(heapBefore.heapUsed / 1024 / 1024).toFixed(2)} MB`);
  console.log(`Heap Used After: ${(heapAfter.heapUsed / 1024 / 1024).toFixed(2)} MB`);
  console.log(`RSS Before: ${(heapBefore.rss / 1024 / 1024).toFixed(2)} MB`);
  console.log(`RSS After: ${(heapAfter.rss / 1024 / 1024).toFixed(2)} MB`);
  console.log(`---------------------------------\n`);

  if (processedOptions.length === 0) {
    return res.status(404).json({
      error: `No transit routes found connecting ${originLocation.name || 'Origin'} to ${destinationLocation.name || 'Destination'}.`
    });
  }

  res.json({
    recommendedOptions: processedOptions,
    geojson: processedOptions[0].geojson
  });
});

app.listen(PORT, () => {
  console.log(`RAPTOR Engine running on http://localhost:${PORT}`);
});