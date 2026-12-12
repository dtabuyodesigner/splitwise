// ============================================================
//  Almacenamiento local aislado por usuario
//
//  Corrige el riesgo R3: en el monolito original las claves
//  `gastos.cache`, `gastos.cola`, `gastos.grupo` y `gastos.visita` eran
//  globales al navegador, así que la cola pendiente de una cuenta podía
//  sincronizarse con la sesión de otra.
//
//  Esquema: gastos.v3.<proyecto>.<user_id>.<nombre>
//  El recuerdo de correo se aísla por proyecto y se usa ANTES de
//  saber quién entra, solo recuerda el último correo escrito.
//
//  El almacén se inyecta (por defecto `localStorage`) para poder probarlo.
// ============================================================

import { ID_PROYECTO } from './config.js';

export const PREFIJO = 'gastos.v3';
export const CLAVE_CORREO = PREFIJO + '.' + ID_PROYECTO + '.correo';

/** Claves del esquema antiguo, sin dueño conocido. */
export const CLAVES_HEREDADAS = [
    'gastos.cache', 'gastos.cola', 'gastos.grupo', 'gastos.visita',
];

const NOMBRES = ['cache', 'cola', 'grupo', 'visita'];

/** Almacén de respaldo en memoria: navegadores en modo privado, Node, etc. */
export function almacenEnMemoria(inicial = {}) {
    const datos = new Map(Object.entries(inicial));
    return {
        getItem: (k) => (datos.has(k) ? datos.get(k) : null),
        setItem: (k, v) => { datos.set(k, String(v)); },
        removeItem: (k) => { datos.delete(k); },
        key: (i) => [...datos.keys()][i] ?? null,
        get length() { return datos.size; },
    };
}

function almacenPorDefecto() {
    try {
        if (typeof localStorage !== 'undefined') {
            localStorage.setItem('gastos.prueba', '1');
            localStorage.removeItem('gastos.prueba');
            return localStorage;
        }
    } catch { /* modo privado o cookies bloqueadas */ }
    return almacenEnMemoria();
}

export function crearAlmacen(userId, almacen = almacenPorDefecto(), proyecto = ID_PROYECTO) {
    if (!userId) throw new Error('crearAlmacen necesita un user_id');
    if (!proyecto) throw new Error('crearAlmacen necesita un proyecto');
    const clave = (nombre) => PREFIJO + '.' + encodeURIComponent(proyecto) + '.' + encodeURIComponent(userId) + '.' + nombre;

    return {
        userId,
        proyecto,
        clave,

        leer(nombre, porDefecto = null) {
            try {
                const bruto = almacen.getItem(clave(nombre));
                return bruto == null ? porDefecto : JSON.parse(bruto);
            } catch {
                return porDefecto;
            }
        },

        escribir(nombre, valor) {
            try {
                almacen.setItem(clave(nombre), JSON.stringify(valor));
                return true;
            } catch {
                // Cuota agotada o almacenamiento bloqueado: no es motivo para
                // romper la app, pero tampoco se finge que se ha guardado.
                return false;
            }
        },

        borrar(nombre) {
            try { almacen.removeItem(clave(nombre)); } catch { /* nada que hacer */ }
        },

        /** Borra todo lo de ESTE usuario. No toca lo de nadie más. */
        limpiar() {
            for (const n of NOMBRES) this.borrar(n);
        },
    };
}

/** Todas las claves presentes, para inspección y limpieza. */
function todasLasClaves(almacen) {
    const claves = [];
    try {
        for (let i = 0; i < almacen.length; i++) {
            const k = almacen.key(i);
            if (k != null) claves.push(k);
        }
    } catch { /* almacén sin enumeración */ }
    return claves;
}

/** Purga solo datos derivados ajenos de la misma edición; nunca pendientes. */
export function purgarOtrosUsuarios(userId, almacen = almacenPorDefecto(), proyecto = ID_PROYECTO) {
    if (!userId || !proyecto) return 0;
    const prefijo = PREFIJO + '.' + encodeURIComponent(proyecto) + '.';
    const propios = prefijo + encodeURIComponent(userId) + '.';
    let borradas = 0;
    for (const k of todasLasClaves(almacen)) {
        if (!k.startsWith(prefijo) || k.startsWith(propios)) continue;
        const nombre = k.slice(k.lastIndexOf('.') + 1);
        // Solo se purgan datos derivados de ESTA edición. Las colas se
        // conservan para que su cuenta pueda enviarlas al volver a entrar.
        if (['cache', 'grupo', 'visita'].includes(nombre)) {
            try { almacen.removeItem(k); borradas++; } catch { /* nada que hacer */ }
        }
    }
    return borradas;
}

/** Detecta colas heredadas sin destino acreditado y las conserva intactas. */
export function migrarDesdeEsquemaAntiguo(userId, almacen = almacenPorDefecto()) {
    // v1 no identifica dueño y v2 no identifica proyecto. No se puede
    // demostrar su destino usando la sesión de quien abre ahora la app.
    // Se retienen los bytes originales; no se adoptan ni se borran.
    const resultado = { adoptadas: 0, descartadas: [], revisionPendiente: false };
    if (!userId) return resultado;
    for (const clave of ['gastos.cola', 'gastos.v2.' + userId + '.cola']) {
        try {
            const bruto = almacen.getItem(clave);
            if (bruto == null) continue;
            let hayPendientes = true;
            try {
                const datos = JSON.parse(bruto);
                hayPendientes = !Array.isArray(datos) || datos.length > 0;
            } catch { /* ilegible: conservar y avisar */ }
            resultado.revisionPendiente ||= hayPendientes;
        } catch { resultado.revisionPendiente = true; }
    }
    return resultado;
}
