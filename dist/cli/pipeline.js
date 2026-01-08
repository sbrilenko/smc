#!/usr/bin/env node
import { spawn } from 'child_process';
import path from 'path';
import fs from 'fs';
function parseArgs() {
    const args = process.argv.slice(2);
    const opts = {
        symbol: 'BTCUSDT',
        interval: '15m',
        limit: 5000,
        port: 3001,
        check: 60,
        internalFilter: false,
        workers: 1,
        producer: true
    };
    for (let i = 0; i < args.length; i++) {
        const current = args[i];
        const next = args[i + 1];
        if ((current === '-s' || current === '--symbol') && next) {
            opts.symbol = next.toUpperCase();
            i++;
        }
        else if ((current === '-i' || current === '--interval') && next) {
            opts.interval = next;
            i++;
        }
        else if ((current === '-l' || current === '--limit') && next) {
            opts.limit = parseInt(next, 10);
            i++;
        }
        else if ((current === '-p' || current === '--port') && next) {
            opts.port = parseInt(next, 10);
            i++;
        }
        else if ((current === '-c' || current === '--check') && next) {
            opts.check = parseInt(next, 10);
            i++;
        }
        else if (current === '--internal-filter') {
            opts.internalFilter = true;
        }
        else if ((current === '-w' || current === '--workers') && next) {
            opts.workers = Math.max(1, parseInt(next, 10));
            i++;
        }
        else if (current === '--no-producer') {
            opts.producer = false;
        }
    }
    return opts;
}
function resolveTsx() {
    const bin = process.platform === 'win32' ? 'tsx.cmd' : 'tsx';
    const local = path.join(process.cwd(), 'node_modules', '.bin', bin);
    if (fs.existsSync(local)) {
        return { command: local, baseArgs: [] };
    }
    return { command: 'npx', baseArgs: ['tsx'] };
}
function prefixStream(stream, label) {
    let buffer = '';
    stream.on('data', chunk => {
        buffer += chunk.toString();
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() || '';
        for (const line of lines) {
            if (line.trim().length === 0)
                continue;
            console.log(`[${label}] ${line}`);
        }
    });
    stream.on('close', () => {
        if (buffer.trim().length > 0) {
            console.log(`[${label}] ${buffer}`);
        }
    });
}
async function main() {
    const opts = parseArgs();
    const runner = resolveTsx();
    console.log('────────────────────────────────────────────');
    console.log('  SMC Pipeline Runner');
    console.log('────────────────────────────────────────────');
    console.log(`Symbol:   ${opts.symbol}`);
    console.log(`Interval: ${opts.interval}`);
    console.log(`Limit:    ${opts.limit}`);
    console.log(`Port:     ${opts.port}`);
    console.log(`Check:    every ${opts.check}s`);
    console.log(`Workers:  ${opts.workers}`);
    console.log(`Producer: ${opts.producer ? 'ON' : 'OFF'}`);
    console.log(`Internal filter: ${opts.internalFilter ? 'ON' : 'OFF'}`);
    const processes = new Set();
    const spawnProcess = (label, file, extraArgs = []) => {
        const child = spawn(runner.command, [...runner.baseArgs, file, ...extraArgs], {
            stdio: ['ignore', 'pipe', 'pipe'],
            env: process.env
        });
        processes.add(child);
        prefixStream(child.stdout, label);
        prefixStream(child.stderr, `${label}!`);
        child.on('exit', code => {
            processes.delete(child);
            console.log(`[manager] ${label} exited with code ${code ?? 0}`);
        });
        child.on('error', err => {
            console.error(`[manager] Failed to start ${label}: ${err.message}`);
        });
    };
    if (opts.producer) {
        spawnProcess('producer', 'src/cli/candleProducer.ts', [
            '-s',
            opts.symbol,
            '-i',
            opts.interval,
            '-l',
            String(opts.limit),
            '-c',
            String(opts.check)
        ]);
    }
    const serverArgs = [
        'src/cli/server.ts',
        '-s',
        opts.symbol,
        '-i',
        opts.interval,
        '-l',
        String(opts.limit),
        '-p',
        String(opts.port),
        '-c',
        String(opts.check)
    ];
    if (opts.internalFilter)
        serverArgs.push('--internal-filter');
    spawnProcess('server', serverArgs[0], serverArgs.slice(1));
    for (let i = 0; i < opts.workers; i++) {
        spawnProcess(`worker-${i + 1}`, 'src/cli/recheckWorker.ts');
    }
    const shutdown = () => {
        console.log('\nStopping pipeline...');
        for (const proc of processes) {
            proc.kill('SIGINT');
        }
        process.exit(0);
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
}
main().catch(err => {
    console.error(`Pipeline runner failed: ${err.message}`);
    process.exit(1);
});
//# sourceMappingURL=pipeline.js.map