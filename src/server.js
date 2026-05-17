import 'dotenv/config';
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
const OPENCODE_BASE_URL = process.env.OPENCODE_BASE_URL || 'http://localhost:4096';
const OPENCODE_MODEL = process.env.OPENCODE_MODEL || 'deepseek-v4-flash';
const OPENCODE_PROVIDER = process.env.OPENCODE_PROVIDER || 'go';
const OPENCODE_API_KEY = String(process.env.OPENCODE_API_KEY || '').trim();
const OPENCODE_AUTH_HEADER = String(process.env.OPENCODE_AUTH_HEADER || 'Authorization').trim();
const OPENCODE_AUTH_SCHEME = String(process.env.OPENCODE_AUTH_SCHEME || 'Bearer').trim();
const OPENCODE_SERVER_USERNAME = String(process.env.OPENCODE_SERVER_USERNAME || 'opencode').trim();
const OPENCODE_SERVER_PASSWORD = String(process.env.OPENCODE_SERVER_PASSWORD || '').trim();
const OPENCODE_AUTO_START = String(process.env.OPENCODE_AUTO_START || 'true').toLowerCase() !== 'false';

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
  res.json({ STATUS, SOURCE_CHANNELS, PRIORITY, AI_ENABLED: true });
});

app.post('/api/ai/draft', requireAuth(), async (req, res, next) => {
  try {
    const rawText = String(req.body.rawText || '').trim();
    if (!rawText) {
      res.status(400).json({ error: 'rawText is required for AI draft generation.' });
      return;
    }

    const ai = await createAiDraft(rawText);
    res.json(ai);
  } catch (error) {
    next(error);
  }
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

async function createAiDraft(rawText) {
  const client = await getOpencodeClient();
  // Some OpenCode servers require explicit app initialization; treat as best effort.
  try {
    await unwrapOpencodeResult(await client.app.init({}), 'app.init');
  } catch (error) {
    console.warn(`OpenCode app.init skipped: ${error.message}`);
  }

  const prompt = [
    'You are helping a DHL logistics incident desk.',
    'Convert unstructured incident text into a structured draft.',
    'Do not invent facts. Use only details present in the incident text.',
    'Rules:',
    '- Keep title concise (max 70 chars).',
    '- Summary should be 1-2 sentences.',
    '- detailedDescription must be multi-line and include sections:',
    '  Incident Summary, Impact, Possible Cause, Evidence Mentioned, Recommended Next Action, Missing Information.',
    '- If a section detail is unknown, explicitly write "Not specified in source text."',
    '- tags should be 2-5 lowercase kebab-case tags.',
    '- priority should reflect operational urgency.',
    '- Return ONLY valid JSON with keys: title, summary, detailedDescription, tags, priority.',
    `- priority must be one of: ${PRIORITY.join(', ')}.`,
    'Incident text:',
    rawText
  ].join('\n');

  const sessionResult = unwrapOpencodeResult(await client.session.create({}), 'session.create');
  const sessionId = sessionResult?.id || null;
  if (!sessionId) {
    throw new Error('OpenCode session could not be created.');
  }

  await unwrapOpencodeResult(client.session.chat({
    path: { id: sessionId },
    body: {
      providerID: OPENCODE_PROVIDER,
      modelID: OPENCODE_MODEL,
      parts: [{ type: 'text', text: prompt }]
    }
  }), 'session.chat');

  const messagesResult = unwrapOpencodeResult(await client.session.messages({
    path: { id: sessionId }
  }), 'session.messages');

  const messages = Array.isArray(messagesResult) ? messagesResult : (messagesResult?.items || []);
  const assistantMessage = [...messages].reverse().find((msg) => msg?.info?.role === 'assistant');
  const text = (assistantMessage?.parts || [])
    .filter((part) => part?.type === 'text' && typeof part?.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();

  const parsed = parseJsonFromText(text);
  const normalized = (parsed && typeof parsed === 'object')
    ? parsed
    : buildFallbackDraft(rawText, text);

  const title = String(normalized.title || '').trim();
  const summary = String(normalized.summary || '').trim();
  const detailedDescription = String(normalized.detailedDescription || '').trim();
  const tags = Array.isArray(normalized.tags)
    ? normalized.tags.map((x) => String(x).trim()).filter(Boolean)
    : [];
  const priority = validPriority(normalized.priority || 'MEDIUM');

  if (!title || !summary || !detailedDescription) {
    throw new Error('AI response missing required title/summary/detailedDescription.');
  }

  return { title, summary, detailedDescription, tags, priority };
}

function unwrapOpencodeResult(result, operationName) {
  if (!result || typeof result !== 'object') {
    throw new Error(`OpenCode ${operationName} returned an unexpected response.`);
  }
  if (result.error) {
    const status = result.response?.status;
    const statusText = result.response?.statusText;
    const message = typeof result.error?.message === 'string'
      ? result.error.message
      : '';
    const data = result.error?.data ? JSON.stringify(result.error.data) : '';
    const parts = [
      `OpenCode ${operationName} failed`,
      status ? `status ${status}${statusText ? ` ${statusText}` : ''}` : '',
      message || '',
      data || ''
    ].filter(Boolean);
    if (status === 401) {
      parts.push('Check OpenCode server auth (Basic) and OPENCODE_SERVER_USERNAME/OPENCODE_SERVER_PASSWORD in .env.');
    }
    throw new Error(parts.join(': '));
  }
  if ('data' in result) {
    return result.data;
  }
  return result;
}

function parseJsonFromText(text) {
  const raw = String(text || '').trim();
  if (!raw) {
    return null;
  }

  try {
    return JSON.parse(raw);
  } catch {}

  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) {
    try {
      return JSON.parse(fenced[1].trim());
    } catch {}
  }

  const firstBrace = raw.indexOf('{');
  const lastBrace = raw.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    const maybeJson = raw.slice(firstBrace, lastBrace + 1);
    try {
      return JSON.parse(maybeJson);
    } catch {}
  }

  return null;
}

function buildFallbackDraft(rawText, modelText) {
  const cleanedRaw = String(rawText || '').replace(/\s+/g, ' ').trim();
  const cleanedModel = String(modelText || '').replace(/\s+/g, ' ').trim();
  const merged = [cleanedModel, cleanedRaw].filter(Boolean).join(' ').trim();
  const lower = merged.toLowerCase();

  const tags = [];
  if (/\blate|delay|delayed\b/.test(lower)) tags.push('late-delivery');
  if (/\bdamage|damaged|broken|crack|wet\b/.test(lower)) tags.push('parcel-damage');
  if (/\bwrong address|misroute|misrout|incorrect address\b/.test(lower)) tags.push('address-issue');
  if (/\bsystem|portal|app|scan|barcode|tracking\b/.test(lower)) tags.push('system-issue');
  if (tags.length === 0) tags.push('general-incident');

  let priority = 'MEDIUM';
  if (/\bcritical|urgent|asap|stuck|lost|hazard\b/.test(lower)) {
    priority = 'HIGH';
  }
  if (/\bsevere|major outage|safety\b/.test(lower)) {
    priority = 'CRITICAL';
  }

  const title = autoTitle(cleanedRaw || cleanedModel || 'Incident reported');
  const summarySource = cleanedModel || cleanedRaw || 'Incident details received from user input.';
  const summary = summarySource.slice(0, 220);
  const detailedDescription = [
    'Incident Summary:',
    summary || 'Not specified in source text.',
    '',
    'Impact:',
    inferImpact(lower),
    '',
    'Possible Cause:',
    inferCause(lower),
    '',
    'Evidence Mentioned:',
    cleanedRaw || 'Not specified in source text.',
    '',
    'Recommended Next Action:',
    inferAction(lower),
    '',
    'Missing Information:',
    'Order/parcel ID, exact timestamp, location/hub, and affected customer details were not clearly provided.'
  ].join('\n');

  return { title, summary, detailedDescription, tags, priority };
}

function inferImpact(lower) {
  if (/\blate|delay|delayed\b/.test(lower)) return 'Delivery timeline disruption and customer dissatisfaction risk.';
  if (/\bdamage|damaged|broken|crack|wet\b/.test(lower)) return 'Parcel integrity issue with potential claim/refund impact.';
  if (/\bwrong address|misroute|incorrect address\b/.test(lower)) return 'Delivery misroute risk and possible SLA breach.';
  if (/\bsystem|portal|app|scan|barcode|tracking\b/.test(lower)) return 'Operational visibility disruption for shipment processing.';
  return 'Operational incident requiring verification and follow-up.';
}

function inferCause(lower) {
  if (/\bwrong address|incorrect address\b/.test(lower)) return 'Address data mismatch or input error.';
  if (/\bscan|barcode|tracking|system|portal|app\b/.test(lower)) return 'System or scanning workflow issue.';
  if (/\bdamage|broken|crack|wet\b/.test(lower)) return 'Handling or transit condition issue.';
  if (/\blate|delay|delayed\b/.test(lower)) return 'Transit backlog, routing delay, or scheduling bottleneck.';
  return 'Not specified in source text.';
}

function inferAction(lower) {
  if (/\bdamage|damaged|broken|crack|wet\b/.test(lower)) return 'Verify package condition, attach photo evidence, and initiate claim assessment.';
  if (/\bwrong address|misroute|incorrect address\b/.test(lower)) return 'Validate destination details, correct routing, and notify delivery operations.';
  if (/\bsystem|portal|app|scan|barcode|tracking\b/.test(lower)) return 'Escalate to system support, reproduce issue, and monitor tracking updates.';
  if (/\blate|delay|delayed\b/.test(lower)) return 'Check current parcel location, prioritize dispatch, and update customer ETA.';
  return 'Assign reviewer to validate details and determine next operational step.';
}

let opencodeClientPromise = null;

async function getOpencodeClient() {
  if (opencodeClientPromise) {
    return opencodeClientPromise;
  }

  opencodeClientPromise = (async () => {
    const sdk = await import('@opencode-ai/sdk');

    if (OPENCODE_AUTO_START && typeof sdk.createOpencode === 'function') {
      try {
        const opencode = await sdk.createOpencode({
          cwd: rootDir
        });
        // SDK createOpencode() commonly returns { client, ... }.
        if (opencode?.client) {
          return opencode.client;
        }
        // Defensive fallback in case SDK returns the client directly.
        return opencode;
      } catch (error) {
        console.warn(`OpenCode auto-start failed, falling back to base URL mode: ${error.message}`);
      }
    }

    if (typeof sdk.createOpencodeClient === 'function') {
      const config = { baseUrl: OPENCODE_BASE_URL };
      const authHeaderValue = buildOpencodeAuthHeaderValue();
      if (authHeaderValue) {
        config.headers = { [OPENCODE_AUTH_HEADER]: authHeaderValue };
      }
      return sdk.createOpencodeClient(config);
    }

    throw new Error('OpenCode SDK did not expose createOpencode or createOpencodeClient.');
  })();

  return opencodeClientPromise;
}

function buildOpencodeAuthHeaderValue() {
  // OpenCode server auth uses HTTP Basic Auth when password is enabled.
  if (OPENCODE_SERVER_PASSWORD) {
    const encoded = Buffer.from(`${OPENCODE_SERVER_USERNAME}:${OPENCODE_SERVER_PASSWORD}`, 'utf8').toString('base64');
    return `Basic ${encoded}`;
  }

  if (!OPENCODE_API_KEY) {
    return '';
  }

  const scheme = OPENCODE_AUTH_SCHEME.trim();
  if (!scheme) {
    return OPENCODE_API_KEY;
  }

  if (scheme.toLowerCase() === 'basic') {
    const raw = OPENCODE_API_KEY.includes(':')
      ? OPENCODE_API_KEY
      : `${OPENCODE_SERVER_USERNAME}:${OPENCODE_API_KEY}`;
    return `Basic ${Buffer.from(raw, 'utf8').toString('base64')}`;
  }

  return `${scheme} ${OPENCODE_API_KEY}`;
}
