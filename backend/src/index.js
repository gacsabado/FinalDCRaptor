import express from 'express';
import cors from 'cors';
import path from 'path';
import { fileURLToPath } from 'url';
import { loadNetworkData } from './dataLoader.js';
import { runRaptor } from './raptor.js';
import { journeyToGeoJSON } from './geojson.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = 5000;

app.use(cors());
app.use(express.json());

// Load dynamic data from backend/data/routes-main
const dataDirectory = path.join(__dirname, '../data/routes-main');
const networkData = loadNetworkData(dataDirectory);

console.log(`Loaded ${networkData.stops.length} stops and ${networkData.routes.length} routes from routes-main.`);

app.get('/api/stops', (req, res) => {
  res.json(networkData.stops);
});

app.post('/api/route', (req, res) => {
  const { sourceStop, targetStop, departureTime, maxTransfers = 4 } = req.body;

  if (!sourceStop || !targetStop || !departureTime) {
    return res.status(400).json({ error: 'Missing required query parameters' });
  }

  const result = runRaptor(networkData, sourceStop, targetStop, departureTime, maxTransfers);
  const geojson = journeyToGeoJSON(result.journey, networkData.stops);

  res.json({
    summary: result,
    geojson: geojson
  });
});

app.listen(PORT, () => {
  console.log(`RAPTOR Backend running on http://localhost:${PORT}`);
});