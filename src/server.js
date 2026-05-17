import express from 'express';
import multer from 'multer';
import { promises as fs } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { v4 as uuidv4 } from 'uuid';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const dataDir = path.join(rootDir, 'data');
const uploadsDir = path.join(rootDir, 'uploads');
const incidentsFile = path.join(dataDir, 'incidents.json');
const runsFile = path.join(dataDir, 'runs.json');

const PORT = process.env.PORT || 3000;
const RPA_API_KEY = process.env.RPA_API_KEY || 'demo-rpa-key';

const STATUS = ['NEW', 'IN_REVIEW', 'ASSIGNED', 'RESOLVED', 'REJECTED'];
const SOURCE_CHANNELS = ['EMAIL', 'TEAMS', 'TELEGRAM', 'PHONE', 'WAREHOUSE_NOTE', 'SYSTEM'];
const PRIORITY = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];

await ensurePaths();

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, uploadsDir),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const safeExt = ['.txt', '.pdf', '.docx', '.png', '.jpg', '.jpeg'].includes(ext) ? ext : '.bin';
    cb(null, `${Date.now()}-${uuidv4()}${safeExt}`);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 20 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = [
      'text/plain',
      'application/pdf',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'image/png',
      'image/jpeg'
    ];
    const ext = path.extname(file.originalname || '').toLowerCase();
    const extAllowed = ['.txt', '.pdf', '.docx', '.png', '.jpg', '.jpeg'];
    if (allowed.includes(file.mimetype) || extAllowed.includes(ext)) {
      cb(null, true);
      return;
    }
    cb(new Error('Only TXT, PDF, DOCX, PNG, JPG uploads are allowed.'));
  }
});

const app = express();
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use('/uploads', express.static(uploadsDir));
app.use(express.static(path.join(rootDir, 'public')));

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, app: 'DHL Incident Reporting System', now: new Date().toISOString() });
});

app.get('/api/meta', requireAuth({ allowRpa: true }), (_req, res) => {
  res.json({ STATUS, SOURCE_CHANNELS, PRIORITY });
});

app.get('/api/incidents', requireAuth({ allowRpa: true }), async (req, res, next) => {
  try {
    const incidents = await readJson(incidentsFile, []);
    const { q, tag, status, creator, dateFrom, dateTo } = req.query;

    let out = incidents;

    if (q) {
      const query = String(q).toLowerCase();
      out = out.filter((item) => [item.title, item.description, item.sourceChannel, item.priority, item.creator]
        .join(' ')
        .toLowerCase()
        .includes(query));
    }

    if (tag) {
      const wanted = String(tag).toLowerCase();
      out = out.filter((item) => (item.tags || []).some((t) => String(t).toLowerCase() === wanted));
    }

    if (status) {
      out = out.filter((item) => item.status === String(status).toUpperCase());
    }

    if (creator) {
      const c = String(creator).toLowerCase();
      out = out.filter((item) => String(item.creator || '').toLowerCase().includes(c));
    }

    if (dateFrom) {
      out = out.filter((item) => new Date(item.createdAt) >= new Date(String(dateFrom)));
    }

    if (dateTo) {
      out = out.filter((item) => new Date(item.createdAt) <= new Date(String(dateTo)));
    }

    out.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    res.json(out);
  } catch (error) {
    next(error);
  }
});

app.get('/api/incidents/:id', requireAuth({ allowRpa: true }), async (req, res, next) => {
  try {
    const incidents = await readJson(incidentsFile, []);
    const incident = incidents.find((x) => x.id === req.params.id);
    if (!incident) {
      res.status(404).json({ error: 'Incident not found' });
      return;
    }
    res.json(incident);
  } catch (error) {
    next(error);
  }
});

app.post('/api/incidents', requireAuth({ allowRpa: true }), upload.single('attachment'), async (req, res, next) => {
  try {
    const incidents = await readJson(incidentsFile, []);
    const actor = req.actor;

    const payload = normalizeIncoming(req.body);
    const title = payload.title || autoTitle(payload.rawText || payload.description);
    const description = payload.description || payload.rawText;

    if (!title || !description) {
      res.status(400).json({ error: 'title and description (or rawText) are required.' });
      return;
    }

    const now = new Date().toISOString();
    const incident = {
      id: uuidv4(),
      title,
      description,
      sourceChannel: validSource(payload.sourceChannel),
      priority: validPriority(payload.priority),
      tags: normalizeTags(payload.tags),
      creator: actor,
      status: validStatus(payload.status || 'NEW'),
      createdAt: now,
      updatedAt: now,
      attachmentPath: req.file ? `/uploads/${req.file.filename}` : null,
      dedupeHash: payload.dedupeHash || null
    };

    incidents.push(incident);
    await writeJson(incidentsFile, incidents);

    res.status(201).json(incident);
  } catch (error) {
    next(error);
  }
});

app.put('/api/incidents/:id', requireAuth({ allowRpa: true }), async (req, res, next) => {
  try {
    const incidents = await readJson(incidentsFile, []);
    const idx = incidents.findIndex((x) => x.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Incident not found' });
      return;
    }

    const payload = normalizeIncoming(req.body);
    const current = incidents[idx];

    const updated = {
      ...current,
      title: payload.title || current.title,
      description: payload.description || current.description,
      sourceChannel: payload.sourceChannel ? validSource(payload.sourceChannel) : current.sourceChannel,
      priority: payload.priority ? validPriority(payload.priority) : current.priority,
      tags: payload.tags !== undefined ? normalizeTags(payload.tags) : current.tags,
      status: payload.status ? validStatus(payload.status) : current.status,
      dedupeHash: payload.dedupeHash || current.dedupeHash || null,
      updatedAt: new Date().toISOString()
    };

    incidents[idx] = updated;
    await writeJson(incidentsFile, incidents);
    res.json(updated);
  } catch (error) {
    next(error);
  }
});

