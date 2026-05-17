# UiPath Workflow Design (Mandatory RPA Component)

## Objective
Automate ingestion of incident source files and update the web system with duplicate checks, error handling, and summary reporting.

## Suggested UiPath Flow
1. **Trigger**
- Use Orchestrator trigger or scheduled run.
- Source: Google Drive sync folder / designated inbox export folder.

2. **Read Input Files**
- Activities: `For Each File in Folder`, `Read Text File`, document extraction for PDF/DOCX.
- Build a normalized text payload.

3. **Duplicate Check (14 days)**
- Compute text hash (SHA256).
- Call `GET /api/incidents` (with `x-rpa-key`) and compare `dedupeHash` + `createdAt` within 14 days.
- If duplicate: increment duplicate counter, continue.

4. **Create Incident**
- Call `POST /api/incidents` with JSON body:
  - `title`, `description/rawText`, `sourceChannel`, `priority`, `tags`, `status`, `dedupeHash`
- Header: `x-rpa-key: demo-rpa-key` (or your env key)

5. **Status Updates (Optional in bot flow)**
- Use `PATCH /api/incidents/:id/status` for workflow progression.

6. **Error Handling**
- Wrap processing in `Try Catch`.
- On exception:
  - Take screenshot
  - Append log row (`filename`, `error`, `timestamp`)
  - Increment `failedCount`

7. **Summary Reporting**
- Call `POST /api/rpa/runs` with totals:
  - `createdCount`, `updatedCount`, `duplicateCount`, `failedCount`, `logPath`
- Send summary email to admin and attach log file.

## Required Evidence for Demo/Report
- Workflow diagram screenshot
- API request screenshots from UiPath HTTP Request activities
- Error-handling branch screenshot
- Summary email screenshot
