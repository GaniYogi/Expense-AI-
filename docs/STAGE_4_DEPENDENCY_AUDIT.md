# ExpenseAI Tracker — Stage 4, Step 1: Dependency Security Audit

> **Repository:** `C:\ExpenseAI-Clean-Candidate\Expense-AI-main-clean`  
> **Mode:** Read-Only Dependency Audit (no source code modified, no `npm audit fix` executed, no dependencies installed/upgraded, no `.env` values accessed)  
> **Audit Tools Used:** `npm audit --json`, `npm outdated --json`, `pip check`, `pip list --outdated`, OSV.dev PyPI batch advisory check (`https://api.osv.dev/v1/querybatch`)

---

## 1. Audit Status Summary

| Ecosystem | Audit Status | Vulnerabilities Found | Notes |
| :--- | :--- | :--- | :--- |
| **Node.js (`package.json` / `package-lock.json`)** | **COMPLETE (Action Required)** | **35 total** (`16` critical, `12` high, `4` moderate, `3` low) across `221` lockfile dependencies (`112` prod, `30` dev, `81` optional) | Mix of SemVer-compatible updates (`npm audit fix`, e.g., `mongoose` `6.13.5 -> 6.13.13`, `express` `4.21.1 -> 4.22.3`) and 2 SemVer-major direct updates (`jsonwebtoken` `8.5.1 -> 9.0.3`, `nodemon` `2.0.22 -> 3.1.14` dev-only). |
| **Python (`ai-service/requirements.txt` / `ai-service/venv`)** | **COMPLETE (Runtime Clean; Build Tools Outdated)** | **0** in declared runtime ML/API packages; **21** in venv packaging tools (`pip==24.0`, `setuptools==65.5.0`) | `pip check` reports `No broken requirements found.` Upgrading `pip` and `setuptools` resolves all 21 OSV advisories. |

---

## 2. Node.js Vulnerability Counts & Affected Packages

### Vulnerability Counts by Severity (`npm audit --json`)
- **Critical:** `16`
- **High:** `12`
- **Moderate:** `4`
- **Low:** `3`
- **Info:** `0`
- **Total:** `35`

### Direct Dependencies (`package.json` vs `package-lock.json`)

| Package | `package.json` Spec | Locked Version | Latest Compatible (`wanted`) | Latest (`latest`) | Audit Severity & Impact |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `mongoose` | `^6.7.0` | `6.13.5` | `6.13.13` | `9.13.2` | **CRITICAL** (10 direct advisories in `<=6.13.12`: search/`$nor`/`sanitizeFilter` NoSQL injection, prototype pollution, `_bsontype` casting bypass) + transitive `@aws-sdk/*` / `fast-xml-parser` / `@smithy/*` / `uuid` / `socks` / `ip-address` |
| `express` | `^4.18.1` | `4.21.1` | `4.22.3` | `5.3.0` | **HIGH** (via `body-parser`, `path-to-regexp`, `qs`) + transitive **CRITICAL** `proxy-addr` (`1.1.0 - 2.0.7`) |
| `body-parser` | `^1.20.0` | `1.20.3` | `1.20.9` | `2.4.0` | **HIGH** (2 direct DoS advisories in `<=1.20.8`, plus `qs`). *Note: `body-parser` is unused in `app.js`.* |
| `jsonwebtoken` | `^8.5.1` | `8.5.1` | `8.5.1` | `9.0.3` | **HIGH** (3 direct advisories in `<=8.5.1`: key type confusion, key retrieval, default algorithm bypass) + transitive **HIGH** `jws < 3.2.3`. Fix requires SemVer major `9.0.3`. |
| `nodemon` *(dev)* | `^2.0.20` | `2.0.22` | `2.0.22` | `3.1.14` | **HIGH** (dev-only; via `simple-update-notifier` -> `semver` ReDoS, plus dev `brace-expansion`/`minimatch`/`picomatch`). Fix requires SemVer major `3.1.14`. |
| `cors` | `^2.8.5` | `2.8.5` | `2.8.6` | `2.8.6` | None (patch update available) |
| `bcryptjs` | `^2.4.3` | `2.4.3` | `2.4.3` | `3.0.3` | None |
| `dotenv` | `^17.4.2` | `17.4.2` | `17.4.2` | `18.0.10` | None |
| `@google/generative-ai` | `^0.24.1` | `0.24.1` | `0.24.1` | `0.24.1` | None |

### All `35` Vulnerable Packages Breakdown

