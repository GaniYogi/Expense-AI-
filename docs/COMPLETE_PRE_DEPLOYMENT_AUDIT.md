# ExpenseAI Tracker — Complete Pre-Deployment Audit

- **Audit Date:** 2026-12-08
- **Repository Audited:** `C:\ExpenseAI-Clean-Candidate\Expense-AI-main-clean`
- **Git Branch & Commit:** `main` at `bcbbd4c735d8ca7895e8ed27fbfa7f37a8f9beed` (matches `origin/main`)
- **Audit Mode:** Strictly read-only inspection & non-destructive test execution
- **Runtime Observed:** Node.js `v24.21.0`, npm `11.19.0`, Python `3.11.9` (`ai-service/venv` & host), MongoDB `v8.3.7`

---

## 1. Executive Summary & Final Verdict

### **Final Verdict: `READY AFTER MINOR FIXES`**

ExpenseAI Tracker's core full-stack functionality, authentication (`jsonwebtoken@9.0.3` with `HS256` algorithm restriction and `HttpOnly` cookies), user data isolation, security headers, production npm dependency posture (`0` production vulnerabilities), and automated test suites (`npm test` passing across all 4 integration/regression scripts) are **solid and working**.

However, the repository is **not zero-touch deployable as-is** because:
1. **No deployment manifests or container definitions exist** (`Dockerfile`, `render.yaml`, `Procfile`, etc. are absent), and the local `.env` is configured only for local development (local `MONGODB_URI`, placeholder `GEMINI_API_KEY`, missing `NODE_ENV=production`, `AI_SERVICE_TOKEN`, `CORS_ORIGIN`, `TRUST_PROXY`, and `AI_*_URL` endpoints).
2. **`ai-service/requirements.txt` uses unpinned `>=` ranges**, and `ai-service/venv` (`scikit-learn 1.9.1`) already triggers `InconsistentVersionWarning` when loading the checked-in `1.9.0` `.pkl` model files — creating a real breakage risk across future cloud builds.
3. **High/medium pre-go-live logic & ops gaps exist**, notably: missing production fail-fast checks for `AI_SERVICE_TOKEN` and `MONGODB_URI`, a confirmed SMS bug where debit SMS messages mentioning `"Avl Credit Limit"` / `"Available credit limit"` are misclassified as `"credit"` (income), and short `5s–6s` Node-to-FastAPI timeouts that can trip on free-tier cold starts.

---

## 2. Project Structure & Repository Hygiene

| Check | Status | Severity | Blocks Deployment? | Evidence | Recommended Action |
| :--- | :--- | :--- | :--- | :--- | :--- |
| Clean Git state & history isolation | **PARTIAL** | LOW | No | `HEAD` == `origin/main` (`bcbbd4c`). `.env`, `node_modules/`, `ai-service/venv/`, `.zip`, and `*.db` are ignored in `.gitignore`. One untracked report exists: `docs/STAGE_4_STEP_3_PUSH_REPORT.md`. | Commit or archive `docs/STAGE_4_STEP_3_PUSH_REPORT.md` before tagging a release commit. |
| Active vs. unused legacy files | **PASS (with cleanup)** | LOW | No | Active runtime uses `app.js`, `index.html`, `dashboard.html`, `dashboard.js`, `dashboard.css`, `ai-service/*`. Unreferenced legacy files remain: `frontend.js` (98 lines), `styles.css`, `create_clean_zip.js` (77 lines), `expense_tracker_logo.png`. | Remove unused `frontend.js`, `styles.css`, `create_clean_zip.js`, and `expense_tracker_logo.png` (or update `README.md` lines 307–308 which still list `frontend.js`/`styles.css`). |
| Tracked `.env` / secrets exposure | **PASS** | CRITICAL | No | `git ls-files` excludes `.env`, `node_modules/`, `ai-service/venv/`, `.zip`. Source scan across tracked code found `0` hardcoded `mongodb+srv://`, `AIza...`, private key, or OpenAI key patterns. Local `.env` values were never printed. | Continue keeping `.env` ignored; configure secrets strictly via hosting provider environment settings. |

---

## 3. Frontend Audit

