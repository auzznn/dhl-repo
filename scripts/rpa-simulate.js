import crypto from 'crypto';

const BASE = process.env.BASE_URL || 'http://localhost:3000';
const RPA_KEY = process.env.RPA_API_KEY || 'demo-rpa-key';

const sampleInputs = [
  {
    filename: 'incident-1-email.txt',
    text: 'Customer reports parcel damaged and wet packaging at Johor branch. Need urgent review.',
    sourceChannel: 'EMAIL'
  },
  {
    filename: 'incident-2-teams.txt',
    text: 'Delivery delayed by 2 days due to wrong route mapping from system batch #A3901.',
    sourceChannel: 'TEAMS'
  },
  {
    filename: 'incident-2-duplicate.txt',
    text: 'Delivery delayed by 2 days due to wrong route mapping from system batch #A3901.',
    sourceChannel: 'TEAMS'
  }
];

function hashText(text) {
  return crypto.createHash('sha256').update(text).digest('hex');
}

async function api(path, options = {}) {
  const res = await fetch(`${BASE}${path}`, options);
  if (!res.ok) {
    const e = await res.json().catch(() => ({}));
    throw new Error(e.error || `${res.status}`);
  }
  return res.json();
}

async function main() {
  const incidents = await api('/api/incidents', { headers: { 'x-rpa-key': RPA_KEY } });
  const now = Date.now();
  const fourteenDaysMs = 14 * 24 * 60 * 60 * 1000;

  let createdCount = 0;
  let duplicateCount = 0;
  let failedCount = 0;

  for (const item of sampleInputs) {
    try {
      const dedupeHash = hashText(item.text);
      const duplicate = incidents.find((inc) =>
        inc.dedupeHash === dedupeHash &&
        now - new Date(inc.createdAt).getTime() < fourteenDaysMs
      );

      if (duplicate) {
        duplicateCount += 1;
        console.log(`[DUPLICATE] ${item.filename} -> existing incident ${duplicate.id}`);
        continue;
      }

      const payload = {
        title: item.text.slice(0, 60),
        description: item.text,
        rawText: item.text,
        sourceChannel: item.sourceChannel,
        priority: 'MEDIUM',
        tags: 'rpa-import,simulated',
        status: 'NEW',
        dedupeHash
      };

      const created = await api('/api/incidents', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-rpa-key': RPA_KEY
        },
        body: JSON.stringify(payload)
      });

      incidents.push(created);
      createdCount += 1;
      console.log(`[CREATED] ${item.filename} -> ${created.id}`);
    } catch (error) {
      failedCount += 1;
      console.error(`[FAILED] ${item.filename}: ${error.message}`);
    }
  }

  await api('/api/rpa/runs', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-rpa-key': RPA_KEY
    },
    body: JSON.stringify({
      runId: `SIM-${Date.now()}`,
      startedAt: new Date().toISOString(),
      createdCount,
      updatedCount: 0,
      duplicateCount,
      failedCount,
      logPath: 'logs/rpa-simulated.log'
    })
  });

  console.log('RPA simulation complete:', { createdCount, duplicateCount, failedCount });
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
