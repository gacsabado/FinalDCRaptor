import express from 'express';
import cors from 'cors';
import path from 'path';
import { fileURLToPath } from 'url';
import { performance } from 'perf_hooks';
import { loadRoutesData } from './dataLoader.js';
import { runRaptor, timeToSeconds, secondsToTime } from './raptor.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());

const dataDir = path.join(__dirname, '../data/routes-main');
const { routes, stopRoutes, footpaths } = loadRoutesData(dataDir);

// -------------------------------------------------------------------
// 1. FAST HAVERSINE & BOUNDING BOX PRE-FILTER
// -------------------------------------------------------------------
function getHaversineDistance(lat1, lon1, lat2, lon2) {
  const dLatDeg = Math.abs(lat2 - lat1);
  const dLonDeg = Math.abs(lon2 - lon1);

  if (dLatDeg > 0.015 || dLonDeg > 0.015) return Infinity;

  const R = 6371000;
  const dLat = (dLatDeg * Math.PI) / 180;
  const dLon = (dLonDeg * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

function calculateWalkingMinutes(distanceMeters) {
  if (distanceMeters <= 5) return 0;
  return Math.max(1, Math.ceil((distanceMeters / 100) * 2));
}

function formatTime12H(totalSeconds) {
  if (totalSeconds === Infinity || totalSeconds === null || isNaN(totalSeconds)) return '06:00 AM';
  let hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const ampm = hours >= 12 ? 'PM' : 'AM';
  hours = hours % 12;
  hours = hours ? hours : 12;
  const minsStr = minutes.toString().padStart(2, '0');
  return `${hours}:${minsStr} ${ampm}`;
}

// -------------------------------------------------------------------
// 2. PARALLELIZED OSRM ROUTING WITH STRICT 250ms TIMEOUT & CACHE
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
    coordinates: [
      [lon1, lat1],
      [lon2, lat2]
    ],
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
    // Instant fallback to straight line on latency/timeout
  }

  osrmCache.set(cacheKey, fallbackResult);
  return fallbackResult;
}

// -------------------------------------------------------------------
// 3. SPATIAL INDEXING & PRE-COMPUTED TRANSFER GRAPH
// -------------------------------------------------------------------
const allStopsMap = new Map();
const stopTransfersIndex = new Map();
const raptorFootpaths = {};

