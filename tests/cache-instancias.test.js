import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

function worker(file, scope, nombres) {
    const eventos = new Map();
    const cacheados = [];
    const contexto = {
        URL,
        self: { registration: { scope }, location: new URL(scope + 'sw.js'),
            addEventListener: (tipo, fn) => eventos.set(tipo, fn),
            skipWaiting: () => Promise.resolve(), clients: { claim: () => Promise.resolve() } },
        caches: {
            keys: async () => [...nombres],
            delete: async (nombre) => nombres.delete(nombre),
            open: async (nombre) => {
                nombres.add(nombre);
                return { addAll: async (rutas) => cacheados.push(...rutas.map(r => new URL(r, scope).pathname)) };
            },
        },
    };
    vm.runInNewContext(readFileSync(new URL('../' + file, import.meta.url), 'utf8'), contexto);
    return { async ejecutar(tipo) {
        let espera;
        eventos.get(tipo)({ waitUntil: (p) => { espera = p; } });
        await espera;
    }, cacheados };
}

test('cada SW limpia únicamente versiones propias y conserva la otra edición y cachés ajenas', async () => {
    const nombres = new Set(['otra-aplicacion-ficticia', 'gastos-v17',
        'gastos-/splitwise/-gastos-v17', 'gastos-/splitwise/pilar_dani/-gastos-v17']);
    const raiz = worker('sw.js', 'https://example.invalid/splitwise/', nombres);
    await raiz.ejecutar('install'); await raiz.ejecutar('activate');
    assert.ok(nombres.has('otra-aplicacion-ficticia'));
    assert.ok(nombres.has('gastos-v17'), 'la caché antigua sin origen acreditado no se purga');
    assert.ok(nombres.has('gastos-/splitwise/pilar_dani/-gastos-v17'));
    assert.ok(!nombres.has('gastos-/splitwise/-gastos-v17'));
    const segunda = worker('pilar_dani/sw.js', 'https://example.invalid/splitwise/pilar_dani/', nombres);
    await segunda.ejecutar('install'); await segunda.ejecutar('activate');
    assert.ok(nombres.has('gastos-/splitwise/-gastos-v18'));
    assert.ok(nombres.has('gastos-/splitwise/pilar_dani/-gastos-v18'));
    assert.ok(nombres.has('otra-aplicacion-ficticia'));
});

test('la segunda PWA precachea su propio manifiesto', async () => {
    const segunda = worker('pilar_dani/sw.js', 'https://example.invalid/splitwise/pilar_dani/', new Set());
    await segunda.ejecutar('install');
    assert.ok(segunda.cacheados.includes('/splitwise/pilar_dani/manifest.json'));
    assert.ok(!segunda.cacheados.includes('/splitwise/manifest.json'));
});
