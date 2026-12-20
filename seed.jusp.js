// PROJECT=<id> TOKEN=<JWT> node seed.jusp.js [--dry]
const { PROJECT, TOKEN, BASE = 'http://localhost:6539', MODULE_URL = 'http://localhost:5173/midiano/module' } = process.env;
const dry = process.argv.includes('--dry');
const id = PROJECT || (dry && '<PROJECT>');

async function api(body) {
    const response = await fetch(new URL('/api', BASE), {
        method: 'POST',
        headers: { 'content-type': 'application/json', token: TOKEN, authorization: `Bearer ${TOKEN}` },
        body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const result = await response.json();
    if (result.errors && Object.keys(result.errors).length) throw new Error(JSON.stringify(result.errors));
    return result;
}

async function seed() {
    if (!dry && (!id || !TOKEN)) throw new Error('Нужны PROJECT и TOKEN');
    const now = new Date().toISOString();
    const page = {
        id, type: 'page', $create: true, createdAt: now, updatedAt: now,
        text: [{ $set: [null] }],
        entities: [{ $set: [{ type: 'module', url: MODULE_URL, app: 'midiano' }, { type: 'project', id }] }],
    };
    const settings = { showHomeWhenEmpty: true };
    if (dry) return console.log(JSON.stringify({ page, settings }, null, 2));

    const { body } = await api({ filters: {
        project: [{ id }],
        entity: [{ id }, { entities: { $contains: [{ type: 'project', id }] } }],
    } });
    const project = body?.project?.[id];
    if (!project || !body.$answered?.some(row => row.model === 'entity' && row.filter?.id === id)) throw new Error('Не удалось проверить проект и его страницы');
    const current = body.entity?.[id];
    if (current && (current.type !== 'page' || !current.entities?.some(item => item.type === 'module' && item.url === MODULE_URL)))
        throw new Error('Главная уже занята. Изменения не внесены.');
    if (!current) {
        const { done } = await api({ actions: { entity: { [id]: page } } });
        if (!done?.some(row => row.model === 'entity' && row.id === id && row.to?.type === 'page'))
            throw new Error('Создание главной не подтверждено');
    }
    if (!project.data?.showHomeWhenEmpty) {
        const data = [{ $set: { ...project.data, ...settings } }];
        const { done } = await api({ actions: { project: { [id]: { id, data, updatedAt: now } } } });
        if (!done?.some(row => row.model === 'project' && row.id === id && row.to?.data?.showHomeWhenEmpty))
            throw new Error('Изменение настроек не подтверждено');
    }
    console.log(`${BASE}/${id}`);
}

seed().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
});
