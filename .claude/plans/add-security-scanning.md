# Add automated dependency updates + security scanning to GitHub CI

## Context

The repo already has:
- **Dependabot** (`.github/dependabot.yml`) — automated dependency updates for npm (server), docker (server + importer), pip (importer), pub (Flutter), and github-actions. This already covers the "自動化更新套件" (automated package updates) part.
- `release.yml` (release-please + Docker publish + Play publish) and `pr-agent.yml`.

So the **new** work is the security scanning tooling. Per user choice: **CodeQL + Trivy**, triggered on **push/PR + weekly schedule**.

## What I'll add

Two new workflow files under `.github/workflows/`:

### 1. `codeql.yml` — GitHub CodeQL static analysis
- Triggers: `push` to `main`, `pull_request`, and a weekly `schedule` (cron).
- Languages: `javascript-typescript` (server) and `python` (importer). Dart/Flutter is not natively supported by CodeQL, so the Flutter app is covered by Trivy instead.
- Uses `github/codeql-action/init@v4`, `autobuild`, `analyze` (latest v4.37.6).
- `permissions: security-events: write` (required for code scanning).

### 2. `security-scan.yml` — Trivy (dependency + container + misconfig)
- Triggers: `push` to `main`, `pull_request`, weekly `schedule`.
- Uses `aquasecurity/trivy-action@v0.36.0`.
- **Filesystem scan** of the whole repo with `--scanners vuln,config`:
  - `vuln` covers all lockfiles: `server/package-lock.json` (npm), `server/importer/requirements.txt` (pip), `pubspec.lock` (Flutter/Dart).
  - `config` covers the two Dockerfiles for misconfiguration.
  - `--skip-dirs` for `server/node_modules`, `build`, `.dart_tool`, `.git`, `analysis_*`, `video`, `word`, `test` to avoid noise/false positives.
  - `--severity HIGH,CRITICAL` to keep the report actionable.
- **Container image scan** of the two Dockerfiles (`server/Dockerfile`, `server/importer/Dockerfile`) with `--scanners vuln` to catch base-image vulnerabilities.
- `--exit-code 1` on findings so the workflow fails loudly; `--format sarif` + `--output` to upload results to GitHub code scanning via `github/codeql-action/upload-sarif@v4`.

## Files touched
- **New:** `.github/workflows/codeql.yml`
- **New:** `.github/workflows/security-scan.yml`

No changes to existing workflows, Dependabot config, or app code.

## Verification
- `npx actionlint` (or a YAML parse) on both new files to confirm valid GitHub Actions syntax.
- Confirm action versions are pinned to the latest tags (codeql-action v4.37.6, trivy-action v0.36.0).
