import test from 'node:test';
import assert from 'node:assert/strict';
import { crearAlmacen, almacenEnMemoria, purgarOtrosUsuarios, migrarDesdeEsquemaAntiguo } from '../js/almacen.js';
import { ColaOffline, TIPO } from '../js/offline-queue.js';
import { crearSupabaseFalso } from './ayudas/supabase-falso.mjs';

const persona = 'persona-ficticia';
const fila = { group_id: 'grupo-ficticio', paid_by: persona, amount: 12,
    description: 'Apunte ficticio', client_id: 'fixture-aislado' };

test('mismo usuario y grupo en dos proyectos no comparten persistencia ni entrega', async () => {
    const bruto = almacenEnMemoria();
    const alfa = crearAlmacen(persona, bruto, 'proyecto-alfa');
    const beta = crearAlmacen(persona, bruto, 'proyecto-beta');
    assert.notEqual(alfa.clave('cola'), beta.clave('cola'));
    const colaA = new ColaOffline({ almacen: alfa, userId: persona });
    colaA.encolar(TIPO.INSERTAR, 'expenses', fila);
    const sbB = crearSupabaseFalso();
    const colaB = new ColaOffline({ almacen: beta, userId: persona });
    await colaB.vaciar(sbB, { userIdSesion: persona });
    assert.equal(sbB.tablas.expenses.length, 0);
    assert.equal(alfa.leer('cola').length, 1);
    const sbA = crearSupabaseFalso();
    const recargada = new ColaOffline({ almacen: crearAlmacen(persona, bruto, 'proyecto-alfa'), userId: persona });
    await recargada.vaciar(sbA, { online: false, userIdSesion: persona });
    assert.equal(recargada.pendientes.length, 1);
    await recargada.vaciar(sbA, { online: true, userIdSesion: persona });
    await recargada.vaciar(sbA, { online: true, userIdSesion: persona });
    assert.equal(sbA.tablas.expenses.length, 1);
});

test('alternar cuentas preserva todas las colas y no purga datos de otro proyecto', () => {
    const bruto = almacenEnMemoria();
    const a = crearAlmacen(persona, bruto, 'proyecto-alfa');
    const otro = crearAlmacen(persona, bruto, 'proyecto-beta');
    a.escribir('cola', [fila]); a.escribir('cache', { ficticio: true });
    otro.escribir('cache', { otro: true });
    purgarOtrosUsuarios('persona-b', bruto, 'proyecto-alfa');
    assert.deepEqual(a.leer('cola'), [fila]);
    assert.equal(a.leer('cache'), null);
    assert.deepEqual(otro.leer('cache'), { otro: true });
});

test('colas v1 y v2 sin proyecto quedan intactas, avisadas y sin adopción', () => {
    const v1 = JSON.stringify([{ tabla: 'expenses', fila }]);
    const v2 = JSON.stringify([{ owner_user_id: persona, tipo: 'insertar', tabla: 'expenses', fila }]);
    const bruto = almacenEnMemoria({ 'gastos.cola': v1, ['gastos.v2.' + persona + '.cola']: v2 });
    const r = migrarDesdeEsquemaAntiguo(persona, bruto);
    assert.equal(r.adoptadas, 0);
    assert.equal(r.revisionPendiente, true);
    assert.equal(bruto.getItem('gastos.cola'), v1);
    assert.equal(bruto.getItem('gastos.v2.' + persona + '.cola'), v2);
    assert.equal(new ColaOffline({ almacen: crearAlmacen(persona, bruto), userId: persona }).longitud, 0);
    assert.equal(migrarDesdeEsquemaAntiguo(persona, bruto).revisionPendiente, true);
});

test('una cola antigua ilegible se conserva y exige revisión', () => {
    const bruto = almacenEnMemoria({ 'gastos.cola': 'fixture-no-json' });
    assert.equal(migrarDesdeEsquemaAntiguo(persona, bruto).revisionPendiente, true);
    assert.equal(bruto.getItem('gastos.cola'), 'fixture-no-json');
});

test('un vaciado iniciado se detiene si cambia el contexto de sesión', async () => {
    const bruto = almacenEnMemoria();
    const cola = new ColaOffline({ almacen: crearAlmacen(persona, bruto, 'proyecto-alfa'), userId: persona });
    cola.encolar(TIPO.INSERTAR, 'expenses', fila);
    let vigente = false;
    const sb = crearSupabaseFalso();
    await cola.vaciar(sb, { userIdSesion: persona, sesionVigente: () => vigente });
    assert.equal(sb.tablas.expenses.length, 0);
    assert.equal(cola.pendientes.length, 1);
});

test('no se entrega una cola sin usuario autenticado', async () => {
    const cola = new ColaOffline({ almacen: crearAlmacen(persona, almacenEnMemoria()), userId: persona });
    cola.encolar(TIPO.INSERTAR, 'expenses', fila);
    const sb = crearSupabaseFalso();
    await cola.vaciar(sb);
    assert.equal(sb.tablas.expenses.length, 0);
    assert.equal(cola.pendientes.length, 1);
});
