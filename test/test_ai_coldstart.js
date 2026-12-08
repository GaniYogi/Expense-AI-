const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const mongoose = require('mongoose');

const EXPECTED_AI_TOKEN = 'coldstart_test_ai_token_123456';

function requestJson(baseUrl, method, reqPath, body = null, headers = {}) {
    return new Promise((resolve, reject) => {
        const url = new URL(baseUrl + reqPath);
        const payload = body !== null ? JSON.stringify(body) : null;
        const req = http.request({
            method,
            hostname: url.hostname,
            port: url.port,
            path: url.pathname + url.search,
            headers: {
                ...(payload !== null ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}),
                ...headers
            }
        }, res => {
            let raw = '';
            res.on('data', chunk => { raw += chunk; });
            res.on('end', () => {
                try {
                    resolve({ status: res.statusCode, body: raw ? JSON.parse(raw) : {}, headers: res.headers });
                } catch (_) {
                    resolve({ status: res.statusCode, raw, headers: res.headers });
                }
            });
        });
        req.on('error', reject);
        if (payload !== null) req.write(payload);
        req.end();
    });
}

function startMockAiServer(handler) {
    return new Promise(resolve => {
        const server = http.createServer((req, res) => {
            let raw = '';
            req.on('data', chunk => { raw += chunk; });
            req.on('end', () => handler(req, res, raw));
        });
        server.listen(0, '127.0.0.1', () => {
            const { port } = server.address();
            resolve({ server, baseUrl: `http://127.0.0.1:${port}` });
        });
    });
}

