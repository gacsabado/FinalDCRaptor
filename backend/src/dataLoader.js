import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { timeToSeconds } from './raptor.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function extractCoordinates(obj) {
  let lat = obj.lat ?? obj.latitude ?? obj.y;
  let lng = obj.lng ?? obj.lon ?? obj.longitude ?? obj.x;

  if ((lat === undefined || lng === undefined) && Array.isArray(obj.coordinates)) {
    lng = obj.coordinates[0];
    lat = obj.coordinates[1];
  } else if ((lat === undefined || lng === undefined) && Array.isArray(obj.coord)) {
    lng = obj.coord[0];
    lat = obj.coord[1];
  }

  return {
    lat: lat !== undefined ? parseFloat(lat) : 7.0722,
    lng: lng !== undefined ? parseFloat(lng) : 125.6131
  };
}

function format12Hour(seconds) {
  if (seconds === Infinity || seconds === null || isNaN(seconds)) return '';
  let hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const ampm = hours >= 12 ? 'PM' : 'AM';
  hours = hours % 12;
  hours = hours ? hours : 12;
  const minsStr = minutes.toString().padStart(2, '0');
  return `${hours}:${minsStr} ${ampm}`;
}

function parseTo12Hour(val) {
  if (val === undefined || val === null || val === '') return '';
  if (typeof val === 'number') return format12Hour(val);
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (/am|pm/i.test(trimmed)) return trimmed;
    const sec = timeToSeconds(trimmed);
    if (sec !== Infinity && !isNaN(sec)) {
      return format12Hour(sec);
    }
    return trimmed;
  }
  return String(val);
}

