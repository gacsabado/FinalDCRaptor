import React, { useState, useEffect, useMemo, useRef } from 'react';
import { MapContainer, TileLayer, GeoJSON, useMap, useMapEvents } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import './App.css';

delete L.Icon.Default.prototype._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-icon-2x.png',
  iconUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-icon.png',
  shadowUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-shadow.png',
});

function MapResizeFix() {
  const map = useMap();
  useEffect(() => {
    const timer = setTimeout(() => map.invalidateSize(), 150);
    return () => clearTimeout(timer);
  }, [map]);
  return null;
}

function MapClickPicker({ mapPickingMode, onMapLocationPicked }) {
  useMapEvents({
    click(e) {
      if (!mapPickingMode) return;
      const { lat, lng } = e.latlng;
      const formattedName = `Selected Location (${lat.toFixed(4)}, ${lng.toFixed(4)})`;
      onMapLocationPicked({
        name: formattedName,
        label: formattedName,
        address: 'Davao City, Davao del Sur',
        lat,
        lng,
        isCustom: true
      });
    }
  });
  return null;
}

function MapController({ geojson, focusedStop }) {
  const map = useMap();

  useEffect(() => {
    if (focusedStop) return;
    if (!geojson) return;
    try {
      const layer = L.geoJSON(geojson);
      const bounds = layer.getBounds();
      if (bounds.isValid()) {
        map.fitBounds(bounds, { padding: [50, 50] });
        map.closePopup();
      }
    } catch (e) {
      console.warn('Map bounds fit error:', e.message);
    }
  }, [geojson, focusedStop, map]);

  useEffect(() => {
    if (!focusedStop || typeof focusedStop.lat !== 'number' || typeof focusedStop.lng !== 'number') return;

    map.flyTo([focusedStop.lat, focusedStop.lng], 16, {
      animate: true,
      duration: 1.0
    });

    const timer = setTimeout(() => {
      map.eachLayer((layer) => {
        if (layer.feature && layer.feature.properties) {
          const p = layer.feature.properties;
          if (p.id === focusedStop.id || p.name === focusedStop.name) {
            if (typeof layer.openPopup === 'function') {
              layer.openPopup();
            }
          }
        }
      });
    }, 400);

    return () => clearTimeout(timer);
  }, [focusedStop, map]);

  return null;
}

