[![Review Assignment Due Date](https://classroom.github.com/assets/deadline-readme-button-22041afd0340ce965d47ae6ef1cefeee28c7c493a6346c4f15d667ab976d596c.svg)](https://classroom.github.com/a/kdA5XVtV)

# DHL Delivery Incident Desk (SECJ3483 - Scenario 2)

A web-based Incident Reporting & Resolution System aligned to:
- SECJ3483 Web Technology Individual Assignment
- DHL DAC 3.0 Challenge
- Scenario 2: AI-Enhanced Incident Reporting & Resolution System

## Features Implemented
- Basic login identity (editor/reviewer/admin)
- Upload console with text, PDF, DOCX, image support
- Incident lifecycle with status transitions:
  - `NEW`, `IN_REVIEW`, `ASSIGNED`, `RESOLVED`, `REJECTED`
- Viewer page with search and filters (`q`, `tag`, `date`, `creator`, `status`)
- Full CRUD API with JSON
- RPA run logging endpoint
- Optional AI draft helper (`title`, `summary`, `tags`, `priority`) from raw incident text via OpenCode SDK
- JSON persistence (`data/incidents.json`, `data/runs.json`)

## API Endpoints
- `GET /api/health`
- `GET /api/meta`
- `POST /api/ai/draft`
- `POST /api/incidents`
- `GET /api/incidents`
- `GET /api/incidents/:id`
- `PUT /api/incidents/:id`
- `PATCH /api/incidents/:id/status`
- `DELETE /api/incidents/:id`
- `POST /api/rpa/runs`
- `GET /api/rpa/runs`

## Security Model
- Web/API requests require header: `x-user: <name>:<role>`
- RPA bot access allowed using header: `x-rpa-key: <key>`
- `RPA_API_KEY` defaults to `demo-rpa-key`

## Optional AI Setup (OpenCode SDK)
To enable AI drafting in the Upload Console:

1. Create local env file from template:
```bash
cp .env.example .env
```

2. Fill your provider API key in `.env` (for example `OPENAI_API_KEY`).

3. If your OpenCode server is protected, also set:
```env
OPENCODE_SERVER_USERNAME=opencode
OPENCODE_SERVER_PASSWORD=your_server_password
```

4. Install dependencies:
```bash
npm install
```

5. Start this app:
```bash
npm start
```

Default behavior:
- app connects to `OPENCODE_BASE_URL` (default `http://localhost:4096`)
- if your OpenCode server requires auth, app sends HTTP Basic auth using `OPENCODE_SERVER_USERNAME/OPENCODE_SERVER_PASSWORD`

Optional manual-server mode:
```bash
OPENCODE_AUTO_START=false OPENCODE_BASE_URL=http://localhost:4096 npm start
```

## Run
```bash
npm install
npm start
```

Then open: `http://localhost:3000`

## Smoke Test
```bash
npm run smoke
```

Covers: auth + create + list + status patch + delete + RPA run logging.

## RPA Simulation (Demo Support)
```bash
npm run rpa:simulate
```

This simulates ingestion + hash dedupe + create + run summary.

## Assignment Deliverables Mapping
- Web app source code: this repository
- Database/Sheet option: JSON files in `data/` (allowed by assignment)
- UiPath workflow guidance: `docs/uipath-workflow.md`
- Report support: `docs/report-outline.md`
- Demo support checklist: `docs/demo-checklist.md`