- **Critical (`16`):**
  - `mongoose` (`<=6.13.12`, **direct** — fixed in `6.13.13` via `npm audit fix`)
  - `proxy-addr` (`1.1.0 - 2.0.7`, transitive via `express` — `GHSA-jqcg-44mw-7w3h`, IP spoofing via IPv4-mapped IPv6 trust subnet; fixed via `npm audit fix`)
  - `fast-xml-parser` (`<=5.12.0`, transitive optional AWS SDK via `mongodb` — 8 advisories incl. DOCTYPE/entity expansion DoS and ReDoS; fixed via `npm audit fix`)
  - `13` transitive `@aws-sdk/*` packages (`@aws-sdk/core`, `@aws-sdk/client-cognito-identity`, `@aws-sdk/client-sso`, `@aws-sdk/credential-provider-env`, `@aws-sdk/credential-provider-http`, `@aws-sdk/credential-provider-ini`, `@aws-sdk/credential-provider-node`, `@aws-sdk/credential-provider-process`, `@aws-sdk/credential-provider-sso`, `@aws-sdk/credential-provider-web-identity`, `@aws-sdk/credential-providers`, `@aws-sdk/middleware-user-agent`, `@aws-sdk/util-user-agent-node` — all via `fast-xml-parser` / `@smithy/*`; fixed via `npm audit fix`)
- **High (`12`):**
  - `jsonwebtoken` (`<=8.5.1`, **direct** — 3 advisories; requires SemVer-major `9.0.3`)
  - `jws` (`<3.2.3`, transitive via `jsonwebtoken` — `GHSA-869p-cjfg-cm3x`, HMAC signature verification; fixed via `npm audit fix`)
  - `express` (`4.0.0-rc1 - 4.22.2`, **direct** — via `body-parser`, `path-to-regexp`, `qs`; fixed in `4.22.3` via `npm audit fix`)
  - `body-parser` (`<=1.20.8`, **direct**, unused in `app.js` — 2 DoS advisories + `qs`; fixed in `1.20.9` via `npm audit fix`)
  - `path-to-regexp` (`<=0.1.12`, transitive via `express` — 2 ReDoS advisories; fixed via `npm audit fix`)
  - `ip-address` (`<=10.7.3`, transitive via `socks`/`mongodb` — 6 advisories incl. XSS/SSRF/DoS; fixed via `npm audit fix`)
  - `nodemon` (`2.0.19 - 2.0.22`, **direct devDependency** — via `simple-update-notifier`; requires SemVer-major `3.1.14`)
  - `simple-update-notifier` (`1.0.7 - 1.1.0`, dev transitive via `nodemon` — requires `nodemon@3.1.14`)
  - `semver` (`7.0.0 - 7.5.1`, dev transitive via `simple-update-notifier` — ReDoS; requires `nodemon@3.1.14`)
  - `brace-expansion` (`<=1.1.20`, dev transitive — 8 ReDoS/DoS advisories; fixed via `npm audit fix`)
  - `minimatch` (`<=3.1.3`, dev transitive — 3 ReDoS advisories; fixed via `npm audit fix`)
  - `picomatch` (`<=2.3.1`, dev transitive — 2 advisories; fixed via `npm audit fix`)
- **Moderate (`4`):**
  - `qs` (`<=6.16.0`, transitive via `express`/`body-parser` — 5 DoS advisories; fixed via `npm audit fix`)
  - `uuid` (`<11.1.1`, transitive via `@smithy/middleware-retry` — `GHSA-w5hq-g745-h8pq`; fixed via `npm audit fix`)
  - `@smithy/middleware-retry` (`<=4.2.4`, transitive via `uuid`; fixed via `npm audit fix`)
  - `socks` (`2.7.2 - 2.8.6`, transitive via `ip-address`; fixed via `npm audit fix`)
- **Low (`3`):**
  - `@aws-sdk/credential-provider-cognito-identity`, `@smithy/config-resolver`, `@smithy/util-defaults-mode-node` (all transitive optional AWS SDK packages; fixed via `npm audit fix`)

---

## 3. Outdated Node.js Dependencies (`npm outdated`)

- **Safe Minor/Patch (`wanted` differs from locked):**
  - `mongoose`: `6.13.5` -> `6.13.13`
  - `express`: `4.21.1` -> `4.22.3`
  - `body-parser`: `1.20.3` -> `1.20.9`
  - `cors`: `2.8.5` -> `2.8.6`
- **Major Versions Behind (`latest`):**
  - `jsonwebtoken`: `8.5.1` -> `9.0.3` (security advisories fixed in 9.x)
  - `nodemon` (dev): `2.0.22` -> `3.1.14` (dev security advisories fixed in 3.x)
  - `mongoose`: `6.13.5` -> `9.13.2` (no urgent need to jump to 8/9 if `6.13.13` resolves all 6.x advisories, though Mongoose 6 is older LTS)
  - `express`: `4.21.1` -> `5.3.0` (stay on 4.22.x unless migrating to Express 5)
  - `bcryptjs`: `2.4.3` -> `3.0.3` (no advisories)
  - `dotenv`: `17.4.2` -> `18.0.10` (no advisories)

---

## 4. Python Dependency Audit (`ai-service/requirements.txt` & `ai-service/venv`)