async function run() {
    console.log('==================================================');
    console.log('RUNNING COLD-START, RETRY & IDEMPOTENCY TESTS');
    console.log('==================================================');

    process.env.NODE_ENV = 'test';
    process.env.JWT_SECRET = 'coldstart_test_jwt_secret_1234567890';
    process.env.AI_SERVICE_TOKEN = EXPECTED_AI_TOKEN;
    process.env.AI_WAKEUP_TIMEOUT_MS = '900';
    process.env.AI_ATTEMPT_TIMEOUT_MS = '200';
    process.env.AI_RETRY_DELAY_MS = '50';

    const mongoUri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27099/expenseTrackerColdStartTest';
    await mongoose.connect(mongoUri);

    let mode = 'ready';
    let attempts = 0;
    const seenTokens = [];
    const seenPaths = [];
    const pendingTimers = new Set();

    const mock = await startMockAiServer((req, res) => {
        attempts += 1;
        seenPaths.push(req.url);
        seenTokens.push(req.headers['x-ai-service-token'] || '');

        if (mode === 'wake_after_503') {
            if (attempts <= 2) {
                res.writeHead(attempts === 1 ? 502 : 503, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({ detail: 'Service waking up' }));
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            if (req.url === '/parse-sms') {
                return res.end(JSON.stringify({
                    merchant: 'Swiggy',
                    amount: 450,
                    date: '2026-12-08',
                    transactionType: 'debit',
                    category: 'Food',
                    confidence: 0.85,
                    rawText: 'Dear Customer, Rs. 450 debited at Swiggy on 08-Dec-2026.'
                }));
            }
            return res.end(JSON.stringify({
                merchant: 'Swiggy',
                amount: 450,
                category: 'Food',
                confidence: 0.85
            }));
        }

        if (mode === 'hang_then_wake') {
            if (attempts === 1) {
                const t = setTimeout(() => {
                    pendingTimers.delete(t);
                    if (!res.writableEnded) {
                        res.writeHead(503);
                        res.end();
                    }
                }, 400);
                pendingTimers.add(t);
                return;
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ merchant: 'Uber', amount: 250, category: 'Transport', confidence: 0.88 }));
        }

        if (mode === 'always_sleeping') {
            res.writeHead(503, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ detail: 'Service still booting' }));
        }

        if (mode === 'auth_401' || mode === 'auth_403') {
            res.writeHead(mode === 'auth_401' ? 401 : 403, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ detail: 'Service authentication required.' }));
        }

        if (mode === 'bad_400') {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ detail: 'Invalid SMS input' }));
        }

        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ merchant: 'Unknown', amount: 100, category: 'Other', confidence: 0.7 }));
    });

    process.env.AI_SERVICE_URL = `${mock.baseUrl}/predict`;
    process.env.AI_SMS_URL = `${mock.baseUrl}/parse-sms`;
    process.env.AI_ANOMALY_URL = `${mock.baseUrl}/detect-anomalies`;
    process.env.AI_FORECAST_URL = `${mock.baseUrl}/predict-spending`;
    process.env.AI_INSIGHT_URL = `${mock.baseUrl}/generate-insights`;

    const app = require('../app');
    const expressServer = await new Promise(resolve => {
        const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const nodeBaseUrl = `http://127.0.0.1:${expressServer.address().port}`;

    try {
        const ts = Date.now();
        const creds = { username: `coldstart_${ts}`, email: `coldstart_${ts}@example.com`, password: 'Password123!' };
        const reg = await requestJson(nodeBaseUrl, 'POST', '/api/register', creds);
        assert.strictEqual(reg.status, 201);
        const login = await requestJson(nodeBaseUrl, 'POST', '/api/login', { username: creds.username, password: creds.password });
        assert.strictEqual(login.status, 200);
        const authHeaders = { Authorization: `Bearer ${login.body.token}` };

        // 1. Sleeping (502/503) -> Successful wake-up & token preservation
        attempts = 0;
        seenTokens.length = 0;
        mode = 'wake_after_503';
        const wakeCategorize = await requestJson(nodeBaseUrl, 'POST', '/api/ai/categorize-expense', {
            description: 'Paid Rs 450 at Swiggy'
        }, authHeaders);
        assert.strictEqual(wakeCategorize.status, 200, `Expected 200 after wake-up, got ${wakeCategorize.status}`);
        assert.strictEqual(wakeCategorize.body.category, 'Food');
        assert.strictEqual(attempts, 3, 'Should retry 502/503 until attempt 3 succeeds');
        assert.ok(seenTokens.every(t => t === EXPECTED_AI_TOKEN), 'AI_SERVICE_TOKEN must be sent on every retry');
        console.log('1. Sleeping 502/503 -> Successful Wake-Up & Token Check: PASS');

        // 2. Slow-hanging request (> attempt timeout) -> Retry succeeds cleanly
        attempts = 0;
        seenTokens.length = 0;
        mode = 'hang_then_wake';
        const hangWake = await requestJson(nodeBaseUrl, 'POST', '/api/ai/categorize-expense', {
            description: 'Uber ride Rs 250'
        }, authHeaders);
        assert.strictEqual(hangWake.status, 200, `Expected 200 after hung attempt retry, got ${hangWake.status}`);
        assert.strictEqual(hangWake.body.merchant, 'Uber');
        assert.strictEqual(attempts, 2, 'Should abort stalled first attempt and succeed on second');
        assert.ok(seenTokens.every(t => t === EXPECTED_AI_TOKEN));
        console.log('2. Slow-Hanging Cold Start -> Abort & Retry Recovery: PASS');

        // 3. SMS retry must NOT auto-create expenses + Idempotency-Key prevents duplicate saves
        attempts = 0;
        mode = 'wake_after_503';
        const smsWake = await requestJson(nodeBaseUrl, 'POST', '/api/parse-sms', {
            sms: 'Dear Customer, Rs. 450 debited at Swiggy on 08-Dec-2026.'
        }, authHeaders);
        assert.strictEqual(smsWake.status, 200);
        assert.strictEqual(attempts, 3);
        assert.strictEqual(smsWake.body.amount, 450);

        const afterParseList = await requestJson(nodeBaseUrl, 'GET', '/api/expenses', null, authHeaders);
        assert.strictEqual(afterParseList.body.length, 0, 'SMS retries during wake-up must not create expenses');

        const idempKey = `sms-save-${ts}`;
        const expensePayload = {
            amount: 450,
            category: 'Food & Dining',
            merchant: 'Swiggy',
            description: smsWake.body.rawText,
            transactionType: 'debit',
            aiCategorized: true,
            aiConfidence: 0.85
        };
        const [save1, save2] = await Promise.all([
            requestJson(nodeBaseUrl, 'POST', '/api/expenses', expensePayload, { ...authHeaders, 'Idempotency-Key': idempKey }),
            requestJson(nodeBaseUrl, 'POST', '/api/expenses', expensePayload, { ...authHeaders, 'Idempotency-Key': idempKey })
        ]);
        const save3 = await requestJson(nodeBaseUrl, 'POST', '/api/expenses', expensePayload, { ...authHeaders, 'Idempotency-Key': idempKey });
        assert.strictEqual(save1.status, 201);
        assert.strictEqual(save2.status, 201);
        assert.strictEqual(save3.status, 201);
        assert.strictEqual(save2.body._id, save1.body._id);
        assert.strictEqual(save3.body._id, save1.body._id);

        const afterSaveList = await requestJson(nodeBaseUrl, 'GET', '/api/expenses', null, authHeaders);
        assert.strictEqual(afterSaveList.body.length, 1, 'Duplicate retried expense saves with same Idempotency-Key must produce exactly 1 expense');
        console.log('3. SMS Parse Retry Safety & Idempotency-Key Dedup: PASS');

        // 4. Timeout exhaustion -> bounded retries, returns 503 with clear wake-up message
        attempts = 0;
        mode = 'always_sleeping';
        const timedOut = await requestJson(nodeBaseUrl, 'POST', '/api/ai/categorize-expense', {
            description: 'Swiggy 300'
        }, authHeaders);
        assert.strictEqual(timedOut.status, 503);
        assert.ok(timedOut.body.error && timedOut.body.error.toLowerCase().includes('wake up'), `Expected wake-up message: ${JSON.stringify(timedOut.body)}`);
        assert.ok(attempts >= 2 && attempts <= 10, `Retries must be bounded, observed ${attempts}`);

        const statusRes = await requestJson(nodeBaseUrl, 'GET', '/api/ai/status', null, authHeaders);
        assert.strictEqual(statusRes.status, 200);
        assert.strictEqual(statusRes.body.ready, false);
        console.log('4. Timeout Exhaustion & Status Reporting: PASS');

        // 5. Authentication failures (401 / 403) & 400 -> must NOT retry
        for (const authMode of ['auth_401', 'auth_403']) {
            attempts = 0;
            mode = authMode;
            const authFail = await requestJson(nodeBaseUrl, 'POST', '/api/ai/categorize-expense', {
                description: 'Swiggy 300'
            }, authHeaders);
            assert.strictEqual(authFail.status, 502, `Expected 502 for upstream ${authMode}`);
            assert.ok(authFail.body.error && authFail.body.error.toLowerCase().includes('authentication'));
            assert.ok(!authFail.body.error.includes(EXPECTED_AI_TOKEN), 'Must never expose AI_SERVICE_TOKEN');
            assert.strictEqual(attempts, 1, `${authMode} must not be retried`);
        }

        attempts = 0;
        mode = 'bad_400';
        const badReq = await requestJson(nodeBaseUrl, 'POST', '/api/parse-sms', { sms: 'not an expense' }, authHeaders);
        assert.strictEqual(badReq.status, 400);
        assert.strictEqual(attempts, 1, '400 client errors must not be retried');
        console.log('5. Non-Retryable 401/403 Auth Failure & 400 Validation Check: PASS');

        // 6. Frontend loading string & DOM contract verification
        const rootDir = path.resolve(__dirname, '..');
        const dashJs = fs.readFileSync(path.join(rootDir, 'dashboard.js'), 'utf8');
        const dashHtml = fs.readFileSync(path.join(rootDir, 'dashboard.html'), 'utf8');
        assert.ok(dashJs.includes('Waking up AI service, please wait...'), 'Frontend must display wake-up message');
        assert.ok(dashJs.includes('Idempotency-Key'), 'Frontend SMS save must pass Idempotency-Key');
        assert.ok(dashHtml.includes('id="sms-wake-status"') && dashHtml.includes('id="ai-wake-status"'));
        console.log('6. Frontend Wake-Up Loading State & Idempotency Wiring: PASS');
    } finally {
        for (const t of pendingTimers) clearTimeout(t);
        await new Promise(resolve => expressServer.close(resolve));
        await new Promise(resolve => mock.server.close(resolve));
        await mongoose.connection.close();
    }

    console.log('\n==================================================');
    console.log('ALL COLD-START & RETRY TESTS PASSED! ✅');
    console.log('==================================================');
}

run().catch(err => {
    console.error('Cold-start test failed:', err);
    process.exit(1);
});