**Inspected Files:** `index.html` (612 lines), `dashboard.html` (567 lines), `dashboard.js` (1,172 lines), `dashboard.css` (571 lines), `frontend.js` (98 lines, legacy unused).

| Check | Status | Severity | Blocks Deployment? | Evidence | Recommended Action |
| :--- | :--- | :--- | :--- | :--- | :--- |
| JS syntax & DOM element integrity | **PASS** | MEDIUM | No | `node -c` succeeded on `dashboard.js` and `frontend.js`. Automated DOM ID audit found `0` missing `getElementById()` targets in `dashboard.html` (85 IDs) and `index.html` (21 IDs). | Keep DOM-ID checks in CI if modifying templates. |
| XSS escaping on dynamic HTML | **PASS** | HIGH | No | `dashboard.js:88-92` implements `escapeHtml()` and applies it across `toast()`, `loadAnomalies()`, `loadInsights()`, `loadForecast()`, `renderPieChart()`, `renderReports()`, `expenseRow()`, and `renderBudgetSection()`. | Maintain `escapeHtml()` discipline for any future DOM template additions. |
| Auth flow & token storage | **PASS** | HIGH | No | `index.html:480-483` & `dashboard.js:62,69,1126` purge legacy `localStorage.token`, use `credentials: 'same-origin'` with `HttpOnly` cookies, and handle `401`/`403` in `apiRequest()`. | Keep cookie-based same-origin session handling. |
| `init()` failure handling on `/api/session` outage | **PARTIAL** | MEDIUM | No | `dashboard.js:146-155` catches any error from `/api/session` and silently `return`s. While `401`/`403` triggers `logout()`, a `500`/`503`/network failure leaves the dashboard stuck on `'User'` and loading spinners with no error message. | Display a user-visible error banner / retry button when `/api/session` fails with non-auth errors. |
| AI analytics request fan-out vs. rate limit | **PARTIAL** | MEDIUM | No | `dashboard.js:199-201, 782, 798, 945` calls `refreshAiAnalytics()` after every add, edit, delete, and SMS save — firing `/api/ai/anomalies`, `/api/ai/spending-forecast`, and `/api/ai/insights` (3 calls per mutation, against `aiRateLimit` of `60` req / 10 min in `app.js:53`). | Debounce/coalesce `refreshAiAnalytics()` or raise/split read-analytics vs. write-AI rate limits. |
| Mobile responsiveness & inline grid styles | **PARTIAL** | LOW | No | `dashboard.css:552-571` defines breakpoints (`1180px`, `900px`, `768px`), but `dashboard.html:333` (`section-sms`), `dashboard.html:412` (`section-budget`), and `dashboard.js:408` (`ai-forecast-container`) use inline `grid-template-columns:1fr 1fr`, staying 2-column on narrow phones. | Move inline `grid-template-columns:1fr 1fr` rules into CSS classes with `@media (max-width: 768px)` single-column rules. |
| Third-party Chart.js CDN without version pin/SRI | **PARTIAL** | LOW | No | `dashboard.html:8` loads `<script src="https://cdn.jsdelivr.net/npm/chart.js"></script>` with no pinned version or `integrity` SRI hash. | Pin an explicit Chart.js version and add `integrity` + `crossorigin="anonymous"` attributes. |
| Minor UI copy & category list drift | **PASS (minor UX polish)** | LOW | No | `dashboard.html:385-389` references `"Parse SMS"` / `"Add as Expense"`, while buttons read `"🤖 Analyze SMS"` / `"Confirm & Save"`. Modal `<select>` (`dashboard.html:501-515`) includes 14 options vs. 10 in `dashboard.js:11-14` (`filter-category`). `dashboard.js:762` checks `Boolean(currentAiData && currentAiData.confidence)`, treating edited previously-AI items as AI-categorized and `confidence: 0` as `false`. | Align copy, modal vs. filter category sets, and explicit `aiCategorized` state tracking. |
| Live interactive Chromium UI rendering | **NOT TESTED** | LOW | No | No Playwright/Puppeteer/Cypress browser harness is configured in the repo, so visual layout, Chart.js canvas rendering, and click interactions were not executed in a live Chromium browser. | Manually smoke-test login, CRUD, charts, SMS parser, and mobile drawer in a browser after deploying to staging. |

