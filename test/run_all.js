const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');

const rootDir = path.resolve(__dirname, '..');
const mongodPath = process.env.MONGOD_PATH || 'C:\\Program Files\\MongoDB\\Server\\8.3\\bin\\mongod.exe';
const pythonPath = process.env.PYTHON_PATH || (
    fs.existsSync(path.join(rootDir, 'ai-service', 'venv', 'Scripts', 'python.exe'))
        ? path.join(rootDir, 'ai-service', 'venv', 'Scripts', 'python.exe')
        : 'python'
);

function waitForHttp(url, timeoutMs = 20000) {
    const start = Date.now();
    return new Promise((resolve, reject) => {
        const attempt = () => {
            http.get(url, res => {
                res.resume();
                if (res.statusCode >= 200 && res.statusCode < 500) return resolve();
                retry();
            }).on('error', retry);
        };
        const retry = () => {
            if (Date.now() - start > timeoutMs) {
                return reject(new Error(`Timed out waiting for ${url}`));
            }
            setTimeout(attempt, 300);
        };
        attempt();
    });
}

function runScript(scriptRelPath, env) {
    return new Promise((resolve, reject) => {
        console.log(`\n>>> Running ${scriptRelPath} ...`);
        const child = spawn(process.execPath, [path.join(rootDir, scriptRelPath)], {
            cwd: rootDir,
            env,
            stdio: 'inherit'
        });
        child.on('exit', code => {
            if (code === 0) resolve();
            else reject(new Error(`${scriptRelPath} exited with code ${code}`));
        });
        child.on('error', reject);
    });
}

function stopProcess(proc) {
    return new Promise(resolve => {
        if (!proc || proc.exitCode !== null) return resolve();
        const timer = setTimeout(() => {
            try { proc.kill('SIGKILL'); } catch (_) {}
            resolve();
        }, 2000);
        proc.once('exit', () => {
            clearTimeout(timer);
            resolve();
        });
        try { proc.kill('SIGTERM'); } catch (_) {
            clearTimeout(timer);
            resolve();
        }
    });
}

async function main() {
    if (process.env.TEST_SERVER_URL) {
        const env = { ...process.env };
        await runScript('test_security_isolation.js', env);
        await runScript('test_transaction_type.js', env);
        await runScript('test_ai_evaluation.js', env);
        await runScript('test/test_audit_regressions.js', env);
        return;
    }

    if (!fs.existsSync(mongodPath)) {
        throw new Error(`mongod.exe not found at ${mongodPath}. Set TEST_SERVER_URL or MONGOD_PATH.`);
    }

    const mongoPort = 27099;
    const aiPort = 8099;
    const nodePort = 3099;
    const nodePortAudit = 3100;
    const aiToken = 'isolated_test_ai_token_1234567890';
    const tempDbDir = fs.mkdtempSync(path.join(rootDir, 'test', '.tmp-mongo-'));
    let mongod = null;
    let uvicorn = null;
    let nodeServer = null;
    let auditServer = null;

    const startNode = async (port) => {
        const nodeEnv = {
            ...process.env,
            NODE_ENV: 'test',
            PORT: String(port),
            MONGODB_URI: `mongodb://127.0.0.1:${mongoPort}/expenseTrackerTest`,
            JWT_SECRET: 'isolated_test_jwt_secret_1234567890',
            TRUST_PROXY: '1',
            AI_SERVICE_TOKEN: aiToken,
            AI_SERVICE_URL: `http://127.0.0.1:${aiPort}/predict`,
            AI_SMS_URL: `http://127.0.0.1:${aiPort}/parse-sms`,
            AI_ANOMALY_URL: `http://127.0.0.1:${aiPort}/detect-anomalies`,
            AI_FORECAST_URL: `http://127.0.0.1:${aiPort}/predict-spending`,
            AI_INSIGHT_URL: `http://127.0.0.1:${aiPort}/generate-insights`
        };
        console.log(`Starting isolated Express backend on port ${port}...`);
        const proc = spawn(process.execPath, ['app.js'], {
            cwd: rootDir,
            env: nodeEnv,
            stdio: 'inherit'
        });
        await waitForHttp(`http://127.0.0.1:${port}/health`, 25000);
        return proc;
    };

    try {
        console.log(`Starting isolated MongoDB on port ${mongoPort}...`);
        mongod = spawn(mongodPath, ['--dbpath', tempDbDir, '--port', String(mongoPort), '--bind_ip', '127.0.0.1'], {
            stdio: 'ignore'
        });

        const aiEnv = {
            ...process.env,
            AI_SERVICE_TOKEN: aiToken
        };
        console.log(`Starting isolated Python AI service on port ${aiPort}...`);
        uvicorn = spawn(pythonPath, ['-m', 'uvicorn', 'app:app', '--host', '127.0.0.1', '--port', String(aiPort)], {
            cwd: path.join(rootDir, 'ai-service'),
            env: aiEnv,
            stdio: 'inherit'
        });

        await waitForHttp(`http://127.0.0.1:${aiPort}/`, 25000);

        nodeServer = await startNode(nodePort);

        const baseTestEnv = {
            ...process.env,
            TEST_AI_BASE_URL: `http://127.0.0.1:${aiPort}`,
            AI_FORECAST_URL: `http://127.0.0.1:${aiPort}/predict-spending`,
            AI_SERVICE_TOKEN: aiToken,
            TEST_JWT_SECRET: 'isolated_test_jwt_secret_1234567890'
        };

        await runScript('test_security_isolation.js', { ...baseTestEnv, TEST_SERVER_URL: `http://127.0.0.1:${nodePort}` });
        await runScript('test_transaction_type.js', { ...baseTestEnv, TEST_SERVER_URL: `http://127.0.0.1:${nodePort}` });
        await runScript('test_ai_evaluation.js', { ...baseTestEnv, TEST_SERVER_URL: `http://127.0.0.1:${nodePort}` });

        await stopProcess(nodeServer);
        nodeServer = null;

        auditServer = await startNode(nodePortAudit);
        await runScript('test/test_audit_regressions.js', { ...baseTestEnv, TEST_SERVER_URL: `http://127.0.0.1:${nodePortAudit}` });
        await stopProcess(auditServer);
        auditServer = null;

        await runScript('test/test_ai_coldstart.js', {
            ...process.env,
            MONGODB_URI: `mongodb://127.0.0.1:${mongoPort}/expenseTrackerColdStartTest`
        });

        console.log('\nALL TEST SUITES COMPLETED SUCCESSFULLY.');
    } finally {
        await Promise.all([
            stopProcess(auditServer),
            stopProcess(nodeServer),
            stopProcess(uvicorn),
            stopProcess(mongod)
        ]);
        try { fs.rmSync(tempDbDir, { recursive: true, force: true }); } catch (_) {}
    }
}

main().catch(err => {
    console.error('Test runner failed:', err);
    process.exitCode = 1;
});
