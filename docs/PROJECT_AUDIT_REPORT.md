# ExpenseAI Tracker — Production Audit, Repair & Deployment Report

> **Audit Scope:** Full-Stack Architecture, Security, Express/MongoDB Backend, Python FastAPI AI Microservice, Frontend UI, Automated Testing, and Production Deployment Readiness  
> **Workspace:** `Expense-AI--main`  
> **Runtime Verified:** Node.js `v24.21.0`, npm `11.19.0`, Python `3.11.9`, MongoDB `8.3` (isolated test instance)

---

## 1. Project Architecture

ExpenseAI is a three-tier personal finance web application with an integrated ML microservice:

1. **Frontend (Static Web UI served by Express)**
   - [`index.html`](file:///c:/Users/ganiy/OneDrive/Desktop/project/Expense-AI--main/index.html): Landing page and authentication modal (`POST /api/login`, `POST /api/register`, session check via `GET /api/session`) using HttpOnly cookie authentication.
   - [`dashboard.html`](file:///c:/Users/ganiy/OneDrive/Desktop/project/Expense-AI--main/dashboard.html), [`dashboard.css`](file:///c:/Users/ganiy/OneDrive/Desktop/project/Expense-AI--main/dashboard.css), [`dashboard.js`](file:///c:/Users/ganiy/OneDrive/Desktop/project/Expense-AI--main/dashboard.js): Authenticated dark-mode dashboard with Chart.js visualizations, transaction CRUD modal, search/category filtering, CSV export, SMS parser, budget tracker, and AI insights/anomalies/forecast panels.
   - Legacy unused prototype files present in repo (not served or referenced): [`frontend.js`](file:///c:/Users/ganiy/OneDrive/Desktop/project/Expense-AI--main/frontend.js), [`styles.css`](file:///c:/Users/ganiy/OneDrive/Desktop/project/Expense-AI--main/styles.css).

2. **Backend API Gateway & Persistence ([`app.js`](file:///c:/Users/ganiy/OneDrive/Desktop/project/Expense-AI--main/app.js))**
   - Express.js server handling static pages, JWT + bcryptjs authentication (`expenseai_auth` HttpOnly cookie + Bearer token support for non-browser clients), rate limiting, CSRF origin verification, MongoDB/Mongoose persistence (`UserSchema` with embedded `ExpenseSchema`), CSV export, and orchestration calls to the Python AI service (plus optional `@google/generative-ai` / keyword fallback on `POST /api/ai-categorize`).

3. **AI/ML Microservice ([`ai-service/app.py`](file:///c:/Users/ganiy/OneDrive/Desktop/project/Expense-AI--main/ai-service/app.py))**
   - FastAPI + Uvicorn microservice protected by `AI_SERVICE_TOKEN` (`X-AI-Service-Token` header) or loopback IP restriction when no token is set:
     - `GET /`: Service health & model load status.
     - `POST /predict`: Phase 1 TF-IDF + Logistic Regression categorization (`expense_classifier.pkl`, `vectorizer.pkl` trained via [`ai-service/train_model.py`](file:///c:/Users/ganiy/OneDrive/Desktop/project/Expense-AI--main/ai-service/train_model.py) on synthetic [`ai-service/data/expenses.csv`](file:///c:/Users/ganiy/OneDrive/Desktop/project/Expense-AI--main/ai-service/data/expenses.csv)).
     - `POST /parse-sms`: Phase 2 Regex + ML SMS extraction (`merchant`, `amount`, `date`, `transactionType`, `category`, `confidence`).
     - `POST /detect-anomalies`: Phase 3 Isolation Forest anomaly detection (`>= 10` expenses).
     - `POST /predict-spending`: Phase 4 OLS Linear Regression spending forecast (`>= 3` distinct months).
     - `POST /generate-insights`: Phase 5 rule-based synthesis of anomalies, forecasts, and category ratios.

---

## 2. Features Verified

- User registration (`POST /api/register`), login (`POST /api/login`), session check (`GET /api/session`), and logout (`POST /api/logout`).
- HttpOnly, `SameSite=Strict` cookie auth in browser flows and Bearer JWT auth for non-browser API clients.
- CSRF / trusted-origin checks on cookie-authenticated state-changing requests (`POST`, `PUT`, `DELETE`).
- Per-user data isolation (`req.user.id` scoping across `GET/POST/PUT/DELETE /api/expenses`, `/api/stats`, `/api/monthly-report`, `/api/budget`, `/api/expenses/export`, and all AI endpoints).
- Permanent `transactionType` (`debit` / `credit`) persistence, stats separation (`total` vs `totalIncome`), and manual + SMS entry/editing.
- Budget setting, clearing (`0`), progress bar, and over-budget tracking.
- CSV export with formula-injection neutralization (`csvCell`) and UTF-8 content type.
- All 5 AI/ML phases (`categorize-expense`, `parse-sms`, `anomalies`, `spending-forecast`, `insights`) plus health check endpoints (`GET /health`, `GET /api/health`).

---

## 3. Audit Findings (Prioritized)

### Critical
1. **`.env` containing a real `JWT_SECRET` is tracked in Git and present in Git history (`2236d2c Initial commit`)**
   - `git ls-files` tracks `.env`, `node_modules/`, and `Expense-AI-Clean-Source.zip`, despite `.gitignore` entries. Even though `.env` is listed in `.gitignore`, Git continues tracking files already committed to the index.
   - **Impact:** Anyone with repository access can read the committed `JWT_SECRET` from commit `2236d2c` and forge valid authentication JWTs.
   - **Status:** Requires manual user approval to rotate `JWT_SECRET`, untrack `.env` / `node_modules/` / archive from Git, and rewrite Git history (see Section 12).
2. **Broken HTML DOM Nesting in `dashboard.html` (Unclosed `.stats-grid` and AI Alerts `.card`)**
   - `<div class="stats-grid">` was never closed before the AI Insights card, and the AI Unusual Spending Alerts `<div class="card">` was never closed before the AI Spending Forecast card.
   - **Impact:** All three full-width AI cards rendered inside the 4-column `.stats-grid`, and the Forecast card was nested inside the Alerts card, breaking the overview grid layout.
   - **Status:** Fixed in [`dashboard.html`](file:///c:/Users/ganiy/OneDrive/Desktop/project/Expense-AI--main/dashboard.html).

### High
3. **Missing `trust proxy` and `Referer` fallback in `app.js` breaks production HTTPS cookie mutations**
   - Without `app.set('trust proxy', ...)`, `req.protocol` stays `'http'` behind TLS-terminating reverse proxies (Render, Railway, Nginx), causing `requestHasTrustedOrigin(req)` to reject legitimate `https://` `Origin` requests with `403 Invalid request origin.` and causing rate limiting (`req.ip`) to share one bucket across all users.
   - **Status:** Fixed in [`app.js`](file:///c:/Users/ganiy/OneDrive/Desktop/project/Expense-AI--main/app.js).
4. **Upstream AI Service `401`/`403` Responses Logged Out Dashboard Users**
   - Express previously forwarded `response.status` (`401`/`403`) from FastAPI directly to the frontend. `dashboard.js` interprets any `401`/`403` as `Session expired` and immediately triggers `logout()`.
   - **Status:** Fixed in [`app.js`](file:///c:/Users/ganiy/OneDrive/Desktop/project/Expense-AI--main/app.js) via `aiErrorStatus()` mapping upstream `401`/`403`/`5xx` to `502`.
5. **Username Case-Sensitivity Mismatch Between Registration and Login**
   - `/api/register` relied on a case-sensitive unique index while `/api/login` queried case-insensitively (`$regex` with `'i'`), allowing duplicate usernames differing only by case (`Alice` and `alice`) and breaking login resolution.
   - **Status:** Fixed in [`app.js`](file:///c:/Users/ganiy/OneDrive/Desktop/project/Expense-AI--main/app.js) with case-insensitive duplicate checking on registration.
6. **Weak Minimum Password Length (6 characters)**
   - Increased minimum password length from 6 to 8 characters in [`app.js`](file:///c:/Users/ganiy/OneDrive/Desktop/project/Expense-AI--main/app.js) and [`index.html`](file:///c:/Users/ganiy/OneDrive/Desktop/project/Expense-AI--main/index.html).
   - **Status:** Fixed.
7. **SMS `extract_transaction_type` Misclassified `"Credit Card"` Debits as Income**
   - Substring matching (`'credit' in text_lower`) ran before debit checks, classifying `"Your Credit Card ... was charged Rs. 500"` as `credit` (Income) instead of `debit` (Expense).
   - **Status:** Fixed in [`ai-service/app.py`](file:///c:/Users/ganiy/OneDrive/Desktop/project/Expense-AI--main/ai-service/app.py).
8. **Mobile Sidebar Navigation Unreachable (`<= 768px`)**
   - `dashboard.css` hid `#sidebar` off-screen on mobile (`transform: translateX(-100%)`), with `#sidebar.open` defined, but no toggle button or JS handler existed.
   - **Status:** Fixed in [`dashboard.html`](file:///c:/Users/ganiy/OneDrive/Desktop/project/Expense-AI--main/dashboard.html), [`dashboard.css`](file:///c:/Users/ganiy/OneDrive/Desktop/project/Expense-AI--main/dashboard.css), and [`dashboard.js`](file:///c:/Users/ganiy/OneDrive/Desktop/project/Expense-AI--main/dashboard.js).
9. **`localhost` vs `127.0.0.1` Default Mismatch & Unbounded Insights Anomaly Array**
   - `AI_SERVICE_URL` defaulted to `http://localhost:8000/predict` (IPv6 `::1` risk on Windows/Node 24 when Uvicorn binds `127.0.0.1`), and `/api/ai/insights` forwarded all anomalies without enforcing FastAPI's `max_length=100`.
   - **Status:** Fixed in [`app.js`](file:///c:/Users/ganiy/OneDrive/Desktop/project/Expense-AI--main/app.js).

### Medium
10. **Missing Expense Amount Upper Bound & Empty `date: ""` Rejection (`app.js`)**
    - Amounts `> 1e12` were accepted on save and later caused FastAPI `422` in `/detect-anomalies`; clearing the optional Date field sent `date: ""` and failed with `400`. Fixed in [`app.js`](file:///c:/Users/ganiy/OneDrive/Desktop/project/Expense-AI--main/app.js) and [`dashboard.js`](file:///c:/Users/ganiy/OneDrive/Desktop/project/Expense-AI--main/dashboard.js).
11. **Missing Health Endpoints, `JWT_SECRET` Production Check & Graceful Shutdown (`app.js`)**
    - Added `/health` and `/api/health`, `mongoose.set('strictQuery', true)`, `app.disable('x-powered-by')`, production `JWT_SECRET` validation in `start()`, and `SIGINT`/`SIGTERM` handlers.
12. **Dashboard UI Logic & State Defects (`dashboard.js`, `dashboard.html`, `index.html`)**
    - Fixed over-budget tip showing `₹0` exceeded (`fmt(spent - budget)` instead of `Math.abs(Math.max(0, budget - spent))`).
    - Allowed resetting budget to `0` (`saveBudget`) and resetting progress bar width/insights when `budget === 0`.
    - Verified `/api/session` in `init()` so sidebar username reflects the authenticated session and invalid sessions redirect immediately.
    - Preserved `transactionType` across `aiCategorize()` calls and added manual `Transaction Type` (`debit`/`credit`) selection in the Add/Edit modal.
    - Re-applied active search/category filters on expense reload, included `merchant` in search filtering, cleared stale legends/top-category text when empty, and refreshed AI cards/reports after expense mutations.
    - Fixed unguarded `.json()` calls in [`index.html`](file:///c:/Users/ganiy/OneDrive/Desktop/project/Expense-AI--main/index.html) login/signup handlers.
13. **Python AI Service Edge Cases & Undeclared `numpy` Dependency (`ai-service/app.py`, `ai-service/requirements.txt`)**
    - Added missing `numpy>=1.24.0` to `requirements.txt`.
    - Fixed December year-rollover bug in `get_next_month_str` fallback (`2026-13` -> `2027-01`).
    - Added `MM/DD/YYYY` fallback in `extract_date` and `"D-Mart"` normalization in `extract_merchant`.
    - Guarded missing `data.rawText` / invalid `e.date` in `app.js` `/api/parse-sms` duplicate detection.
14. **Configuration & Test Tooling Gaps (`.env.example`, `.gitignore`, `package.json`, `test_ai_evaluation.js`)**
    - Documented all required and optional environment variable names in `.env.example`.
    - Added `npm test` (`node test/run_all.js`) and `"engines": { "node": ">=18.0.0" }` to `package.json`.
    - Updated `test_ai_evaluation.js` to support `AI_SERVICE_TOKEN` and `AI_FORECAST_URL`.

### Low
15. **Replaced inline `onclick="navigate('transactions')"`** in `dashboard.html` with `addEventListener` in `dashboard.js`.
16. **CSV Export UTF-8 Content-Type** updated to `text/csv; charset=utf-8` in `app.js`.
17. **Configurable Gemini fallback model** via `process.env.GEMINI_MODEL || 'gemini-2.5-flash'` in `app.js`.
18. **Unused legacy files / dependencies**: `frontend.js`, `styles.css`, and `body-parser` in `package.json` remain unused (preserved without deletion per project rules).

---

## 4. Security Findings Summary

- **Authentication & Sessions:** Browser sessions use `HttpOnly`, `SameSite=Strict` (and `Secure` when `NODE_ENV=production`) cookies (`expenseai_auth`). Non-browser clients without `Origin` receive HS256-signed JWTs (`24h` expiry).
- **CSRF Protection:** Cookie-authenticated non-`GET`/`HEAD`/`OPTIONS` requests and `/api/logout` verify `Origin` (or `Referer` origin fallback) against the active host/protocol and `CORS_ORIGIN`.
- **Rate Limiting:** In-memory rate limits active on `/api/login` (10 / 15 min), `/api/register` (5 / 60 min), and AI routes (60 / 10 min). Note: single-instance in-memory store resets on restart; multi-instance deployments should use a shared store (e.g., Redis) if horizontal scaling is added.
- **Data Isolation & Injection:** All user queries are scoped to `req.user.id`; `ObjectId` format is validated; request bodies are type-checked; regex inputs are escaped; HTML output uses `escapeHtml()`; CSV output neutralizes formula prefixes (`=`, `+`, `-`, `@`).
- **Microservice Auth:** `ai-service/app.py` enforces `X-AI-Service-Token` (`hmac.compare_digest`) when `AI_SERVICE_TOKEN` is set, or loopback-only access otherwise.
- **Secret Scan & Dataset Check:** No hardcoded API keys or DB passwords exist in source files. `ai-service/data/expenses.csv` (149 samples) contains only synthetic generic descriptions and zero PII. `.env` in Git history remains a critical manual remediation item.
- **Dependency Note:** `package.json` currently pins older major/minor versions (`express@4.18.1`, `jsonwebtoken@8.5.1`, `mongoose@6.7.0`). Online `npm audit` could not run inside the offline sandbox; running `npm audit` and planning controlled major upgrades is recommended before production launch.

---

## 5. Files Modified and Created

| File | Summary of Changes |
| :--- | :--- |
| [`app.js`](file:///c:/Users/ganiy/OneDrive/Desktop/project/Expense-AI--main/app.js) | Proxy trust, `x-powered-by` disabled, `Referer` origin fallback, upstream AI error mapping, case-insensitive register check, 8-char min password, amount cap & date fix, UTF-8 CSV header, `127.0.0.1` AI default, `/health` & `/api/health`, startup JWT check, graceful shutdown |
| [`ai-service/app.py`](file:///c:/Users/ganiy/OneDrive/Desktop/project/Expense-AI--main/ai-service/app.py) | Credit-card debit SMS fix, `D-Mart` merchant fix, `MM/DD/YYYY` date fallback, December rollover fix in `get_next_month_str` |
| [`ai-service/requirements.txt`](file:///c:/Users/ganiy/OneDrive/Desktop/project/Expense-AI--main/ai-service/requirements.txt) | Declared missing direct dependency `numpy>=1.24.0` |
| [`dashboard.html`](file:///c:/Users/ganiy/OneDrive/Desktop/project/Expense-AI--main/dashboard.html) | Closed unclosed `.stats-grid` and AI Alerts `.card`, added mobile menu button & backdrop, removed inline `onclick`, added Transaction Type selector in modal |
| [`dashboard.css`](file:///c:/Users/ganiy/OneDrive/Desktop/project/Expense-AI--main/dashboard.css) | Added responsive `.mobile-menu-btn`, `.sidebar-backdrop`, and header alignment rules |
| [`dashboard.js`](file:///c:/Users/ganiy/OneDrive/Desktop/project/Expense-AI--main/dashboard.js) | Session check in `init()`, mobile sidebar toggle, over-budget math & `0` budget reset fixes, `transactionType` preservation, filter/AI/report refresh after CRUD, merchant search, empty-state resets |
| [`index.html`](file:///c:/Users/ganiy/OneDrive/Desktop/project/Expense-AI--main/index.html) | Aligned signup `minlength="8"` / `minlength="3"`, safe `.json().catch()` error handling |
| [`.env.example`](file:///c:/Users/ganiy/OneDrive/Desktop/project/Expense-AI--main/.env.example) | Documented all required/optional production environment variable names |
| [`.gitignore`](file:///c:/Users/ganiy/OneDrive/Desktop/project/Expense-AI--main/.gitignore) | Excluded `Expense-AI-Clean-Source.zip`, `temp_clean_dist/`, `scratch/`, `test/.tmp-mongo-*/` |
| [`package.json`](file:///c:/Users/ganiy/OneDrive/Desktop/project/Expense-AI--main/package.json) | Added `"test": "node test/run_all.js"` and `"engines": { "node": ">=18.0.0" }` |
| [`test_ai_evaluation.js`](file:///c:/Users/ganiy/OneDrive/Desktop/project/Expense-AI--main/test_ai_evaluation.js) | Supported `AI_FORECAST_URL` and `AI_SERVICE_TOKEN` for direct FastAPI backtest calls |
| [`test/test_audit_regressions.js`](file:///c:/Users/ganiy/OneDrive/Desktop/project/Expense-AI--main/test/test_audit_regressions.js) | New regression suite for health, headers, cookie/CSRF auth, proxy headers, validation, SMS credit-card fix, and Dec forecast rollover |
| [`test/run_all.js`](file:///c:/Users/ganiy/OneDrive/Desktop/project/Expense-AI--main/test/run_all.js) | Self-contained isolated test runner launching temporary MongoDB, FastAPI, and Express instances |
| [`docs/PROJECT_AUDIT_REPORT.md`](file:///c:/Users/ganiy/OneDrive/Desktop/project/Expense-AI--main/docs/PROJECT_AUDIT_REPORT.md) | This comprehensive audit and deployment readiness report |

---

## 6. Dependencies Added or Updated

- **Python (`ai-service/requirements.txt`):** Added `numpy>=1.24.0` (already installed in `ai-service/venv` as `2.4.6`, previously undeclared).
- **Node.js (`package.json`):** No new npm packages installed; added `"engines": { "node": ">=18.0.0" }` and `"test"` script.

---

## 7. Automated Tests Executed & Results

All syntax checks, HTML tag validation, ML evaluation, and isolated end-to-end tests were executed **after the final code edits** against an isolated temporary MongoDB instance (`127.0.0.1:27099`), isolated FastAPI Uvicorn instance (`127.0.0.1:8099` with `AI_SERVICE_TOKEN`), and isolated Express instances (`3099` / `3100`). Production data and `.pkl` artifacts were untouched.

| Check / Test Suite | Outcome | Observed Details |
| :--- | :--- | :--- |
| JS Syntax (`node -c` on `app.js`, `dashboard.js`, test files) | **PASS** | All 7 JS files parsed cleanly with exit code 0 |
| Python Bytecode (`py_compile` on `ai-service/app.py`) | **PASS** | Compiled cleanly with exit code 0 |
| HTML Tag Balance (`index.html`, `dashboard.html`) | **PASS** | `index.html: HTML tags balanced OK`; `dashboard.html: HTML tags balanced OK` |
| [`test_security_isolation.js`](file:///c:/Users/ganiy/OneDrive/Desktop/project/Expense-AI--main/test_security_isolation.js) | **PASS** | Multi-user isolation (`GET`, `PUT`, `DELETE` returning `404`), headers, input boundaries, secret scan, AI Phases 1–5 regression |
| [`test_transaction_type.js`](file:///c:/Users/ganiy/OneDrive/Desktop/project/Expense-AI--main/test_transaction_type.js) | **PASS** | Debit/credit SMS parsing, MongoDB `transactionType` persistence, edits, invalid type rejection (`400`), AI Phases 1–5 |
| [`test_ai_evaluation.js`](file:///c:/Users/ganiy/OneDrive/Desktop/project/Expense-AI--main/test_ai_evaluation.js) | **PASS** | Phase 1 edge cases (`7/10` exact/mapped match on synthetic prompts), Phase 2 SMS extraction (`100.0%` amount, `85.7%` type, `85.7%` merchant), Phase 3 anomaly detection (`₹12,000` spike flagged `high`), Phase 4 forecast (`MAE ₹0.00`, `MAPE 0.00%` on linear series), Phase 5 insights, CRUD E2E |
| [`test/test_audit_regressions.js`](file:///c:/Users/ganiy/OneDrive/Desktop/project/Expense-AI--main/test/test_audit_regressions.js) | **PASS** | `/health`, `X-Powered-By` disabled, weak password rejected (`400`), case-insensitive duplicate username rejected (`409`), HttpOnly/SameSite cookie auth, CSRF origin & HTTPS reverse-proxy check, budget `0` reset, amount cap (`>1e12` -> `400`), empty date handling, CSV formula neutralization, `AI_SERVICE_TOKEN` `401` enforcement, credit-card debit SMS fix, `D-Mart` merchant, Dec->Jan forecast rollover, logout |
| [`scratch/evaluate_phase1.py`](file:///c:/Users/ganiy/OneDrive/Desktop/project/Expense-AI--main/scratch/evaluate_phase1.py) | **PASS** | 149-sample 80/20 stratified split: `66.67%` accuracy, `57.96%` weighted F1 (`.pkl` artifacts not overwritten) |
| `npm audit` (live advisory check) | **NOT RUN (OFFLINE)** | Sandbox has no outbound network access; run `npm audit` locally before deployment |
| Browser UI visual/manual clickthrough | **NOT RUN** | Verified HTML balance, JS syntax, and API contracts; interactive Chart.js/DOM rendering in a live browser was not manually launched |

---

## 8. Remaining Problems & Limitations

1. **`.env`, `node_modules/`, and `Expense-AI-Clean-Source.zip` in Git History (Critical):** Requires manual Git cleanup and secret rotation (Section 12).
2. **Phase 1 Classifier Dataset Size (Low):** Trained on 149 synthetic samples (`66.67%` test accuracy; `Education`, `Healthcare`, and `Other` have small support). Expanding `expenses.csv` and retraining (with approval) would improve accuracy.
3. **In-Memory Rate Limiter Scope (Low):** `rateLimit()` in `app.js` stores counters in process memory—sufficient for single-instance deployment, not shared across multiple Node replicas.
4. **NPM Package Age (Medium):** `express@4.18.1`, `jsonwebtoken@8.5.1`, and `mongoose@6.7.0` are older versions; run `npm audit` in an online environment.
5. **Legacy Unused Files (Info):** `frontend.js`, `styles.css`, and `body-parser` in `package.json` are unused.

---

## 9. Deployment Readiness & Recommended Low-Cost Architecture

### Recommended Architecture
- **Database:** **MongoDB Atlas** (M0 Free Tier or Flex) using `mongodb+srv://...` with IP allowlist / VPC peering and a dedicated database user.
- **Backend + Frontend:** **Render** or **Railway** Web Service (Node.js `>=18`), serving both the static frontend and `/api/*` from the same origin (simplifies cookies and eliminates cross-origin cookie issues).
- **AI Microservice:** **Render** or **Railway** Private/Internal Web Service (Python 3.11) running FastAPI (`uvicorn`). Bind on internal private network and require `AI_SERVICE_TOKEN` on every request so the AI service cannot be invoked publicly without authorization.

### Production Build & Startup Commands
- **Express Backend:**
  - Install: `npm ci --omit=dev`
  - Start: `npm start` (`node app.js`)
  - Health Check Path: `/health` (returns `200` when MongoDB is connected, `503` when disconnected)
- **Python AI Service (run inside `ai-service/`):**
  - Install: `pip install -r requirements.txt`
  - Start: `python -m uvicorn app:app --host 0.0.0.0 --port $PORT` (or `--host 127.0.0.1 --port 8000` if co-located on the same host)
  - Health Check Path: `/` (verifies `model_loaded: true`)

### Production Checklist Notes
- Set `NODE_ENV=production` so `Secure` cookies and `Strict-Transport-Security` are enabled (requires HTTPS termination).
- Set `TRUST_PROXY=1` when behind a single reverse proxy (Render/Railway/Nginx) so `req.protocol` and `req.ip` resolve accurately.
- Set `CORS_ORIGIN` to the exact production origin (`https://your-domain.com`) if any external origin is needed; keep same-origin serving as default.
- Set identical strong random `AI_SERVICE_TOKEN` values in both Express and FastAPI services.

---

## 10. Required Environment Variable Names

Documented in [`.env.example`](file:///c:/Users/ganiy/OneDrive/Desktop/project/Expense-AI--main/.env.example) (values intentionally omitted):

### Express Backend
- `NODE_ENV` (`production` in prod)
- `PORT` (default `3000`)
- `MONGODB_URI` (MongoDB connection string)
- `JWT_SECRET` (required; `>= 16` chars, recommended 32+ random bytes)
- `TRUST_PROXY` (`1` behind a single reverse proxy)
- `CORS_ORIGIN` (optional comma-separated allowed origins)
- `AI_SERVICE_TOKEN` (shared secret sent in `X-AI-Service-Token`)
- `AI_SERVICE_URL` (e.g., `http://<ai-private-host>:8000/predict`)
- `AI_SMS_URL` (e.g., `http://<ai-private-host>:8000/parse-sms`)
- `AI_ANOMALY_URL` (e.g., `http://<ai-private-host>:8000/detect-anomalies`)
- `AI_FORECAST_URL` (e.g., `http://<ai-private-host>:8000/predict-spending`)
- `AI_INSIGHT_URL` (e.g., `http://<ai-private-host>:8000/generate-insights`)
- `GEMINI_API_KEY` (optional, for `/api/ai-categorize` fallback when FastAPI is unavailable)
- `GEMINI_MODEL` (optional, defaults to `gemini-2.5-flash`)

### Python AI Microservice
- `AI_SERVICE_TOKEN` (must match the Express backend token)

---

## 11. Manual Actions Requiring Your Approval

1. **Rotate `JWT_SECRET` (CRITICAL):** Because `.env` was committed in Git commit `2236d2c`, generate a new random `JWT_SECRET` (32+ bytes) in `.env` and production environment settings.
2. **Untrack `.env`, `node_modules/`, and `Expense-AI-Clean-Source.zip` & Scrub Git History (CRITICAL):**
   - Untrack from index without deleting local files: `git rm --cached .env Expense-AI-Clean-Source.zip` and `git rm -r --cached node_modules`.
   - Rewrite Git history using `git filter-repo` (or BFG Repo-Cleaner) to purge `.env` from commit `2236d2c` before any remote push.
3. **Run `npm audit` Online:** Check for dependency advisories in `express`, `jsonwebtoken`, and `mongoose` in an internet-connected shell and approve any major version upgrades.
4. **Optional Model Retraining:** Approve if you later expand `ai-service/data/expenses.csv` and want to regenerate `expense_classifier.pkl` and `vectorizer.pkl`.
5. **Optional Legacy File Cleanup:** Approve if you wish to delete unused `frontend.js`, `styles.css`, `Expense-AI-Clean-Source.zip`, or `body-parser`.