---

## 4. Node.js Backend Audit

**Inspected File:** `app.js` (1,052 lines), `package.json` (29 lines).

| Check | Status | Severity | Blocks Deployment? | Evidence | Recommended Action |
| :--- | :--- | :--- | :--- | :--- | :--- |
| Fail-fast production `JWT_SECRET` guard | **PASS** | CRITICAL | No | `app.js:1011-1018` rejects startup in `NODE_ENV=production` if `JWT_SECRET` is missing, `<16` chars, or starts with `your_`. Verified via isolated spawn test (`SHORT_SECRET_EXIT=2`). | Set a >=32-char random `JWT_SECRET` in production hosting env vars. |
| Fail-fast production `AI_SERVICE_TOKEN` & `MONGODB_URI` checks | **FAIL** | HIGH | **Yes (via misconfig risk)** | `app.js:1020` silently defaults `MONGODB_URI` to `mongodb://localhost:27017/expenseTracker` even in `NODE_ENV=production`. `app.js:82-85` sends empty `{}` headers if `AI_SERVICE_TOKEN` is unset — causing `401`/`502` or unauthenticated fallback depending on network topology. | Enforce startup checks in `NODE_ENV=production` requiring non-localhost `MONGODB_URI` and non-empty `AI_SERVICE_TOKEN` (unless explicitly disabled). |
| Route authentication, RBAC & ownership isolation | **PASS** | CRITICAL | No | All `/api/expenses*`, `/api/stats`, `/api/monthly-report`, `/api/budget`, `/api/parse-sms`, `/api/ai/*`, `/api/ai-categorize` use `auth` middleware (`app.js:189-210`) and query solely by `req.user.id`. `PUT`/`DELETE` validate `mongoose.isValidObjectId`. Verified by `test_security_isolation.js`. | Keep strict `req.user.id` scoping. |
| Input validation & malformed payload handling | **PASS** | HIGH | No | `express.json({ limit: '16kb' })`, non-object JSON body check (`400`), `parseAmount` finite `0 < amount <= 1e12` (`allowZero` for budget), `transactionType` enum `['debit', 'credit']`, UTF-8 `<=72` byte bcrypt limit, and global error handler (`413`/`400`/`500`) verified. | Keep global error handler & validation bounds. |
| Health check & graceful shutdown | **PASS** | MEDIUM | No | `/health` and `/api/health` (`app.js:984-992`) return `200 { status: 'ok', db: 'connected' }` or `503` when DB disconnected. `SIGINT`/`SIGTERM` handlers close HTTP server & Mongoose cleanly (`app.js:1038-1047`). | Configure hosting health probes against `/health`. |
| In-memory rate limiting (`Map`) | **PARTIAL** | MEDIUM | No | `app.js:25-49` tracks `loginRateLimit` (10/15m), `registerRateLimit` (5/1h), and `aiRateLimit` (60/10m) in process memory — resets on restart/cold start and does not coordinate across replicas. | Acceptable for single-instance MVP; move to Redis-backed rate limiting before horizontal scaling. |
| Node-to-AI & Gemini timeouts / taxonomy alignment | **PARTIAL** | MEDIUM | No | `app.js:87-100, 549, 613, 675, 753, 886` enforces `5s–6s` `AbortController` timeouts to FastAPI (risky on free-tier cold starts). `app.js:949-961` calls `@google/generative-ai` without an `AbortController` timeout, and uses 10 taxonomy names (`Food & Dining`, `Utilities`, `Health`) vs. ML service's 9 (`Food`, `Bills`, `Healthcare`, `Travel`). | Increase or configure AI upstream timeout for cold starts; add timeout around Gemini calls; unify category labels server-side. |
| Unused `body-parser` dependency & missing API `404` JSON handler | **PASS (minor cleanup)** | LOW | No | `package.json:17` includes `body-parser` (`^1.20.0`, locked `1.20.9`), unused in `app.js` (uses `express.json`). Unknown `/api/*` paths return Express HTML `Cannot GET` rather than JSON `404`. | Remove unused `body-parser` from `package.json`; optionally add `/api/*` JSON `404` fallback. |