export function loadRoutesData(dataDirPath = path.join(__dirname, '../data/routes-main')) {
  const routes = {};
  const stopRoutes = {};
  const footpaths = {};

  if (!fs.existsSync(dataDirPath)) {
    console.error(`Data directory not found at: ${dataDirPath}`);
    return { routes, stopRoutes, footpaths };
  }

  const files = fs.readdirSync(dataDirPath).filter(f => f.endsWith('.json') && f !== 'schema.json');

  for (const file of files) {
    const filePath = path.join(dataDirPath, file);
    try {
      const content = fs.readFileSync(filePath, 'utf-8');
      const routeData = JSON.parse(content);

      const routeId = routeData.route_id || routeData.id || path.basename(file, '.json');
      
      let variant = 'PM';
      const combinedNameStr = `${file} ${routeId} ${routeData.name || ''}`.toUpperCase();
      if (combinedNameStr.includes('AM')) {
        variant = 'AM';
      } else if (combinedNameStr.includes('PM')) {
        variant = 'PM';
      }

      let rawCode = routeData.route_number || routeData.code || routeData.short_name || routeId;
      let baseCode = String(rawCode).replace(/_(AM|PM)$/i, '').replace(/(AM|PM)$/i, '').trim();
      if (!baseCode.toUpperCase().startsWith('R') && !baseCode.toUpperCase().startsWith('BUS')) {
        if (/^\d+/.test(baseCode)) baseCode = `R${baseCode}`;
      }

      const routeName = routeData.name || routeData.route_name || routeData.title || 'Transit Line';

      // Gather points
      let allPoints = routeData.stops || routeData.waypoints || routeData.nodes || routeData.route_stops || routeData.points || [];

      const normalizedStops = allPoints.map((s, idx) => {
        const { lat, lng } = extractCoordinates(s);
        let rawName = typeof s === 'object' ? (s.name || s.stop_name || s.title) : String(s);
        const hasName = typeof rawName === 'string' && rawName.trim().length > 0 && !rawName.toLowerCase().startsWith('station ');
        
        const sId = String((typeof s === 'object' && (s.stop_id || s.id || s.code)) || (hasName ? rawName : `station_${idx + 1}`));
        const sName = hasName ? rawName.trim() : `Station ${idx + 1}`;

        return {
          id: sId,
          name: sName,
          hasName: hasName,
          lat,
          lng,
          desc: (typeof s === 'object' && (s.desc || s.description)) || '',
          isStop: true
        };
      });

      const namedStops = normalizedStops.filter(s => s.hasName);
      const displayStops = namedStops.length > 0 ? namedStops : normalizedStops;

      const normalizedShapeCoords = allPoints.map(w => {
        const { lat, lng } = extractCoordinates(w);
        return [lng, lat];
      });

      const rawTrips = routeData.trips || routeData.schedules || routeData.timetable || routeData.runs || [];

      const trips = rawTrips.map((t, idx) => {
        const tripId = t.trip_id || t.id || `${routeId}_trip_${idx + 1}`;
        const rawTimes = t.stoptimes || t.stop_times || t.times || t.schedule || t.stops || [];

        const stoptimes = rawTimes.map(st => {
          const sId = st.stop_id || st.id || st.stop;
          const arrRaw = st.arr ?? st.arrival_time ?? st.arrival ?? st.time;
          const depRaw = st.dep ?? st.departure_time ?? st.departure ?? arrRaw;

          return { stopId: String(sId), arr: timeToSeconds(arrRaw), dep: timeToSeconds(depRaw) };
        });

        return { tripId, stoptimes };
      });

      const stopIds = displayStops.map(s => s.id);

      // Single trip duration calculation
      let tripDurationMinutes = 0;
      if (trips.length > 0 && trips[0].stoptimes.length > 1) {
        const firstDep = trips[0].stoptimes[0].dep;
        const lastArr = trips[0].stoptimes[trips[0].stoptimes.length - 1].arr;
        if (lastArr > firstDep && firstDep !== Infinity) {
          tripDurationMinutes = Math.round((lastArr - firstDep) / 60);
        }
      }

      if (trips.length === 0 && displayStops.length > 0) {
        const startHour = variant === 'AM' ? 5 : 16;
        const minStartSec = startHour * 3600;

        const defaultStoptimes = displayStops.map((st, idx) => ({
          stopId: st.id,
          arr: minStartSec + (idx * 90),
          dep: minStartSec + (idx * 90) + 30
        }));

        trips.push({ tripId: `${routeId}_trip_default`, stoptimes: defaultStoptimes });
      }

      // Read top-level start_time & end_time properties directly from route JSON
      const jsonStartTime = routeData.start_time || routeData.operating_start || routeData.first_departure || routeData.schedule_start;
      const jsonEndTime = routeData.end_time || routeData.operating_end || routeData.last_arrival || routeData.schedule_end;
      const jsonHours = routeData.operating_hours || routeData.hours || routeData.service_hours;

      let operatingHours = "";
      if (jsonHours) {
        operatingHours = jsonHours;
      } else if (jsonStartTime && jsonEndTime) {
        operatingHours = `${parseTo12Hour(jsonStartTime)} – ${parseTo12Hour(jsonEndTime)}`;
      } else if (jsonStartTime) {
        operatingHours = parseTo12Hour(jsonStartTime);
      } else {
        operatingHours = variant === 'AM' ? "5:00 AM – 10:00 AM" : "4:00 PM – 9:00 PM";
      }

      if (!tripDurationMinutes) {
        tripDurationMinutes = Math.max(15, displayStops.length * 2);
      }

      routes[routeId] = {
        id: routeId,
        code: baseCode,
        variant: variant,
        name: routeName,
        operatingHours: operatingHours,
        durationMinutes: tripDurationMinutes,
        stops: stopIds,
        rawStops: normalizedStops,
        namedStops: displayStops,
        shapeCoordinates: normalizedShapeCoords,
        trips
      };

      for (const stopId of stopIds) {
        if (!stopRoutes[stopId]) stopRoutes[stopId] = [];
        if (!stopRoutes[stopId].includes(routeId)) {
          stopRoutes[stopId].push(routeId);
        }
      }

      if (Array.isArray(routeData.footpaths)) {
        for (const fp of routeData.footpaths) {
          const from = String(fp.from_stop_id || fp.from);
          const to = String(fp.to_stop_id || fp.to);
          const duration = fp.duration_seconds || fp.duration || 120;

          if (!footpaths[from]) footpaths[from] = [];
          footpaths[from].push({ toStopId: to, durationSeconds: duration });
        }
      }

    } catch (err) {
      console.warn(`Error parsing route file ${file}:`, err.message);
    }
  }

  return { routes, stopRoutes, footpaths };
}