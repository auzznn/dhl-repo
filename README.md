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
- JSON persistence (`data/incidents.json`, `data/runs.json`)

## API Endpoints
- `GET /api/health`
- `GET /api/meta`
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
