/**
 * Visualization Module: Converts journey result to GeoJSON format[cite: 1]
 */
export function journeyToGeoJSON(journey, stops) {
  const stopMap = new Map(stops.map(s => [s.id, s]));

  const features = journey.map(leg => {
    const from = stopMap.get(leg.fromStop);
    const to = stopMap.get(leg.toStop);

    return {
      type: "Feature",
      geometry: {
        type: "LineString",
        coordinates: [
          [from.lon, from.lat],
          [to.lon, to.lat]
        ]
      },
      properties: {
        type: leg.type,
        routeId: leg.routeId || null,
        tripId: leg.tripId || null,
        fromStopName: from.name,
        toStopName: to.name,
        departure: leg.boardTimeFormatted,
        arrival: leg.arrTimeFormatted
      }
    };
  });

  return {
    type: "FeatureCollection",
    features
  };
}