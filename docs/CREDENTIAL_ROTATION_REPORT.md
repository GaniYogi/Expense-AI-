# ExpenseAI Tracker — Stage 1 Credential Remediation Report

> **Remediation Stage:** Stage 1 (Inspection & Local `JWT_SECRET` Rotation)  
> **Security Rule Compliance:** Zero secret values, tokens, passwords, or full connection URIs are included in this report. No commits, pushes, untracking, or Git history rewrites were performed.

---

## 1. Git Remote & Branch Inspection

- **Remote (`origin`):** `https://github.com/GaniYogi/Expense-AI-.git` (fetch and push; no embedded credentials or personal access tokens in the remote URL).
- **Active Branch:** `main` tracking `origin/main` at commit `3f7b45a` (`Complete AI Expense Tracker`).
- **Commit Containing `.env`:** `2236d2c` (`Initial commit`).
- **Git Exclusion Check:**
  - `.gitignore` excludes `.env` (`git check-ignore -v --no-index .env` -> `.gitignore:2:.env`).
  - However, `.env` remains **tracked in the Git index** (`git ls-files .env` -> `.env`) from commit `2236d2c`, so local edits show `M .env` in `git status --short` until Stage 2 untracking and history cleanup are performed.
  - `Expense-AI-Clean-Source.zip` (also tracked) was verified to contain `.env.example` only and **not** `.env`.

---

## 2. Inspected Environment Variables & Credential Types Requiring Rotation

Inspection of both local `.env` and committed `2236d2c:.env` (variable names and metadata only):

| Variable Name | Committed in `2236d2c:.env` | Status in Inspected `.env` | Rotation Required |
| :--- | :--- | :--- | :--- |
| `JWT_SECRET` | Yes | Real secret (`isPlaceholder=false`, 36 chars originally) | **YES — Mandatory** (Rotated locally in Stage 1; production still pending) |
| `MONGODB_URI` | Yes | Non-placeholder (`scheme=mongodb`, `hasEmbeddedCredentials=false`, `providerCategory=Local MongoDB (localhost)`, 40 chars) | **YES if any hosted/credentialed MongoDB URI or Atlas password was exposed or shared** |
| `GEMINI_API_KEY` | Yes | Placeholder (`isPlaceholder=true`, 24 chars) | **Verify in production** (rotate only if a real key was ever used outside local `.env`) |
| `PORT` | Yes | Non-secret port configuration (4 chars) | No |

> **Important Note on `MONGODB_URI`:** While `2236d2c:.env` and local `.env` contain a `mongodb://` localhost URI without embedded username/password (`hasEmbeddedCredentials=false`), you confirmed a real MongoDB connection string was exposed. If a hosted MongoDB Atlas cluster or password-authenticated MongoDB user is associated with this project, treat its database password as compromised and rotate it immediately using Section 4 below.

---

## 3. Local `JWT_SECRET` Replacement Status

- **Replaced Locally:** **Yes.**
- **Method:** Generated a new cryptographically secure 48-byte random secret via Node.js `crypto.randomBytes(48).toString('hex')` (96 hex characters) and updated only the `JWT_SECRET=` line in local `.env`.
- **Preserved Variables:** `MONGODB_URI`, `PORT`, and `GEMINI_API_KEY` were preserved unchanged.
- **Verification:** Confirmed via SHA-256 comparison that the new secret differs from the prior secret (`changed: true`, `newLength: 96`) without printing either value.
- **Side Effect:** All existing locally issued JWT cookies/tokens are now invalid; local users must log in again.

---

## 4. MongoDB Password Rotation Instructions

### A. If Using MongoDB Atlas (`mongodb+srv://...`)
1. Sign in to **MongoDB Atlas** (`https://cloud.mongodb.com`) and select the relevant Organization and Project.
2. In the left navigation under **Security**, open **Database Access**.
3. Find the database user referenced in your MongoDB connection string and click **Edit**.
4. Under **Password**, click **Edit Password** and choose **Autogenerate Secure Password** (or enter a strong random 24+ character password; avoid special URI characters or URL-encode them if needed).
5. Click **Update User** and wait until Atlas confirms the change has finished rolling out to all cluster nodes.
6. Under **Security → Network Access**, review your IP Access List: remove overly broad entries (`0.0.0.0/0`) unless strictly required, and restrict access to your backend hosting egress IPs or private peering.
7. Review **Database Access** for any unfamiliar or temporary users and delete unused accounts.
8. Update `MONGODB_URI` in your production hosting provider (and local `.env` if applicable) with the new password, restart the Express service, and verify `GET /health` returns `{"status":"ok","db":"connected"}`.

### B. If Using a Self-Hosted / Local MongoDB Instance with Authentication Enabled
1. Connect to the MongoDB admin/target database via `mongosh` using an administrative account.
2. Rotate the application user's password:
   ```javascript
   use admin // or your target auth database
   db.changeUserPassword("<app_username>", "<new_strong_random_password>")
   ```
3. Update `MONGODB_URI` in your environment configuration, restart the backend, and verify `/health`.

---

## 5. Production Environment Updates Required

No hosting platform manifests (`Dockerfile`, `render.yaml`, `railway.json`, `vercel.json`, `fly.toml`, `Procfile`, `.github/workflows`) exist in this repository, so **production environment variables have not been inspected or rotated**.

Before deploying or continuing live operation, update the environment variables in your hosting provider dashboard (e.g., Render, Railway, VPS `.env`, Docker secrets, or CI/CD secrets):

1. **Express Backend Service:**
   - `JWT_SECRET`: Set to a new cryptographically random secret (32+ bytes; do not reuse the exposed secret from `2236d2c`).
   - `MONGODB_URI`: Update with the rotated MongoDB database user password.
   - `AI_SERVICE_TOKEN`: Set a strong random internal token shared with the Python AI service.
   - `GEMINI_API_KEY`: Verify whether a real key is configured; rotate in Google AI Studio if it was ever exposed.
   - Confirm `NODE_ENV=production`, `TRUST_PROXY=1`, `CORS_ORIGIN`, and `AI_*_URL` internal service URLs.
   - Restart/redeploy the backend and verify `GET /health` returns HTTP `200` (`"db": "connected"`).

2. **Python AI Microservice (`ai-service`):**
   - `AI_SERVICE_TOKEN`: Set to the exact same token configured on the Express backend.
   - Restart/redeploy the AI service on private networking and verify `GET /` returns HTTP `200` (`"model_loaded": true`).

---

## 6. GitHub History Cleanup Still Pending (Stage 2)

The following cleanup steps were **intentionally deferred** per Stage 1 rules and remain pending your confirmation:

1. **Untrack Sensitive & Generated Paths from the Git Index** (without deleting local files):
   - `.env`
   - `node_modules/` (5,099 tracked files)
   - `Expense-AI-Clean-Source.zip`
2. **Rewrite Git History** across all commits (`2236d2c`, `3f7b45a`) using `git filter-repo` (or BFG Repo-Cleaner) to permanently purge `.env` (and optionally `node_modules/` and `Expense-AI-Clean-Source.zip`) from repository history.
3. **Force-Push Cleaned History to `origin/main`** (`https://github.com/GaniYogi/Expense-AI-.git`) and verify on GitHub that commit history no longer contains `.env` (note: GitHub caches / forks / local clones may retain old commit hashes until garbage-collected; rotating the exposed secrets first is what neutralizes risk).
