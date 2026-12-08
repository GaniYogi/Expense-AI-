require('dotenv').config();
const express  = require('express');
const mongoose = require('mongoose');
const cors     = require('cors');
const jwt      = require('jsonwebtoken');
const bcrypt   = require('bcryptjs');
const path     = require('path');

const AUTH_COOKIE = 'expenseai_auth';
const TOKEN_TTL_MS = 24 * 60 * 60 * 1000;
const configuredOrigins = new Set(
    (process.env.CORS_ORIGIN || '').split(',').map(origin => origin.trim()).filter(Boolean)
);

function authCookieOptions() {
    return {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'strict',
        path: '/',
        maxAge: TOKEN_TTL_MS
    };
}

function rateLimit(limit, windowMs) {
    const clients = new Map();
    return (req, res, next) => {
        const now = Date.now();
        const key = req.ip || req.socket.remoteAddress || 'unknown';
        let client = clients.get(key);
        if (!client || now >= client.resetAt) {
            client = { count: 0, resetAt: now + windowMs };
            clients.set(key, client);
        }

        if (client.count >= limit) {
            res.setHeader('Retry-After', Math.ceil((client.resetAt - now) / 1000));
            return res.status(429).json({ error: 'Too many attempts. Please try again later.' });
        }

        client.count += 1;
        if (clients.size > 10000) {
            for (const [clientKey, value] of clients) {
                if (now >= value.resetAt) clients.delete(clientKey);
            }
        }
        next();
    };
}

const loginRateLimit = rateLimit(10, 15 * 60 * 1000);
const registerRateLimit = rateLimit(5, 60 * 60 * 1000);
const aiRateLimit = rateLimit(60, 10 * 60 * 1000);

function requestHasTrustedOrigin(req) {
    let origin = req.get('origin');
    if (!origin) {
        const referer = req.get('referer');
        if (referer) {
            try {
                origin = new URL(referer).origin;
            } catch (_) {
                return false;
            }
        }
    }
    if (!origin) return false;
    const sameOrigin = `${req.protocol}://${req.get('host')}`;
    return origin === sameOrigin || configuredOrigins.has(origin);
}

function escapeRegex(value) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function aiErrorStatus(upstreamStatus) {
    if (upstreamStatus === 400 || upstreamStatus === 422) return 400;
    if (upstreamStatus === 401 || upstreamStatus === 403 || upstreamStatus >= 500) return 502;
    return upstreamStatus;
}

function isPlaceholderValue(value) {
    const trimmed = (value || '').trim();
    const lower = trimmed.toLowerCase();
    return !trimmed ||
        lower.startsWith('your_') ||
        lower.startsWith('replace_with_') ||
        lower.startsWith('changeme') ||
        lower.includes('placeholder') ||
        lower.includes('<user>') ||
        lower.includes('<pass') ||
        lower.includes('<cluster>');
}

function parseHttpUrl(value) {
    try {
        const parsed = new URL((value || '').trim());
        if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return parsed;
        return null;
    } catch (_) {
        return null;
    }
}

function resolveAiUrl(envName, defaultPath) {
    const explicit = (process.env[envName] || '').trim();
    if (explicit) return explicit;
    const baseUrl = (process.env.AI_SERVICE_URL || '').trim();
    if (baseUrl && envName !== 'AI_SERVICE_URL') {
        try {
            return new URL(defaultPath, baseUrl).toString();
        } catch (_) {}
    }
    return `http://127.0.0.1:8000${defaultPath}`;
}

function createStartupError(message) {
    const err = new Error(message);
    err.isSafeStartupError = true;
    return err;
}

function validateProductionConfig() {
    const isProduction = process.env.NODE_ENV === 'production';
    const jwtSecret = (process.env.JWT_SECRET || '').trim();
    const geminiToggle = (process.env.ENABLE_GEMINI ?? process.env.GEMINI_ENABLED ?? '').trim().toLowerCase();
    const geminiKey = (process.env.GEMINI_API_KEY || '').trim();

    if (geminiToggle === 'true' && (isPlaceholderValue(geminiKey) || geminiKey.length < 20)) {
        throw createStartupError('GEMINI_API_KEY must be configured with a valid non-placeholder key when Gemini is enabled.');
    }

    if (!isProduction) {
        if (!jwtSecret || jwtSecret.startsWith('your_') || jwtSecret.length < 16) {
            console.warn('WARNING: JWT_SECRET is missing, short, or using a placeholder value.');
        }
        return;
    }

    const errors = [];

    if (isPlaceholderValue(jwtSecret) || jwtSecret.length < 32) {
        errors.push('JWT_SECRET must be configured with at least 32 non-placeholder characters in production.');
    }

    const mongoUri = (process.env.MONGODB_URI || '').trim();
    if (isPlaceholderValue(mongoUri) || !/^mongodb(\+srv)?:\/\//i.test(mongoUri)) {
        errors.push('MONGODB_URI must be configured with a valid mongodb:// or mongodb+srv:// URI in production.');
    } else if (process.env.ALLOW_LOCAL_DB !== 'true' && /^mongodb:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/|$)/i.test(mongoUri)) {
        errors.push('MONGODB_URI must point to a remote/production MongoDB host in production (or set ALLOW_LOCAL_DB=true).');
    }

    const aiToken = (process.env.AI_SERVICE_TOKEN || '').trim();
    if (isPlaceholderValue(aiToken) || aiToken.length < 16) {
        errors.push('AI_SERVICE_TOKEN must be configured with at least 16 non-placeholder characters in production.');
    }

    const allowInsecureHttp = process.env.ALLOW_INSECURE_HTTP === 'true';
    const origins = (process.env.CORS_ORIGIN || '').split(',').map(origin => origin.trim()).filter(Boolean);
    if (origins.length === 0) {
        errors.push('CORS_ORIGIN must be configured with at least one allowed origin in production.');
    } else {
        for (const origin of origins) {
            const parsedOrigin = parseHttpUrl(origin);
            if (!parsedOrigin || parsedOrigin.origin !== origin) {
                errors.push('CORS_ORIGIN entries must be exact origin URLs (no paths or wildcards) in production.');
                break;
            }
            if (!allowInsecureHttp && parsedOrigin.protocol !== 'https:') {
                errors.push('CORS_ORIGIN must use https:// origins in production (or set ALLOW_INSECURE_HTTP=true).');
                break;
            }
        }
    }

    if (process.env.TRUST_PROXY !== undefined) {
        const rawTrust = process.env.TRUST_PROXY.trim().toLowerCase();
        if (!rawTrust) {
            errors.push('TRUST_PROXY must not be blank when set in production.');
        } else if ((rawTrust === 'false' || rawTrust === '0') && !allowInsecureHttp && process.env.DIRECT_HTTPS !== 'true') {
            errors.push('TRUST_PROXY must be enabled behind an HTTPS reverse proxy in production (or set DIRECT_HTTPS=true).');
        }
    }

    const aiServiceUrl = (process.env.AI_SERVICE_URL || '').trim();
    if (isPlaceholderValue(aiServiceUrl) || !parseHttpUrl(aiServiceUrl)) {
        errors.push('AI_SERVICE_URL must be configured with a valid http:// or https:// URL in production.');
    }
    for (const urlVar of ['AI_SMS_URL', 'AI_ANOMALY_URL', 'AI_FORECAST_URL', 'AI_INSIGHT_URL']) {
        const val = (process.env[urlVar] || '').trim();
        if (val && (isPlaceholderValue(val) || !parseHttpUrl(val))) {
            errors.push(`${urlVar} must be a valid non-placeholder http:// or https:// URL when set in production.`);
        }
    }

    if (geminiToggle !== 'false' && geminiKey && isPlaceholderValue(geminiKey)) {
        errors.push('GEMINI_API_KEY must be replaced with a real key or removed when not using Gemini in production.');
    }

    if (errors.length > 0) {
        throw createStartupError(errors.join(' '));
    }
}

