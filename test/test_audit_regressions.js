const assert = require('assert');
const { spawnSync } = require('child_process');
const fs = require('fs');
const http = require('http');
const path = require('path');
const jwt = require('jsonwebtoken');

const SERVER_URL = process.env.TEST_SERVER_URL || 'http://localhost:3000';
const AI_BASE_URL = process.env.TEST_AI_BASE_URL || 'http://127.0.0.1:8000';
const AI_TOKEN = process.env.AI_SERVICE_TOKEN || '';
const TEST_JWT_SECRET = process.env.TEST_JWT_SECRET || '';

function request(baseUrl, method, reqPath, body = null, headers = {}) {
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
        }, (res) => {
            let raw = '';
            res.on('data', chunk => raw += chunk);
            res.on('end', () => {
                let parsed = null;
                try { parsed = raw ? JSON.parse(raw) : {}; } catch (_) { parsed = null; }
                resolve({ status: res.statusCode, headers: res.headers, body: parsed, raw });
            });
        });
        req.on('error', reject);
        if (payload !== null) req.write(payload);
        req.end();
    });
}

async function run() {
    console.log('==================================================');
    console.log('RUNNING AUDIT REGRESSION & PRODUCTION CHECKS');
    console.log('==================================================\n');

    const ts = Date.now();
    const origin = new URL(SERVER_URL).origin;

    // 1. Health check & security headers
    const health = await request(SERVER_URL, 'GET', '/health');
    assert.strictEqual(health.status, 200, 'GET /health must return 200');
    assert.strictEqual(health.body.status, 'ok');
    assert.strictEqual(health.body.db, 'connected');
    assert.strictEqual(health.headers['x-powered-by'], undefined, 'X-Powered-By must be disabled');
    assert.strictEqual(health.headers['x-content-type-options'], 'nosniff');
    assert.strictEqual(health.headers['x-frame-options'], 'DENY');
    assert.ok(health.headers['content-security-policy'], 'CSP header must be present');
    console.log('1. Health & Security Headers: PASS');

    // 2. Weak password & case-insensitive username uniqueness
    const weakReg = await request(SERVER_URL, 'POST', '/api/register', {
        username: `WeakUser_${ts}`,
        email: `weak_${ts}@example.com`,
        password: 'short'
    });
    assert.strictEqual(weakReg.status, 400, 'Password < 8 chars must be rejected');

    const userMain = {
        username: `CaseUser_${ts}`,
        email: `case_${ts}@example.com`,
        password: 'Password123'
    };
    const regOk = await request(SERVER_URL, 'POST', '/api/register', userMain);
    assert.strictEqual(regOk.status, 201);

    const regDupCase = await request(SERVER_URL, 'POST', '/api/register', {
        username: `caseuser_${ts}`,
        email: `case2_${ts}@example.com`,
        password: 'Password123'
    });
    assert.strictEqual(regDupCase.status, 409, 'Case-insensitive duplicate username must return 409');
    console.log('2. Password Strength & Case-Insensitive Username Uniqueness: PASS');

    // 3. Browser cookie auth + CSRF origin protection
    const browserLogin = await request(SERVER_URL, 'POST', '/api/login', {
        username: userMain.username,
        password: userMain.password
    }, { Origin: origin });
    assert.strictEqual(browserLogin.status, 200);
    assert.strictEqual(browserLogin.body.token, undefined, 'Browser login with Origin must not return JWT in JSON body');
    const setCookie = browserLogin.headers['set-cookie'] || [];
    const authCookieHeader = setCookie.map(c => c.split(';')[0]).find(c => c.startsWith('expenseai_auth='));
    assert.ok(authCookieHeader, 'HttpOnly auth cookie must be set');
    assert.ok(setCookie.some(c => /HttpOnly/i.test(c) && /SameSite=Strict/i.test(c)), 'Cookie flags HttpOnly and SameSite=Strict must be set');

    const sessionRes = await request(SERVER_URL, 'GET', '/api/session', null, { Cookie: authCookieHeader });
    assert.strictEqual(sessionRes.status, 200);
    assert.strictEqual(sessionRes.body.username, userMain.username);
    assert.strictEqual(sessionRes.headers['cache-control'], 'no-store');

    // CSRF check: cookie auth POST without Origin/Referer must be rejected with 403
    const csrfBlocked = await request(SERVER_URL, 'POST', '/api/budget', { budget: 5000 }, { Cookie: authCookieHeader });
    assert.strictEqual(csrfBlocked.status, 403, 'Cookie-authenticated POST without Origin must be blocked');

    // CSRF check: cookie auth POST with evil Origin must be rejected with 403
    const evilOriginBlocked = await request(SERVER_URL, 'POST', '/api/budget', { budget: 5000 }, {
        Cookie: authCookieHeader,
        Origin: 'https://evil.example.com'
    });
    assert.strictEqual(evilOriginBlocked.status, 403, 'Untrusted Origin must be blocked');

    // 3b. Reverse-proxy HTTPS origin check (TRUST_PROXY=1)
    const proxyOrigin = origin.replace(/^http:/, 'https:');
    const proxyBudget = await request(SERVER_URL, 'POST', '/api/budget', { budget: 12000 }, {
        Cookie: authCookieHeader,
        Origin: proxyOrigin,
        'X-Forwarded-Proto': 'https',
        'X-Forwarded-For': '198.51.100.42'
    });
    assert.strictEqual(proxyBudget.status, 200, 'Trusted HTTPS Origin behind reverse proxy must succeed');

    // Trusted Origin works
    const budgetSet = await request(SERVER_URL, 'POST', '/api/budget', { budget: 15000 }, {
        Cookie: authCookieHeader,
        Origin: origin
    });
    assert.strictEqual(budgetSet.status, 200);
    assert.strictEqual(budgetSet.body.budget, 15000);

    // Budget reset to 0 works
    const budgetReset = await request(SERVER_URL, 'POST', '/api/budget', { budget: 0 }, {
        Cookie: authCookieHeader,
        Origin: origin
    });
    assert.strictEqual(budgetReset.status, 200);
    assert.strictEqual(budgetReset.body.budget, 0);
    console.log('3. HttpOnly Cookie Auth, CSRF Origin Protection & Budget CRUD: PASS');

    // 4. Expense validation, empty date handling, upper bound, debit/credit stats, CSV export
    const hugeAmt = await request(SERVER_URL, 'POST', '/api/expenses', {
        amount: 1e15,
        category: 'Other'
    }, { Cookie: authCookieHeader, Origin: origin });
    assert.strictEqual(hugeAmt.status, 400, 'Amount > 1e12 must be rejected');

    const emptyDatePost = await request(SERVER_URL, 'POST', '/api/expenses', {
        amount: 500,
        category: 'Food & Dining',
        description: '=SUM(A1:A2)',
        merchant: 'Swiggy',
        date: ''
    }, { Cookie: authCookieHeader, Origin: origin });
    assert.strictEqual(emptyDatePost.status, 201, 'Empty date on POST should default to now');

    const creditPost = await request(SERVER_URL, 'POST', '/api/expenses', {
        amount: 2000,
        category: 'Other',
        description: 'Salary bonus',
        transactionType: 'credit'
    }, { Cookie: authCookieHeader, Origin: origin });
    assert.strictEqual(creditPost.status, 201);

    const badDatePut = await request(SERVER_URL, 'PUT', `/api/expenses/${emptyDatePost.body._id}`, {
        date: ''
    }, { Cookie: authCookieHeader, Origin: origin });
    assert.strictEqual(badDatePut.status, 400, 'Empty date on PUT must be rejected');

    const stats = await request(SERVER_URL, 'GET', '/api/stats', null, { Cookie: authCookieHeader });
    assert.strictEqual(stats.status, 200);
    assert.strictEqual(stats.body.total, 500, 'Debit total should exclude credit');
    assert.strictEqual(stats.body.totalIncome, 2000, 'Income total should sum credits');
    assert.strictEqual(stats.body.count, 2);

    const csvRes = await request(SERVER_URL, 'GET', '/api/expenses/export', null, { Cookie: authCookieHeader });
    assert.strictEqual(csvRes.status, 200);
    assert.ok(csvRes.headers['content-type'].includes('text/csv'));
    assert.ok(csvRes.raw.includes("'=SUM(A1:A2)"), 'CSV formula injection must be neutralized');
    console.log('4. Expense Validation, Stats, and CSV Formula Neutralization: PASS');

    // 5. AI Service Security & SMS Credit-Card Edge Cases
    if (AI_TOKEN) {
        const unauthAi = await request(AI_BASE_URL, 'POST', '/predict', { text: 'Swiggy 200' });
        assert.strictEqual(unauthAi.status, 401, 'Direct AI call without token must return 401');
    }

    const ccDebitSms = await request(SERVER_URL, 'POST', '/api/parse-sms', {
        sms: 'Your Credit Card ending 1234 was charged Rs. 500 at Swiggy on 13-Aug-2026.'
    }, { Cookie: authCookieHeader, Origin: origin });
    assert.strictEqual(ccDebitSms.status, 200);
    assert.strictEqual(ccDebitSms.body.transactionType, 'debit', 'Credit card charge must be classified as debit');
    assert.strictEqual(ccDebitSms.body.merchant, 'Swiggy');

    const dmartSms = await request(SERVER_URL, 'POST', '/api/parse-sms', {
        sms: 'Spent Rs 1,200 at D-Mart groceries on 13-Aug-2026.'
    }, { Cookie: authCookieHeader, Origin: origin });
    assert.strictEqual(dmartSms.status, 200);
    assert.strictEqual(dmartSms.body.merchant, 'D-Mart');

    const creditLimitCases = [
        {
            sms: 'Rs. 500 debited from your Credit Card xx1234 at Swiggy on 13-Aug-2026. Avl Credit Limit: Rs. 45000.',
            expectedType: 'debit',
            expectedAmount: 500,
            expectedMerchant: 'Swiggy'
        },
        {
            sms: 'INR 1,200 spent via HDFC Credit Card. Available credit limit Rs 50,000.',
            expectedType: 'debit',
            expectedAmount: 1200
        },
        {
            sms: 'Paid Rs 850 using Credit Card. Credit limit remaining: Rs 24,150.',
            expectedType: 'debit',
            expectedAmount: 850
        },
        {
            sms: 'Refund of Rs 450 credited to Credit Card xx1234. Avl Credit Limit: Rs. 45,450.',
            expectedType: 'credit',
            expectedAmount: 450
        },
        {
            sms: 'Rs. 2,000 withdrawn at ATM from Debit Card xx9999 on 13-Aug-2026.',
            expectedType: 'debit',
            expectedAmount: 2000
        },
        {
            sms: 'Paid Rs 320 via UPI to Swiggy on 13-Aug-2026.',
            expectedType: 'debit',
            expectedAmount: 320,
            expectedMerchant: 'Swiggy'
        },
        {
            sms: 'Salary of Rs 50,000 credited to your account on 13-Aug-2026.',
            expectedType: 'credit',
            expectedAmount: 50000
        }
    ];

    for (const tc of creditLimitCases) {
        const res = await request(SERVER_URL, 'POST', '/api/parse-sms', { sms: tc.sms }, {
            Cookie: authCookieHeader,
            Origin: origin
        });
        assert.strictEqual(res.status, 200, `Expected 200 for SMS: ${tc.sms}`);
        assert.strictEqual(res.body.transactionType, tc.expectedType, `Type mismatch for SMS: ${tc.sms}`);
        assert.strictEqual(res.body.amount, tc.expectedAmount, `Amount mismatch for SMS: ${tc.sms}`);
        if (tc.expectedMerchant) {
            assert.strictEqual(res.body.merchant, tc.expectedMerchant, `Merchant mismatch for SMS: ${tc.sms}`);
        }
    }

    const decForecast = await request(AI_BASE_URL, 'POST', '/predict-spending', {
        monthly_spending: [
            { month: '2026-10', amount: 10000 },
            { month: '2026-11', amount: 12000 },
            { month: '2026-12', amount: 14000 }
        ]
    }, AI_TOKEN ? { 'X-AI-Service-Token': AI_TOKEN } : {});
    assert.strictEqual(decForecast.status, 200);
    assert.strictEqual(decForecast.body.forecast.month, '2027-01', 'December must roll over to next year January');
    console.log('5. AI Auth, Credit Card SMS Fix, Merchant & Dec Rollover: PASS');

    // 6. Logout clears session
    const logoutRes = await request(SERVER_URL, 'POST', '/api/logout', {}, {
        Cookie: authCookieHeader,
        Origin: origin
    });
    assert.strictEqual(logoutRes.status, 200);
    console.log('6. Logout Flow: PASS');

    // 7. JWT 9.x signing, verification, invalid/expired/algorithm-restriction checks
    const unauthSession = await request(SERVER_URL, 'GET', '/api/session');
    assert.strictEqual(unauthSession.status, 401, 'Missing token must return 401');

    const malformedRes = await request(SERVER_URL, 'GET', '/api/session', null, {
        Authorization: 'Bearer not.a.valid.jwt'
    });
    assert.strictEqual(malformedRes.status, 403, 'Malformed JWT must return 403');

    const b64 = obj => Buffer.from(JSON.stringify(obj)).toString('base64url');
    const unsignedToken = `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ id: '000000000000000000000001', username: 'attacker' })}.`;
    const unsignedRes = await request(SERVER_URL, 'GET', '/api/session', null, {
        Authorization: 'Bearer ' + unsignedToken
    });
    assert.strictEqual(unsignedRes.status, 403, 'Unsigned alg=none JWT must return 403');

    const wrongSigToken = jwt.sign({ id: '000000000000000000000001', username: 'attacker' }, 'wrong_secret_1234567890', {
        algorithm: 'HS256',
        expiresIn: '1h'
    });
    const wrongSigRes = await request(SERVER_URL, 'GET', '/api/session', null, {
        Authorization: 'Bearer ' + wrongSigToken
    });
    assert.strictEqual(wrongSigRes.status, 403, 'JWT signed with wrong secret must return 403');

    const apiLogin = await request(SERVER_URL, 'POST', '/api/login', {
        username: userMain.username,
        password: userMain.password
    });
    assert.strictEqual(apiLogin.status, 200);
    assert.ok(apiLogin.body.token, 'Non-browser login should return JWT');
    const decodedComplete = jwt.decode(apiLogin.body.token, { complete: true });
    assert.strictEqual(decodedComplete.header.alg, 'HS256', 'Issued JWT must use HS256');
    assert.strictEqual(decodedComplete.payload.username, userMain.username);
    assert.strictEqual(decodedComplete.payload.exp - decodedComplete.payload.iat, 86400, 'JWT TTL must be 24h');

    if (TEST_JWT_SECRET) {
        const verifiedPayload = jwt.verify(apiLogin.body.token, TEST_JWT_SECRET, { algorithms: ['HS256'] });
        assert.strictEqual(verifiedPayload.username, userMain.username);

        const expiredToken = jwt.sign({ id: verifiedPayload.id, username: userMain.username }, TEST_JWT_SECRET, {
            algorithm: 'HS256',
            expiresIn: -10
        });
        const expiredRes = await request(SERVER_URL, 'GET', '/api/session', null, {
            Authorization: 'Bearer ' + expiredToken
        });
        assert.strictEqual(expiredRes.status, 403, 'Expired JWT must return 403');

        const hs512Token = jwt.sign({ id: verifiedPayload.id, username: userMain.username }, TEST_JWT_SECRET, {
            algorithm: 'HS512',
            expiresIn: '1h'
        });
        const hs512Res = await request(SERVER_URL, 'GET', '/api/session', null, {
            Authorization: 'Bearer ' + hs512Token
        });
        assert.strictEqual(hs512Res.status, 403, 'HS512 JWT must be rejected when HS256 is required');
    }
    console.log('7. JWT 9.x Signing, Verification, Expiry & Alg Restriction: PASS');

    // 8. Production Startup Configuration Validation (Node.js & FastAPI)
    const rootDir = path.resolve(__dirname, '..');
    const validProdEnv = {
        ...process.env,
        NODE_ENV: 'production',
        JWT_SECRET: 'prod_test_jwt_secret_minimum_32_characters_long',
        MONGODB_URI: 'mongodb+srv://testuser:testpass@cluster0.example.mongodb.net/expenseTracker',
        AI_SERVICE_TOKEN: 'prod_test_ai_token_1234567890',
        CORS_ORIGIN: 'https://expenseai.example.com',
        TRUST_PROXY: '1',
        AI_SERVICE_URL: 'https://ai.expenseai.example.com/predict',
        GEMINI_API_KEY: '',
        ENABLE_GEMINI: 'false'
    };

    const runNodeConfigCheck = envOverrides => {
        const env = { ...validProdEnv, ...envOverrides };
        return spawnSync(process.execPath, ['-e', 'require("./app").validateProductionConfig();'], {
            cwd: rootDir,
            env,
            encoding: 'utf8'
        });
    };

    const validProdRes = runNodeConfigCheck({});
    assert.strictEqual(validProdRes.status, 0, `Valid production config must pass: ${validProdRes.stderr}`);

    const invalidCases = [
        { overrides: { JWT_SECRET: 'short' }, expected: 'JWT_SECRET' },
        { overrides: { MONGODB_URI: 'mongodb://localhost:27017/expenseTracker' }, expected: 'MONGODB_URI' },
        { overrides: { AI_SERVICE_TOKEN: '' }, expected: 'AI_SERVICE_TOKEN' },
        { overrides: { CORS_ORIGIN: 'http://expenseai.example.com' }, expected: 'CORS_ORIGIN' },
        { overrides: { TRUST_PROXY: 'false' }, expected: 'TRUST_PROXY' },
        { overrides: { AI_SERVICE_URL: '' }, expected: 'AI_SERVICE_URL' },
        { overrides: { ENABLE_GEMINI: 'true', GEMINI_API_KEY: 'your_gemini_api_key_here' }, expected: 'GEMINI_API_KEY' }
    ];

    for (const tc of invalidCases) {
        const res = runNodeConfigCheck(tc.overrides);
        assert.notStrictEqual(res.status, 0, `Expected failure for invalid ${tc.expected}`);
        assert.ok((res.stderr || '').includes(tc.expected), `Expected ${tc.expected} error in: ${res.stderr}`);
    }

    const cliSecrets = {
        shortJwt: 'cli_short_jwt_secret_123',
        dbUser: 'cli_db_user_never_print',
        dbPass: 'cli_db_pass_never_print',
        aiToken: 'cli_ai_secret_never_print_987654',
        geminiKey: 'cli_gemini_secret_never_print_456'
    };
    const cliEnv = {
        NODE_ENV: 'production',
        PATH: process.env.PATH,
        PORT: '3999',
        JWT_SECRET: cliSecrets.shortJwt,
        MONGODB_URI: `mongodb+srv://${cliSecrets.dbUser}:${cliSecrets.dbPass}@cluster0.invalid/expenseTracker`,
        AI_SERVICE_TOKEN: cliSecrets.aiToken,
        CORS_ORIGIN: 'http://expenseai.example.com',
        TRUST_PROXY: '1',
        AI_SERVICE_URL: 'https://ai.expenseai.example.com/predict',
        ENABLE_GEMINI: 'true',
        GEMINI_API_KEY: cliSecrets.geminiKey
    };
    const cliStartRes = spawnSync(process.execPath, ['app.js'], {
        cwd: rootDir,
        env: cliEnv,
        encoding: 'utf8',
        timeout: 10000
    });
    assert.strictEqual(cliStartRes.signal, null, 'CLI startup check must exit before timeout');
    assert.notStrictEqual(cliStartRes.status, 0, 'node app.js must exit non-zero on invalid production config');
    const cliStderr = cliStartRes.stderr || '';
    const cliStdout = cliStartRes.stdout || '';
    assert.ok(cliStderr.includes('Server startup configuration error:'), `Expected clear startup error on stderr, got: ${cliStderr}`);
    assert.ok(cliStderr.includes('JWT_SECRET'), `Expected JWT_SECRET in stderr: ${cliStderr}`);
    assert.ok(cliStderr.includes('CORS_ORIGIN'), `Expected CORS_ORIGIN in stderr: ${cliStderr}`);
    assert.ok(!cliStderr.includes('at validateProductionConfig'), `Must not leak stack traces in stderr: ${cliStderr}`);
    for (const secretVal of Object.values(cliSecrets)) {
        assert.ok(!cliStderr.includes(secretVal) && !cliStdout.includes(secretVal), 'Must never print test secret values');
    }

    const venvPython = path.join(rootDir, 'ai-service', 'venv', 'Scripts', 'python.exe');
    const pythonExe = process.env.PYTHON_PATH || (fs.existsSync(venvPython) ? venvPython : 'python');

    const pyMissingToken = spawnSync(pythonExe, ['-c', 'import app'], {
        cwd: path.join(rootDir, 'ai-service'),
        env: { ...process.env, APP_ENV: 'production', NODE_ENV: 'production', AI_SERVICE_TOKEN: '' },
        encoding: 'utf8'
    });
    assert.notStrictEqual(pyMissingToken.status, 0, 'FastAPI production startup without AI_SERVICE_TOKEN must fail');
    assert.ok((pyMissingToken.stderr || '').includes('AI_SERVICE_TOKEN'));

    const pyValidToken = spawnSync(pythonExe, ['-c', 'import app'], {
        cwd: path.join(rootDir, 'ai-service'),
        env: { ...process.env, APP_ENV: 'production', NODE_ENV: 'production', AI_SERVICE_TOKEN: 'prod_test_ai_token_1234567890' },
        encoding: 'utf8'
    });
    assert.strictEqual(pyValidToken.status, 0, `FastAPI production startup with token must pass: ${pyValidToken.stderr}`);

    console.log('8. Production Configuration Validation (Node & FastAPI): PASS');

    console.log('\n==================================================');
    console.log('ALL AUDIT REGRESSION TESTS PASSED! ✅');
    console.log('==================================================');
}

run().catch(err => {
    console.error('Audit regression test failed:', err);
    process.exit(1);
});
