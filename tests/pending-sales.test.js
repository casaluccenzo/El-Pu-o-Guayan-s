// Cola de ventas pendientes (28/11/2026): una venta que no se pudo guardar en
// Supabase queda en este equipo, se reintenta sola y nunca va a cuarentena.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const store = {};
const localStorage = {
    getItem: k => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: k => { delete store[k]; },
    key: i => Object.keys(store)[i],
    get length() { return Object.keys(store).length; }
};

// Servidor falso: guarda filas por uuid; `down` simula internet caído.
const server = { rows: new Map(), down: false };
const fakeClient = {
    from: () => ({
        insert: async (payload) => {
            if (server.down) return { error: { message: 'Failed to fetch' } };
            const list = Array.isArray(payload) ? payload : [payload];
            if (list.some(r => server.rows.has(r.uuid))) {
                return { error: { code: '23505', message: 'duplicate key value violates unique constraint' } };
            }
            list.forEach(r => server.rows.set(r.uuid, r));
            return { error: null };
        }
    })
};

const toasts = [];
const window = {
    location: { port: '', search: '', hash: '', hostname: 'www.casalucenzo.com' },
    supabase: { createClient: () => fakeClient },
    UIManager: { showToast: (msg) => toasts.push(msg) },
    bcvRate: 100
};
const context = vm.createContext({ window, localStorage, console: { ...console, log() {}, warn() {}, error() {} }, setTimeout, clearTimeout, crypto: globalThis.crypto });
context.globalThis = context;

const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
vm.runInContext(read('js/storage.js'), context, { filename: 'storage.js' });
vm.runInContext(read('js/supabase.js'), context, { filename: 'supabase.js' });
vm.runInContext('client = window.supabase.createClient("u", "k");', context);

// Los objetos vienen de otro contexto (vm): comparar por JSON.
const same = (a, b) => assert.strictEqual(JSON.stringify(a), JSON.stringify(b));
const SM = window.SupabaseManager;
const ST = window.StorageManager;
const sale = (uuid) => ({ uuid, productId: 'mechada', name: 'Carne Mechada', price: 2.5, timestamp: '2026-11-28T23:19:17.944Z', cost: 1000 });

(async () => {
    // 1. Con internet: se guarda y la cola queda vacía.
    assert.strictEqual(await SM.insertSales([sale('a1'), sale('a2')]), true);
    assert.ok(server.rows.has('a1') && server.rows.has('a2'));
    assert.strictEqual(ST.loadPendingSales().length, 0);

    // 2. Sin internet: no se pierde, queda pendiente y avisa.
    server.down = true;
    assert.strictEqual(await SM.insertSales([sale('b1'), sale('b2')]), false);
    same(ST.loadPendingSales().map(s => s.uuid).sort(), ['b1', 'b2']);
    assert.ok(toasts.some(t => t.includes('se enviará sola')), 'avisa en pantalla');

    // 3. Sigue sin internet: el reintento no borra nada.
    let r = await SM.flushPendingSales();
    same([r.sent, r.remaining], [0, 2]);
    assert.strictEqual(ST.loadPendingSales().length, 2);

    // 4. Una venta pendiente que el usuario deshizo no se sube.
    ST.addDeletedSalesUuids(['b2']);

    // 5. Vuelve internet: sube lo pendiente con sus datos originales.
    server.down = false;
    r = await SM.flushPendingSales();
    same([r.sent, r.remaining], [1, 0]);
    assert.ok(server.rows.has('b1') && !server.rows.has('b2'));
    assert.strictEqual(server.rows.get('b1').timestamp, '2026-11-28T23:19:17.944Z', 'conserva la hora original');
    assert.strictEqual(server.rows.get('b1').cost_at_sale, 1000);
    assert.strictEqual(ST.loadPendingSales().length, 0);

    // 6. Reintento de algo que sí había llegado (respuesta perdida): cuenta
    //    como guardado, no se duplica ni se queda en la cola.
    ST.addPendingSales([sale('a1'), sale('c1')]);
    r = await SM.flushPendingSales();
    same([r.sent, r.remaining], [2, 0]);
    assert.ok(server.rows.has('c1'));
    assert.strictEqual(ST.loadPendingSales().length, 0);

    // 7. Cuarentena: lo que el servidor ya tiene se quita solo.
    ST.addQuarantinedSales([sale('a1'), sale('z9')], 'prueba');
    assert.strictEqual(ST.removeQuarantinedSalesByUuid(['a1', 'b1']), 1);
    same(ST.loadQuarantinedSales().map(q => q.sale.uuid), ['z9']);

    console.log('pending-sales.test.js: OK');
})().catch(e => { console.error(e); process.exit(1); });