const DEFAULT_AI_WAKEUP_TIMEOUT_MS = 75000;
const DEFAULT_AI_ATTEMPT_TIMEOUT_MS = 15000;
const DEFAULT_AI_RETRY_DELAYS_MS = [2000, 4000, 6000, 8000, 10000];
const RETRYABLE_AI_STATUSES = new Set([408, 429, 502, 503, 504]);
const RETRYABLE_AI_ERROR_CODES = new Set([
    'ECONNREFUSED',
    'ECONNRESET',
    'ETIMEDOUT',
    'ENOTFOUND',
    'EAI_AGAIN',
    'EPIPE',
    'UND_ERR_CONNECT_TIMEOUT',
    'UND_ERR_HEADERS_TIMEOUT',
    'UND_ERR_BODY_TIMEOUT',
    'UND_ERR_SOCKET'
]);

const aiServiceState = {
    status: 'unknown',
    wakingCount: 0,
    lastReadyAt: null,
    lastErrorAt: null
};

const expenseIdempotencyCache = new Map();
const EXPENSE_IDEMPOTENCY_TTL_MS = 10 * 60 * 1000;

function pruneIdempotencyCache(now = Date.now()) {
    if (expenseIdempotencyCache.size < 2000) return;
    for (const [key, entry] of expenseIdempotencyCache) {
        if (entry.status !== 'pending' && now >= entry.expiresAt) {
            expenseIdempotencyCache.delete(key);
        }
    }
}

function aiServiceHeaders() {
    const token = process.env.AI_SERVICE_TOKEN;
    return token ? { 'X-AI-Service-Token': token } : {};
}

function getAiWakeupTimeoutMs() {
    const raw = Number(process.env.AI_WAKEUP_TIMEOUT_MS);
    return Number.isFinite(raw) && raw >= 100 ? raw : DEFAULT_AI_WAKEUP_TIMEOUT_MS;
}

function getAiAttemptTimeoutMs() {
    const raw = Number(process.env.AI_ATTEMPT_TIMEOUT_MS);
    return Number.isFinite(raw) && raw >= 50 ? raw : DEFAULT_AI_ATTEMPT_TIMEOUT_MS;
}

function getAiRetryDelayMs(attempt, options = {}) {
    if (Array.isArray(options.retryDelaysMs) && options.retryDelaysMs.length > 0) {
        return options.retryDelaysMs[Math.min(attempt, options.retryDelaysMs.length - 1)];
    }
    if (process.env.AI_RETRY_DELAY_MS !== undefined && process.env.AI_RETRY_DELAY_MS !== '') {
        const raw = Number(process.env.AI_RETRY_DELAY_MS);
        if (Number.isFinite(raw) && raw >= 0) return raw;
    }
    return DEFAULT_AI_RETRY_DELAYS_MS[Math.min(attempt, DEFAULT_AI_RETRY_DELAYS_MS.length - 1)];
}

function isRetryableAiError(err) {
    if (!err) return false;
    if (err.name === 'AbortError' || err.name === 'TimeoutError') return true;
    const code = err.code || (err.cause && err.cause.code);
    if (code && RETRYABLE_AI_ERROR_CODES.has(code)) return true;
    return err instanceof TypeError;
}

function sleepMs(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function sendAiErrorResponse(res, upstreamStatus, errData, invalidMsg, unavailableMsg) {
    if (upstreamStatus === 401 || upstreamStatus === 403) {
        return res.status(502).json({
            error: '⚠️ AI service authentication or configuration error. Please check service credentials.'
        });
    }
    if (upstreamStatus === 400 || upstreamStatus === 422) {
        return res.status(400).json({
            error: (errData && errData.detail) || invalidMsg
        });
    }
    if (RETRYABLE_AI_STATUSES.has(upstreamStatus)) {
        return res.status(503).json({ error: unavailableMsg });
    }
    return res.status(aiErrorStatus(upstreamStatus)).json({
        error: '⚠️ AI service is temporarily unavailable.'
    });
}

async function fetchAiService(url, payload, options = {}) {
    const totalTimeoutMs = options.totalTimeoutMs ?? getAiWakeupTimeoutMs();
    const attemptTimeoutMs = options.attemptTimeoutMs ?? getAiAttemptTimeoutMs();
    const maxAttempts = options.maxAttempts ?? (Number(process.env.AI_MAX_ATTEMPTS) || 10);
    const deadlineAt = options.deadlineAt ?? (Date.now() + totalTimeoutMs);

    let lastError = null;
    let lastResponse = null;
    let markedWaking = false;

    const markWaking = () => {
        if (!markedWaking) {
            markedWaking = true;
            aiServiceState.wakingCount += 1;
            aiServiceState.status = 'waking';
        }
    };

    try {
        for (let attempt = 0; attempt < maxAttempts; attempt++) {
            const remainingMs = deadlineAt - Date.now();
            if (remainingMs <= 0) break;

            if (attempt > 0) markWaking();

            const controller = new AbortController();
            const perAttempt = Math.max(50, Math.min(attemptTimeoutMs, remainingMs));
            const timeoutId = setTimeout(() => controller.abort(), perAttempt);

            try {
                const response = await fetch(url, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', ...aiServiceHeaders() },
                    body: JSON.stringify(payload),
                    signal: controller.signal
                });

                if (response.ok) {
                    aiServiceState.status = 'ready';
                    aiServiceState.lastReadyAt = Date.now();
                    return response;
                }

                if (!RETRYABLE_AI_STATUSES.has(response.status)) {
                    if (response.status === 401 || response.status === 403) {
                        aiServiceState.status = 'unavailable';
                        aiServiceState.lastErrorAt = Date.now();
                    }
                    return response;
                }

                lastResponse = response;
                if (response.body && typeof response.body.cancel === 'function') {
                    await response.body.cancel().catch(() => {});
                }
                markWaking();
            } catch (err) {
                if (!isRetryableAiError(err)) {
                    throw err;
                }
                lastError = err;
                markWaking();
            } finally {
                clearTimeout(timeoutId);
            }

            const msLeft = deadlineAt - Date.now();
            if (attempt + 1 >= maxAttempts || msLeft <= 100) break;

            const delayMs = Math.min(getAiRetryDelayMs(attempt, options), Math.max(0, msLeft - 50));
            if (delayMs > 0) {
                await sleepMs(delayMs);
            }
        }

        aiServiceState.status = 'unavailable';
        aiServiceState.lastErrorAt = Date.now();
        if (lastResponse) return lastResponse;
        throw lastError || Object.assign(new Error('AI service timed out while waking up.'), { name: 'TimeoutError' });
    } finally {
        if (markedWaking) {
            aiServiceState.wakingCount = Math.max(0, aiServiceState.wakingCount - 1);
            if (aiServiceState.wakingCount === 0 && aiServiceState.status === 'waking') {
                aiServiceState.status = 'unknown';
            }
        }
    }
}

