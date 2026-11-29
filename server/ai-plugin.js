// Vite-плагин: прокси к ИИ для окна чата слоя (src/ai-chat.ts).
// Токен и адрес API берутся из ~/.claude/settings.json (env.ANTHROPIC_AUTH_TOKEN / ANTHROPIC_BASE_URL)
// при каждом запросе — в коде и в браузере ключ не появляется, в лог не пишется.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DEFAULT_MODEL = 'glm-5.3';

function claudeEnv() {
    const file = path.join(os.homedir(), '.claude', 'settings.json');
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    const env = raw.env || {};
    if (!env.ANTHROPIC_AUTH_TOKEN || !env.ANTHROPIC_BASE_URL) {
        throw new Error(`В ${file} нет env.ANTHROPIC_AUTH_TOKEN / ANTHROPIC_BASE_URL`);
    }
    return { token: env.ANTHROPIC_AUTH_TOKEN, base: env.ANTHROPIC_BASE_URL.replace(/\/$/, '') };
}

const readJson = (req, limit = 256 * 1024) => new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > limit) { reject(new Error('Слишком большой запрос')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch (e) { reject(new Error('Некорректный JSON')); } });
    req.on('error', reject);
});

export function midianoAi() {
    return {
        name: 'midiano-ai',
        configureServer(server) {
            server.middlewares.use(async (req, res, next) => {
                if (req.method !== 'POST' || !/\/api\/ai\/?$/.test(req.url || '')) return next();
                res.setHeader('Cache-Control', 'no-store');
                try {
                    const { token, base } = claudeEnv();
                    const body = await readJson(req);
                    const upstream = await fetch(`${base}/v1/messages`, {
                        method: 'POST',
                        headers: {
                            'content-type': 'application/json',
                            'anthropic-version': '2023-06-01',
                            'x-api-key': token,
                            'authorization': `Bearer ${token}`,
                        },
                        body: JSON.stringify({
                            model: body.model || DEFAULT_MODEL,
                            max_tokens: body.max_tokens || 4096,
                            system: body.system,
                            messages: body.messages,
                            stream: true,
                            thinking: { type: 'disabled' }, // без рассуждений: ответ быстрее и укладывается в max_tokens
                        }),
                    });
                    if (!upstream.ok) {
                        const text = await upstream.text();
                        res.statusCode = upstream.status; res.setHeader('content-type', 'text/plain; charset=utf-8');
                        res.end(`ИИ API ${upstream.status}: ${text.slice(0, 500)}`);
                        return;
                    }
                    res.statusCode = 200; res.setHeader('content-type', 'text/event-stream; charset=utf-8');
                    for await (const chunk of upstream.body) res.write(chunk);
                    res.end();
                } catch (e) {
                    res.statusCode = 500; res.setHeader('content-type', 'text/plain; charset=utf-8');
                    res.end(`Ошибка сервера ИИ: ${e.message}`);
                }
            });
        },
    };
}
