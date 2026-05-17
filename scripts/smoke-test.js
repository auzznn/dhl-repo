import { spawn } from 'child_process';

const PORT = Number(process.env.SMOKE_PORT || 4173);
const BASE = `http://localhost:${PORT}`;

async function waitForServer(retries = 60) {
  for (let i = 0; i < retries; i += 1) {
    try {
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok) return;
    } catch {
      // ignore until ready
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Server did not start in time on port ${PORT}`);
}

function headers() {
  return {
    'Content-Type': 'application/json',
    'x-user': 'smoke:ADMIN'
  };
}

const server = spawn('node', ['src/server.js'], {
  stdio: 'inherit',
  env: { ...process.env, PORT: String(PORT) }
});

try {
  await waitForServer();

  const createRes = await fetch(`${BASE}/api/incidents`, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({
      title: 'Smoke Test Incident',
      description: 'Created by smoke test',
      sourceChannel: 'EMAIL',
      priority: 'HIGH',
      tags: 'smoke,test',
      status: 'NEW'
    })
  });
  if (!createRes.ok) throw new Error(`Create failed: ${createRes.status}`);
  const created = await createRes.json();

  const listRes = await fetch(`${BASE}/api/incidents?q=Smoke`, { headers: headers() });
  const listed = await listRes.json();
  if (!Array.isArray(listed) || !listed.find((x) => x.id === created.id)) {
    throw new Error('List check failed');
  }

  const patchRes = await fetch(`${BASE}/api/incidents/${created.id}/status`, {
    method: 'PATCH',
    headers: headers(),
    body: JSON.stringify({ status: 'IN_REVIEW' })
  });
  if (!patchRes.ok) throw new Error(`Status patch failed: ${patchRes.status}`);

  const runRes = await fetch(`${BASE}/api/rpa/runs`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-rpa-key': process.env.RPA_API_KEY || 'demo-rpa-key'
    },
    body: JSON.stringify({
      runId: 'SMOKE-RUN',
      createdCount: 1,
      updatedCount: 0,
      duplicateCount: 0,
      failedCount: 0,
      logPath: 'logs/smoke.log'
    })
  });
  if (!runRes.ok) throw new Error(`RPA run logging failed: ${runRes.status}`);

  const deleteRes = await fetch(`${BASE}/api/incidents/${created.id}`, {
    method: 'DELETE',
    headers: headers()
  });
  if (!deleteRes.ok) throw new Error(`Delete failed: ${deleteRes.status}`);

  console.log('Smoke test passed: auth, CRUD, status patch, and RPA run logging OK.');
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  server.kill('SIGTERM');
}