// ── Schemas ───────────────────────────────────────────────────────────────────
const ExpenseSchema = new mongoose.Schema({
    category:        { type: String, default: 'Other' },
    amount:          { type: Number, required: true },
    merchant:        { type: String, default: '' },
    description:     { type: String, default: '' },
    transactionType: { type: String, enum: ['debit', 'credit'], default: 'debit' },
    aiCategorized:   { type: Boolean, default: false },
    aiConfidence:    { type: Number, default: 0 },
    date:            { type: Date, default: Date.now }
});

const UserSchema = new mongoose.Schema({
    username: { type: String, required: true, unique: true },
    email:    { type: String, required: true, unique: true },
    password: { type: String, required: true, select: false },
    budget:   { type: Number, default: 0 },
    expenses: [ExpenseSchema]
});

const User = mongoose.model('User', UserSchema);

const MAX_MONETARY_AMOUNT = 1_000_000_000_000;

function parseAmount(value, allowZero = false, max = MAX_MONETARY_AMOUNT) {
    if (typeof value !== 'number' && typeof value !== 'string') return null;
    if (typeof value === 'string' && !value.trim()) return null;
    const amount = Number(value);
    if (!Number.isFinite(amount)) return null;
    if (allowZero ? amount < 0 : amount <= 0) return null;
    if (max !== null && amount > max) return null;
    return amount;
}

function csvCell(value) {
    let text = String(value ?? '');
    if (/^[\t\r\n ]*[=+\-@]/.test(text)) text = `'${text}`;
    return `"${text.replace(/"/g, '""')}"`;
}

// ── App setup ─────────────────────────────────────────────────────────────────
mongoose.set('strictQuery', true);
const app = express();
app.disable('x-powered-by');
if (process.env.TRUST_PROXY !== undefined) {
    const rawTrust = process.env.TRUST_PROXY.trim().toLowerCase();
    if (rawTrust === 'true') app.set('trust proxy', true);
    else if (rawTrust === 'false') app.set('trust proxy', false);
    else if (/^\d+$/.test(rawTrust)) app.set('trust proxy', Number(rawTrust));
    else if (rawTrust) app.set('trust proxy', process.env.TRUST_PROXY.trim());
} else if (process.env.NODE_ENV === 'production') {
    app.set('trust proxy', 1);
}
app.use(cors({
    origin(origin, callback) {
        callback(null, !origin || configuredOrigins.has(origin));
    },
    credentials: true
}));
app.use(express.json({ limit: '16kb' }));
app.use('/api', (req, res, next) => {
    if (['POST', 'PUT', 'PATCH'].includes(req.method) &&
        (!req.body || typeof req.body !== 'object' || Array.isArray(req.body))) {
        return res.status(400).json({ error: 'A JSON object is required.' });
    }
    next();
});
app.use((req, res, next) => {
    if (req.path.startsWith('/api/')) res.setHeader('Cache-Control', 'no-store');
    next();
});

// ── Security Headers ──────────────────────────────────────────────────────────
app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('X-XSS-Protection', '0');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
    if (process.env.NODE_ENV === 'production') {
        res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
});

// ── Auth middleware ───────────────────────────────────────────────────────────
const auth = (req, res, next) => {
    const authorization = req.get('authorization') || '';
    const bearerMatch = authorization.match(/^Bearer\s+(.+)$/i);
    const cookieToken = (req.headers.cookie || '').split(';').map(part => part.trim())
        .find(part => part.startsWith(`${AUTH_COOKIE}=`))?.slice(AUTH_COOKIE.length + 1);
    const token = cookieToken || (bearerMatch && bearerMatch[1]);
    if (!token) return res.sendStatus(401);
    req.authViaCookie = Boolean(cookieToken);
    if (req.authViaCookie && !['GET', 'HEAD', 'OPTIONS'].includes(req.method) && !requestHasTrustedOrigin(req)) {
        return res.status(403).json({ error: 'Invalid request origin.' });
    }
    const secret = process.env.JWT_SECRET;
    if (!secret) {
        console.error('CRITICAL: JWT_SECRET environment variable is missing.');
        return res.status(500).json({ error: 'Server authentication configuration error.' });
    }
    jwt.verify(token, secret, { algorithms: ['HS256'] }, (err, user) => {
        if (err) return res.sendStatus(403);
        req.user = user;
        next();
    });
};

// ── Register ──────────────────────────────────────────────────────────────────
app.post('/api/register', registerRateLimit, async (req, res) => {
    try {
        const { username, email, password } = req.body;
        if (!username || !email || !password)
            return res.status(400).json({ error: 'All fields are required' });
        if (typeof username !== 'string' || username.trim().length < 3 || username.trim().length > 32 ||
            typeof email !== 'string' || email.trim().length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) ||
            typeof password !== 'string' || password.length < 8 || Buffer.byteLength(password, 'utf8') > 72) {
            return res.status(400).json({ error: 'Enter a valid username (3-32 chars), email, and a password between 8 characters and 72 bytes.' });
        }
        const trimmedUsername = username.trim();
        const normalizedEmail = email.trim().toLowerCase();
        const existingUsername = await User.findOne({
            username: { $regex: new RegExp('^' + escapeRegex(trimmedUsername) + '$', 'i') }
        }).select('_id');
        if (existingUsername) {
            return res.status(409).json({ error: 'That username is already taken. Please login or use a different username.' });
        }
        const hashed = await bcrypt.hash(password, 10);
        const user = new User({ username: trimmedUsername, email: normalizedEmail, password: hashed });
        await user.save();
        res.status(201).json({ message: 'User registered successfully' });
    } catch (err) {
        if (err.code === 11000) {
            const field = Object.keys(err.keyPattern || err.keyValue || {})[0] || 'account';
            return res.status(409).json({ error: `That ${field} is already taken. Please login or use a different ${field}.` });
        }
        res.status(500).json({ error: 'An error occurred during registration.' });
    }
});