app.patch('/api/incidents/:id/status', requireAuth({ allowRpa: true }), async (req, res, next) => {
  try {
    const incidents = await readJson(incidentsFile, []);
    const idx = incidents.findIndex((x) => x.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Incident not found' });
      return;
    }

    const status = validStatus(req.body.status);
    incidents[idx] = {
      ...incidents[idx],
      status,
      updatedAt: new Date().toISOString()
    };

    await writeJson(incidentsFile, incidents);
    res.json(incidents[idx]);
  } catch (error) {
    next(error);
  }
});

app.delete('/api/incidents/:id', requireAuth({ allowRpa: true }), async (req, res, next) => {
  try {
    const incidents = await readJson(incidentsFile, []);
    const idx = incidents.findIndex((x) => x.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Incident not found' });
      return;
    }

    const [removed] = incidents.splice(idx, 1);
    await writeJson(incidentsFile, incidents);
    res.json({ ok: true, removedId: removed.id });
  } catch (error) {
    next(error);
  }
});

app.post('/api/rpa/runs', requireAuth({ requireRpa: true, allowRpa: true }), async (req, res, next) => {
  try {
    const runs = await readJson(runsFile, []);
    const body = req.body || {};
    const item = {
      runId: body.runId || uuidv4(),
      startedAt: body.startedAt || new Date().toISOString(),
      createdCount: Number(body.createdCount || 0),
      updatedCount: Number(body.updatedCount || 0),
      duplicateCount: Number(body.duplicateCount || 0),
      failedCount: Number(body.failedCount || 0),
      logPath: body.logPath || null,
      createdBy: 'RPA_BOT'
    };
    runs.push(item);
    await writeJson(runsFile, runs);
    res.status(201).json(item);
  } catch (error) {
    next(error);
  }
});

app.get('/api/rpa/runs', requireAuth({ allowRpa: true }), async (_req, res, next) => {
  try {
    const runs = await readJson(runsFile, []);
    runs.sort((a, b) => new Date(b.startedAt) - new Date(a.startedAt));
    res.json(runs);
  } catch (error) {
    next(error);
  }
});

app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(500).json({ error: err.message || 'Internal server error' });
});

app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});

function requireAuth(options = {}) {
  return (req, res, next) => {
    const actorHeader = req.header('x-user');
    const rpaKey = req.header('x-rpa-key');
    const isRpa = rpaKey && rpaKey === RPA_API_KEY;

    if (options.requireRpa) {
      if (!isRpa) {
        res.status(401).json({ error: 'Unauthorized: valid x-rpa-key required.' });
        return;
      }
      req.actor = 'RPA_BOT';
      next();
      return;
    }

    if (actorHeader) {
      req.actor = String(actorHeader).trim();
      next();
      return;
    }

    if (options.allowRpa && isRpa) {
      req.actor = 'RPA_BOT';
      next();
      return;
    }

    res.status(401).json({ error: 'Unauthorized: login first (x-user) or use valid x-rpa-key.' });
  };
}

function normalizeIncoming(body) {
  return {
    title: body.title,
    description: body.description,
    rawText: body.rawText,
    sourceChannel: body.sourceChannel,
    priority: body.priority,
    tags: body.tags,
    status: body.status,
    dedupeHash: body.dedupeHash
  };
}

function normalizeTags(value) {
  if (Array.isArray(value)) {
    return value.map((x) => String(x).trim()).filter(Boolean);
  }
  if (typeof value === 'string') {
    return value.split(',').map((x) => x.trim()).filter(Boolean);
  }
  return [];
}

function validStatus(value) {
  const v = String(value || '').toUpperCase();
  if (!STATUS.includes(v)) {
    throw new Error(`Invalid status: ${value}`);
  }
  return v;
}

function validSource(value) {
  const v = String(value || 'SYSTEM').toUpperCase();
  if (!SOURCE_CHANNELS.includes(v)) {
    return 'SYSTEM';
  }
  return v;
}

function validPriority(value) {
  const v = String(value || 'MEDIUM').toUpperCase();
  if (!PRIORITY.includes(v)) {
    return 'MEDIUM';
  }
  return v;
}

function autoTitle(text = '') {
  const cleaned = String(text).replace(/\s+/g, ' ').trim();
  if (!cleaned) {
    return '';
  }
  return cleaned.slice(0, 80);
}

async function ensurePaths() {
  await fs.mkdir(dataDir, { recursive: true });
  await fs.mkdir(uploadsDir, { recursive: true });

  await ensureFile(incidentsFile, '[]');
  await ensureFile(runsFile, '[]');
}

async function ensureFile(filePath, initial) {
  try {
    await fs.access(filePath);
  } catch {
    await fs.writeFile(filePath, initial, 'utf8');
  }
}

async function readJson(filePath, fallback) {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

async function writeJson(filePath, value) {
  await fs.writeFile(filePath, JSON.stringify(value, null, 2), 'utf8');
}