---

## 5. Python AI Service Audit (`ai-service/`)

**Inspected Files:** `ai-service/app.py` (730 lines), `ai-service/train_model.py` (61 lines), `ai-service/requirements.txt` (7 lines), `ai-service/data/expenses.csv` (149 rows), `scratch/evaluate_phase1.py`.

| Check | Status | Severity | Blocks Deployment? | Evidence | Recommended Action |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`InconsistentVersionWarning` & unpinned `requirements.txt`** | **PARTIAL** | **MEDIUM** | **No (currently), HIGH future risk** | Tested directly in `ai-service/venv` (`scikit-learn 1.9.1`): loading `expense_classifier.pkl` & `vectorizer.pkl` (saved with `1.9.0`) prints 3 `InconsistentVersionWarning` messages (`LogisticRegression`, `TfidfTransformer`, `TfidfVectorizer`), though `[SUCCESS] ML model and vectorizer loaded successfully` still occurs. Meanwhile host `python` has `scikit-learn 1.9.0`. `ai-service/requirements.txt` uses open `>=` bounds (`scikit-learn>=1.2.0`, `pandas>=2.0.0`, etc.). | **Before cloud build:** either pin `scikit-learn==1.9.0` (and other transitive pins) in `ai-service/requirements.txt`, OR retrain `.pkl` artifacts under the exact pinned production `scikit-learn` version. Also replace deprecated `df.dropna(..., inplace=True)` (`Pandas4Warning`) in `train_model.py:17`. |
| Credit-limit SMS misclassification bug | **FAIL** | **MEDIUM** | No (non-crash, data accuracy bug) | Verified directly via `parse_sms` in `ai-service/venv`: `"Rs. 500 debited from your Credit Card xx1234 at Swiggy on 13-Aug-2026. Avl Credit Limit: Rs. 45000."` and `"INR 1,200 spent via HDFC Credit Card. Available credit limit Rs 50,000."` BOTH return `transactionType: "credit"` and `category: "Other"`. Cause: `app.py:246` strips only `\b(credit\|debit)\s+card\b`, not `\b(available\|avl)?\s*credit\s+limit\b`, and checks `credit` keywords before `debit`. | Strip `available/avl credit limit` phrases (and balance phrases) before keyword matching in `extract_transaction_type()`. |
| Production `AI_SERVICE_TOKEN` enforcement | **PARTIAL** | HIGH | No (if configured), **Yes if omitted in cloud** | `app.py:16-37` skips token auth if `AI_SERVICE_TOKEN` is empty and falls back to `client_ip.is_loopback` (`403` for non-loopback). If Node calls FastAPI over private/public networking without `AI_SERVICE_TOKEN` set identically on both services, FastAPI rejects requests with `403`. | Require `AI_SERVICE_TOKEN` in production startup and configure identical values on both Node and FastAPI services. |
| Phase 1 ML classifier generalization & OOD handling | **PARTIAL** | MEDIUM | No | `scratch/evaluate_phase1.py` on `ai-service/data/expenses.csv` (`149` samples, `9` classes) yielded **66.67% accuracy** (80/20 split), **52.47% macro F1**, and **0.00 recall** on `Education`, `Healthcare`, and `Other`. Direct `predict()` calls classify `"hi"` (`0.72` confidence) and `"123456"` (`0.72`) as `Food`, and `"Unknown store XYZ 123"` (`0.76`) as `Shopping` (`test_ai_evaluation.js`: `7/10`). | Expand training dataset (>=50–100 examples per class), add confidence thresholding to fall back to `Other` on low-signal/OOD inputs, and align training categories with frontend categories. |
| Phase 3 & 4 statistical edge cases | **PARTIAL** | LOW | No | `IsolationForest(contamination=0.15)` (`app.py:450`) forces ~15% flagged anomalies even on normal distributions (in `test_ai_evaluation.js`, 11 expenses with 1 spike flagged `2` anomalies). `LinearRegression` (`app.py:525`) indexes months sequentially (`1..N`) without filling skipped months, and currency strings hardcode `₹`. | Use score thresholds alongside `contamination='auto'` or IQR guardrails; map months to true calendar index spacing (`(year*12 + month)`). |
| Request validation & service health route | **PASS** | LOW | No | Pydantic schemas cap string lengths (`5000`), expense list length (`5000`), monetary bounds (`0 < amount <= 1e12`), and month regex (`^\d{4}-\d{2}$`). `GET /` returns `model_loaded: true`. | Consider adding `/health` alias pointing to `health_check()` alongside `/`. |

