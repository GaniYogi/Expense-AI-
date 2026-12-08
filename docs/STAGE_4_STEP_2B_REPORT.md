# ExpenseAI Tracker — Stage 4, Step 2B: Controlled JWT & Nodemon Upgrades Report

> **Repository:** `C:\ExpenseAI-Clean-Candidate\Expense-AI-main-clean`  
> **Scope:** Controlled upgrade of `jsonwebtoken` (`8.x` -> `9.0.3`) and `nodemon` (`2.x` -> `3.1.14`), JWT compatibility review & testing, dev startup verification, and `npm audit` verification. No commits, pushes, deployments, `--force` fixes, or original workspace edits performed.

---

## 1. Previous & Updated Dependency Versions

| Package | Type | Previous (`package.json` / Locked) | Updated (`package.json` / Locked) |
| :--- | :--- | :--- | :--- |
| `jsonwebtoken` | Production | `^8.5.1` / `8.5.1` | **`^9.0.3` / `9.0.3`** |
| `nodemon` | Dev-only | `^2.0.20` / `2.0.22` | **`^3.1.14` / `3.1.14`** |

---

## 2. Files Changed in Clean Repository

- [`package.json`](file:///C:/ExpenseAI-Clean-Candidate/Expense-AI-main-clean/package.json): Updated `jsonwebtoken` (`^9.0.3`) and `nodemon` (`^3.1.14`); scripts verified (`start`, `dev`, `test`).
- [`package-lock.json`](file:///C:/ExpenseAI-Clean-Candidate/Expense-AI-main-clean/package-lock.json): Lockfile updated via `npm install` (consistency verified with `npm ls --depth=0` and `npm ci --dry-run --ignore-scripts`).
- [`test/run_all.js`](file:///C:/ExpenseAI-Clean-Candidate/Expense-AI-main-clean/test/run_all.js): Passed `TEST_JWT_SECRET` to regression suite environment for signed/expired/algorithm-mismatch JWT test cases.
- [`test/test_audit_regressions.js`](file:///C:/ExpenseAI-Clean-Candidate/Expense-AI-main-clean/test/test_audit_regressions.js): Added Section 7 JWT v9 verification checks (missing, malformed, `alg: none`, wrong secret, HS256 header & `24h` TTL, expired, and HS512 rejection).
- [`docs/STAGE_4_STEP_2B_REPORT.md`](file:///C:/ExpenseAI-Clean-Candidate/Expense-AI-main-clean/docs/STAGE_4_STEP_2B_REPORT.md): This report.
- *Application source (`app.js`) required **no** modifications or security relaxations.*

---

## 3. JWT Compatibility & Security Inspection (`app.js`)

Inspected every `jsonwebtoken` call and authentication route in [`app.js`](file:///C:/ExpenseAI-Clean-Candidate/Expense-AI-main-clean/app.js):
- **`jwt.sign` (`POST /api/login`, lines 263–266):**
  - Uses symmetric `HS256` signing (`{ algorithm: 'HS256', expiresIn: '24h' }`) with `process.env.JWT_SECRET` (production startup enforces `>= 16` chars).
  - Compatible with `jsonwebtoken@9.0.3` without weakening key checks or enabling `allowInsecureKeySizes` / `allowInvalidAsymmetricKeyTypes`.
- **`jwt.verify` (`auth` middleware, lines 205–209):**
  - Explicitly restricts verification to `{ algorithms: ['HS256'] }` (no `none` or asymmetric algorithm confusion permitted).
  - Returns `401` on missing token, `403` on invalid/expired/algorithm-mismatched tokens, and `403` on untrusted origin for cookie-authenticated mutations.
- **`jwt.decode`:** Not used anywhere in application code (`0` occurrences).
- **Routes Verified:** `/api/register`, `/api/login`, `/api/logout`, `/api/session`, and all protected `/api/expenses*`, `/api/stats`, `/api/monthly-report`, `/api/budget`, `/api/parse-sms`, `/api/ai/*`, and `/api/ai-categorize` routes. No refresh token endpoint exists.

---

## 4. Authentication & Full Regression Test Results

### A. Automated Suite (`npm test` -> `node test/run_all.js`)
Executed against isolated MongoDB (`27099`), isolated FastAPI (`8099`), and isolated Express (`3099`/`3100`):
- **`test_security_isolation.js`:** **PASS** (multi-user isolation, headers, input validation, AI Phases 1–5)
- **`test_transaction_type.js`:** **PASS** (SMS debit/credit parsing, `transactionType` persistence, AI Phases 1–5)
- **`test_ai_evaluation.js`:** **PASS** (Phase 1–5 evaluation, forecasting backtest, CRUD E2E)
- **`test/test_audit_regressions.js`:** **PASS**, including new Section 7 JWT 9.x tests:
  - Missing token on `GET /api/session` -> `401`
  - Malformed JWT (`not.a.valid.jwt`) -> `403`
  - Unsigned `alg: "none"` JWT -> `403`
  - Wrong-secret `HS256` JWT -> `403`
  - Issued JWT verified with `jsonwebtoken@9.0.3` (`alg === 'HS256'`, `exp - iat === 86400`, `username` claim match)
  - Expired JWT (`expiresIn: -10`) -> `403`
  - Wrong-algorithm `HS512` JWT signed with the valid secret -> `403` (enforcing `algorithms: ['HS256']`)
  - Plus HttpOnly/SameSite cookie login, CSRF origin checks, proxy headers, budget CRUD, CSV formula neutralization, and logout.
- **Overall `npm test` Exit Code:** `0` (`ALL TEST SUITES COMPLETED SUCCESSFULLY.`)

### B. `nodemon` Development Startup Smoke Test (`npm run dev`)
- Started `npm run dev` (`nodemon app.js` v`3.1.14`) against an isolated temporary MongoDB (`127.0.0.1:27098`) on port `3098` and probed `GET /health`:
- Observed `HTTP 200` (`NODEMON_HEALTH_OK={"status":"ok","db":"connected"}`), then terminated cleanly and removed the temporary test DB folder.

---

## 5. Security Verification (`npm audit` & Lockfile Consistency)

- **`npm audit --omit=dev` (Production Dependencies):**
  - **Critical:** `0` | **High:** `0` | **Moderate:** `0` | **Low:** `0` | **Total:** **`0`**
- **`npm audit` (All Dependencies incl. Dev):**
  - **Critical:** `0` | **High:** `0` | **Moderate:** `2` | **Low:** `0` | **Total:** **`2`**
  - Remaining `2` moderate findings are **dev-only** in `nodemon@3.1.14` -> `minimatch` (`GHSA-g3hv-75wg-m249`, `GHSA-c859-jr93-m5j4`; `npm audit` suggests downgrading to `3.1.11`, which is unnecessary in production where `nodemon` is excluded via `npm ci --omit=dev`).
- **Lockfile Consistency:** `npm ls --depth=0` and `npm ci --dry-run --ignore-scripts` passed (`exit code 0`), confirming `package.json` and `package-lock.json` are in sync.

---

## 6. Remaining Risks

1. **Dev-Only `minimatch` Moderate Advisories (`nodemon@3.1.14`):** Affects only local development (`npm run dev`), not production (`npm ci --omit=dev` has `0` vulnerabilities).
2. **Uncommitted Upgrade Changes in Clean Repo:** `package.json`, `package-lock.json`, `test/run_all.js`, `test/test_audit_regressions.js`, and Stage 3/4 reports are currently local to `C:\ExpenseAI-Clean-Candidate\Expense-AI-main-clean` and have not yet been committed or pushed to GitHub.
3. **Python Venv Tooling:** Local `venv` `pip==24.0` and `setuptools==65.5.0` advisories noted in `STAGE_4_DEPENDENCY_AUDIT.md` remain local-only (runtime Python packages had `0` OSV advisories).
