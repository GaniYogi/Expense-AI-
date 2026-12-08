# ExpenseAI Tracker — Final Post-Repair Review Report

> **Review Mode:** Read-Only Post-Repair Verification (no source files, credentials, Git history, or model artifacts modified during review)  
> **Reviewed Artifacts:** [`docs/PROJECT_AUDIT_REPORT.md`](file:///c:/Users/ganiy/OneDrive/Desktop/project/Expense-AI--main/docs/PROJECT_AUDIT_REPORT.md), `git diff`, `git ls-files`, `git log`, backend, AI service, frontend, and test suite outputs.

---

## 1. Verified Improvements

Direct inspection of `git diff`, [`app.js`](file:///c:/Users/ganiy/OneDrive/Desktop/project/Expense-AI--main/app.js), [`ai-service/app.py`](file:///c:/Users/ganiy/OneDrive/Desktop/project/Expense-AI--main/ai-service/app.py), [`dashboard.html`](file:///c:/Users/ganiy/OneDrive/Desktop/project/Expense-AI--main/dashboard.html), [`dashboard.css`](file:///c:/Users/ganiy/OneDrive/Desktop/project/Expense-AI--main/dashboard.css), [`dashboard.js`](file:///c:/Users/ganiy/OneDrive/Desktop/project/Expense-AI--main/dashboard.js), [`index.html`](file:///c:/Users/ganiy/OneDrive/Desktop/project/Expense-AI--main/index.html), and test outputs confirms the following improvements are implemented and verified:

1. **Authentication & Cookie Hardening ([`app.js`](file:///c:/Users/ganiy/OneDrive/Desktop/project/Expense-AI--main/app.js), [`index.html`](file:///c:/Users/ganiy/OneDrive/Desktop/project/Expense-AI--main/index.html), [`dashboard.js`](file:///c:/Users/ganiy/OneDrive/Desktop/project/Expense-AI--main/dashboard.js))**
   - Browser authentication uses `HttpOnly`, `SameSite=Strict` cookies (`expenseai_auth`, with `Secure` enabled when `NODE_ENV === 'production'`), clears legacy `localStorage.token`, and omits `token` from `/api/login` JSON responses when an `Origin` header is present.
   - Cookie-authenticated `POST`/`PUT`/`DELETE` requests and `/api/logout` enforce `requestHasTrustedOrigin(req)` (supporting `Origin` and `Referer` fallback).
   - `TRUST_PROXY` (and production default `trust proxy = 1`) enables accurate `req.protocol` and `req.ip` resolution behind reverse proxies.
   - HS256 algorithm pinning is enforced on `jwt.sign` and `jwt.verify`, `UserSchema.password` uses `select: false`, registration checks case-insensitive username uniqueness and requires `>= 8` characters (up to 72 UTF-8 bytes), and `X-Powered-By` is disabled.

2. **Express API & Data Integrity ([`app.js`](file:///c:/Users/ganiy/OneDrive/Desktop/project/Expense-AI--main/app.js))**
   - `aiErrorStatus()` prevents upstream AI microservice `401`/`403`/`5xx` responses from being forwarded as `401`/`403` to the dashboard (which previously triggered `logout()`).
   - `MAX_MONETARY_AMOUNT` (`1_000_000_000_000`) aligns Express validation with FastAPI `ExpenseItem` bounds; optional empty `date` strings on `POST` default cleanly while `PUT` rejects invalid/empty dates.
   - Default `AI_SERVICE_URL` uses `http://127.0.0.1:8000/predict` (matching the other AI routes and Uvicorn loopback binding); `/api/ai/insights` caps `categorySummary` (`<= 100`) and `anomalies` (`<= 10`).
   - Added `/health` and `/api/health` endpoints, `mongoose.set('strictQuery', true)`, UTF-8 CSV header (`text/csv; charset=utf-8`), CSV formula neutralization (`csvCell`), production `JWT_SECRET` startup validation, and `SIGINT`/`SIGTERM` shutdown.

3. **AI Microservice ([`ai-service/app.py`](file:///c:/Users/ganiy/OneDrive/Desktop/project/Expense-AI--main/ai-service/app.py), [`ai-service/requirements.txt`](file:///c:/Users/ganiy/OneDrive/Desktop/project/Expense-AI--main/ai-service/requirements.txt))**
   - `restrict_service_access` middleware enforces `X-AI-Service-Token` (`hmac.compare_digest`) when `AI_SERVICE_TOKEN` is set, or loopback IP check otherwise (with `/` left open for health probes).
   - Fixed `"Credit Card"` debit SMS misclassification in `extract_transaction_type`, `D-Mart` extraction in `extract_merchant`, `MM/DD/YYYY` fallback in `extract_date`, December rollover in `get_next_month_str`, and declared `numpy>=1.24.0` in `requirements.txt`.

4. **Frontend Layout & State ([`dashboard.html`](file:///c:/Users/ganiy/OneDrive/Desktop/project/Expense-AI--main/dashboard.html), [`dashboard.css`](file:///c:/Users/ganiy/OneDrive/Desktop/project/Expense-AI--main/dashboard.css), [`dashboard.js`](file:///c:/Users/ganiy/OneDrive/Desktop/project/Expense-AI--main/dashboard.js))**
   - Closed the previously unclosed `.stats-grid` and AI Alerts `.card` containers in `dashboard.html`; HTML tag balance verified programmatically for both `index.html` and `dashboard.html`.
   - Added mobile navigation toggle (`.mobile-menu-btn` and `.sidebar-backdrop`), session verification via `/api/session` in `init()`, manual `Transaction Type` (`debit`/`credit`) modal selection, `transactionType` preservation across `aiCategorize()`, over-budget math fix (`fmt(spent - budget)`), `0` budget reset, merchant search, and empty-state resets.

---

## 2. Git Exposure Findings (CRITICAL)

Verified directly via `git status --short`, `git ls-files`, `git log --all --oneline --stat -- .env`, and `git rev-list --all -- .env`:

- **Tracked Sensitive / Generated Paths:**
  - `.env` is **tracked** in Git (`env_tracked=True`).
  - `node_modules/` has **5,099 files tracked** in Git (`node_modules_tracked_count=5099`).
  - `Expense-AI-Clean-Source.zip` is **tracked** in Git (`zip_tracked=True`).
  - Note: Although `.gitignore` now excludes `.env`, `node_modules/`, and `Expense-AI-Clean-Source.zip`, Git continues tracking them because they were committed earlier.
- **Git History Exposure:**
  - Commit `2236d2c` (`Initial commit`) committed `.env` (4 lines).
  - **Environment variable names committed in `2236d2c:.env`** (values redacted):
    - `MONGODB_URI` (40 chars, non-placeholder)
    - `JWT_SECRET` (36 chars, **non-placeholder real secret**)
    - `PORT` (4 chars, non-placeholder)
    - `GEMINI_API_KEY` (24 chars, placeholder value)
- **Working Tree State:**
  - Modified tracked files from the repair pass: `.env.example`, `.gitignore`, `ai-service/app.py`, `ai-service/requirements.txt`, `app.js`, `dashboard.css`, `dashboard.html`, `dashboard.js`, `index.html`, `package.json`, `test_ai_evaluation.js`.
  - Untracked new files/directories: `docs/PROJECT_AUDIT_REPORT.md`, `test/` (`test/run_all.js`, `test/test_audit_regressions.js`).

---

## 3. Remaining Security Risks

1. **Exposed `JWT_SECRET` in Git History (CRITICAL):** Until `JWT_SECRET` is rotated and commit `2236d2c` is scrubbed from Git history, anyone with access to the repository or its history can forge valid JWTs.
2. **No `AI_SERVICE_TOKEN` Startup Enforcement in FastAPI (HIGH for Multi-Service Cloud Deployments):** If `AI_SERVICE_TOKEN` is omitted in production and `ai-service` runs behind a local reverse-proxy/sidecar on `127.0.0.1`, the loopback fallback in `restrict_service_access` would accept proxied external requests. FastAPI should only be deployed privately and with `AI_SERVICE_TOKEN` set.
3. **Stateless JWT Without Server-Side Revocation (MEDIUM):** `/api/logout` clears the browser cookie, but any captured JWT remains valid until its `24h` expiry.
4. **Bearer Fallback on `/api/login` (LOW-MEDIUM):** `/api/login` still returns `{ token }` in JSON when `Origin` is absent (for CLI/test clients). Browser `POST` requests always send `Origin`, so browsers do not receive the token in JSON, though non-browser clients still receive bearer JWTs.
5. **In-Memory Rate Limiter & Strict Register Quota (LOW-MEDIUM):** `rateLimit()` resets on server restart and is per-process (not shared across multiple Node instances). Additionally, `registerRateLimit` (5 attempts/hour/IP, including `400` validation failures) may throttle legitimate users behind shared NAT IPs.
6. **CSP Allows `'unsafe-inline'` (LOW):** Required currently by inline `<script>` in `index.html` and inline `style=` attributes in `dashboard.html`.
7. **Unverified Dependency Advisories (MEDIUM):** `package.json` pins `express@4.18.1`, `jsonwebtoken@8.5.1`, and `mongoose@6.7.0`. `npm audit` could not run in the offline sandbox.

---

## 4. Potential Regressions & UX Edge Cases Observed

1. **Increased `aiRateLimit` Consumption After Expense CRUD (`dashboard.js`):**
   - `expense-form` submit, `deleteExpense()`, and `addSMSAsExpense()` now call `refreshAiAnalytics()`, firing 3 API requests (`/api/ai/anomalies`, `/api/ai/spending-forecast`, `/api/ai/insights`) on every mutation. Combined with `aiRateLimit` (`60` requests per `10` minutes), heavy rapid editing/adding (~20 mutations, or fewer if also using AI Categorize / SMS Parse) can hit `HTTP 429`.
2. **Silent Blank State if `/api/session` Fails with Non-Auth Error (`dashboard.js`):**
   - In `init()`, if `GET /api/session` fails with a `500` or network error (not `401`/`403`), the `catch` block returns early without rendering a toast or error state, leaving the dashboard tables in their initial `"Loading..."` spinner state.
3. **Manual API `aiCategorized: true` with `aiConfidence: 0` (`dashboard.js`):**
   - Submitting the edit form sets `aiCategorized: Boolean(currentAiData && currentAiData.confidence)`, which preserves `aiCategorized` for UI-categorized items (`confidence >= 0.50`) but would reset `aiCategorized` to `false` if an API-created item had `aiCategorized: true` and `aiConfidence: 0`.
4. **Minor Documentation Cross-Reference Typo (`docs/PROJECT_AUDIT_REPORT.md`):**
   - Line 51 references `(see Section 12)` while the manual actions section is `## 11. Manual Actions Requiring Your Approval`.

---

## 5. ML Quality & Heuristic Risks

Evaluated from direct execution of [`scratch/evaluate_phase1.py`](file:///c:/Users/ganiy/OneDrive/Desktop/project/Expense-AI--main/scratch/evaluate_phase1.py) and [`test_ai_evaluation.js`](file:///c:/Users/ganiy/OneDrive/Desktop/project/Expense-AI--main/test_ai_evaluation.js):

1. **Phase 1 Classifier (`TF-IDF + LogisticRegression` on 149 synthetic samples):**
   - **80/20 stratified split (30 test samples):** Accuracy **66.67%**, Macro Precision **54.13%**, Macro Recall **57.04%**, Macro F1 **52.47%**, Weighted F1 **57.96%**.
   - Zero test recall/F1 on minority classes `Education` (support 2), `Healthcare` (support 3), and `Other` (support 2); `Entertainment` recall is `0.33` (support 3).
   - **Out-of-vocabulary bias:** On [`test_ai_evaluation.js`](file:///c:/Users/ganiy/OneDrive/Desktop/project/Expense-AI--main/test_ai_evaluation.js), `"Unknown store XYZ 123"` predicted `"Shopping"`, and `"hi"` and `"123456"` predicted `"Food"` instead of `"Other"` (7/10 edge-case match). When input contains no known TF-IDF n-grams, `LogisticRegression` falls back to its highest class intercept (`Food`, 29/149 samples) rather than `"Other"`.
2. **Phase 2 SMS Parser (`extract_transaction_type`, `extract_merchant`, `extract_amount`):**
   - `test_ai_evaluation.js` measured `100.0%` amount extraction (7/7), `85.7%` type accuracy, `85.7%` merchant accuracy (case 7 is a non-transaction SMS returning HTTP `400`).
   - Remaining heuristic risk: `extract_transaction_type` strips `"credit card"` / `"debit card"`, but phrases like `"credit limit ... debited Rs 500"` or `"available credit ... spent Rs 500"` still contain the standalone word `"credit"` and would match the credit regex before the debit regex.
   - Amount/currency regexes only cover INR (`Rs.`, `INR`, `₹`), not `$`, `USD`, or `EUR`.
3. **Phase 3 Anomaly Detection (`IsolationForest`):**
   - Fits a fresh `IsolationForest(contamination=0.15)` per request on `>= 10` expenses. Fixed `15%` contamination forces ~15% of transactions to be flagged as anomalies even when spending is normal (observed in `test_ai_evaluation.js`: 10 normal meals + 1 spike returned **2** anomalies).
4. **Phase 4 Spending Forecast (`LinearRegression`):**
   - Reported `MAE ₹0.00, MAPE 0.00%` reflects only an artificial noiseless linear sequence (`15k, 17k, 19k -> 21k`).
   - On real data, sparse/missing calendar months are indexed sequentially (`1..N`) without accounting for zero-spend gaps or seasonality.

---

## 6. Testing Coverage & Gaps

### Observed Passing Checks (Executed After Final Code Edits)
- `node -c` syntax check on `app.js`, `dashboard.js`, `test_ai_evaluation.js`, `test_security_isolation.js`, `test_transaction_type.js`, `test/test_audit_regressions.js`, `test/run_all.js`: **PASS**
- `py_compile` on `ai-service/app.py`: **PASS**
- HTML tag balance parser on `index.html` and `dashboard.html`: **PASS**
- `npm test` (`node test/run_all.js` against isolated MongoDB `27099`, isolated FastAPI `8099` with `AI_SERVICE_TOKEN`, isolated Express `3099`/`3100`): **PASS (exit code 0)** covering:
  - `test_security_isolation.js`
  - `test_transaction_type.js`
  - `test_ai_evaluation.js`
  - `test/test_audit_regressions.js`
- `scratch/evaluate_phase1.py`: **PASS** (exit code 0; `.pkl` files untouched)

### Testing Gaps
1. **No Live Browser / DOM / Chart.js E2E Tests:** Chart rendering, modal interactions, mobile drawer toggle, toast notifications, and `localStorage`/cookie flows in a real browser (e.g., Playwright/Puppeteer) were not executed.
2. **Gemini Fallback Path Untested:** `POST /api/ai-categorize` with a live `GEMINI_API_KEY` was not tested (`.env` holds a placeholder key and the sandbox has no outbound network access).
3. **Production `NODE_ENV=production` Cookie Test:** Cookie `Secure` attribute behavior over HTTPS vs HTTP was not tested in a live TLS environment.
4. **Online Dependency Audit (`npm audit` / `pip-audit`):** Blocked in offline sandbox; not yet executed.
5. **Anomaly & Forecast Real-World Backtesting:** No labeled anomaly ground-truth dataset or multi-user realistic spending history backtest exists.

---

## 7. Exact Recommended Next Steps

1. **Rotate Secrets Immediately (User Action):**
   - Generate a new random `JWT_SECRET` (32+ bytes) in `.env` and set distinct `JWT_SECRET` and `AI_SERVICE_TOKEN` values in your production environment.
2. **Untrack Sensitive/Generated Files & Purge Git History (User Action):**
   ```powershell
   git rm --cached .env Expense-AI-Clean-Source.zip
   git rm -r --cached node_modules
   ```
   Then remove `.env` (and optionally `node_modules/` and `Expense-AI-Clean-Source.zip`) from commit `2236d2c` using `git filter-repo --invert-paths --path .env` (or BFG Repo-Cleaner) before pushing to any remote repository.
3. **Run Dependency Audits Online (User Action):**
   ```powershell
   npm audit
   ai-service\venv\Scripts\python.exe -m pip check
   ```
   Evaluate upgrading `express`, `jsonwebtoken`, and `mongoose` if advisories are reported.
4. **Optional Follow-Up Code Hardening (Requires Approval if Editing Code):**
   - Require `AI_SERVICE_TOKEN` on FastAPI startup when `APP_ENV=production`.
   - Strip `"credit limit"` / `"available credit"` in `extract_transaction_type` and add an empty-feature (`X.nnz == 0`) fallback to `"Other"` in `ai-service/app.py` `/predict`.
   - Add an error fallback toast in `dashboard.js` `init()` for non-auth `/api/session` failures and consider debouncing/rate-tuning `refreshAiAnalytics()` vs `aiRateLimit`.
   - Perform a manual browser smoke test of `/` and `/dashboard` (desktop + mobile viewport) before cloud deployment.
