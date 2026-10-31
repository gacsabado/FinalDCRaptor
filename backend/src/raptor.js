// Time utilities for HH:MM:SS conversion to seconds from midnight
export function timeToSec(timeStr) {
  if (typeof timeStr === 'number') return timeStr;
  const [h, m, s] = timeStr.split(':').map(Number);
  return h * 3600 + m * 60 + s;
}

export function secToTime(sec) {
  if (sec === Infinity || sec === null) return '--:--:--';
  const h = Math.floor(sec / 3600).toString().padStart(2, '0');
  const m = Math.floor((sec % 3600) / 60).toString().padStart(2, '0');
  const s = Math.floor(sec % 60).toString().padStart(2, '0');
  return `${h}:${m}:${s}`;
}

/**
 * RAPTOR Algorithm Implementation based on Algorithm 1[cite: 3]
 */
export function runRaptor(networkData, sourceStop, targetStop, departureTimeStr, maxRounds = 4) {
  const { stops, routes, footpaths } = networkData;
  const depTimeSec = timeToSec(departureTimeStr);

  // Pre-index routes by stop
  const routesServingStop = {};
  stops.forEach(s => (routesServingStop[s.id] = []));
  routes.forEach(route => {
    route.stops.forEach((stopId, idx) => {
      routesServingStop[stopId].push({ route, idx });
    });
  });

  // Pre-index footpaths by stop
  const footpathsFromStop = {};
  stops.forEach(s => (footpathsFromStop[s.id] = []));
  footpaths.forEach(fp => {
    footpathsFromStop[fp.from].push(fp);
  });

  // Multilabel state: tau[k][stopId] = earliest arrival time at round k[cite: 2, 3]
  const tau = Array.from({ length: maxRounds + 1 }, () => ({}));
  const tauStar = {}; // Best overall arrival time per stop[cite: 2, 3]
  const parent = Array.from({ length: maxRounds + 1 }, () => ({}));

  stops.forEach(s => {
    for (let k = 0; k <= maxRounds; k++) tau[k][s.id] = Infinity;
    tauStar[s.id] = Infinity;
  });

  // Initialization[cite: 2, 3]
  tau[0][sourceStop] = depTimeSec;
  tauStar[sourceStop] = depTimeSec;
  let markedStops = new Set([sourceStop]);

  for (let k = 1; k <= maxRounds; k++) {
    // Copy forward previous round arrival times[cite: 2]
    stops.forEach(s => {
      tau[k][s.id] = tau[k - 1][s.id];
    });

    // Step 1: Accumulate routes serving marked stops[cite: 3]
    const Q = new Map(); // route.id -> boarding stopId
    markedStops.forEach(p => {
      (routesServingStop[p] || []).forEach(({ route }) => {
        if (Q.has(route.id)) {
          const existingStop = Q.get(route.id);
          const existingIdx = route.stops.indexOf(existingStop);
          const currentIdx = route.stops.indexOf(p);
          if (currentIdx < existingIdx) Q.set(route.id, p);
        } else {
          Q.set(route.id, p);
        }
      });
    });

    markedStops.clear();

    // Step 2: Traverse each route[cite: 3]
    Q.forEach((boardingStop, routeId) => {
      const route = routes.find(r => r.id === routeId);
      let t = null; // Current trip
      let boardStopId = null;
      let boardTime = null;

      const startIndex = route.stops.indexOf(boardingStop);
      for (let i = startIndex; i < route.stops.length; i++) {
        const pi = route.stops[i];

        // Evaluate arrival if on a trip[cite: 3]
        if (t !== null) {
          const st = t.stop_times.find(s => s.stop_id === pi);
          const arrSec = timeToSec(st.arr);
          const targetCap = targetStop ? tauStar[targetStop] : Infinity;

          if (arrSec < Math.min(tauStar[pi], targetCap)) {
            tau[k][pi] = arrSec;
            tauStar[pi] = arrSec;
            parent[k][pi] = {
              type: 'TRANSIT',
              fromStop: boardStopId,
              toStop: pi,
              routeId: route.id,
              tripId: t.id,
              boardTime,
              arrTime: arrSec
            };
            markedStops.add(pi);
          }
        }

        // Can we catch an earlier trip?[cite: 3]
        const prevArr = tau[k - 1][pi];
        if (prevArr !== Infinity) {
          const et = route.trips.find(trip => {
            const st = trip.stop_times.find(s => s.stop_id === pi);
            return timeToSec(st.dep) >= prevArr;
          });

          if (et) {
            t = et;
            boardStopId = pi;
            boardTime = timeToSec(et.stop_times.find(s => s.stop_id === pi).dep);
          }
        }
      }
    });

    // Step 3: Footpaths[cite: 2, 3]
    const footpathMarked = new Set();
    markedStops.forEach(p => {
      (footpathsFromStop[p] || []).forEach(fp => {
        const walkArr = tau[k][p] + fp.duration_sec;
        if (walkArr < tau[k][fp.to]) {
          tau[k][fp.to] = walkArr;
          tauStar[fp.to] = Math.min(tauStar[fp.to], walkArr);
          parent[k][fp.to] = {
            type: 'FOOTPATH',
            fromStop: p,
            toStop: fp.to,
            duration: fp.duration_sec,
            arrTime: walkArr
          };
          footpathMarked.add(fp.to);
        }
      });
    });

    footpathMarked.forEach(s => markedStops.add(s));

    // Stopping criterion[cite: 3]
    if (markedStops.size === 0) break;
  }

  // Backtrack optimal journey
  const journey = reconstructPath(parent, tau, sourceStop, targetStop, maxRounds);

  return {
    source: sourceStop,
    target: targetStop,
    departureTime: departureTimeStr,
    arrivalTime: secToTime(tauStar[targetStop]),
    durationMinutes: tauStar[targetStop] !== Infinity ? Math.round((tauStar[targetStop] - depTimeSec) / 60) : null,
    journey
  };
}

function reconstructPath(parent, tau, source, target, maxRounds) {
  if (!target) return [];
  
  let bestRound = -1;
  let minArr = Infinity;

  for (let k = 1; k <= maxRounds; k++) {
    if (tau[k][target] < minArr) {
      minArr = tau[k][target];
      bestRound = k;
    }
  }

  if (bestRound === -1 || minArr === Infinity) return [];

  const legs = [];
  let currStop = target;
  let currRound = bestRound;

  while (currStop !== source && currRound > 0) {
    const leg = parent[currRound][currStop];
    if (!leg) {
      currRound--;
      continue;
    }
    legs.unshift({
      ...leg,
      boardTimeFormatted: leg.boardTime ? secToTime(leg.boardTime) : null,
      arrTimeFormatted: secToTime(leg.arrTime)
    });
    currStop = leg.fromStop;
    if (leg.type === 'TRANSIT') currRound--;
  }

  return legs;
}