import React, { useState, useEffect } from 'react';
import { MapContainer, TileLayer, Marker, Popup, GeoJSON } from 'react-leaflet';
import L from 'leaflet';
import './App.css';

// Fix default Leaflet icon paths
delete L.Icon.Default.prototype._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png',
  iconUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png',
  shadowUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png',
});

export default function App() {
  const [stops, setStops] = useState([]);
  const [sourceStop, setSourceStop] = useState('');
  const [targetStop, setTargetStop] = useState('');
  const [departureTime, setDepartureTime] = useState('08:00:00');
  const [routeResult, setRouteResult] = useState(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    fetch('http://localhost:5000/api/stops')
      .then(res => res.json())
      .then(data => {
        setStops(data);
        if (data.length >= 2) {
          setSourceStop(data[0].id);
          setTargetStop(data[2].id);
        }
      })
      .catch(err => console.error("Error fetching stops:", err));
  }, []);

  const handleSearch = async (e) => {
    e.preventDefault();
    setLoading(true);
    try {
      const res = await fetch('http://localhost:5000/api/route', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sourceStop, targetStop, departureTime })
      });
      const data = await res.json();
      setRouteResult(data);
    } catch (err) {
      console.error("Routing error:", err);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="app-container">
      <div className="sidebar">
        <h2>MoTrIS RAPTOR Router</h2>
        
        <form onSubmit={handleSearch}>
          <div className="form-group">
            <label>Source Stop</label>
            <select value={sourceStop} onChange={e => setSourceStop(e.target.value)}>
              {stops.map(s => <option key={s.id} value={s.id}>{s.name} ({s.id})</option>)}
            </select>
          </div>

          <div className="form-group">
            <label>Target Stop</label>
            <select value={targetStop} onChange={e => setTargetStop(e.target.value)}>
              {stops.map(s => <option key={s.id} value={s.id}>{s.name} ({s.id})</option>)}
            </select>
          </div>

          <div className="form-group">
            <label>Departure Time</label>
            <input 
              type="text" 
              value={departureTime} 
              onChange={e => setDepartureTime(e.target.value)} 
              placeholder="HH:MM:SS"
            />
          </div>

          <button type="submit" disabled={loading}>
            {loading ? 'Finding Route...' : 'Find Route'}
          </button>
        </form>

        {routeResult && routeResult.summary && (
          <div className="results-panel">
            <h3>Route Summary</h3>
            <p><strong>Arrival:</strong> {routeResult.summary.arrivalTime}</p>
            <p><strong>Duration:</strong> {routeResult.summary.durationMinutes} mins</p>
            <hr style={{ margin: '10px 0', borderColor: '#45475a' }} />
            <h4>Itinerary</h4>
            {routeResult.summary.journey.length === 0 ? (
              <p>No valid route found.</p>
            ) : (
              routeResult.summary.journey.map((leg, idx) => (
                <div key={idx} className={`leg-card ${leg.type}`}>
                  <strong>{leg.type === 'TRANSIT' ? `Route ${leg.routeId}` : 'Walk'}</strong>
                  <div>{leg.fromStop} ➔ {leg.toStop}</div>
                  <small>Arr: {leg.arrTimeFormatted}</small>
                </div>
              ))
            )}
          </div>
        )}
      </div>

      <div className="map-container">
        <MapContainer center={[14.5995, 120.9842]} zoom={14} style={{ height: '100%', width: '100%' }}>
          <TileLayer
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
            attribution="&copy; OpenStreetMap contributors"
          />
          {stops.map(s => (
            <Marker key={s.id} position={[s.lat, s.lon]}>
              <Popup><strong>{s.name}</strong><br/>ID: {s.id}</Popup>
            </Marker>
          ))}
          {routeResult && routeResult.geojson && (
            <GeoJSON 
              key={JSON.stringify(routeResult.geojson)} 
              data={routeResult.geojson}
              style={(feature) => ({
                color: feature.properties.type === 'TRANSIT' ? '#89b4fa' : '#a6e3a1',
                weight: 5,
                dashArray: feature.properties.type === 'FOOTPATH' ? '5, 10' : null
              })}
            />
          )}
        </MapContainer>
      </div>
    </div>
  );
}