- **Consistency Check (`pip check`):** `No broken requirements found.`
- **OSV.dev Vulnerability Check (`26` installed packages checked):**
  - **Declared Runtime Dependencies (`0` vulnerabilities found):**
    - `fastapi==0.141.1` (latest `0.165.2`)
    - `uvicorn==0.52.1` (latest `0.56.0`)
    - `scikit-learn==1.9.0` (latest `1.9.1`)
    - `pandas==3.0.5` (latest `3.1.2`)
    - `numpy==2.4.6` (latest `2.4.6`)
    - `joblib==1.5.3` (latest `1.6.0`)
    - `pydantic==2.13.4` (latest `2.14.4`)
    - *(All transitive runtime dependencies including `starlette==1.6.0`, `anyio==4.14.2`, `scipy==1.17.1`, `pydantic_core==2.46.4`, `idna==3.18`, `click==8.4.2` also showed `0` OSV advisories.)*
  - **Venv Packaging Tools (`21` advisories found):**
    - `pip==24.0` (latest `26.3`): `12` advisories (`GHSA-4xh5-x5gv-qwph`, `GHSA-58qw-9mgm-455v`, `GHSA-6vgw-5pg2-w6jp`, `GHSA-jp4c-xjxw-mgf9`, `GHSA-qwm4-qh6w-59xr`, `GHSA-wf93-45jw-7689`, `PYSEC-2026-1795`, `PYSEC-2026-1796`, `PYSEC-2026-196`, `PYSEC-2026-2875`, `PYSEC-2026-2876`, `PYSEC-2026-3721`).
    - `setuptools==65.5.0` (latest `84.2.1`): `9` advisories (`GHSA-5rjg-fvgr-3xxf`, `GHSA-cx63-2mw6-8hw5`, `GHSA-h35f-9h28-mq5c`, `GHSA-r9hx-vwmv-q579`, `GHSA-xmj3-9gf7-h52w`, `PYSEC-2022-43012`, `PYSEC-2025-49`, `PYSEC-2026-1918`, `PYSEC-2026-3447`).
- **Python Packaging Risk:** `ai-service/requirements.txt` uses open-ended `>=` lower bounds without upper version bounds, which could allow fresh production installs to pull a newer `scikit-learn` major/minor version incompatible with the pre-trained `.pkl` artifacts (`expense_classifier.pkl`, `vectorizer.pkl`).

---

## 5. Recommended Safe, Compatible Updates (No Blind `--force`)

1. **Step A — Safe SemVer-Compatible Node.js Updates (Zero Breaking API Changes):**
   - Run `npm audit fix` (without `--force`) inside `C:\ExpenseAI-Clean-Candidate\Expense-AI-main-clean` (installing/updating `package-lock.json`, then running `npm test` to verify).
   - This updates `mongoose` (`6.13.5` -> `6.13.13`), `express` (`4.21.1` -> `4.22.3`), `body-parser` (`1.20.3` -> `1.20.9`), `proxy-addr`, `path-to-regexp`, `qs`, `jws`, `@aws-sdk/*`, `fast-xml-parser`, `ip-address`, `socks`, `uuid`, `brace-expansion`, `minimatch`, and `picomatch` within existing SemVer ranges.
2. **Step B — Controlled Major Upgrade of `jsonwebtoken` (`^8.5.1` -> `^9.0.3`):**
   - `app.js` signs and verifies HS256 symmetric secrets (`{ algorithm: 'HS256' }` / `{ algorithms: ['HS256'] }` with `>=16` char secret), which is compatible with `jsonwebtoken@9.0.3`. Upgrade `jsonwebtoken` explicitly (`npm install jsonwebtoken@^9.0.3`) and run the full `npm test` suite to verify login, session, cookie, and Bearer auth flows.
3. **Step C — Dev-Only / Unused Cleanup (Optional, Controlled):**
   - Upgrade devDependency `nodemon` (`npm install -D nodemon@^3.1.14`) to resolve the `simple-update-notifier`/`semver` dev advisories.
   - Optionally remove unused `body-parser` from `package.json` (`npm uninstall body-parser`) since `app.js` uses `express.json()`.
4. **Step D — Python Environment Hardening:**
   - Upgrade packaging tools in local `venv` and production Docker/build images: `python -m pip install --upgrade pip setuptools`.
   - Consider pinning compatible bounds in `ai-service/requirements.txt` (e.g., `scikit-learn>=1.9.0,<1.10`) so cloud builds stay compatible with `expense_classifier.pkl` and `vectorizer.pkl`.

---

## 6. Remaining Risks

- **Until updates are applied:** `mongoose@6.13.5`, `express@4.21.1`, `proxy-addr`, `body-parser@1.20.3`, and `jsonwebtoken@8.5.1` remain vulnerable to their respective lockfile advisories.
- **Note on `npm` `node_modules/` in Clean Repo:** `C:\ExpenseAI-Clean-Candidate\Expense-AI-main-clean` does not currently have `node_modules/` installed locally (`node_modules/` is gitignored); if running `npm audit fix` there, either run `npm ci` + `npm audit fix` (while ensuring `node_modules/` remains untracked) or use `npm audit fix --package-lock-only` and test with updated dependencies installed.
- **Note on `mongoose` 6.x EOL & `express` 4.x:** `mongoose` 6.13.x and `express` 4.22.x resolve current audit advisories without breaking changes, but planning a future controlled migration to `mongoose@8.x/9.x` and `express@5.x` is recommended for long-term maintenance.