// ── Login ─────────────────────────────────────────────────────────────────────
app.post('/api/login', loginRateLimit, async (req, res) => {
    try {
        const { username, password } = req.body;
        if (typeof username !== 'string' || !username.trim() || typeof password !== 'string' || !password) {
            return res.status(400).json({ error: 'Username and password are required' });
        }
        const trimmed = username.trim();
        const user = await User.findOne({
            username: { $regex: new RegExp('^' + escapeRegex(trimmed) + '$', 'i') }
        }).select('+password');
        if (!user) return res.status(401).json({ error: 'Invalid username or password.' });
        const valid = await bcrypt.compare(password, user.password);
        if (!valid) return res.status(401).json({ error: 'Invalid username or password.' });
        const secret = process.env.JWT_SECRET;
        if (!secret) {
            console.error('CRITICAL: JWT_SECRET environment variable is missing.');
            return res.status(500).json({ error: 'Server authentication configuration error.' });
        }
        const token = jwt.sign({ id: user._id, username: user.username }, secret, {
            algorithm: 'HS256',
            expiresIn: '24h'
        });
        res.cookie(AUTH_COOKIE, token, authCookieOptions());
        res.json(req.get('origin') ? { username: user.username } : { token, username: user.username });
    } catch (err) {
        res.status(500).json({ error: 'An error occurred during login.' });
    }
});

app.post('/api/logout', (req, res) => {
    if ((req.headers.cookie || '').includes(`${AUTH_COOKIE}=`) && !requestHasTrustedOrigin(req)) {
        return res.status(403).json({ error: 'Invalid request origin.' });
    }
    const { httpOnly, secure, sameSite, path: cookiePath } = authCookieOptions();
    res.clearCookie(AUTH_COOKIE, { httpOnly, secure, sameSite, path: cookiePath });
    res.json({ message: 'Logged out successfully' });
});

app.get('/api/session', auth, (req, res) => {
    res.json({ username: req.user.username });
});

// ── Add expense ───────────────────────────────────────────────────────────────
app.post('/api/expenses', auth, async (req, res) => {
    const rawIdempotencyKey = req.get('idempotency-key');
    let cacheKey = null;
    if (rawIdempotencyKey !== undefined) {
        const trimmedKey = rawIdempotencyKey.trim();
        if (!trimmedKey || trimmedKey.length > 128) {
            return res.status(400).json({ error: 'Invalid Idempotency-Key header.' });
        }
        cacheKey = `${req.user.id}:${trimmedKey}`;
    }

    try {
        const { category, amount, description, merchant, aiCategorized, aiConfidence, date, transactionType } = req.body;
        const parsedAmount = parseAmount(amount);
        if (parsedAmount === null) {
            return res.status(400).json({ error: 'Valid positive amount is required' });
        }

        const type = transactionType || 'debit';
        if (!['debit', 'credit'].includes(type)) {
            return res.status(400).json({ error: 'Invalid transactionType. Must be debit or credit.' });
        }

        const hasDate = date !== undefined && date !== null && (typeof date !== 'string' || date.trim() !== '');
        if ((category !== undefined && (typeof category !== 'string' || category.length > 100)) ||
            (description !== undefined && (typeof description !== 'string' || description.length > 2000)) ||
            (merchant !== undefined && (typeof merchant !== 'string' || merchant.length > 200)) ||
            (aiCategorized !== undefined && typeof aiCategorized !== 'boolean') ||
            (aiConfidence !== undefined && parseAmount(aiConfidence, true, 1) === null) ||
            (date !== undefined && date !== null && typeof date !== 'string') ||
            (hasDate && Number.isNaN(new Date(date).getTime()))) {
            return res.status(400).json({ error: 'One or more expense fields are invalid.' });
        }

        if (cacheKey) {
            pruneIdempotencyCache();
            const existing = expenseIdempotencyCache.get(cacheKey);
            if (existing) {
                if (existing.status === 'pending') {
                    const settled = await existing.promise;
                    return res.status(201).json(settled);
                }
                if (Date.now() < existing.expiresAt) {
                    return res.status(201).json(existing.body);
                }
                expenseIdempotencyCache.delete(cacheKey);
            }
        }

        const safeDescription = description ? description.trim() : '';
        const safeMerchant = merchant ? merchant.trim() : '';
        const safeCategory = category ? category.trim() : 'Other';

        const persistExpense = async () => {
            const user = await User.findById(req.user.id);
            if (!user) return null;

            user.expenses.push({
                category:        safeCategory || 'Other',
                amount:          parsedAmount,
                merchant:        safeMerchant,
                description:     safeDescription,
                transactionType: type,
                aiCategorized:   aiCategorized || false,
                aiConfidence:    aiConfidence === undefined ? 0 : Number(aiConfidence),
                date:            hasDate ? new Date(date) : new Date()
            });
            await user.save();
            return user.expenses[user.expenses.length - 1];
        };

        let added;
        if (cacheKey) {
            const pendingPromise = persistExpense();
            expenseIdempotencyCache.set(cacheKey, { status: 'pending', promise: pendingPromise, expiresAt: Date.now() + EXPENSE_IDEMPOTENCY_TTL_MS });
            try {
                added = await pendingPromise;
                if (!added) {
                    expenseIdempotencyCache.delete(cacheKey);
                    return res.status(404).json({ error: 'User not found' });
                }
                expenseIdempotencyCache.set(cacheKey, {
                    status: 'done',
                    body: added.toObject ? added.toObject() : added,
                    expiresAt: Date.now() + EXPENSE_IDEMPOTENCY_TTL_MS
                });
            } catch (err) {
                expenseIdempotencyCache.delete(cacheKey);
                throw err;
            }
        } else {
            added = await persistExpense();
            if (!added) return res.status(404).json({ error: 'User not found' });
        }

        res.status(201).json(added);
    } catch (err) {
        res.status(500).json({ error: 'An error occurred while adding the expense.' });
    }
});

// ── Get expenses ──────────────────────────────────────────────────────────────
app.get('/api/expenses', auth, async (req, res) => {
    try {
        const user = await User.findById(req.user.id);
        if (!user) return res.status(404).json({ error: 'User not found' });
        const sorted = [...user.expenses].sort((a, b) => new Date(b.date) - new Date(a.date));
        res.json(sorted);
    } catch (err) {
        res.status(500).json({ error: 'An error occurred while fetching expenses.' });
    }
});

