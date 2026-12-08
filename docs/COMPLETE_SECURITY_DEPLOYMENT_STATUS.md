# ExpenseAI Tracker — Complete Security & Deployment Status Investigation

> **Investigation Type:** Read-Only Verification (no source files, `.env`, credentials, Git state, or dependencies modified)  
> **Status Legend:** `VERIFIED` | `NOT VERIFIED` | `NEEDS ACTION` | `BLOCKED` | `NOT APPLICABLE`  
> **Security Notice:** Zero secret values, passwords, tokens, or full connection URIs appear in this report.

---

## 1. Current Project Status

| Readiness Dimension | Status | Evidence Summary |
| :--- | :--- | :--- |
| **Local Development Ready** | `VERIFIED` | Local `.env` has rotated `JWT_SECRET` (96 chars), `MONGODB_URI` (local MongoDB), and `PORT`; `app.js` and `ai-service/app.py` pass syntax/AST checks; isolated full-stack test suite (`npm test`) passed exit code `0` after final code edits. *(Note: `AI_SERVICE_TOKEN` is absent from local `.env`, so local FastAPI relies on loopback restriction unless configured.)* |
| **Application Testing Ready** | `VERIFIED` | Self-contained isolated runner [`test/run_all.js`](file:///c:/Users/ganiy/OneDrive/Desktop/project/Expense-AI--main/test/run_all.js) (`npm test`) spins up isolated MongoDB (`27099`), FastAPI (`8099` with `AI_SERVICE_TOKEN`), and Express (`3099`/`3100`) and executes all 4 suites without touching production data. |
| **GitHub Repository Safe** | `NEEDS ACTION` | **CRITICAL:** `.env` (with real prior `JWT_SECRET` in commit `2236d2c`), `node_modules/` (5,099 files), and `Expense-AI-Clean-Source.zip` are still tracked and present in pushed `origin/main` history. |
| **Security Ready (Code vs Secrets/Ops)** | `NEEDS ACTION` | Code-level controls (HttpOnly cookies, CSRF origin validation, `AI_SERVICE_TOKEN`, user isolation) are `VERIFIED`; however, Git-exposed secrets/history cleanup, online `npm audit`, and FastAPI production `AI_SERVICE_TOKEN` startup enforcement remain `NEEDS ACTION`. |
| **Production Configuration Ready** | `NOT VERIFIED` | All 9 required env vars are documented in [`.env.example`](file:///c:/Users/ganiy/OneDrive/Desktop/project/Expense-AI--main/.env.example) (`VERIFIED`), but no cloud deployment manifests exist in the repo and external hosting/Atlas credentials cannot be verified from this workspace. |
| **Deployment Ready** | `BLOCKED` | **BLOCKED** by unpurged `.env` in GitHub history, uncommitted local security/bugfix repairs, unverified external MongoDB/hosting secret rotation, and missing online `npm audit`. |

---

## 2. Local Credential Status

Inspected securely via Node.js against local `.env`, commit `2236d2c:.env`, and [`.env.example`](file:///c:/Users/ganiy/OneDrive/Desktop/project/Expense-AI--main/.env.example) (local configuration only; does not represent production):

| Variable Name | Local `.env` Status | Documented in `.env.example` | Finding Status | Notes |
| :--- | :--- | :--- | :--- | :--- |
| `JWT_SECRET` | Present, non-placeholder (`len=96`) | Yes | `VERIFIED` | SHA-256 hash differs from `2236d2c:.env` (`len=36`); confirmed rotated locally from the committed secret. |
| `MONGODB_URI` | Present, non-placeholder (`len=40`) | Yes | `VERIFIED` | Uses `scheme=mongodb`, `hasCreds=false`, `provider=Local MongoDB (localhost)`. Local only; not Atlas/production. |
| `GEMINI_API_KEY` | Present, **placeholder** (`len=24`) | Yes | `NEEDS ACTION` | Optional fallback only; configure a valid key if Gemini fallback is required. |
| `AI_SERVICE_TOKEN` | **Absent** (`inLocalEnv=false`) | Yes | `NEEDS ACTION` | Not set in local `.env`; local FastAPI falls back to loopback IP restriction. Must be set in both services for production. |
| `PORT` | Present (`len=4`, non-placeholder) | Yes | `VERIFIED` | Local Express port configured. |
| `NODE_ENV` | Absent | Yes | `VERIFIED` (local) / `NEEDS ACTION` (prod) | Unset locally (development behavior); must be `production` in production. |
| `TRUST_PROXY` | Absent | Yes | `VERIFIED` (local) / `NEEDS ACTION` (prod) | Defaults to `1` when `NODE_ENV=production`; set explicitly behind reverse proxies. |
| `CORS_ORIGIN` | Absent | Yes | `VERIFIED` (local) / `NEEDS ACTION` (prod) | Empty locally (same-origin); set explicit production origin(s) if needed. |
| `AI_SERVICE_URL` | Absent | Yes | `VERIFIED` (local) / `NEEDS ACTION` (prod) | Defaults to `http://127.0.0.1:8000/predict`; set internal private URL in multi-service deployments. |

*(Additional optional vars documented in `.env.example`: `AI_SMS_URL`, `AI_ANOMALY_URL`, `AI_FORECAST_URL`, `AI_INSIGHT_URL`, `GEMINI_MODEL` — `VERIFIED`.)*

---

## 3. GitHub Secret Exposure

| Finding | Status | Observed Evidence |
| :--- | :--- | :--- |
| Remote repository & branch | `VERIFIED` | `origin` = `https://github.com/GaniYogi/Expense-AI-.git` (no embedded tokens in remote URL); active branch `main` tracks `origin/main` at `3f7b45a Complete AI Expense Tracker`; tags: none. |
| `.env` committed in Git history | `NEEDS ACTION` | Commit `2236d2c` (`Initial commit`) committed `.env` containing `MONGODB_URI` (`len=40`, non-placeholder localhost URI), `JWT_SECRET` (`len=36`, **real secret**), `PORT` (`len=4`), and `GEMINI_API_KEY` (`len=24`, placeholder). |
| Branches/tags exposing `2236d2c` | `NEEDS ACTION` | `git branch -a --contains 2236d2c` confirms exposure on both local `main` and pushed `remotes/origin/main`; `git tag --contains 2236d2c` returned none. |
| History rewrite executed? | `NEEDS ACTION` | Not yet executed (per read-only/Stage 1 rules); `.env` remains exposed on `origin/main` until rewritten and force-pushed. |
| `Expense-AI-Clean-Source.zip` secret check | `VERIFIED` | Verified archive contains `.env.example` only and does **not** include `.env`. |

---

## 4. Git Tracking Findings

| Finding | Status | Observed Evidence |
| :--- | :--- | :--- |
| `.env` tracked by Git | `NEEDS ACTION` | `git ls-files .env` returns `.env` (still tracked in Git index despite `.gitignore`). |
| `node_modules/` tracked by Git | `NEEDS ACTION` | `git ls-files node_modules` returns **5,099** tracked files. |
| `Expense-AI-Clean-Source.zip` tracked by Git | `NEEDS ACTION` | `git ls-files Expense-AI-Clean-Source.zip` returns `Expense-AI-Clean-Source.zip`. |
| `ai-service/venv/` tracked by Git | `VERIFIED` | `git ls-files ai-service/venv` returns empty (not tracked). |
| `.gitignore` exclusion rules | `VERIFIED` | `git check-ignore -v --no-index` confirms `.gitignore` matches `.env` (line 2), `node_modules/` (line 7), `ai-service/venv/` (line 11), and `Expense-AI-Clean-Source.zip` (line 25). Rules apply to untracked files only until indexed paths are untracked. |
| Pending uncommitted local changes | `NEEDS ACTION` | `git status --short` shows 12 modified tracked files (`.env`, `.env.example`, `.gitignore`, `ai-service/app.py`, `ai-service/requirements.txt`, `app.js`, `dashboard.css`, `dashboard.html`, `dashboard.js`, `index.html`, `package.json`, `test_ai_evaluation.js`) and 4 untracked paths (`docs/CREDENTIAL_ROTATION_REPORT.md`, `docs/FINAL_REVIEW_REPORT.md`, `docs/PROJECT_AUDIT_REPORT.md`, `test/`). |

---

## 5. MongoDB Provider and Configuration Findings

| Finding | Status | Observed Evidence |
| :--- | :--- | :--- |
| Application DB connection code | `VERIFIED` | [`app.js`](file:///c:/Users/ganiy/OneDrive/Desktop/project/Expense-AI--main/app.js) connects via `process.env.MONGODB_URI || 'mongodb://localhost:27017/...'` (`strictQuery: true`, errors logged as `err.name || 'DatabaseError'`). |
| Local `.env` and `2236d2c:.env` URI | `VERIFIED` | Both configure `scheme=mongodb`, `hasCreds=false`, `provider=Local MongoDB (localhost)`. Neither contains embedded database usernames/passwords or an `mongodb+srv://` Atlas host. |
| External / MongoDB Atlas references | `VERIFIED` (docs only) | Workspace scan found `Atlas` referenced only in documentation (`README.md:432`, `docs/FINAL_PROJECT_CHECKLIST.md:16`, and audit/rotation reports); zero Atlas URIs or DB credentials exist in source files. |
| Production / external MongoDB credential rotation | `NOT VERIFIED` | External MongoDB Atlas or remote hosting credentials are outside this local workspace and cannot be verified here. |

---

## 6. Production Environment Status

No deployment manifests (`Dockerfile`, `docker-compose.yml`, `render.yaml`, `railway.json`, `vercel.json`, `fly.toml`, `Procfile`, `.github/workflows`) exist in the repository (`DEPLOY_FILES_PRESENT: []`). Hosting providers (`Render`, `Railway`, `MongoDB Atlas`) appear only in prose documentation (`docs/FINAL_PROJECT_CHECKLIST.md`, `README.md`, and audit reports).

| Requirement | Local Config | Production Verification | Status |
| :--- | :--- | :--- | :--- |
| Hosting config files in repo | None present | None present | `NOT VERIFIED` |
| `JWT_SECRET` in production | Rotated locally | Not verifiable externally | `NOT VERIFIED` |
| `MONGODB_URI` in production | Localhost only | Not verifiable externally | `NOT VERIFIED` |
| `AI_SERVICE_TOKEN` in production | Not in `.env` | Not verifiable externally | `NOT VERIFIED` |
| `GEMINI_API_KEY` in production | Placeholder | Not verifiable externally | `NOT VERIFIED` |
| `NODE_ENV`, `TRUST_PROXY`, `CORS_ORIGIN`, `AI_SERVICE_URL`, `PORT` | Documented in `.env.example` | Not verifiable externally | `NOT VERIFIED` |

---

## 7. Authentication Security Findings

Inspected directly in [`app.js`](file:///c:/Users/ganiy/OneDrive/Desktop/project/Expense-AI--main/app.js), [`index.html`](file:///c:/Users/ganiy/OneDrive/Desktop/project/Expense-AI--main/index.html), and [`dashboard.js`](file:///c:/Users/ganiy/OneDrive/Desktop/project/Expense-AI--main/dashboard.js):

| Control | Status | Observed Implementation / Gap |
| :--- | :--- | :--- |
| HttpOnly & SameSite cookies | `VERIFIED` | `AUTH_COOKIE = 'expenseai_auth'`, `httpOnly: true`, `sameSite: 'strict'`, `path: '/'`, `maxAge: 24h`. |
| Secure cookie behavior | `VERIFIED` | `secure: process.env.NODE_ENV === 'production'`; requires `NODE_ENV=production` and HTTPS in prod. |
| CSRF origin validation | `VERIFIED` | Cookie-authenticated non-`GET`/`HEAD`/`OPTIONS` requests and `/api/logout` require `requestHasTrustedOrigin(req)` matching `${req.protocol}://${req.get('host')}` (via `Origin` or `Referer` fallback) or `CORS_ORIGIN`. |
| JWT signing & verification | `VERIFIED` | Explicitly pinned to `HS256` on both `jwt.sign` (`expiresIn: '24h'`) and `jwt.verify`. |
| Session verification & logout | `VERIFIED` (with caveats) | `GET /api/session` returns `{ username }`; `/api/logout` clears cookie. *Caveat:* stateless JWTs have no server-side revocation list prior to `24h` expiry; non-auth errors in `dashboard.js` `init()` fail silently (see Section 10). |
| Password hashing & policy | `VERIFIED` | `bcryptjs` (cost factor 10), `UserSchema.password` has `select: false`, min 8 chars / max 72 UTF-8 bytes, case-insensitive username uniqueness check on `/api/register`. |
| Rate limiting | `VERIFIED` (single-instance) | In-memory `rateLimit` on login (10/15m), register (5/60m), AI (60/10m). *Caveat:* resets on restart, not shared across replicas. |
| Production startup JWT check | `VERIFIED` | `start()` throws if `NODE_ENV === 'production'` and `JWT_SECRET` is missing, placeholder (`your_...`), or `< 16` chars. |
| Bearer fallback on `/api/login` | `VERIFIED` | Returns `{ token }` in JSON only when `Origin` header is absent (for CLI/test clients); browser `POST` sends `Origin` and receives cookie only. |

---

## 8. AI Service Security Findings

Inspected directly in [`ai-service/app.py`](file:///c:/Users/ganiy/OneDrive/Desktop/project/Expense-AI--main/ai-service/app.py) and [`app.js`](file:///c:/Users/ganiy/OneDrive/Desktop/project/Expense-AI--main/app.js):

| Control / Finding | Status | Observed Implementation / Gap |
| :--- | :--- | :--- |
| `AI_SERVICE_TOKEN` enforcement | `VERIFIED` | `restrict_service_access` checks `X-AI-Service-Token` with `hmac.compare_digest` when `AI_SERVICE_TOKEN` is set (`401` on mismatch); Express sends header via `aiServiceHeaders()` and maps upstream `401`/`403` to `502`. |
| FastAPI production fail-fast check | `NEEDS ACTION` | If `AI_SERVICE_TOKEN` is unset, FastAPI falls back to loopback IP restriction (`127.0.0.1` / `::1`) and **does not fail fast at startup** if `AI_SERVICE_TOKEN` is missing in production. |
| Public health route `/` | `VERIFIED` | `GET /` is exempted from token auth and exposes only `status`, `service`, and `model_loaded` boolean. |
| Input size & schema bounds | `VERIFIED` | Pydantic `Field` limits on text (`max_length=5000`), `expenses` (`max_length=5000`), `amount` (`>0, <=1e12`), `monthly_spending` (`max_length=120`), `categorySummary`/`anomalies` (`max_length=100`). |
| Gemini fallback config | `NOT VERIFIED` (live) | Code checks `GEMINI_API_KEY` (skipping `your_` placeholders) and uses `GEMINI_MODEL` (`gemini-2.5-flash` default); live Gemini API call untested (placeholder key + offline sandbox). |

---

## 9. Application Testing Results

| Check / Suite | Status | Notes |
| :--- | :--- | :--- |
| JS syntax (`node -c`) on `app.js`, `dashboard.js`, `test/run_all.js`, `test/test_audit_regressions.js` | `VERIFIED` | Re-verified read-only in this investigation (`exit code 0`). |
| Python AST (`ast.parse`) on `ai-service/app.py` | `VERIFIED` | Re-verified read-only in this investigation (`PY_AST_OK`, `exit code 0`). |
| Isolated E2E suite (`npm test` -> `test_security_isolation.js`, `test_transaction_type.js`, `test_ai_evaluation.js`, `test/test_audit_regressions.js`) | `VERIFIED` (prior to Stage 1 `.env` edit) | Passed `exit code 0` against isolated MongoDB `27099`, FastAPI `8099`, Express `3099`/`3100` after all source code edits (`app.js`, `ai-service/app.py`, `dashboard.*`, `index.html`). *(Not re-run during this read-only investigation to avoid creating/deleting temp Mongo dirs; note `test/run_all.js` injects its own `JWT_SECRET`.)* |
| Phase 1 ML evaluation (`scratch/evaluate_phase1.py`) | `VERIFIED` | Ran cleanly after final code edits: `66.67%` accuracy, `54.13%` macro precision, `57.04%` macro recall, `52.47%` macro F1, `57.96%` weighted F1 on 149-sample 80/20 split (`.pkl` files untouched). |
| Health endpoints (`/health`, `/api/health`, FastAPI `/`) | `VERIFIED` | Verified `200 OK` (`db: connected`) in `test_audit_regressions.js` and `test/run_all.js`. |
| Live browser UI / Chart.js E2E clickthrough | `NOT VERIFIED` | HTML tag balance was verified programmatically; interactive browser DOM/Chart.js rendering was not launched. |
| Online dependency vulnerability audit (`npm audit`) | `NOT VERIFIED` | Sandbox has no network access; `package.json` pins older `express@4.18.1`, `jsonwebtoken@8.5.1`, `mongoose@6.7.0`. |

---

## 10. Remaining Bugs & Quality Risks

1. **`refreshAiAnalytics()` triples AI rate-limit usage (`dashboard.js`)** — `NEEDS ACTION`: Every expense add, edit, or delete triggers 3 AI requests (`/api/ai/anomalies`, `/api/ai/spending-forecast`, `/api/ai/insights`) against `aiRateLimit` (`60` requests / `10` min), risking `429` errors during active editing.
2. **Silent non-auth failure on `/api/session` in `init()` (`dashboard.js`)** — `NEEDS ACTION`: Non-`401`/`403` errors (e.g. `500` or network failure) in `init()` return early without a toast/error banner, leaving tables stuck on `"Loading..."`.
3. **Missing fail-fast `AI_SERVICE_TOKEN` check in FastAPI (`ai-service/app.py`)** — `NEEDS ACTION`: Production multi-service deployments without `AI_SERVICE_TOKEN` would fall back to loopback IP checking instead of failing startup.
4. **SMS `"credit limit"` / `"available credit"` edge case (`ai-service/app.py`)** — `NEEDS ACTION`: `extract_transaction_type` strips `"credit card"` / `"debit card"` but not `"credit limit"` or `"available credit"`, which would match `\bcredit\b` before debit verbs; currencies outside INR (`$`, `USD`, `EUR`) are not extracted.
5. **Phase 1 ML classifier recall & out-of-vocabulary bias (`ai-service/app.py`, `expenses.csv`)** — `NEEDS ACTION`: 149-sample dataset yields `0.00` test recall on `Education`/`Healthcare`/`Other`, and unseen/gibberish inputs (`"hi"`, `"123456"`) default to majority class intercept `"Food"` instead of `"Other"`.
6. **IsolationForest forced `contamination=0.15` (`ai-service/app.py`)** — `NEEDS ACTION`: Fixed 15% contamination flags normal transactions as anomalies even in uniform datasets (observed: 10 normal meals + 1 spike flagged 2 anomalies).
7. **LinearRegression forecasting assumptions (`ai-service/app.py`)** — `NEEDS ACTION`: Treats sparse/gapped calendar months as consecutive indices `1..N` and lacks seasonality handling; `0.00%` MAPE in `test_ai_evaluation.js` only tested an artificial linear series.
8. **Legacy unused files / dependency** — `NOT APPLICABLE` (preserved per rules): `frontend.js`, `styles.css`, and `body-parser` in `package.json` are unused.

---

## 11. Deployment Blockers

1. **GitHub Secret Exposure (`BLOCKED`):** `.env` (containing the prior real `JWT_SECRET`) is in commit `2236d2c` on `origin/main` and remains tracked alongside `node_modules/` (5,099 files) and `Expense-AI-Clean-Source.zip`.
2. **Unverified Production & External MongoDB Credentials (`BLOCKED`):** No production hosting config exists in the repo, and external MongoDB/Atlas password rotation and hosting env vars (`JWT_SECRET`, `MONGODB_URI`, `AI_SERVICE_TOKEN`, `NODE_ENV`, `TRUST_PROXY`, `CORS_ORIGIN`, `AI_*_URL`) are `NOT VERIFIED`.
3. **Uncommitted Local Fixes (`BLOCKED`):** Security, backend, AI, and frontend repairs exist only in the local working tree and have not been committed/pushed after history cleanup.
4. **Offline Dependency Audit (`NEEDS ACTION`):** `npm audit` has not been run online against `express@4.18.1`, `jsonwebtoken@8.5.1`, and `mongoose@6.7.0`.

---

## 12. Exact Recommended Remediation Order

1. **Confirm / Rotate External Credentials (`NEEDS ACTION`):** Rotate any external/Atlas MongoDB password (if used) and prepare production `JWT_SECRET` (new secret, different from `2236d2c` and local if separated) and `AI_SERVICE_TOKEN`.
2. **Untrack Sensitive/Generated Paths & Scrub Git History (`NEEDS ACTION`):** Untrack `.env`, `node_modules/`, and `Expense-AI-Clean-Source.zip` (`git rm --cached`), rewrite history with `git filter-repo` (or BFG) to remove `.env` (and optionally `node_modules/` and zip), and force-push clean history to `origin/main` (requires user approval).
3. **Run Online Dependency Audit & Re-Run Tests (`NEEDS ACTION`):** Run `npm audit` online, run `npm test` after cleanup, and perform a live browser smoke test of `/` and `/dashboard`.
4. **Apply Optional Follow-Up Code Hardening (Optional, Requires Approval):** Add FastAPI `AI_SERVICE_TOKEN` production startup check, `refreshAiAnalytics()` debounce/rate-limit alignment, `init()` error toast, and ML/SMS edge-case fixes.
5. **Commit Audited Changes & Provision Production Hosting (`NEEDS ACTION`):** Commit verified code/test/doc changes (with `.env` confirmed excluded), configure production env vars on hosting services (Node Express + private Python FastAPI + MongoDB Atlas), deploy, and verify `/health` and `/`.

---

## NEXT ACTION REQUIRED

1. **Confirm external MongoDB password rotation** (if any MongoDB Atlas or password-authenticated MongoDB instance is used beyond localhost) and **confirm readiness to rewrite GitHub history**.
2. **Untrack `.env`, `node_modules/`, and `Expense-AI-Clean-Source.zip`, rewrite Git history to purge `.env` from `2236d2c`, and force-push `origin/main`** (awaiting your explicit go-ahead).
3. **Run `npm audit` in an online terminal** and review `express` / `jsonwebtoken` / `mongoose` advisories.
4. **Commit the repaired application/tests (without `.env`), configure all required production environment variables in your hosting dashboard, and perform a live browser smoke test after deployment.**
