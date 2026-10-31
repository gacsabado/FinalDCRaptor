/**
 * RAPTOR (Round-Based Public Transit Routing) Algorithm Implementation
 */

/**
 * Converts a time string (HH:MM:SS or HH:MM) to total seconds from midnight.
 * @param {string|number} time 
 * @returns {number}
 */
export function timeToSeconds(time) {
  if (typeof time === 'number') return time;
  if (!time) return Infinity;
  const parts = time.split(':').map(Number);
  const h = parts[0] || 0;
  const m = parts[1] || 0;
  const s = parts[2] || 0;
  return h * 3600 + m * 60 + s;
}

/**
 * Converts total seconds from midnight to formatted HH:MM:SS string.
 * @param {number} totalSeconds 
 * @returns {string|null}
 */
export function secondsToTime(totalSeconds) {
  if (totalSeconds === Infinity || totalSeconds === null || isNaN(totalSeconds)) return null;
  const h = Math.floor(totalSeconds / 3600).toString().padStart(2, '0');
  const m = Math.floor((totalSeconds % 3600) / 60).toString().padStart(2, '0');
  const s = Math.floor(totalSeconds % 60).toString().padStart(2, '0');
  return `${h}:${m}:${s}`;
}

/**
 * Finds the earliest trip et(r, p_i) on route r departing from stop p_i at or after minDepTime.
 */
function findEarliestTrip(trips, stopId, minDepTime) {
  let earliestTrip = null;
  let minTime = Infinity;

  for (const trip of trips) {
    const st = trip.stoptimes.find(s => s.stopId === stopId);
    if (st && st.dep >= minDepTime) {
      if (st.dep < minTime) {
        minTime = st.dep;
        earliestTrip = { trip, depTime: st.dep };
      }
    }
  }

  return earliestTrip;
}

/**
 * Reconstructs the multi-transfer journey from target stop backwards.
 */
function reconstructJourney(parent, tau, targetStopId, maxTransfers) {
  let bestK = -1;
  let minArr = Infinity;

  for (let k = 0; k <= maxTransfers; k++) {
    if (tau[k] && tau[k][targetStopId] !== undefined && tau[k][targetStopId] < minArr) {
      minArr = tau[k][targetStopId];
      bestK = k;
    }
  }

  if (bestK === -1 || minArr === Infinity) return null;

  const itinerary = [];
  let currentStop = targetStopId;
  let currentK = bestK;

  while (currentK > 0 && currentStop) {
    const leg = parent[currentK] ? parent[currentK][currentStop] : null;
    if (!leg) break;

    itinerary.unshift({
      round: currentK,
      transferType: leg.transferType,
      fromStop: leg.fromStop,
      toStop: leg.toStop,
      routeId: leg.routeId || null,
      tripId: leg.tripId || null,
      depTime: secondsToTime(leg.depTime),
      arrTime: secondsToTime(leg.arrTime),
      depTimeSec: leg.depTime,
      arrTimeSec: leg.arrTime,
      durationSeconds: leg.arrTime - leg.depTime
    });

    currentStop = leg.fromStop;
    currentK--;
  }

  return itinerary;
}

/**
 * Executes the RAPTOR routing algorithm.
 */