function LocationSearchDropdown({
  label,
  locationValue,
  stopsList,
  onSelectLocation,
  onRequestPickOnMap,
  dotColor = 'blue'
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [geocodedResults, setGeocodedResults] = useState([]);
  const [searchingExternal, setSearchingExternal] = useState(false);
  const dropdownRef = useRef(null);

  const filteredStops = useMemo(() => {
    if (!searchTerm.trim()) return stopsList;
    return stopsList.filter(s => {
      const name = s.properties?.name || '';
      return name.toLowerCase().includes(searchTerm.toLowerCase());
    });
  }, [stopsList, searchTerm]);

  useEffect(() => {
    if (!searchTerm.trim() || searchTerm.length < 3) {
      setGeocodedResults([]);
      return;
    }

    const timer = setTimeout(() => {
      setSearchingExternal(true);
      const queryUrl = `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(
        searchTerm + ', Davao City'
      )}&countrycodes=ph&limit=5`;

      fetch(queryUrl)
        .then(res => res.json())
        .then(data => {
          if (Array.isArray(data)) {
            const places = data.map(item => ({
              name: item.display_name.split(',')[0],
              label: item.display_name.split(',')[0],
              address: item.display_name,
              lat: parseFloat(item.lat),
              lng: parseFloat(item.lon),
              isCustom: true
            }));
            setGeocodedResults(places);
          }
        })
        .catch(err => console.error('Geocoding error:', err))
        .finally(() => setSearchingExternal(false));
    }, 400);

    return () => clearTimeout(timer);
  }, [searchTerm]);

  const handleUseCurrentGPS = () => {
    if (!navigator.geolocation) {
      alert('Geolocation is not supported by your browser.');
      return;
    }

    navigator.geolocation.getCurrentPosition(
      position => {
        const { latitude, longitude } = position.coords;
        onSelectLocation({
          name: 'My Current Location (GPS)',
          label: 'My Current Location (GPS)',
          address: 'Davao City, Davao del Sur',
          lat: latitude,
          lng: longitude,
          isCustom: true
        });
        setIsOpen(false);
      },
      error => {
        alert(`Failed to detect GPS location: ${error.message}`);
      },
      { enableHighAccuracy: true }
    );
  };

  useEffect(() => {
    function handleClickOutside(event) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target)) {
        setIsOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  return (
    <div className="relative" ref={dropdownRef}>
      <div
        onClick={() => setIsOpen(!isOpen)}
        className={`w-full bg-white border-2 ${
          isOpen ? 'border-blue-500 shadow-md' : 'border-slate-200/90 hover:border-blue-400'
        } rounded-2xl p-3 flex items-center justify-between cursor-pointer transition`}
      >
        <div className="flex items-center space-x-3 overflow-hidden">
          <div className="flex items-center justify-center shrink-0">
            {dotColor === 'blue' ? (
              <svg className="w-5 h-5 text-blue-600" viewBox="0 0 24 24" fill="currentColor">
                <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="3" />
                <circle cx="12" cy="12" r="4" />
              </svg>
            ) : (
              <svg className="w-5 h-5 text-rose-500" viewBox="0 0 24 24" fill="currentColor">
                <path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5c-1.38 0-2.5-1.12-2.5-2.5s1.12-2.5 2.5-2.5 2.5 1.12 2.5 2.5-1.12 2.5-2.5 2.5z" />
              </svg>
            )}
          </div>
          <div className="truncate">
            <p className="font-extrabold text-slate-900 text-sm truncate leading-tight">
              {locationValue ? (locationValue.label || locationValue.name) : 'Select location'}
            </p>
            <p className="text-[11px] text-slate-500 font-medium truncate mt-0.5">
              {locationValue?.address || 'Davao City, Davao del Sur'}
            </p>
          </div>
        </div>
        <span className="text-slate-400 text-xs ml-2">▼</span>
      </div>

      {isOpen && (
        <div className="absolute left-0 right-0 top-[60px] z-50 bg-white border border-slate-200 rounded-2xl shadow-xl overflow-hidden p-2 space-y-2 animate-in fade-in duration-150">
          <div className="relative">
            <span className="absolute left-3 top-2.5 text-slate-400 text-xs">🔍</span>
            <input
              type="text"
              placeholder="Search address, establishment, or area..."
              value={searchTerm}
              onChange={e => setSearchTerm(e.target.value)}
              autoFocus
              className="w-full bg-slate-50 border border-slate-200 text-slate-800 text-xs rounded-xl pl-8 pr-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          <div className="space-y-0.5 pt-1 border-t border-slate-100">
            <button
              onClick={handleUseCurrentGPS}
              className="w-full text-left px-3 py-2 text-xs font-bold text-blue-600 hover:bg-blue-50 rounded-xl flex items-center space-x-2.5 transition"
            >
              <span>🎯</span>
              <span>Use current location (GPS)</span>
            </button>
            <button
              onClick={() => {
                setIsOpen(false);
                onRequestPickOnMap();
              }}
              className="w-full text-left px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 rounded-xl flex items-center space-x-2.5 transition"
            >
              <span>📍</span>
              <span>Select location on map</span>
            </button>
          </div>

          {searchingExternal && (
            <div className="p-2 text-center text-xs text-slate-400">Searching Davao City places...</div>
          )}

          {geocodedResults.length > 0 && (
            <div className="pt-1 border-t border-slate-100">
              <p className="px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">Places Search</p>
              {geocodedResults.map((place, idx) => (
                <div
                  key={idx}
                  onClick={() => {
                    onSelectLocation(place);
                    setIsOpen(false);
                  }}
                  className="px-3 py-2 text-xs hover:bg-blue-50 rounded-xl cursor-pointer"
                >
                  <p className="font-bold text-slate-900">{place.label || place.name}</p>
                  <p className="text-[10px] text-slate-500 truncate">{place.address}</p>
                </div>
              ))}
            </div>
          )}

          <div className="max-h-48 overflow-y-auto custom-scrollbar pt-1 border-t border-slate-100 space-y-1">
            <p className="px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">Transit Stations</p>
            {filteredStops.map(s => {
              const stopObj = {
                stopId: s.properties.id,
                name: s.properties.name,
                label: s.properties.name,
                address: 'Davao City Transit Station',
                lat: s.geometry.coordinates[1],
                lng: s.geometry.coordinates[0]
              };
              const isSelected = locationValue?.stopId === s.properties.id;

              return (
                <div
                  key={s.properties.id}
                  onClick={() => {
                    onSelectLocation(stopObj);
                    setIsOpen(false);
                    setSearchTerm('');
                  }}
                  className={`px-3 py-2 text-xs rounded-xl cursor-pointer font-medium flex items-center justify-between transition ${
                    isSelected ? 'bg-blue-50 text-blue-700 font-bold' : 'text-slate-800 hover:bg-slate-50'
                  }`}
                >
                  <span>{s.properties.name}</span>
                  {isSelected && <span>✓</span>}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

export default function App() {
  const [activeTab, setActiveTab] = useState('planner');
  const [stopsList, setStopsList] = useState([]);
  const [routesList, setRoutesList] = useState([]);

  // Trip Planner Location States (Toril District Hall -> Roxas Avenue)
  const [originLoc, setOriginLoc] = useState({
    lat: 7.0185,
    lng: 125.4971,
    name: 'Toril District Hall',
    label: 'Toril District Hall',
    address: 'Toril, Davao City, Davao del Sur'
  });

  const [destLoc, setDestLoc] = useState({
    lat: 7.0673,
    lng: 125.6120,
    name: 'Roxas Avenue',
    label: 'Roxas Avenue',
    address: 'Poblacion District, Davao City, Davao del Sur'
  });

  const [mapPickingMode, setMapPickingMode] = useState(null);

  const [journeyResult, setJourneyResult] = useState(null);
  const [selectedRouteOption, setSelectedRouteOption] = useState(null);
  const [selectedRoute, setSelectedRoute] = useState(null);
  const [activeVariant, setActiveVariant] = useState('AM');
  const [activeGeoJson, setActiveGeoJson] = useState(null);
  const [focusedStop, setFocusedStop] = useState(null);

  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [showTraffic, setShowTraffic] = useState(false);

  const namedStopsOptions = useMemo(() => {
    return stopsList.filter(f => {
      const name = f.properties?.name;
      return (
        name &&
        typeof name === 'string' &&
        name.trim().length > 0 &&
        !name.toLowerCase().startsWith('station ') &&
        f.properties?.hasName !== false
      );
    });
  }, [stopsList]);

  useEffect(() => {
    fetch('/api/stops')
      .then(res => res.json())
      .then(data => {
        if (data && data.features && data.features.length > 0) {
          setStopsList(data.features);
        }
      })
      .catch(err => console.error('Error loading stops:', err));

    fetch('/api/routes')
      .then(res => res.json())
      .then(data => {
        if (Array.isArray(data)) setRoutesList(data);
      })
      .catch(err => console.error('Error loading routes:', err));
  }, []);

  const pointToLayer = useMemo(() => {
    return (feature, latlng) => {
      const prop = feature.properties || {};

      if (prop.pointType === 'origin_pin') {
        return L.circleMarker(latlng, {
          radius: 9,
          fillColor: '#2563eb',
          color: '#ffffff',
          weight: 3,
          fillOpacity: 1
        });
      }
      if (prop.pointType === 'dest_pin') {
        return L.circleMarker(latlng, {
          radius: 9,
          fillColor: '#f43f5e',
          color: '#ffffff',
          weight: 3,
          fillOpacity: 1
        });
      }

      return L.circleMarker(latlng, {
        radius: 6,
        fillColor: prop.color || '#2563eb',
        color: '#ffffff',
        weight: 2,
        opacity: 1,
        fillOpacity: 0.95
      });
    };
  }, []);

  const getGeoJsonStyle = feature => {
    const prop = feature.properties || {};

    if (prop.pathType && prop.pathType.startsWith('walk')) {
      return {
        color: prop.color || '#3b82f6',
        weight: 4,
        dashArray: '6, 8',
        opacity: 0.9
      };
    }

    return {
      color: prop.color || '#2563eb',
      weight: 6,
      opacity: 0.95
    };
  };

  const onEachFeature = useMemo(() => {
    return (feature, layer) => {
      const p = feature.properties;
      if (p && feature.geometry.type === 'Point') {
        layer.bindPopup(`
          <div style="font-family: sans-serif; font-size: 12px; min-width: 120px;">
            <b style="color: #1e293b; font-size: 13px;">${p.name || 'Location'}</b>
            ${p.desc ? `<p style="color: #64748b; margin-top: 3px; font-size: 11px;">${p.desc}</p>` : ''}
          </div>
        `);
      }
    };
  }, []);

  const handleSelectRouteItem = async routeId => {
    setFocusedStop(null);
    try {
      const resRoute = await fetch(`/api/routes/${routeId}`);
      if (resRoute.ok) {
        const fullRoute = await resRoute.json();
        setSelectedRoute(fullRoute);
        setActiveVariant(fullRoute.variant || 'AM');
      }

      const resGeo = await fetch(`/api/routes/${routeId}/geojson`);
      if (resGeo.ok) {
        const geojson = await resGeo.json();
        setActiveGeoJson(geojson);
      }
    } catch (e) {
      console.error('Error loading route detail:', e);
    }
  };

  const handleToggleVariant = targetVariant => {
    setActiveVariant(targetVariant);
    setFocusedStop(null);
    if (!selectedRoute) return;

    const groupedRoute = routesList.find(r => r.code === selectedRoute.code);
    if (groupedRoute && groupedRoute.variants && groupedRoute.variants[targetVariant]) {
      handleSelectRouteItem(groupedRoute.variants[targetVariant]);
    }
  };

  const handleSwapStops = () => {
    const temp = originLoc;
    setOriginLoc(destLoc);
    setDestLoc(temp);
  };

  const handleMapLocationPicked = location => {
    if (mapPickingMode === 'origin') {
      setOriginLoc(location);
    } else if (mapPickingMode === 'dest') {
      setDestLoc(location);
    }
    setMapPickingMode(null);
  };

  const handleSearchRoutes = async () => {
    if (!originLoc || !destLoc) return;

    setLoading(true);
    setErrorMsg('');
    setJourneyResult(null);
    setSelectedRoute(null);
    setSelectedRouteOption(null);
    setFocusedStop(null);

    try {
      const res = await fetch('/api/plan-trip', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          originLocation: originLoc,
          destinationLocation: destLoc
        })
      });

      const data = await res.json();

      if (res.ok) {
        setJourneyResult(data);
        if (data.recommendedOptions && data.recommendedOptions.length > 0) {
          setSelectedRouteOption(data.recommendedOptions[0]);
          setActiveGeoJson(data.recommendedOptions[0].geojson || data.geojson);
        } else {
          setActiveGeoJson(data.geojson);
        }
      } else {
        setErrorMsg(data.error || 'No transit route available between these points.');
      }
    } catch (err) {
      setErrorMsg('Failed to connect to RAPTOR backend.');
    } finally {
      setLoading(false);
    }
  };

  const handleSelectOptionCard = option => {
    setSelectedRouteOption(option);
    setFocusedStop(null);
    if (option.geojson) {
      setActiveGeoJson(option.geojson);
    }
  };

  const sidebarStopsList = useMemo(() => {
    if (!selectedRoute) return [];
    if (Array.isArray(selectedRoute.namedStops) && selectedRoute.namedStops.length > 0) {
      return selectedRoute.namedStops;
    }
    return (selectedRoute.rawStops || []).filter(s => s.hasName);
  }, [selectedRoute]);

  const handleStopClick = stop => {
    if (!stop) return;
    if (focusedStop?.id === stop.id) {
      setFocusedStop(null);
    } else {
      setFocusedStop({
        id: stop.id,
        name: stop.name,
        lat: stop.lat,
        lng: stop.lng
      });
    }
  };

  return (
    <div className="flex flex-col h-screen w-screen overflow-hidden bg-slate-100">

      {mapPickingMode && (
        <div className="bg-amber-500 text-white text-xs font-bold px-4 py-2 text-center z-30 shadow-sm flex items-center justify-center space-x-3">
          <span>📍 Click anywhere on the map to select {mapPickingMode === 'origin' ? 'Origin' : 'Destination'} location</span>
          <button
            onClick={() => setMapPickingMode(null)}
            className="bg-black/20 hover:bg-black/30 px-2 py-0.5 rounded text-[11px]"
          >
            Cancel
          </button>
        </div>
      )}

    <div className="flex flex-1 relative overflow-hidden">
        <aside className="w-[420px] bg-white border-r border-slate-200 flex flex-col z-10 shadow-lg shrink-0">
          
          {/* Header Title Bar with Proper Spacing */}
          <div className="flex items-center space-x-3 px-5 py-4 border-b border-slate-100">
            <div className="bg-blue-600 p-2.5 rounded-xl flex items-center justify-center w-10 h-10 shrink-0 shadow-xs">
              <svg width="20" height="20" className="w-5 h-5 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M8 7h8m-8 4h8m-4 4h4M5 3h14a2 2 0 012 2v14a2 2 0 01-2 2H5a2 2 0 01-2-2V5a2 2 0 012-2z" />
              </svg>
            </div>
            <div>
              <h1 className="font-extrabold text-slate-900 text-base tracking-wide leading-none">RAPTOR Transit Network</h1>
              <p className="text-xs text-slate-400 mt-1 font-medium">Trip planning & route directory</p>
            </div>
          </div>

          {/* Navigation Tabs */}
          <div className="flex border-b border-slate-200 bg-slate-50 px-3 pt-3">
            <button
              onClick={() => { setActiveTab('planner'); setSelectedRoute(null); setFocusedStop(null); }}
              className={`flex-1 py-2.5 text-xs font-semibold rounded-t-lg transition flex items-center justify-center space-x-2 ${
                activeTab === 'planner'
                  ? 'border-b-2 border-blue-600 text-blue-600 bg-white shadow-xs'
                  : 'text-slate-500 hover:text-slate-700'
              }`}
            >
              <span>Trip Planner</span>
            </button>
            <button
              onClick={() => setActiveTab('routes')}
              className={`flex-1 py-2.5 text-xs font-semibold rounded-t-lg transition flex items-center justify-center space-x-2 ${
                activeTab === 'routes'
                  ? 'border-b-2 border-blue-600 text-blue-600 bg-white shadow-xs'
                  : 'text-slate-500 hover:text-slate-700'
              }`}
            >
              <span>Bus Routes ({routesList.length})</span>
            </button>
          </div>

          {/* Tab Content */}
          {activeTab === 'planner' ? (
            <div className="flex-1 overflow-y-auto custom-scrollbar p-5 space-y-4">
              <div className="bg-white rounded-2xl border border-slate-200/90 p-4 shadow-sm space-y-3">
                <div className="relative space-y-3">
                  <div>
                    <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                      Origin Location
                    </label>
                    <LocationSearchDropdown
                      label="Origin Stop"
                      locationValue={originLoc}
                      stopsList={namedStopsOptions}
                      onSelectLocation={setOriginLoc}
                      onRequestPickOnMap={() => setMapPickingMode('origin')}
                      dotColor="blue"
                    />
                  </div>

                  <div className="absolute right-3 top-[44px] z-20">
                    <button
                      onClick={handleSwapStops}
                      title="Swap Origin and Destination"
                      className="bg-white border border-slate-200 hover:border-blue-500 text-slate-500 hover:text-blue-600 p-2 rounded-full shadow-md transition hover:scale-105"
                    >
                      <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M7 16V4m0 0L3 8m4-4l4 4m6 0v12m0 0l4-4m-4 4l-4-4" />
                      </svg>
                    </button>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                      Destination Location
                    </label>
                    <LocationSearchDropdown
                      label="Destination Stop"
                      locationValue={destLoc}
                      stopsList={namedStopsOptions}
                      onSelectLocation={setDestLoc}
                      onRequestPickOnMap={() => setMapPickingMode('dest')}
                      dotColor="rose"
                    />
                  </div>
                </div>

                <button
                  onClick={handleSearchRoutes}
                  disabled={loading || !originLoc || !destLoc}
                  className="w-full bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white font-bold py-3 px-4 rounded-xl shadow-md transition duration-150 text-xs disabled:bg-slate-300 flex items-center justify-center space-x-2 mt-2"
                >
                  {loading ? (
                    <span>Searching Routes...</span>
                  ) : (
                    <>
                      <span>Search Routes</span>
                      <span>→</span>
                    </>
                  )}
                </button>
              </div>

              {errorMsg && (
                <div className="bg-rose-50 border border-rose-200 text-rose-700 text-xs p-3.5 rounded-xl font-medium">
                  {errorMsg}
                </div>
              )}

              {journeyResult && journeyResult.recommendedOptions && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                    <h3 className="font-extrabold text-slate-800 text-xs tracking-wider uppercase">
                      RECOMMENDED OPTIONS ({journeyResult.recommendedOptions.length})
                    </h3>
                  </div>

                  <div className="space-y-4">
                    {journeyResult.recommendedOptions.map((opt, idx) => {
                      const isSelected = selectedRouteOption?.code === opt.code;
                      return (
                        <div
                          key={idx}
                          onClick={() => handleSelectOptionCard(opt)}
                          className={`border rounded-2xl p-4 space-y-3 transition cursor-pointer ${
                            isSelected
                              ? 'bg-purple-50/50 border-indigo-600 ring-2 ring-indigo-500/20 shadow-md'
                              : 'bg-white border-slate-200/90 hover:border-indigo-400 shadow-2xs hover:shadow-md'
                          }`}
                        >
                          <div className="flex items-center justify-between">
                            <div className="flex items-center space-x-2">
                              <span className="bg-[#7c3aed] text-white text-xs font-bold px-2.5 py-1 rounded-md shadow-2xs">
                                {opt.transfersLabel}
                              </span>

                              {opt.isFastest && (
                                <span className="bg-emerald-100 text-emerald-800 text-xs font-bold px-2.5 py-1 rounded-md flex items-center space-x-1">
                                  <span>✨</span>
                                  <span>Fastest Trip</span>
                                </span>
                              )}
                            </div>

                            <span className="text-xs font-extrabold text-slate-700">
                              {opt.totalDurationMinutes} mins
                            </span>
                          </div>

                          <h4 className="font-extrabold text-slate-900 text-base leading-tight">
                            {opt.titleCode || opt.code}
                          </h4>

                          <div className="space-y-2 pt-1 border-t border-slate-100">
                            {opt.timelineSteps.map((step, stepIdx) => {
                              if (step.type === 'walk') {
                                return (
                                  <div
                                    key={stepIdx}
                                    className="bg-slate-50 border border-slate-200/80 rounded-xl p-3 flex items-center justify-between text-xs"
                                  >
                                    <div className="flex items-center space-x-2.5">
                                      <span className="text-slate-500 text-sm">🚶</span>
                                      <div>
                                        <p className="font-bold text-slate-800">{step.title}</p>
                                        <p className="text-[11px] text-slate-500 font-medium">{step.subtitle}</p>
                                      </div>
                                    </div>
                                    <span className="text-[11px] text-slate-400 font-semibold">{step.distanceMeters} m</span>
                                  </div>
                                );
                              }

                              if (step.type === 'bus') {
                                return (
                                  <div
                                    key={stepIdx}
                                    className="rounded-xl border border-indigo-200 overflow-hidden bg-white shadow-2xs"
                                  >
                                    <div
                                      className="px-3 py-1.5 text-white text-xs font-bold flex items-center justify-between"
                                      style={{ backgroundColor: step.color || '#4c1d95' }}
                                    >
                                      <span>{step.code} • {step.name}</span>
                                      <span className="text-[10px] opacity-90">{step.durationMins} mins</span>
                                    </div>

                                    <div className="p-3 text-xs space-y-1 bg-indigo-50/30">
                                      <p className="text-slate-700">Board: <strong className="text-slate-900">{step.boardingStop}</strong></p>
                                      <p className="text-slate-700">Get off: <strong className="text-slate-900">{step.alightingStop}</strong></p>
                                      <div className="text-[11px] text-indigo-700 font-bold pt-1">
                                        ⏱️ {step.startTime} → {step.endTime}
                                      </div>
                                    </div>
                                  </div>
                                );
                              }

                              return null;
                            })}
                          </div>

                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="flex-1 overflow-y-auto custom-scrollbar p-5">
              {selectedRoute ? (
                <div className="space-y-5">
                  <button
                    onClick={() => { setSelectedRoute(null); setFocusedStop(null); }}
                    className="text-xs font-semibold text-indigo-600 hover:text-indigo-800 flex items-center space-x-1.5"
                  >
                    <span>←</span>
                    <span>Back to Routes</span>
                  </button>

                  <div className="bg-[#f4f7ff] border border-slate-200/80 rounded-2xl p-5 space-y-4 shadow-sm">
                    <div className="flex items-center justify-between">
                      <span className="bg-[#4c1d95] text-white text-xs font-bold px-3 py-1.5 rounded-xl tracking-wide shadow-xs">
                        Bus {selectedRoute.code || 'R102'}
                      </span>

                      <div className="flex items-center space-x-2">
                        <div className="bg-slate-200/80 p-0.5 rounded-xl flex items-center">
                          <button
                            onClick={() => handleToggleVariant('AM')}
                            className={`px-3 py-1 text-xs font-bold rounded-lg transition ${
                              activeVariant === 'AM' ? 'bg-[#4338ca] text-white shadow-xs' : 'text-slate-500 hover:text-slate-800'
                            }`}
                          >
                            AM
                          </button>
                          <button
                            onClick={() => handleToggleVariant('PM')}
                            className={`px-3 py-1 text-xs font-bold rounded-lg transition ${
                              activeVariant === 'PM' ? 'bg-[#4338ca] text-white shadow-xs' : 'text-slate-500 hover:text-slate-800'
                            }`}
                          >
                            PM
                          </button>
                        </div>

                        <span className="bg-emerald-50 text-emerald-700 border border-emerald-200/70 text-xs font-semibold px-2.5 py-1 rounded-full flex items-center space-x-1.5">
                          <span className="w-2 h-2 rounded-full bg-emerald-500"></span>
                          <span>Active</span>
                        </span>
                      </div>
                    </div>

                    <h2 className="text-xl font-extrabold text-slate-900 tracking-tight leading-snug">
                      {selectedRoute.name}
                    </h2>

                    <div className="flex items-center space-x-4 text-xs font-semibold text-slate-500 pt-1 border-t border-slate-200/60">
                      <div className="flex items-center space-x-1.5">
                        <svg className="w-4 h-4 text-slate-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                        </svg>
                        <span>{selectedRoute.operatingHours}</span>
                      </div>
                      <span>{selectedRoute.durationMinutes} mins</span>
                      <span>{sidebarStopsList.length} stops</span>
                    </div>
                  </div>

                  <div className="flex items-center justify-between pt-1">
                    <h3 className="text-xs font-extrabold tracking-wider text-slate-700 uppercase">
                      ROUTE STOPS ({activeVariant})
                    </h3>
                    <span className="text-[11px] text-slate-400 font-normal">
                      Click stop to toggle focus
                    </span>
                  </div>

                  <div className="space-y-2.5">
                    {sidebarStopsList.map((stop, idx) => {
                      const isFocused = focusedStop?.id === stop.id;
                      return (
                        <div
                          key={stop.id || idx}
                          onClick={() => handleStopClick(stop)}
                          className={`group border rounded-xl p-3.5 flex items-center justify-between shadow-2xs hover:shadow-md cursor-pointer transition-all duration-150 active:scale-[0.99] ${
                            isFocused
                              ? 'bg-indigo-50/80 border-indigo-600 ring-1 ring-indigo-500'
                              : 'bg-white border-slate-200/80 hover:border-indigo-400'
                          }`}
                        >
                          <div className="flex items-center space-x-3">
                            <span className={`font-bold px-2.5 py-1 rounded-lg text-xs ${
                              isFocused ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-600'
                            }`}>
                              #{idx + 1}
                            </span>
                            <span className={`font-bold text-sm transition ${
                              isFocused ? 'text-indigo-900' : 'text-slate-800 group-hover:text-indigo-600'
                            }`}>
                              {stop.name}
                            </span>
                          </div>
                          <span className={`text-sm transition ${isFocused ? 'text-indigo-600 scale-110' : 'text-slate-400 group-hover:text-indigo-500'}`}>
                            {isFocused ? '🔍' : '📍'}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  <h3 className="font-bold text-slate-800 text-xs mb-2">Transit Directory</h3>
                  {routesList.map(r => (
                    <div
                      key={r.code}
                      onClick={() => handleSelectRouteItem(r.id)}
                      className="bg-slate-50 border border-slate-200 p-3.5 rounded-xl flex items-center justify-between hover:border-indigo-400 cursor-pointer transition shadow-2xs"
                    >
                      <div className="flex items-center space-x-3">
                        <span className="w-3 h-3 rounded-full shrink-0" style={{ backgroundColor: r.color }}></span>
                        <div>
                          <p className="text-xs font-bold text-slate-800">Bus {r.code} - {r.name}</p>
                          <div className="flex items-center space-x-2 mt-0.5">
                            <span className="bg-indigo-100 text-indigo-700 text-[10px] font-bold px-1.5 py-0.2 rounded">
                              {r.variantsList ? r.variantsList.join(' • ') : 'AM • PM'}
                            </span>
                            <span className="text-[11px] text-slate-500">• {r.stopsCount} stops • {r.durationMinutes || 35} mins</span>
                          </div>
                        </div>
                      </div>
                      <span className="text-xs text-slate-400">→</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </aside>

        <main className="flex-1 h-full w-full relative bg-slate-200">
          <MapContainer center={[7.0722, 125.6131]} zoom={14} style={{ width: '100%', height: '100%' }}>
            
            {/* Top-Right Floating Control */}
            <div className="absolute top-4 right-4 z-[1000]">
              <button
                onClick={() => setShowTraffic(!showTraffic)}
                className="flex items-center space-x-2 bg-slate-800 hover:bg-slate-700 active:scale-95 text-slate-200 text-xs font-bold px-3.5 py-2 rounded-xl border border-slate-700 shadow-md transition cursor-pointer"
              >
                <span className={`w-2.5 h-2.5 rounded-full ${showTraffic ? 'bg-amber-400' : 'bg-slate-500'}`}></span>
                <span>Traffic Layer {showTraffic ? 'On' : 'Off'}</span>
              </button>
            </div>

            <TileLayer
              attribution='&copy; <a href="https://maps.google.com">Google Maps</a>'
              url={showTraffic ? "https://{s}.google.com/vt/lyrs=m,traffic&x={x}&y={y}&z={z}" : "https://{s}.google.com/vt/lyrs=m&x={x}&y={y}&z={z}"}
              subdomains={['mt0', 'mt1', 'mt2', 'mt3']}
              maxZoom={20}
            />

            <MapResizeFix />
            <MapClickPicker mapPickingMode={mapPickingMode} onMapLocationPicked={handleMapLocationPicked} />
            <MapController geojson={activeGeoJson} focusedStop={focusedStop} />

            {activeGeoJson && (
              <GeoJSON
                key={JSON.stringify(activeGeoJson)}
                data={activeGeoJson}
                style={getGeoJsonStyle}
                pointToLayer={pointToLayer}
                onEachFeature={onEachFeature}
              />
            )}
          </MapContainer>
        </main>
      </div>
    </div>
  );
}