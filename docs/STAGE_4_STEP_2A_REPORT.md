# ExpenseAI Tracker — Stage 4, Step 2A: Safe Dependency Remediation Report

> **Repository:** `C:\ExpenseAI-Clean-Candidate\Expense-AI-main-clean`  
> **Scope:** Non-breaking `npm audit fix` only (no `--force`, no `jsonwebtoken`/`nodemon` major upgrades, no source code edits, no commits/pushes/deployments, `.env` preserved untouched)

---

## 1. Command Executed & Lockfile Review

- **Command:** `npm audit fix` (without `--force`)
- **Result:** Installed `node_modules/` (gitignored via `.gitignore:7:node_modules/`, `TRACKED_NODE_MODULES=0`) and updated `package-lock.json` only (`531 insertions(+), 1300 deletions(-)`).
- **`package.json` Changes:** `0` (`PKG_JSON_DIFF=0`).
- **Source Code / `.env` Changes:** `0` (only `package-lock.json` modified; `.env` preserved and ignored).

### Key Package Updates in `package-lock.json`

| Package | Before | After | Notes |
| :--- | :--- | :--- | :--- |
| `mongoose` | `6.13.5` | `6.13.13` | Resolved all 10 `mongoose` critical advisories within 6.x |
| `express` | `4.21.1` | `4.22.3` | Resolved Express 4.x transitive advisories |
| `body-parser` | `1.20.3` | `1.20.9` | Resolved `body-parser` DoS advisories |
| `proxy-addr` | `1.1.0 - 2.0.7` | `2.0.8` | Resolved critical IP spoofing advisory |
| `path-to-regexp` | `<=0.1.12` | `0.1.13` | Resolved ReDoS advisories |
| `qs` | `<=6.16.0` | `6.16.2` | Resolved DoS advisories |
| `jws` | `<3.2.3` | `3.2.3` | Resolved HMAC signature verification advisory |
| `jsonwebtoken` | `8.5.1` | `8.5.1` | Intentionally held (major `9.0.3` deferred) |
| `nodemon` *(dev)* | `2.0.22` | `2.0.22` | Intentionally held (major `3.1.14` deferred) |

---

## 2. Vulnerability Comparison (`npm audit`)

| Severity | Before (`Stage 4 Step 1`) | After (`npm audit fix`) | Resolved |
| :--- | :--- | :--- | :--- |
| **Critical** | `16` | **`0`** | `-16` |
| **High** | `12` | **`4`** | `-8` |
| **Moderate** | `4` | **`0`** | `-4` |
| **Low** | `3` | **`0`** | `-3` |
| **Info** | `0` | `0` | `0` |
| **Total** | **`35`** | **`4`** | **`-31`** |

---

## 3. Remaining Vulnerabilities (`4` High, `0` Critical / Moderate / Low)

1. **`jsonwebtoken` (`<=8.5.1`, Direct Production Dependency — High):**
   - Advisories: `GHSA-8cf7-32gw-wr33`, `GHSA-hjrf-2m68-5959`, `GHSA-qwph-4952-7xr6`.
   - Fix requires SemVer-major upgrade to `jsonwebtoken@9.0.3` (deferred per Step 2A rules; note `app.js` already uses symmetric `HS256` with `algorithms: ['HS256']`).
2. **`nodemon` (`2.0.19 - 2.0.22`, Direct Dev-Only Dependency — High) -> `simple-update-notifier` (`1.0.7 - 1.1.0`) -> `semver` (`7.0.0 - 7.5.1`):**
   - Advisory: `GHSA-c2qf-rxjj-qqgw` (`semver` ReDoS).
   - Dev-only (`npm run dev`), not installed in production (`npm ci --omit=dev`). Fix requires SemVer-major `nodemon@3.1.14` (deferred per Step 2A rules).

---

## 4. Test Results (`npm test`)

Executed `npm test` (`node test/run_all.js` with `PYTHON_PATH` set to `ai-service\venv\Scripts\python.exe`) inside `C:\ExpenseAI-Clean-Candidate\Expense-AI-main-clean` against isolated MongoDB (`27099`), FastAPI (`8099`), and Express (`3099`/`3100`):
- **`test_security_isolation.js`:** **PASS**
- **`test_transaction_type.js`:** **PASS**
- **`test_ai_evaluation.js`:** **PASS**
- **`test/test_audit_regressions.js`:** **PASS**
- **Exit Code:** `0` (`ALL TEST SUITES COMPLETED SUCCESSFULLY.`)

---

## 5. Next Recommended Step (Awaiting Approval)

- **Stage 4, Step 2B (Controlled Major Upgrades):** Explicitly upgrade `jsonwebtoken` (`^8.5.1` -> `^9.0.3`) and dev-only `nodemon` (`^2.0.20` -> `^3.1.14`), optionally remove unused `body-parser`, re-run `npm test` and `npm audit`, and then commit/push the updated `package.json`/`package-lock.json` when approved.