export function runRaptor({
  sourceStopId,
  targetStopId,
  departureTime,
  routes,
  stopRoutes,
  footpaths = {},
  maxTransfers = 4,
  transferBufferSeconds = 0
}) {
  const tauDeparture = typeof departureTime === 'string' ? timeToSeconds(departureTime) : departureTime;

  const tau = Array.from({ length: maxTransfers + 1 }, () => ({}));
  const tauStar = {};
  const parent = Array.from({ length: maxTransfers + 1 }, () => ({}));
  let markedStops = new Set();

  tau[0][sourceStopId] = tauDeparture;
  tauStar[sourceStopId] = tauDeparture;
  markedStops.add(sourceStopId);

  for (let k = 1; k <= maxTransfers; k++) {
    const Q = new Map();

    for (const p of markedStops) {
      const servingRoutes = stopRoutes[p] || [];
      for (const routeId of servingRoutes) {
        const route = routes[routeId];
        if (!route || !route.stops) continue;

        if (Q.has(routeId)) {
          const existingStop = Q.get(routeId);
          const idxExisting = route.stops.indexOf(existingStop);
          const idxCurrent = route.stops.indexOf(p);

          if (idxCurrent !== -1 && idxCurrent < idxExisting) {
            Q.set(routeId, p);
          }
        } else {
          Q.set(routeId, p);
        }
      }
    }

    markedStops.clear();

    for (const [routeId, boardFromStop] of Q.entries()) {
      const route = routes[routeId];
      if (!route || !route.stops || !route.trips) continue;

      let t = null;
      let boardStop = null;
      let boardDepTime = Infinity;

      const startIndex = route.stops.indexOf(boardFromStop);
      if (startIndex === -1) continue;

      for (let i = startIndex; i < route.stops.length; i++) {
        const pi = route.stops[i];
        const tauKMinus1 = tau[k - 1][pi] !== undefined ? tau[k - 1][pi] : Infinity;

        if (t !== null) {
          const stopTime = t.stoptimes.find(st => st.stopId === pi);
          if (stopTime) {
            const arrT = stopTime.arr;
            const tauStarPi = tauStar[pi] !== undefined ? tauStar[pi] : Infinity;
            const tauStarPt = tauStar[targetStopId] !== undefined ? tauStar[targetStopId] : Infinity;

            if (arrT < Math.min(tauStarPi, tauStarPt)) {
              tau[k][pi] = arrT;
              tauStar[pi] = arrT;
              parent[k][pi] = {
                fromStop: boardStop,
                toStop: pi,
                routeId,
                tripId: t.tripId,
                depTime: boardDepTime,
                arrTime: arrT,
                transferType: 'transit'
              };
              markedStops.add(pi);
            }
          }
        }

        if (tauKMinus1 !== Infinity) {
          const minDepTime = tauKMinus1 + transferBufferSeconds;
          let currentTripDep = Infinity;

          if (t !== null) {
            const currentStopTime = t.stoptimes.find(st => st.stopId === pi);
            if (currentStopTime) currentTripDep = currentStopTime.dep;
          }

          if (t === null || minDepTime < currentTripDep) {
            const earliest = findEarliestTrip(route.trips, pi, minDepTime);
            if (earliest) {
              t = earliest.trip;
              boardStop = pi;
              boardDepTime = earliest.depTime;
            }
          }
        }
      }
    }

    const footpathMarked = new Set();
    for (const p of markedStops) {
      const arrAtP = tau[k][p];
      if (arrAtP === undefined) continue;

      const neighborFootpaths = footpaths[p] || [];
      for (const fp of neighborFootpaths) {
        const pPrime = fp.toStopId;
        const walkDuration = fp.durationSeconds;
        const arrAtPPrime = arrAtP + walkDuration;

        const currentKArr = tau[k][pPrime] !== undefined ? tau[k][pPrime] : Infinity;
        const tauStarPt = tauStar[targetStopId] !== undefined ? tauStar[targetStopId] : Infinity;

        if (arrAtPPrime < currentKArr && arrAtPPrime < tauStarPt) {
          tau[k][pPrime] = arrAtPPrime;
          if (arrAtPPrime < (tauStar[pPrime] || Infinity)) {
            tauStar[pPrime] = arrAtPPrime;
          }
          parent[k][pPrime] = {
            fromStop: p,
            toStop: pPrime,
            depTime: arrAtP,
            arrTime: arrAtPPrime,
            transferType: 'footpath'
          };
          footpathMarked.add(pPrime);
        }
      }
    }

    footpathMarked.forEach(stop => markedStops.add(stop));

    if (markedStops.size === 0) break;
  }

  const journey = reconstructJourney(parent, tau, targetStopId, maxTransfers);

  return {
    sourceStopId,
    targetStopId,
    departureTime: secondsToTime(tauDeparture),
    earliestArrivalTime: secondsToTime(tauStar[targetStopId]),
    earliestArrivalSeconds: tauStar[targetStopId],
    journey,
    labels: tau
  };
}