// ── Edit expense ──────────────────────────────────────────────────────────────
app.put('/api/expenses/:id', auth, async (req, res) => {
    try {
        if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid expense id.' });
        const { category, amount, description, merchant, aiCategorized, aiConfidence, date, transactionType } = req.body;
        const parsedAmount = amount === undefined ? undefined : parseAmount(amount);
        if (amount !== undefined && parsedAmount === null) {
            return res.status(400).json({ error: 'Valid positive amount is required' });
        }
        if (transactionType !== undefined && !['debit', 'credit'].includes(transactionType)) {
            return res.status(400).json({ error: 'Invalid transactionType. Must be debit or credit.' });
        }
        if ((category !== undefined && (typeof category !== 'string' || category.length > 100)) ||
            (description !== undefined && (typeof description !== 'string' || description.length > 2000)) ||
            (merchant !== undefined && (typeof merchant !== 'string' || merchant.length > 200)) ||
            (aiCategorized !== undefined && typeof aiCategorized !== 'boolean') ||
            (aiConfidence !== undefined && parseAmount(aiConfidence, true, 1) === null) ||
            (date !== undefined && (typeof date !== 'string' || !date.trim() || Number.isNaN(new Date(date).getTime())))) {
            return res.status(400).json({ error: 'One or more expense fields are invalid.' });
        }
        const user = await User.findById(req.user.id);
        if (!user) return res.status(404).json({ error: 'User not found' });

        const expense = user.expenses.id(req.params.id);
        if (!expense) return res.status(404).json({ error: 'Expense not found' });

        if (category !== undefined)         expense.category        = category.trim() || 'Other';
        if (amount !== undefined)           expense.amount          = parsedAmount;
        if (merchant !== undefined)         expense.merchant        = merchant.trim();
        if (description !== undefined)      expense.description     = description.trim();
        if (transactionType !== undefined)  expense.transactionType = transactionType;
        if (aiCategorized !== undefined)    expense.aiCategorized   = aiCategorized;
        if (aiConfidence !== undefined)     expense.aiConfidence    = Number(aiConfidence);
        if (date !== undefined)             expense.date            = new Date(date);

        await user.save();
        res.json(expense);
    } catch (err) {
        res.status(500).json({ error: 'An error occurred while updating the expense.' });
    }
});

// ── Delete expense ────────────────────────────────────────────────────────────
app.delete('/api/expenses/:id', auth, async (req, res) => {
    try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid expense id.' });
        const user = await User.findById(req.user.id);
        if (!user) return res.status(404).json({ error: 'User not found' });
        const expense = user.expenses.id(req.params.id);
        if (!expense) return res.status(404).json({ error: 'Expense not found' });
        user.expenses.pull({ _id: req.params.id });
        await user.save();
        res.json({ message: 'Expense deleted' });
    } catch (err) {
        res.status(500).json({ error: 'An error occurred while deleting the expense.' });
    }
});

// ── Stats ─────────────────────────────────────────────────────────────────────
app.get('/api/stats', auth, async (req, res) => {
    try {
        const user = await User.findById(req.user.id);
        if (!user) return res.status(404).json({ error: 'User not found' });
        const allExpenses = user.expenses;
        const expenses = allExpenses.filter(expense => expense.transactionType !== 'credit');
        const now = new Date();
        const cm = now.getMonth(), cy = now.getFullYear();

        const total = expenses.reduce((s, e) => s + e.amount, 0);
        const totalIncome = allExpenses.filter(e => e.transactionType === 'credit').reduce((s, e) => s + e.amount, 0);
        const thisMonthExp = expenses.filter(e => {
            const d = new Date(e.date);
            return d.getMonth() === cm && d.getFullYear() === cy;
        });
        const thisMonth = thisMonthExp.reduce((s, e) => s + e.amount, 0);
        const thisMonthIncome = allExpenses
            .filter(e => e.transactionType === 'credit' && new Date(e.date).getMonth() === cm && new Date(e.date).getFullYear() === cy)
            .reduce((s, e) => s + e.amount, 0);
        const thisMonthTransactions = allExpenses.filter(e => {
            const d = new Date(e.date);
            return d.getMonth() === cm && d.getFullYear() === cy;
        });

        const allCategories = expenses.reduce((acc, e) => {
            acc[e.category] = (acc[e.category] || 0) + e.amount;
            return acc;
        }, {});

        const monthCategories = thisMonthExp.reduce((acc, e) => {
            acc[e.category] = (acc[e.category] || 0) + e.amount;
            return acc;
        }, {});

        const last6Months = [];
        for (let i = 5; i >= 0; i--) {
            const d  = new Date(cy, cm - i, 1);
            const m  = d.getMonth(), y = d.getFullYear();
            const lbl = d.toLocaleString('default', { month: 'short' }) + " '" + String(y).slice(-2);
            const mt = expenses
                .filter(e => { const ed = new Date(e.date); return ed.getMonth() === m && ed.getFullYear() === y; })
                .reduce((s, e) => s + e.amount, 0);
            last6Months.push({ label: lbl, total: mt });
        }

        const topCategory = Object.entries(allCategories).sort((a, b) => b[1] - a[1])[0];

        res.json({
            total, thisMonth, totalIncome, thisMonthIncome,
            count: allExpenses.length,
            thisMonthCount: thisMonthTransactions.length,
            allCategories, monthCategories, last6Months,
            topCategory: topCategory ? { name: topCategory[0], amount: topCategory[1] } : null,
            budget: user.budget || 0
        });
    } catch (err) {
        res.status(500).json({ error: 'An error occurred while loading statistics.' });
    }
});

// ── Monthly report ────────────────────────────────────────────────────────────
app.get('/api/monthly-report', auth, async (req, res) => {
    try {
        const user = await User.findById(req.user.id);
        if (!user) return res.status(404).json({ error: 'User not found' });
        const cm = new Date().getMonth(), cy = new Date().getFullYear();
        const monthly = user.expenses.filter(e => {
            if (e.transactionType === 'credit') return false;
            const d = new Date(e.date);
            return d.getMonth() === cm && d.getFullYear() === cy;
        });
        const categories = monthly.reduce((acc, e) => {
            acc[e.category] = (acc[e.category] || 0) + e.amount;
            return acc;
        }, {});
        res.json({ total: monthly.reduce((s, e) => s + e.amount, 0), categories });
    } catch (err) {
        res.status(500).json({ error: 'An error occurred while generating the monthly report.' });
    }
});