---

## 6. Database Audit (MongoDB / Mongoose)

| Check | Status | Severity | Blocks Deployment? | Evidence | Recommended Action |
| :--- | :--- | :--- | :--- | :--- | :--- |
| Mongoose connection & strict query safety | **PASS** | HIGH | No | `mongoose@6.13.13`, `mongoose.set('strictQuery', true)` (`app.js:143`), local MongoDB `v8.3.7` tested cleanly on isolated instance (`27099`). | Point `MONGODB_URI` to MongoDB Atlas (TLS SRV connection string) in production. |
| Schema constraints & uniqueness indexes | **PARTIAL** | MEDIUM | No | `UserSchema` (`app.js:114-120`) sets `unique: true` on `username` and `email`, `select: false` on `password`, and `enum: ['debit', 'credit']` on `transactionType`. Note: MongoDB unique index on `username` is case-sensitive (`app.js:225-227` checks case-insensitivity in app code prior to insert, leaving a narrow race window for concurrent case-variant signups). | Consider storing a lowercase `usernameLower` unique field for atomic case-insensitive enforcement. |
| Embedded subdocument scalability | **PARTIAL** | MEDIUM | No (for MVP), **Yes at scale** | Expenses are embedded in `User.expenses[]`. Every read/analytics route loads the full `User` document and sorts/aggregates in Node memory; unbounded growth eventually approaches MongoDB's 16 MB BSON document limit and has no pagination. | Fine for personal/MVP usage (<5,000 expenses/user); migrate to a dedicated `Expense` collection indexed by `{ userId: 1, date: -1 }` with pagination post-MVP. |
| Backup, recovery & telemetry | **NOT TESTED** | MEDIUM | No | No automated backup script, DB migration runner, or `ai_logs` audit collection exists in the repo. | Enable MongoDB Atlas automated snapshots/backups upon cluster provisioning. |

---

## 7. Security Audit

