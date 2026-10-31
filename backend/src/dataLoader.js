import fs from 'fs';
import path from 'path';

/**
 * Calculates walking duration in seconds between two coordinates using Haversine distance.
 * Assumes average walking speed of 1.2 m/s.
 */
function calculateWalkDuration(lat1, lon1, lat2, lon2) {
  const R = 6371e3;
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLon = (lon2 - lon1) * rad;

  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * rad) * Math.cos(lat2 * rad) *
    Math.sin(dLon / 2) * Math.sin(dLon / 2);

  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  const distanceMeters = R * c;

  const WALKING_SPEED_MPS = 1.2;
  return Math.round(distanceMeters / WALKING_SPEED_MPS);
}

/**
 * Iterates through all .json files in backend/data/routes-main and merges them.
 */
export function loadNetworkData(dataDirPath) {
  const stopsMap = new Map();
  const routesMap = new Map();
  const footpaths = [];

  if (!fs.existsSync(dataDirPath)) {
    console.warn(`Directory not found: ${dataDirPath}`);
    return { stops: [], routes: [], footpaths: [] };
  }

  const files = fs.readdirSync(dataDirPath).filter(file => file.endsWith('.json'));

  files.forEach(file => {
    const filePath = path.join(dataDirPath, file);
    try {
      const content = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
      const rawRoutes = Array.isArray(content) ? content : (content.routes || [content]);

      rawRoutes.forEach(r => {
        const routeId = r.id || r.route_id || path.basename(file, '.json');
        const routeStops = [];

        if (r.stops) {
          r.stops.forEach(s => {
            const stopId = typeof s === 'string' ? s : (s.id || s.stop_id);
            routeStops.push(stopId);

            if (typeof s === 'object' && !stopsMap.has(stopId)) {
              stopsMap.set(stopId, {
                id: stopId,
                name: s.name || s.stop_name || stopId,
                lat: parseFloat(s.lat || s.stop_lat || 0),
                lon: parseFloat(s.lon || s.stop_lon || 0)
              });
            }
          });
        }

        const trips = (r.trips || []).map((t, idx) => ({
          id: t.id || t.trip_id || `${routeId}_T${idx + 1}`,
          stop_times: (t.stop_times || t.stoptimes || []).map(st => ({
            stop_id: st.stop_id || st.stopId,
            arr: st.arr || st.arrival_time,
            dep: st.dep || st.departure_time
          }))
        }));

        routesMap.set(routeId, {
          id: routeId,
          stops: routeStops,
          trips: trips
        });
      });

      // Aggregate top-level stops if defined independently
      if (Array.isArray(content.stops)) {
        content.stops.forEach(s => {
          const stopId = s.id || s.stop_id;
          if (!stopsMap.has(stopId)) {
            stopsMap.set(stopId, {
              id: stopId,
              name: s.name || s.stop_name || stopId,
              lat: parseFloat(s.lat || s.stop_lat || 0),
              lon: parseFloat(s.lon || s.stop_lon || 0)
            });
          }
        });
      }

      // Aggregate explicit footpaths if defined in the file
      if (Array.isArray(content.footpaths)) {
        content.footpaths.forEach(fp => footpaths.push(fp));
      }
    } catch (err) {
      console.error(`Error reading ${file}:`, err);
    }
  });

  const stops = Array.from(stopsMap.values());

  // Auto-generate transfer footpaths between stops within 500 meters if none are provided
  if (footpaths.length === 0) {
    for (let i = 0; i < stops.length; i++) {
      for (let j = i + 1; j < stops.length; j++) {
        const s1 = stops[i];
        const s2 = stops[j];
        if (s1.lat && s1.lon && s2.lat && s2.lon) {
          const duration = calculateWalkDuration(s1.lat, s1.lon, s2.lat, s2.lon);
          if (duration <= 420) { // Max 7-minute walk threshold
            footpaths.push({ from: s1.id, to: s2.id, duration_sec: duration });
            footpaths.push({ from: s2.id, to: s1.id, duration_sec: duration });
          }
        }
      }
    }
  }

  return {
    stops,
    routes: Array.from(routesMap.values()),
    footpaths
  };
}