// ── CSV Export ────────────────────────────────────────────────────────────────
app.get('/api/expenses/export', auth, async (req, res) => {
    try {
        const user = await User.findById(req.user.id);
        if (!user) return res.status(404).json({ error: 'User not found' });
        const sorted = [...user.expenses].sort((a, b) => new Date(b.date) - new Date(a.date));
        const csv = [
            ['Date', 'Category', 'Amount (INR)', 'Transaction Type', 'Merchant', 'Description'].map(csvCell).join(','),
            ...sorted.map(e => [
                new Date(e.date).toLocaleDateString('en-IN'), e.category, e.amount,
                e.transactionType, e.merchant, e.description
            ].map(csvCell).join(','))
        ].join('\n');
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="expenses-${new Date().toISOString().slice(0,10)}.csv"`);
        res.send(csv);
    } catch (err) {
        res.status(500).json({ error: 'An error occurred while exporting expenses.' });
    }
});

// ── Budget GET ────────────────────────────────────────────────────────────────
app.get('/api/budget', auth, async (req, res) => {
    try {
        const user = await User.findById(req.user.id);
        if (!user) return res.status(404).json({ error: 'User not found' });
        res.json({ budget: user.budget || 0 });
    } catch (err) {
        res.status(500).json({ error: 'An error occurred while fetching the budget.' });
    }
});

// ── Budget POST ───────────────────────────────────────────────────────────────
app.post('/api/budget', auth, async (req, res) => {
    try {
        const { budget } = req.body;
        const parsedBudget = parseAmount(budget, true);
        if (parsedBudget === null || parsedBudget > 1_000_000_000_000)
            return res.status(400).json({ error: 'Valid budget amount required' });
        const user = await User.findByIdAndUpdate(req.user.id, { $set: { budget: parsedBudget } }, { new: true });
        if (!user) return res.status(404).json({ error: 'User not found' });
        res.json({ budget: parsedBudget, message: 'Budget updated' });
    } catch (err) {
        res.status(500).json({ error: 'An error occurred while updating the budget.' });
    }
});

// ── AI Status ─────────────────────────────────────────────────────────────────
app.get('/api/ai/status', auth, (req, res) => {
    res.json({
        status: aiServiceState.status,
        ready: aiServiceState.status === 'ready',
        waking: aiServiceState.wakingCount > 0
    });
});

// ── AI SMS Parse ──────────────────────────────────────────────────────────────
app.post('/api/parse-sms', auth, aiRateLimit, async (req, res) => {
    const sms = req.body.sms || req.body.message;
    if (!sms || typeof sms !== 'string' || !sms.trim()) {
        return res.status(400).json({ error: 'Please paste an SMS first.' });
    }
    if (sms.length > 5000) {
        return res.status(400).json({ error: 'SMS text is too long (max 5000 characters).' });
    }

    try {
        const aiSmsUrl = resolveAiUrl('AI_SMS_URL', '/parse-sms');
        const response = await fetchAiService(aiSmsUrl, { sms: sms.trim() });

        if (!response.ok) {
            const errData = await response.json().catch(() => ({}));
            return sendAiErrorResponse(
                res,
                response.status,
                errData,
                '⚠️ Could not detect a valid transaction. Please check the SMS.',
                '⚠️ AI service could not wake up in time. Please wait a few seconds and try analyzing the SMS again.'
            );
        }

        const data = await response.json();

        if (!data.amount || data.amount <= 0) {
            return res.status(400).json({
                error: 'Could not detect transaction amount.',
                partialData: data
            });
        }

        // Duplicate protection check
        const user = await User.findById(req.user.id);
        const existingExpenses = user ? user.expenses : [];
        const rawSnippet = typeof data.rawText === 'string' ? data.rawText.substring(0, 30) : '';
        const isDuplicate = existingExpenses.some(e => {
            const sameAmount = Math.abs(e.amount - data.amount) < 0.01;
            const sameMerchant = data.merchant && e.merchant && e.merchant.toLowerCase() === data.merchant.toLowerCase();
            const expDate = e.date ? new Date(e.date) : null;
            const sameDate = expDate && !Number.isNaN(expDate.getTime()) && expDate.toISOString().slice(0, 10) === data.date;
            const sameRaw = rawSnippet && e.description && e.description.includes(rawSnippet);
            return (sameAmount && sameMerchant && sameDate) || (sameAmount && sameRaw);
        });

        return res.json({
            ...data,
            isDuplicate,
            duplicateWarning: isDuplicate ? '⚠️ This transaction may already exist.' : null
        });
    } catch (err) {
        console.error('AI SMS Parse Error:', err.name || 'RequestError');
        return res.status(503).json({
            error: '⚠️ AI service did not become available in time while waking up. Please try again in a few seconds.'
        });
    }
});

// ── Real AI Categorize (FastAPI ML Service) ──────────────────────────────────
app.post('/api/ai/categorize-expense', auth, aiRateLimit, async (req, res) => {
    const input = req.body.description || req.body.text || req.body.message;
    if (typeof input !== 'string' || !input.trim() || input.length > 5000) {
        return res.status(400).json({ error: 'Description or expense text must contain 1 to 5000 characters.' });
    }

    try {
        const aiServiceUrl = resolveAiUrl('AI_SERVICE_URL', '/predict');
        const response = await fetchAiService(aiServiceUrl, { text: input.trim() });

        if (!response.ok) {
            const errData = await response.json().catch(() => ({}));
            return sendAiErrorResponse(
                res,
                response.status,
                errData,
                'AI service prediction failed.',
                '⚠️ AI service could not wake up in time. Please try again shortly.'
            );
        }

        const data = await response.json();
        return res.json({
            merchant:   data.merchant || 'Unknown',
            amount:     data.amount || 0,
            category:   data.category || 'Other',
            confidence: data.confidence || 0.80
        });
    } catch (err) {
        console.error('AI Service connection error:', err.name || 'RequestError');
        return res.status(503).json({
            error: '⚠️ AI service did not become available in time while waking up. Please try again in a few seconds.'
        });
    }
});

// ── AI Anomaly Detection (Isolation Forest Service) ───────────────────────────
app.get('/api/ai/anomalies', auth, aiRateLimit, async (req, res) => {
    try {
        const user = await User.findById(req.user.id);
        if (!user) return res.status(404).json({ error: 'User not found' });
        const expenses = user.expenses.filter(expense => expense.transactionType !== 'credit');

        if (!expenses || expenses.length < 10) {
            return res.json({
                status: 'insufficient_data',
                message: 'Add at least 10 expenses to enable AI unusual spending detection.',
                totalAnalyzed: expenses ? expenses.length : 0,
                anomalyCount: 0,
                anomalies: []
            });
        }

        const formattedExpenses = expenses.map(e => ({
            id:          e._id.toString(),
            amount:      e.amount,
            category:    e.category,
            merchant:    e.merchant || 'Unknown',
            date:        e.date ? new Date(e.date).toISOString().split('T')[0] : new Date().toISOString().split('T')[0],
            description: e.description || ''
        }));

        const aiAnomalyUrl = resolveAiUrl('AI_ANOMALY_URL', '/detect-anomalies');
        const response = await fetchAiService(aiAnomalyUrl, { expenses: formattedExpenses });

        if (!response.ok) {
            const errData = await response.json().catch(() => ({}));
            return sendAiErrorResponse(
                res,
                response.status,
                errData,
                '⚠️ AI spending analysis is currently unavailable.',
                '⚠️ AI spending analysis could not connect while the AI service was waking up. Refresh in a moment to retry.'
            );
        }

        const data = await response.json();
        return res.json(data);
    } catch (err) {
        console.error('AI Anomaly Detection Error:', err.name || 'RequestError');
        return res.status(503).json({
            error: '⚠️ AI spending analysis could not reach the AI service while waking up. Refresh in a moment to retry.'
        });
    }
});

// ── AI Spending Prediction (Linear Regression Service) ────────────────────────
app.get('/api/ai/spending-forecast', auth, aiRateLimit, async (req, res) => {
    try {
        const user = await User.findById(req.user.id);
        if (!user) return res.status(404).json({ error: 'User not found' });
        const expenses = user.expenses.filter(expense => expense.transactionType !== 'credit');

        if (!expenses || expenses.length === 0) {
            return res.json({
                status: 'insufficient_data',
                message: 'No spending data available. Add expenses to generate a forecast.',
                categoryForecasts: []
            });
        }

        // Aggregate by calendar month YYYY-MM
        const monthlyMap = {};
        const categoryMonthlyMap = {};

        expenses.forEach(e => {
            const dateObj = e.date ? new Date(e.date) : new Date();
            const monthStr = dateObj.toISOString().slice(0, 7);
            const amount = e.amount || 0;
            const cat = e.category || 'Other';

            monthlyMap[monthStr] = (monthlyMap[monthStr] || 0) + amount;

            if (!categoryMonthlyMap[cat]) categoryMonthlyMap[cat] = {};
            categoryMonthlyMap[cat][monthStr] = (categoryMonthlyMap[cat][monthStr] || 0) + amount;
        });

        const distinctMonths = Object.keys(monthlyMap);
        if (distinctMonths.length < 3) {
            return res.json({
                status: 'insufficient_data',
                message: 'Add at least 3 months of historical expenses to generate a reliable spending forecast.',
                distinctMonthsCount: distinctMonths.length,
                categoryForecasts: []
            });
        }

        const monthlySpending = Object.entries(monthlyMap).map(([month, amount]) => ({ month, amount }));
        const categoryMonthly = {};
        Object.entries(categoryMonthlyMap).forEach(([cat, months]) => {
            categoryMonthly[cat] = Object.entries(months).map(([month, amount]) => ({ month, amount }));
        });

        const aiForecastUrl = resolveAiUrl('AI_FORECAST_URL', '/predict-spending');
        const response = await fetchAiService(aiForecastUrl, {
            monthly_spending: monthlySpending,
            category_monthly: categoryMonthly
        });

        if (!response.ok) {
            const errData = await response.json().catch(() => ({}));
            return sendAiErrorResponse(
                res,
                response.status,
                errData,
                '⚠️ AI spending forecast is currently unavailable.',
                '⚠️ AI spending forecast could not connect while the AI service was waking up. Refresh in a moment to retry.'
            );
        }

        const data = await response.json();
        return res.json(data);
    } catch (err) {
        console.error('AI Spending Forecast Error:', err.name || 'RequestError');
        return res.status(503).json({
            error: '⚠️ AI spending forecast could not reach the AI service while waking up. Refresh in a moment to retry.'
        });
    }
});

// ── AI Financial Insights Engine (Phase 5) ────────────────────────────────────
app.get('/api/ai/insights', auth, aiRateLimit, async (req, res) => {
    try {
        const user = await User.findById(req.user.id);
        if (!user) return res.status(404).json({ error: 'User not found' });
        const expenses = user.expenses.filter(expense => expense.transactionType !== 'credit');

        if (!expenses || expenses.length < 2) {
            return res.json({
                status: 'insufficient_data',
                message: 'Keep tracking your expenses. AI financial insights will become more useful as you add more spending history.',
                insights: []
            });
        }

        const now = new Date();
        const currentMonthKey = now.toISOString().slice(0, 7);

        const monthlyTotals = {};
        const categoryCurrent = {};
        const categoryMonthlyMap = {};

        expenses.forEach(e => {
            const dateObj = e.date ? new Date(e.date) : new Date();
            const monthStr = dateObj.toISOString().slice(0, 7);
            const amt = e.amount || 0;
            const cat = e.category || 'Other';

            monthlyTotals[monthStr] = (monthlyTotals[monthStr] || 0) + amt;

            if (monthStr === currentMonthKey) {
                categoryCurrent[cat] = (categoryCurrent[cat] || 0) + amt;
            }

            if (!categoryMonthlyMap[cat]) categoryMonthlyMap[cat] = {};
            categoryMonthlyMap[cat][monthStr] = (categoryMonthlyMap[cat][monthStr] || 0) + amt;
        });

        const currentMonthlyTotal = monthlyTotals[currentMonthKey] || 0;
        const allMonthlyValues = Object.values(monthlyTotals);
        const avgMonthlyTotal = allMonthlyValues.length > 0 
            ? (allMonthlyValues.reduce((a, b) => a + b, 0) / allMonthlyValues.length) 
            : currentMonthlyTotal;

        const categorySummary = Object.keys({ ...categoryCurrent, ...categoryMonthlyMap }).map(cat => {
            const curr = categoryCurrent[cat] || 0;
            const months = categoryMonthlyMap[cat] ? Object.values(categoryMonthlyMap[cat]) : [];
            const avg = months.length > 0 ? (months.reduce((a, b) => a + b, 0) / months.length) : curr;
            return { category: cat, current: curr, average: Math.round(avg) };
        });

        const deadlineAt = Date.now() + getAiWakeupTimeoutMs();

        // 1. Fetch Phase 3 Anomalies
        let anomalies = [];
        try {
            if (expenses.length >= 10) {
                const formattedExps = expenses.map(e => ({
                    id: e._id.toString(),
                    amount: e.amount,
                    category: e.category,
                    merchant: e.merchant || 'Unknown',
                    date: e.date ? new Date(e.date).toISOString().split('T')[0] : new Date().toISOString().split('T')[0],
                    description: e.description || ''
                }));
                const aiAnomalyUrl = resolveAiUrl('AI_ANOMALY_URL', '/detect-anomalies');
                const anomalyResp = await fetchAiService(aiAnomalyUrl, { expenses: formattedExps }, { deadlineAt });
                if (anomalyResp.status === 401 || anomalyResp.status === 403) {
                    return sendAiErrorResponse(res, anomalyResp.status, {}, '', '');
                }
                if (anomalyResp.ok) {
                    const anomalyData = await anomalyResp.json();
                    anomalies = anomalyData.anomalies || [];
                }
            }
        } catch (e) {
            console.warn('Phase 3 anomaly fetch warning:', e.name || 'RequestError');
        }

        // 2. Fetch Phase 4 Forecast
        let forecast = null;
        try {
            const distinctMonths = Object.keys(monthlyTotals);
            if (distinctMonths.length >= 3) {
                const monthlySpending = Object.entries(monthlyTotals).map(([month, amount]) => ({ month, amount }));
                const categoryMonthly = {};
                Object.entries(categoryMonthlyMap).forEach(([cat, months]) => {
                    categoryMonthly[cat] = Object.entries(months).map(([month, amount]) => ({ month, amount }));
                });

                const aiForecastUrl = resolveAiUrl('AI_FORECAST_URL', '/predict-spending');
                const forecastResp = await fetchAiService(aiForecastUrl, {
                    monthly_spending: monthlySpending,
                    category_monthly: categoryMonthly
                }, { deadlineAt });
                if (forecastResp.status === 401 || forecastResp.status === 403) {
                    return sendAiErrorResponse(res, forecastResp.status, {}, '', '');
                }
                if (forecastResp.ok) {
                    forecast = await forecastResp.json();
                }
            }
        } catch (e) {
            console.warn('Phase 4 forecast fetch warning:', e.name || 'RequestError');
        }

        // 3. Call Phase 5 Insight Engine
        const aiInsightUrl = resolveAiUrl('AI_INSIGHT_URL', '/generate-insights');
        const response = await fetchAiService(aiInsightUrl, {
            monthlySummary: { current: currentMonthlyTotal, average: Math.round(avgMonthlyTotal) },
            categorySummary: categorySummary.slice(0, 100),
            anomalies: anomalies.slice(0, 10),
            forecast
        }, { deadlineAt });

        if (!response.ok) {
            const errData = await response.json().catch(() => ({}));
            return sendAiErrorResponse(
                res,
                response.status,
                errData,
                '⚠️ AI financial insights are currently unavailable.',
                '⚠️ AI financial insights could not connect while the AI service was waking up. Refresh in a moment to retry.'
            );
        }

        const data = await response.json();
        return res.json(data);
    } catch (err) {
        console.error('AI Insights Error:', err.name || 'RequestError');
        return res.status(503).json({
            error: '⚠️ AI financial insights could not reach the AI service while waking up. Refresh in a moment to retry.'
        });
    }
});

// ── AI Categorize (Gemini + smart fallback) ───────────────────────────────────
app.post('/api/ai-categorize', auth, aiRateLimit, async (req, res) => {
    const { description } = req.body;
    if (typeof description !== 'string' || !description.trim() || description.length > 5000) {
        return res.status(400).json({ error: 'A description between 1 and 5000 characters is required.' });
    }
    const cleanDescription = description.trim();

    // Forward to ML service if available
    try {
        const aiServiceUrl = resolveAiUrl('AI_SERVICE_URL', '/predict');
        const r = await fetchAiService(aiServiceUrl, { text: cleanDescription }, { totalTimeoutMs: 5000, maxAttempts: 1 });
        if (r.ok) {
            const data = await r.json();
            return res.json({
                merchant:   data.merchant,
                amount:     data.amount,
                category:   data.category,
                confidence: data.confidence,
                source:     'fastapi-ml'
            });
        }
    } catch (e) {
        // Fallback to Gemini or smart match if FastAPI isn't running
    }

    const CATEGORIES = ['Food & Dining','Transport','Shopping','Entertainment','Health','Utilities','Education','Housing','Subscriptions','Other'];
    const geminiKey  = process.env.GEMINI_API_KEY;

    if (geminiKey && !geminiKey.includes('your_')) {
        try {
            const { GoogleGenerativeAI } = require('@google/generative-ai');
            const genAI = new GoogleGenerativeAI(geminiKey);
            const model = genAI.getGenerativeModel({ model: process.env.GEMINI_MODEL || 'gemini-2.5-flash' });
            const prompt = `Categorize this expense into exactly ONE of: ${CATEGORIES.join(', ')}.\nExpense: "${cleanDescription}"\nReply with ONLY the category name.`;
            const result = await model.generateContent(prompt);
            const cat    = result.response.text().trim();
            return res.json({ category: CATEGORIES.includes(cat) ? cat : 'Other', source: 'gemini-ai' });
        } catch (err) {
            console.error('Gemini error:', err.name || 'RequestError');
        }
    }

    // Smart keyword fallback
    const text = cleanDescription.toLowerCase();
    const map = {
        'Food & Dining': ['food','restaurant','cafe','coffee','swiggy','zomato','pizza','burger','dinner','lunch','breakfast','grocery','dmart','bigbasket','blinkit','groceries'],
        'Transport':     ['uber','ola','taxi','auto','bus','metro','train','flight','petrol','fuel','parking','toll','rapido','cab'],
        'Shopping':      ['amazon','flipkart','myntra','ajio','clothes','shoes','shopping','mall','meesho','nykaa'],
        'Entertainment': ['netflix','prime','hotstar','movie','cinema','spotify','game','youtube','ticket','pvr'],
        'Health':        ['doctor','hospital','medicine','pharmacy','gym','fitness','health','clinic','apollo'],
        'Utilities':     ['electricity','water','internet','wifi','recharge','bill','gas','airtel','jio','bsnl'],
        'Education':     ['course','book','college','school','tuition','exam','udemy','coursera','byju','learning'],
        'Housing':       ['rent','maintenance','flat','apartment','furniture','home','society'],
        'Subscriptions': ['subscription','membership','plan','annual','monthly plan','renewal'],
    };
    for (const [cat, kws] of Object.entries(map)) {
        if (kws.some(kw => text.includes(kw)))
            return res.json({ category: cat, source: 'smart-match' });
    }
    res.json({ category: 'Other', source: 'default' });
});

// ── Health check ──────────────────────────────────────────────────────────────
function healthHandler(req, res) {
    const dbConnected = mongoose.connection.readyState === 1;
    res.status(dbConnected ? 200 : 503).json({
        status: dbConnected ? 'ok' : 'degraded',
        db: dbConnected ? 'connected' : 'disconnected'
    });
}
app.get('/health', healthHandler);
app.get('/api/health', healthHandler);

// ── Explicit public files ─────────────────────────────────────────────────────
app.get('/dashboard.css', (req, res) => res.sendFile(path.join(__dirname, 'dashboard.css')));
app.get('/dashboard.js', (req, res) => res.sendFile(path.join(__dirname, 'dashboard.js')));
app.get('/dashboard', (req, res) => res.sendFile(path.join(__dirname, 'dashboard.html')));
app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'index.html')));

app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    const status = err.status === 413 ? 413 : err.type === 'entity.parse.failed' ? 400 : 500;
    if (status === 500) console.error('Request failed:', err.name || 'RequestError');
    res.status(status).json({
        error: status === 413 ? 'Request body is too large.' :
            status === 400 ? 'Malformed JSON request.' : 'An unexpected server error occurred.'
    });
});

// ── Start server ──────────────────────────────────────────────────────────────
async function start() {
    validateProductionConfig();

    const mongoUri = process.env.MONGODB_URI || 'mongodb://localhost:27017/expenseTracker';
    try {
        await mongoose.connect(mongoUri);
    } catch (err) {
        console.error('MongoDB connection failed:', err.name || 'DatabaseError');
        if (err && typeof err === 'object') err._startupLogged = true;
        throw err;
    }

    const port = Number(process.env.PORT || 3000);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw createStartupError('PORT must be an integer between 1 and 65535.');
    }

    return app.listen(port, () => {
        console.log(`🚀 Server listening on port ${port}`);
    });
}

if (require.main === module) {
    start().then(server => {
        const shutdown = () => {
            server.close(() => {
                mongoose.connection.close(false).then(() => process.exit(0)).catch(() => process.exit(1));
            });
        };
        process.on('SIGINT', shutdown);
        process.on('SIGTERM', shutdown);
    }).catch(err => {
        if (err && err.isSafeStartupError) {
            console.error('Server startup configuration error:', err.message);
        } else if (!err || !err._startupLogged) {
            console.error('Server startup failed:', (err && err.name) || 'StartupError');
        }
        process.exitCode = 1;
    });
}

module.exports = app;
module.exports.User = User;
module.exports.start = start;
module.exports.validateProductionConfig = validateProductionConfig;
module.exports.fetchAiService = fetchAiService;