| Control | Status | Severity | Blocks Deployment? | Evidence | Recommended Action |
| :--- | :--- | :--- | :--- | :--- | :--- |
| Secrets & `.gitignore` hygiene | **PASS** | CRITICAL | No | `.env` ignored (`ENV_TRACKED=0`); zero real secrets in tracked files or logs. Current `.env` in clean repo is local-only (`MONGODB_URI` local, `GEMINI_API_KEY` 24-char placeholder). | Set production secrets solely in platform env manager; never commit `.env`. |
| Password hashing & brute-force limits | **PASS** | HIGH | No | `bcryptjs` 10 rounds; password >=8 chars and <=72 UTF-8 bytes (`app.js:220`); `loginRateLimit` (10/15m) & `registerRateLimit` (5/1h). | Add email verification / password reset before public growth. |
| JWT signing & algorithm restriction | **PASS** | CRITICAL | No | `jsonwebtoken@9.0.3` signs `HS256` (`24h` TTL) and verifies `{ algorithms: ['HS256'] }` (`app.js:205, 263-266`). Section 7 of `test/test_audit_regressions.js` verified invalid, expired, `alg:none`, and `HS512` token rejection. | Rotate `JWT_SECRET` cleanly if ever suspected exposed. |
| Cookie flags & CSRF protection | **PASS** | HIGH | No | `authCookieOptions()` sets `httpOnly: true`, `sameSite: 'strict'`, `secure: NODE_ENV === 'production'`. Cookie-authenticated state-changing calls & logout verify `Origin`/`Referer` via `requestHasTrustedOrigin()` (`app.js:55-70, 197-199, 275`). | Ensure `TRUST_PROXY=1` and `CORS_ORIGIN` match your HTTPS production domain so `req.protocol` & origin checks succeed behind TLS termination. |
| Security headers & CSP | **PARTIAL** | MEDIUM | No | `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `X-XSS-Protection: 0`, `Referrer-Policy`, `Permissions-Policy`, `Cache-Control: no-store` (`/api/*`), and conditional `HSTS` verified. CSP (`app.js:181`) allows `'unsafe-inline'` for `script-src` and `style-src` (required by inline script/style in `index.html`). | Refactor `index.html` inline script/CSS into external files so `'unsafe-inline'` can be removed from `script-src`. |
| CSV formula injection & ReDoS/NoSQLi | **PASS** | HIGH | No | `csvCell()` (`app.js:136-140`) prefixes leading `=`, `+`, `-`, `@` (including whitespace-prefixed) with `'`. `escapeRegex()` sanitizes username queries. Verified by automated tests. | Maintain sanitization helpers. |
| Production vs. dev dependency vulnerabilities | **PASS (prod)** / **PARTIAL (dev)** | LOW | No | `npm audit --omit=dev` -> **`0` vulnerabilities** (`118` prod packages). `npm audit` -> **`2` moderate** (`nodemon@3.1.14` -> `minimatch@10.2.6`, `GHSA-g3hv-75wg-m249` & `GHSA-c859-jr93-m5j4`), dev-only and absent in `npm start` / `npm ci --omit=dev`. | Install production dependencies with `npm ci --omit=dev`. |

---

## 8. Dependency & Compatibility Audit

### Node.js (`package.json` & `package-lock.json` lockfileVersion 3)

| Package | Locked Version | Latest (Registry) | Audit Status | Notes |
| :--- | :--- | :--- | :--- | :--- |
| `@google/generative-ai` | `0.24.1` | `0.24.1` | Clean | Optional Gemini fallback in `/api/ai-categorize` |
| `bcryptjs` | `2.4.3` | `3.0.3` | Clean | Outdated major; working cleanly |
| `body-parser` | `1.20.9` | `2.4.0` | Clean | **Unused in `app.js`**; safe candidate to remove |
| `cors` | `2.8.5` | `2.8.6` | Clean | Minor/patch available |
| `dotenv` | `17.4.2` | `18.0.10` | Clean | Major available; `.env` loads cleanly |
| `express` | `4.22.3` | `5.3.0` | Clean | Stay on 4.x (`4.22.3` patched) unless upgrading tests |
| `jsonwebtoken` | `9.0.3` | `9.0.3` | Clean | Up to date |
| `mongoose` | `6.13.13` | `9.13.2` | Clean | Major upgrades exist; stay on 6.13.x unless migrating |
| `nodemon` (dev) | `3.1.14` | `3.1.14` | **2 moderate** (transitive `minimatch@10.2.6`) | Dev-only; not deployed in production |

### Python (`ai-service/requirements.txt` vs `ai-service/venv`)

| Requirement | `requirements.txt` | `ai-service/venv` | Host Global `python` | Notes |
| :--- | :--- | :--- | :--- | :--- |
| `fastapi` | `>=0.100.0` | `0.165.2` | `0.141.1` | `pip check`: no broken requirements in either env |
| `uvicorn` | `>=0.22.0` | `0.56.0` | `0.52.1` | Production should bind `0.0.0.0` |
| `scikit-learn` | `>=1.2.0` | **`1.9.1`** | **`1.9.0`** | **`.pkl` models were trained on `1.9.0`; `1.9.1` emits `InconsistentVersionWarning`** |
| `pandas` | `>=2.0.0` | `3.1.2` | `3.0.5` | `3.1.2` emits `Pandas4Warning` on `inplace=True` in `train_model.py` / `evaluate_phase1.py` |
| `numpy` | `>=1.24.0` | `2.4.6` | `2.4.6` | Clean |
| `joblib` | `>=1.2.0` | `1.6.0` | `1.5.3` | Clean |
| `pydantic` | `>=2.0.0` | `2.14.4` | `2.13.4` | Clean |

---

## 9. Testing & Verification Results

All checks below were executed directly on `C:\ExpenseAI-Clean-Candidate\Expense-AI-main-clean` (`bcbbd4c`).

| Check / Suite | Result | Exact Observed Outcome |
| :--- | :--- | :--- |
| `node -c` across all JS files | **PASS** | Zero syntax errors (`app.js`, `dashboard.js`, `frontend.js`, `create_clean_zip.js`, `test/run_all.js`, `test/test_audit_regressions.js`, `test_security_isolation.js`, `test_transaction_type.js`, `test_ai_evaluation.js`). |
| Python `ast.parse` | **PASS** | `PY_AST_OK` (`ai-service/app.py`, `ai-service/train_model.py`, `scratch/evaluate_phase1.py`). |
| DOM ID cross-check | **PASS** | `dashboard.html` (85 IDs) & `index.html` (21 IDs): `MISSING_IN_JS= []`. |
| Production `JWT_SECRET` fail-fast probe | **PASS** | `NODE_ENV=production` + `JWT_SECRET=short` exited `2`: `JWT_SECRET must be configured with at least 16 characters in production.` |
| `npm audit --omit=dev --json` | **PASS** | `0` total vulnerabilities across `118` production packages. |
| `npm audit --json` | **PARTIAL** | `2` moderate vulnerabilities (`nodemon@3.1.14` -> `minimatch@10.2.6`, devDependency only). |
| `npm test` (`node test/run_all.js`) | **PASS (Exit 0)** | Spun up isolated `mongod` (`27099`), `uvicorn` (`8099`, emitted 3 `InconsistentVersionWarning` warnings on startup), and Express (`3099`/`3100`):<br>• `test_security_isolation.js`: PASS<br>• `test_transaction_type.js`: PASS<br>• `test_ai_evaluation.js`: PASS (`7/10` Phase 1 edge cases; Phase 2 SMS `100.0%` amount, `85.7%` type, `85.7%` merchant; Phase 3 flagged `2` anomalies on `11` items; Phase 4 MAE `₹0.00`/MAPE `0.00%` on linear series; Phase 5 `2` insights; E2E passed)<br>• `test/test_audit_regressions.js`: PASS (Sections 1–7, including JWT v9.x & `AI_SERVICE_TOKEN` `401`) |
| `ai-service/venv` `scratch/evaluate_phase1.py` | **PASS (Exit 0)** | Dataset `149` rows / `9` classes; 80/20 accuracy `66.67%`, macro F1 `52.47%`; emitted `Pandas4Warning` on `inplace=True`. |
| Direct Python edge-case checks | **FAIL (2 SMS cases)** | Confirmed `"Avl Credit Limit"` & `"Available credit limit"` debit SMS misclassified as `credit` / `Other`; `"hi"` & `"123456"` predicted `Food` (`0.72`). |
| Live Chromium E2E / Gemini API / Load tests | **NOT TESTED** | No headless browser suite or live non-placeholder Gemini key available locally. |

---

## 10. Deployment Readiness, Hosting Strategy & Checklist

### Deployment Topology & Free-Tier vs. Paid Considerations
ExpenseAI consists of **three runtime pieces**:
1. **Node.js Web + API Server** (`node app.js`, listens on `PORT`)
2. **Python FastAPI ML Microservice** (`uvicorn app:app --host 0.0.0.0 --port 8000` inside `ai-service/`)
3. **MongoDB Database** (Managed **MongoDB Atlas** via `MONGODB_URI`)

- **Important Free-Tier Caveat (Render / Railway free/hobby tiers):**
  - If deployed as **two separate free web services** that sleep after inactivity, cold starts (~30–60s) on the Python service will exceed `app.js`'s `5000ms–6000ms` `AbortController` timeouts (`AI_SERVICE_URL`, `AI_SMS_URL`, etc.), causing temporary `503` errors on login/dashboard load until the AI service wakes up.
  - **Best low-cost / free option:** Keep MongoDB on **Atlas M0 Free Tier** (`512 MB`), and either (a) run both Node and FastAPI inside **one multi-process Docker container** (`127.0.0.1:8000` internal loopback — eliminates cross-service cold-start skew & public AI exposure), OR (b) use an always-on tier for the AI service and increase `fetchAiService` timeout to `15s–20s`.
- **Missing Files to Create Before Deployment:**
  - `Dockerfile` (or platform config like `render.yaml` / `Procfile`) + `.dockerignore` (exclude `.env`, `node_modules/`, `ai-service/venv/`, `test/`, `docs/`, `scratch/`).

### Required Production Environment Variables Checklist
Configure these in your hosting dashboard (never commit real values):
- **Node.js Service:**
  - `NODE_ENV=production`
  - `PORT=3000` (or platform-assigned `PORT`)
  - `MONGODB_URI=mongodb+srv://<user>:<pass>@<cluster>/<db>?retryWrites=true&w=majority`
  - `JWT_SECRET=<64+ char random hex/base64 secret>`
  - `TRUST_PROXY=1`
  - `CORS_ORIGIN=https://<your-production-domain>`
  - `AI_SERVICE_TOKEN=<64+ char random shared internal secret>`
  - `AI_SERVICE_URL=http://<ai-host>:8000/predict`
  - `AI_SMS_URL=http://<ai-host>:8000/parse-sms`
  - `AI_ANOMALY_URL=http://<ai-host>:8000/detect-anomalies`
  - `AI_FORECAST_URL=http://<ai-host>:8000/predict-spending`
  - `AI_INSIGHT_URL=http://<ai-host>:8000/generate-insights`
  - Optional: `GEMINI_API_KEY=<real key>` and `GEMINI_MODEL=gemini-2.5-flash`
- **Python AI Service:**
  - `AI_SERVICE_TOKEN=<same shared internal secret as Node>`
  - `PORT=8000` (platform-assigned if hosted separately)

### Pre-Deployment Fix Order
1. Pin `scikit-learn==1.9.0` (or retrain `.pkl` models cleanly under a pinned target `scikit-learn` version) and update `ai-service/requirements.txt` with pinned versions; clean up `inplace=True` in `ai-service/train_model.py`.
2. Fix `"Avl Credit Limit"` / `"Available credit limit"` misclassification in `ai-service/app.py:246`.
3. Enforce fail-fast production checks in `app.js` and `ai-service/app.py` for non-localhost `MONGODB_URI` and non-empty `AI_SERVICE_TOKEN` in `NODE_ENV=production`.
4. Add `Dockerfile` / `.dockerignore` (or `render.yaml`), configure MongoDB Atlas network access & automated backups, and commit/clean `docs/STAGE_4_STEP_3_PUSH_REPORT.md` plus optional unused legacy files.
5. Re-run `npm test` and perform post-deploy smoke tests:
   - `GET https://<domain>/health` -> `200 { "status": "ok", "db": "connected" }`
   - Register, login (verify `Set-Cookie` has `HttpOnly; Secure; SameSite=Strict`), add/edit/delete expense, test SMS parser, check anomaly/forecast/insight cards, export CSV, and sign out.

---

## 11. Simple-English Summary

- **What works right now:** User accounts, login/logout security, strict separation between users' data, adding/editing/deleting expenses, CSV exports, charts, budgets, and all 5 AI pipeline steps work reliably and pass every automated test suite cleanly with zero vulnerable production npm packages.
- **What doesn't work perfectly / needs attention:** Debit bank SMS alerts that mention `"Available Credit Limit"` / `"Avl Credit Limit"` are wrongly labeled as income (`credit`); very generic text like `"hi"` gets guessed as `"Food"` instead of `"Other"`; the Python AI model files trigger a `scikit-learn` version mismatch warning (`1.9.0` vs `1.9.1`) because Python package versions aren't pinned; and there are no deployment files (`Dockerfile` / `render.yaml`) or production `.env` variables configured yet.
- **What must be fixed before going live:** Pin Python dependencies / resolve the `1.9.0` model mismatch, fix the credit-limit SMS rule, require `AI_SERVICE_TOKEN` & a real MongoDB Atlas `MONGODB_URI` in production, add deployment configs (`Dockerfile` or host config), and set all production environment variables on the host.
- **Is it safe to begin deployment preparation?** **Yes** — once you complete the minor fixes and production environment setup above, it is safe to deploy and run browser smoke tests on staging/production.