function buildSpatialIndexes() {
  console.log('Building spatial indexes & pre-calculating transfer map...');
  const allStops = [];

  Object.values(routes).forEach(route => {
    const stopsList = route.namedStops && route.namedStops.length > 0 ? route.namedStops : route.rawStops;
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

  // Combine loaded footpaths with spatial transfer graph for raptor.js
  Object.keys(footpaths).forEach(k => {
    raptorFootpaths[k] = [...footpaths[k]];
  });

  stopTransfersIndex.forEach((nearbyList, stopId) => {
    if (!raptorFootpaths[stopId]) raptorFootpaths[stopId] = [];
    nearbyList.forEach(item => {
      if (!raptorFootpaths[stopId].some(fp => fp.toStopId === item.stop.id)) {
        raptorFootpaths[stopId].push({
          toStopId: item.stop.id,
          durationSeconds: Math.max(60, Math.ceil(item.dist / 1.2))
        });
      }
    });
  });

  console.log(`Pre-indexed ${allStops.length} stops and built transfer graph.`);
}

buildSpatialIndexes();

function getSlicedLineCoordinates(route, origIndex, destIndex) {
  const stopsList = route.namedStops && route.namedStops.length > 0 ? route.namedStops : route.rawStops;
  const origStop = stopsList[origIndex];
  const destStop = stopsList[destIndex];

  const rawStops = route.rawStops || [];
  let rawOrigIdx = rawStops.findIndex(s => s.id === origStop.id);
  let rawDestIdx = rawStops.findIndex(s => s.id === destStop.id);

  if (rawOrigIdx === -1) rawOrigIdx = 0;
  if (rawDestIdx === -1) rawDestIdx = rawStops.length - 1;

  if (!route.shapeCoordinates || route.shapeCoordinates.length === 0) {
    const subStops =
      rawStops.length > 0 && rawOrigIdx <= rawDestIdx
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

  return [[origStop.lng, origStop.lat], ...sliced, [destStop.lng, destStop.lat]];
}

function getAllStopsGeoJSON() {
  const stopsMap = new Map();

  Object.values(routes).forEach(route => {
    if (Array.isArray(route.rawStops)) {
      route.rawStops.forEach(stop => {
        if (!stopsMap.has(stop.id)) {
          stopsMap.set(stop.id, {
            type: 'Feature',
            geometry: {
              type: 'Point',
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
    type: 'FeatureCollection',
    features: Array.from(stopsMap.values())
  };
}

function buildOptionGeoJSON(opt, origLat, origLng, destLat, destLng) {
  const features = [];

  opt.timelineSteps.forEach(step => {
    if (step.type === 'walk' && step.coordinates && step.coordinates.length > 0) {
      features.push({
        type: 'Feature',
        geometry: {
          type: 'LineString',
          coordinates: step.coordinates
        },
        properties: { pathType: step.walkType || 'walk', title: step.title, color: step.color || '#3b82f6' }
      });
    }
  });

  opt.legs.forEach(leg => {
    features.push({
      type: 'Feature',
      geometry: {
        type: 'LineString',
        coordinates: leg.slicedCoordinates
      },
      properties: { pathType: 'bus', title: `Bus ${leg.code}\n${leg.name}`, color: leg.color }
    });

    features.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [leg.boardingStop.lng, leg.boardingStop.lat] },
      properties: { id: leg.boardingStop.id, name: leg.boardingStop.name, hasName: true, isStop: true }
    });

    features.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [leg.alightingStop.lng, leg.alightingStop.lat] },
      properties: { id: leg.alightingStop.id, name: leg.alightingStop.name, hasName: true, isStop: true }
    });
  });

  features.push({
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [origLng, origLat] },
    properties: { pointType: 'origin_pin', name: 'Start Location' }
  });

  features.push({
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [destLng, destLat] },
    properties: { pointType: 'dest_pin', name: 'Destination Location' }
  });

  return {
    type: 'FeatureCollection',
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
  if (!route) return res.status(404).json({ error: 'Route not found' });
  res.json(route);
});

app.get('/api/routes/:id/geojson', (req, res) => {
  const route = routes[req.params.id];
  if (!route) return res.status(404).json({ error: 'Route not found' });

  const lineCoords =
    route.shapeCoordinates && route.shapeCoordinates.length > 0
      ? route.shapeCoordinates
      : route.rawStops.map(s => [s.lng, s.lat]);

  const stopsToRender =
    route.namedStops && route.namedStops.length > 0 ? route.namedStops : route.rawStops.filter(s => s.hasName);

  const stopPointFeatures = stopsToRender.map(stop => ({
    type: 'Feature',
    geometry: {
      type: 'Point',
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
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        geometry: {
          type: 'LineString',
          coordinates: lineCoords
        },
        properties: { routeId: route.id, name: route.name }
      },
      ...stopPointFeatures
    ]
  });
});

// -------------------------------------------------------------------
// HIGH-PERFORMANCE RAPTOR TRIP PLANNER ENDPOINT
// -------------------------------------------------------------------
app.post('/api/plan-trip', async (req, res) => {
  const heapBefore = process.memoryUsage();
  const startTime = performance.now();
  const cpuStart = process.cpuUsage();

  const { originLocation, destinationLocation } = req.body;

  if (!originLocation || !destinationLocation) {
    return res.status(400).json({ error: 'Origin and destination locations are required.' });
  }

  const origLat = parseFloat(originLocation.lat);
  const origLng = parseFloat(originLocation.lng);
  const destLat = parseFloat(destinationLocation.lat);
  const destLng = parseFloat(destinationLocation.lng);

  const allStopsArray = Array.from(allStopsMap.values());

  // 1. Find Candidate Stops near Origin and Destination (sorted by distance)
  const candidateOriginStops = allStopsArray
    .map(s => ({ stop: s, dist: getHaversineDistance(origLat, origLng, s.lat, s.lng) }))
    .filter(item => item.dist <= 1500)
    .sort((a, b) => a.dist - b.dist)
    .slice(0, 6);

  const candidateDestStops = allStopsArray
    .map(s => ({ stop: s, dist: getHaversineDistance(destLat, destLng, s.lat, s.lng) }))
    .filter(item => item.dist <= 1500)
    .sort((a, b) => a.dist - b.dist)
    .slice(0, 6);

  const nearbyOriginStops = new Set(candidateOriginStops.map(c => c.stop.id));
  const nearbyDestStops = new Set(candidateDestStops.map(c => c.stop.id));

  let candidateOptionsFound = 0;
  let duplicateOptionsRemoved = 0;
  let stopsUpdated = 0;
  let maxRoundsProcessed = 0;
  const candidateRoutes = new Set();
  const rawCandidates = [];
  const palette = ['#4c1d95', '#2563eb', '#059669', '#d97706', '#7c3aed'];

  // 2. Execute RAPTOR Algorithm dynamically across Origin-Destination Pairs
  const departureSec = 21600; // 06:00:00 AM standard departure time

  for (const srcItem of candidateOriginStops) {
    for (const destItem of candidateDestStops) {
      if (srcItem.stop.id === destItem.stop.id) continue;

      const raptorResult = runRaptor({
        sourceStopId: srcItem.stop.id,
        targetStopId: destItem.stop.id,
        departureTime: departureSec,
        routes,
        stopRoutes,
        footpaths: raptorFootpaths,
        maxTransfers: 4
      });

      if (raptorResult && raptorResult.journey && raptorResult.journey.length > 0) {
        const transitLegs = raptorResult.journey.filter(item => item.transferType === 'transit');
        if (transitLegs.length === 0) continue;

        candidateOptionsFound++;
        const journeyMaxRound = Math.max(...raptorResult.journey.map(l => l.round));
        if (journeyMaxRound > maxRoundsProcessed) {
          maxRoundsProcessed = journeyMaxRound;
        }

        const parsedLegs = [];
        let validOption = true;

        transitLegs.forEach((tLeg, lIdx) => {
          const r = routes[tLeg.routeId];
          if (!r) {
            validOption = false;
            return;
          }

          candidateRoutes.add(r.id);
          const boardStop = allStopsMap.get(tLeg.fromStop);
          const alightStop = allStopsMap.get(tLeg.toStop);

          const stopsList = r.namedStops && r.namedStops.length > 0 ? r.namedStops : r.rawStops;
          let boardIdx = stopsList.findIndex(s => s.id === tLeg.fromStop);
          let alightIdx = stopsList.findIndex(s => s.id === tLeg.toStop);

          if (boardIdx === -1) boardIdx = 0;
          if (alightIdx === -1) alightIdx = stopsList.length - 1;
          const stopsCount = Math.max(1, Math.abs(alightIdx - boardIdx));

          stopsUpdated += stopsCount;
          const slicedCoords = getSlicedLineCoordinates(r, boardIdx, alightIdx);
          const durationMins = Math.max(1, Math.ceil((tLeg.arrTimeSec - tLeg.depTimeSec) / 60));

          parsedLegs.push({
            routeId: r.id,
            code: `Bus ${r.code || r.id}`,
            name: r.name,
            variant: r.variant || 'AM',
            boardingStop: boardStop || { id: tLeg.fromStop, name: tLeg.fromStop, lat: 7.07, lng: 125.61 },
            alightingStop: alightStop || { id: tLeg.toStop, name: tLeg.toStop, lat: 7.07, lng: 125.61 },
            durationMinutes: durationMins,
            stopsCount: stopsCount,
            startTime: formatTime12H(tLeg.depTimeSec),
            endTime: formatTime12H(tLeg.arrTimeSec),
            slicedCoordinates: slicedCoords,
            color: palette[lIdx % palette.length]
          });
        });

        if (!validOption || parsedLegs.length === 0) continue;

        const transfersCount = parsedLegs.length - 1;
        const routeCodes = parsedLegs.map(l => l.code).join(' → ');
        const transfersLabel =
          transfersCount === 0
            ? 'Direct Ride'
            : transfersCount === 1
            ? '1 Transfer'
            : `${transfersCount} Transfers`;

        const isDuplicate = rawCandidates.some(
          opt => opt.legs.map(l => l.routeId).join('->') === parsedLegs.map(l => l.routeId).join('->')
        );

        if (isDuplicate) {
          duplicateOptionsRemoved++;
        } else {
          rawCandidates.push({
            transfersCount,
            transfersLabel,
            code: routeCodes,
            titleCode: routeCodes,
            name: parsedLegs.map(l => l.name).join(' to '),
            legs: parsedLegs
          });
        }
      }
    }
  }

  rawCandidates.sort((a, b) => a.transfersCount - b.transfersCount);
  const selectedCandidates = rawCandidates.slice(0, 4);

  // 3. PARALLELIZED OSRM WALK FETCHES ACROSS CANDIDATES
  const walkPromises = [];

  selectedCandidates.forEach(cand => {
    // Initial walk
    walkPromises.push(
      fetchWalkingGeometry(origLat, origLng, cand.legs[0].boardingStop.lat, cand.legs[0].boardingStop.lng)
    );

    // Transfer walks between legs
    for (let i = 0; i < cand.legs.length - 1; i++) {
      walkPromises.push(
        fetchWalkingGeometry(
          cand.legs[i].alightingStop.lat,
          cand.legs[i].alightingStop.lng,
          cand.legs[i + 1].boardingStop.lat,
          cand.legs[i + 1].boardingStop.lng
        )
      );
    }

    // Final walk
    const lastLeg = cand.legs[cand.legs.length - 1];
    walkPromises.push(
      fetchWalkingGeometry(lastLeg.alightingStop.lat, lastLeg.alightingStop.lng, destLat, destLng)
    );
  });

  const walkGeometries = await Promise.all(walkPromises);

  let walkIdx = 0;
  const processedOptions = selectedCandidates.map(cand => {
    const timelineSteps = [];
    let totalTime = 0;

    // Leg 1 Origin Walk
    const walk1 = walkGeometries[walkIdx++];
    totalTime += walk1.durationMins;
    timelineSteps.push({
      type: 'walk',
      walkType: 'walk_origin',
      title: `Walk ${walk1.durationMins} min`,
      subtitle: `${originLocation.name || 'Origin'} → ${cand.legs[0].boardingStop.name}`,
      distanceMeters: walk1.distanceMeters,
      durationMins: walk1.durationMins,
      coordinates: walk1.coordinates,
      color: '#3b82f6'
    });

    cand.legs.forEach((leg, idx) => {
      totalTime += leg.durationMinutes;
      timelineSteps.push({
        type: 'bus',
        code: leg.code,
        name: leg.name,
        boardingStop: leg.boardingStop.name,
        alightingStop: leg.alightingStop.name,
        stopsCount: leg.stopsCount,
        durationMins: leg.durationMinutes,
        startTime: leg.startTime,
        endTime: leg.endTime,
        color: leg.color
      });

      if (idx < cand.legs.length - 1) {
        const transferWalk = walkGeometries[walkIdx++];
        totalTime += transferWalk.durationMins;
        timelineSteps.push({
          type: 'walk',
          walkType: 'walk_transfer',
          title: `Walk ${transferWalk.durationMins} min`,
          subtitle: `${leg.alightingStop.name} → ${cand.legs[idx + 1].boardingStop.name}`,
          distanceMeters: transferWalk.distanceMeters,
          durationMins: transferWalk.durationMins,
          coordinates: transferWalk.coordinates,
          color: '#d97706'
        });
      }
    });

    // Destination Walk
    const walkDest = walkGeometries[walkIdx++];
    totalTime += walkDest.durationMins;
    timelineSteps.push({
      type: 'walk',
      walkType: 'walk_dest',
      title: `Walk ${walkDest.durationMins} min`,
      subtitle: `${cand.legs[cand.legs.length - 1].alightingStop.name} → ${destinationLocation.name || 'Destination'}`,
      distanceMeters: walkDest.distanceMeters,
      durationMins: walkDest.durationMins,
      coordinates: walkDest.coordinates,
      color: '#f43f5e'
    });

    const optionObj = {
      ...cand,
      totalDurationMinutes: totalTime,
      timelineSteps
    };

    optionObj.geojson = buildOptionGeoJSON(optionObj, origLat, origLng, destLat, destLng);
    return optionObj;
  });

  processedOptions.sort((a, b) => a.totalDurationMinutes - b.totalDurationMinutes);
  if (processedOptions.length > 0) {
    processedOptions[0].isFastest = true;
  }

  const endTime = performance.now();
  const cpuDiff = process.cpuUsage(cpuStart);
  const heapAfter = process.memoryUsage();

  const executionTime = (endTime - startTime).toFixed(3);
  const cpuTime = ((cpuDiff.user + cpuDiff.system) / 1000).toFixed(3);
  const now = new Date();
  const departureTimeStr = now.toTimeString().slice(0, 5);

  const directCount = processedOptions.filter(o => o.transfersCount === 0).length;
  const doubleRideCount = processedOptions.filter(o => o.transfersCount === 1).length;
  const multiTransferCount = processedOptions.filter(o => o.transfersCount > 1).length;

  console.log(`\n---RAPTOR SEARCH SUMMARY---`);
  console.log(`Options found: ${processedOptions.length}`);
  console.log(`Performance stats: {`);
  console.log(`  roundsProcessed: ${maxRoundsProcessed},`);
  console.log(`  routesScanned: ${Object.keys(routes).length},`);
  console.log(`  stopsUpdated: ${stopsUpdated},`);
  console.log(`  candidateRoutesFound: ${candidateRoutes.size},`);
  console.log(`  candidateOptionsFound: ${candidateOptionsFound},`);
  console.log(`  uniqueOptionsFound: ${processedOptions.length},`);
  console.log(`  directOptionsFound: ${directCount},`);
  console.log(`  doubleRideOptionsFound: ${doubleRideCount},`);
  console.log(`  multiTransferOptionsFound: ${multiTransferCount},`);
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
  console.log(`Departure Time: ${departureTimeStr}\n`);

  console.log(`--- Algorithm Metrics ---`);
  console.log(`Rounds Processed: ${maxRoundsProcessed}`);
  console.log(`Routes Scanned: ${Object.keys(routes).length}`);
  console.log(`Stops Updated: ${stopsUpdated}\n`);

  console.log(`--- Additional Algorithm Metrics ---`);
  console.log(`Candidate Routes Found: ${candidateRoutes.size}`);
  console.log(`Candidate Options Found: ${candidateOptionsFound}`);
  console.log(`Recommended Options Found: ${processedOptions.length}`);
  console.log(`Direct Ride Options (0 transfers): ${directCount}`);
  console.log(`Double Ride Options (1 transfer): ${doubleRideCount}`);
  console.log(`Multi-Transfer Options (2+ transfers): ${multiTransferCount}\n`);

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
      error: `No transit routes found connecting ${originLocation.name || 'Origin'} to ${
        destinationLocation.name || 'Destination'
      }.`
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