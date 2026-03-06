'use strict';

const fs      = require('fs');
const path    = require('path');
const { execFile } = require('child_process');
const express = require('express');
const { runOnce } = require('./monitor');
const { scoreListings } = require('./scorer');

const DATA_DIR   = path.join(__dirname, 'data');
const SEARCHES_F = path.join(DATA_DIR, 'searches.json');
const RESULTS_F  = path.join(DATA_DIR, 'results.json');
const SEEN_F     = path.join(DATA_DIR, 'seen.json');

const PORT     = parseInt(process.env.PORT || '3000', 10);
const INTERVAL = parseInt(process.env.MONITOR_INTERVAL || '60', 10); // minutes

// ---------------------------------------------------------------------------
// File helpers
// ---------------------------------------------------------------------------
function readJSON(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch { return fallback; }
}

function writeJSON(file, data) {
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
}

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(SEARCHES_F)) writeJSON(SEARCHES_F, []);
  if (!fs.existsSync(RESULTS_F))  writeJSON(RESULTS_F, []);
  if (!fs.existsSync(SEEN_F))     writeJSON(SEEN_F, {});
}

// ---------------------------------------------------------------------------
// Monitor state
// ---------------------------------------------------------------------------
const monitorState = {
  lastRun:   null,
  nextRun:   null,
  running:   false,
  newCount:  0,
  totalRuns: 0,
};

let monitorTimer = null;

async function triggerRun() {
  if (monitorState.running) return { skipped: true };
  monitorState.running = true;
  try {
    const result = await runOnce({ quiet: false });
    monitorState.lastRun  = new Date().toISOString();
    monitorState.newCount = result.newCount;
    monitorState.totalRuns++;
    return result;
  } finally {
    monitorState.running = false;
    scheduleNext();
  }
}

function scheduleNext() {
  if (monitorTimer) clearTimeout(monitorTimer);
  const ms = INTERVAL * 60 * 1000;
  monitorState.nextRun = new Date(Date.now() + ms).toISOString();
  monitorTimer = setTimeout(() => triggerRun(), ms);
}

// ---------------------------------------------------------------------------
// Express app
// ---------------------------------------------------------------------------
const app = express();
app.use(express.json());

// Serve dashboard
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'dashboard.html'));
});

// --- Searches ---
app.get('/api/searches', (req, res) => {
  const searches = readJSON(SEARCHES_F, []);
  // Annotate with new-listing counts
  const results = readJSON(RESULTS_F, []);
  const withCounts = searches.map(s => ({
    ...s,
    newCount: results.filter(r => r.searchId === s.id && !r.dismissed).length,
  }));
  res.json(withCounts);
});

app.post('/api/searches', (req, res) => {
  const searches = readJSON(SEARCHES_F, []);
  const { name, filters } = req.body;
  if (!name || !filters) return res.status(400).json({ error: 'name and filters required' });

  const newSearch = {
    id:        `search-${Date.now()}`,
    name,
    filters,
    enabled:   true,
    createdAt: new Date().toISOString(),
  };
  searches.push(newSearch);
  writeJSON(SEARCHES_F, searches);
  res.status(201).json(newSearch);
});

app.put('/api/searches/:id', (req, res) => {
  const searches = readJSON(SEARCHES_F, []);
  const idx = searches.findIndex(s => s.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'not found' });

  searches[idx] = { ...searches[idx], ...req.body, id: req.params.id };
  writeJSON(SEARCHES_F, searches);
  res.json(searches[idx]);
});

app.delete('/api/searches/:id', (req, res) => {
  let searches = readJSON(SEARCHES_F, []);
  const before = searches.length;
  searches = searches.filter(s => s.id !== req.params.id);
  if (searches.length === before) return res.status(404).json({ error: 'not found' });
  writeJSON(SEARCHES_F, searches);
  res.json({ ok: true });
});

// --- Results ---
app.get('/api/results', (req, res) => {
  let results = readJSON(RESULTS_F, []);
  if (req.query.searchId) results = results.filter(r => r.searchId === req.query.searchId);
  res.json(results);
});

app.get('/api/results/new', (req, res) => {
  const results = readJSON(RESULTS_F, []);
  res.json(results.filter(r => !r.dismissed));
});

app.post('/api/results/:id/dismiss', (req, res) => {
  const results = readJSON(RESULTS_F, []);
  const item = results.find(r => r.id === req.params.id);
  if (!item) return res.status(404).json({ error: 'not found' });
  item.dismissed = true;
  item.dismissedAt = new Date().toISOString();
  writeJSON(RESULTS_F, results);
  res.json({ ok: true });
});

app.post('/api/results/score-all', async (req, res) => {
  try {
    const results  = readJSON(RESULTS_F, []);
    const unscored = results.filter(r => !r.aiScoredAt);
    if (!unscored.length) return res.json({ scored: 0, message: 'All listings already scored' });

    const scored    = await scoreListings(unscored);
    const scoredMap = new Map(scored.map(l => [l.id, l]));
    const updated   = results.map(r => scoredMap.get(r.id) ?? r);
    writeJSON(RESULTS_F, updated);

    const mustSee   = scored.filter(l => l.aiFlag === 'must-see').length;
    const important = scored.filter(l => l.aiFlag === 'important').length;
    res.json({ scored: scored.length, mustSee, important });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.post('/api/results/:id/save', (req, res) => {
  const results = readJSON(RESULTS_F, []);
  const item = results.find(r => r.id === req.params.id);
  if (!item) return res.status(404).json({ error: 'not found' });

  const notes = req.body.notes || '';
  const args  = [path.join(__dirname, 'save.js'), JSON.stringify(item)];
  if (notes) args.push(notes);

  execFile('node', args, { env: process.env }, (err, stdout, stderr) => {
    if (err) return res.status(500).json({ error: stderr || err.message });
    item.savedToNotion = true;
    item.savedAt = new Date().toISOString();
    writeJSON(RESULTS_F, results);
    res.json({ ok: true, output: stdout });
  });
});

// --- Monitor ---
app.post('/api/monitor/run', async (req, res) => {
  if (monitorState.running) return res.json({ skipped: true, reason: 'already running' });
  try {
    const result = await triggerRun();
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/monitor/status', (req, res) => {
  res.json({
    ...monitorState,
    intervalMinutes: INTERVAL,
  });
});

// --- Stats ---
app.get('/api/stats', (req, res) => {
  const searches = readJSON(SEARCHES_F, []);
  const results  = readJSON(RESULTS_F, []);
  res.json({
    totalSearches:   searches.length,
    enabledSearches: searches.filter(s => s.enabled).length,
    totalResults:    results.length,
    newResults:      results.filter(r => !r.dismissed).length,
    dismissedResults: results.filter(r => r.dismissed).length,
    savedToNotion:   results.filter(r => r.savedToNotion).length,
  });
});

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------
ensureDataDir();
app.listen(PORT, () => {
  console.log(`StreetEasy Monitor dashboard → http://localhost:${PORT}`);
  console.log(`Monitor interval: every ${INTERVAL} minute(s)`);
  // Kick off first run immediately, then schedule
  triggerRun().catch(console.error);
});
