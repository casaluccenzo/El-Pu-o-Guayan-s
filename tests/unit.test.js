if (typeof global.window === 'undefined') {
    global.window = {
        addEventListener: () => {},
        location: { reload: () => {} },
        UI: { showToast: () => {} },
        UIManager: { showToast: () => {} },
        SupabaseManager: { isConfigured: () => false }
    };
} else {
    global.window.UI = { showToast: () => {} };
    global.window.UIManager = { showToast: () => {} };
    global.window.SupabaseManager = { isConfigured: () => false };
}
global.UIManager = { showToast: () => {} };
global.SupabaseManager = { isConfigured: () => false };
if (typeof global.document === 'undefined') {
    global.document = {
        addEventListener: () => {},
        getElementById: () => null,
        querySelector: () => null,
        querySelectorAll: () => []
    };
}
if (typeof global.localStorage === 'undefined') {
    global.localStorage = {
        getItem: () => null,
        setItem: () => {},
        removeItem: () => {}
    };
}
// Node exposes a global `navigator` from v21 on, but CI pins Node 20, where it
// does not exist -- so app code that reads it (triggerHaptic does `'vibrate' in
// navigator`, and handleUserLogin calls it on the failed-login path) threw
// "navigator is not defined" only on CI. Mock it like the other browser globals
// above instead of relying on whatever the local Node version happens to have.
if (typeof global.navigator === 'undefined') {
    global.navigator = { onLine: true };
}

const assert = require('assert');
const crypto = require('crypto');
const { calculateTotals, validateStockAdjustment, checkRolePermission, handleUserLogin, applyStockLoad, applyStockCount, resolveVitrinaCapacity, bcvRateChangedEnough, saleUsdPrice, cartKeyOf } = require('../js/app');
const Combos = require('../js/combos');
const waWebhookHandler = require('../api/whatsapp-webhook');
const tgWebhookHandler = require('../api/telegram-webhook');
const {
    WEEKDAY_LABELS,
    getWeekdayPattern,
    compareVsWeekdayAverage,
    getFlavorRanking,
    getDailyPrepRecommendation,
    getRecentTrend,
    getUpcomingProjection,
    buildPerformanceInsights,
    estimateProductionCost: getEstimate,
    aggregatePnl,
    aggregateRentabilidad,
    computeReparto,
    splitRepartoBases,
    fixedExpensesTotal,
    buildSociosResumen,
    productCostBs
} = require('../js/analytics');

// Setup mock environment variables for unit testing
process.env.WHATSAPP_BOT_ENABLED = 'true';
process.env.WHATSAPP_VERIFY_TOKEN = 'test_verify_token';
process.env.WHATSAPP_APP_SECRET = 'test_app_secret';
process.env.WHATSAPP_ADMIN_PHONE = '584141234567';
process.env.TELEGRAM_BOT_ENABLED = 'true';
process.env.TELEGRAM_WEBHOOK_SECRET = 'test_tg_secret';
process.env.TELEGRAM_ADMIN_ID = '999888777';

// Simple mock req/res helper for testing serverless functions in Node
function createMockReqRes(method, query = {}, body = {}, headers = {}) {
    const rawBodyStr = typeof body === 'string' ? body : JSON.stringify(body);
    const hmac = crypto.createHmac('sha256', process.env.WHATSAPP_APP_SECRET).update(rawBodyStr).digest('hex');

    const req = {
        method,
        query,
        body: rawBodyStr,
        headers: {
            'x-hub-signature-256': `sha256=${hmac}`,
            ...headers
        }
    };

    let statusCode = 200;
    let responseData = null;

    const res = {
        status(code) {
            statusCode = code;
            return this;
        },
        send(data) {
            responseData = data;
            return this;
        },
        json(data) {
            responseData = data;
            return this;
        },
        getStatusCode() { return statusCode; },
        getData() { return responseData; }
    };

    return { req, res };
}

// Mock req/res helper for the Telegram webhook (secret-token auth, not HMAC)
function createMockTelegramReqRes(body = {}, headers = {}) {
    const req = {
        method: 'POST',
        body,
        headers: {
            'x-telegram-bot-api-secret-token': process.env.TELEGRAM_WEBHOOK_SECRET,
            ...headers
        }
    };

    let statusCode = 200;
    let responseData = null;

    const res = {
        status(code) { statusCode = code; return this; },
        send(data) { responseData = data; return this; },
        json(data) { responseData = data; return this; },
        getStatusCode() { return statusCode; },
        getData() { return responseData; }
    };

    return { req, res };
}

// Unit Tests for Core Business Functions
function runCoreUnitTests() {
    console.log("🧪 Running Casa Lucenzo Unit Tests (Importing REAL application code)...\n");

    // 1. Math Calculation Tests
    const totals = calculateTotals([{ price: 5.00 }, { price: 2.20 }], [{ amount: 1.20 }]);
    assert.strictEqual(totals.totalSales, 7.20, "REAL calculateTotals: Total sales calculation should equal $7.20");
    assert.strictEqual(totals.totalExpenses, 1.20, "REAL calculateTotals: Total expenses calculation should equal $1.20");
    assert.strictEqual(totals.netCash, 6.00, "REAL calculateTotals: Net cash calculation should equal $6.00");
    console.log("✅ TEST PASSED: REAL calculateTotals: Total sales calculation should equal $7.20");
    console.log("✅ TEST PASSED: REAL calculateTotals: Total expenses calculation should equal $1.20");
    console.log("✅ TEST PASSED: REAL calculateTotals: Net cash calculation should equal $6.00");

    // 1b. A day that spent more than it sold must report the loss, not $0.00.
    const lossTotals = calculateTotals([{ price: 10.00 }], [{ amount: 25.50 }]);
    assert.strictEqual(lossTotals.netCash, -15.50, "REAL calculateTotals: A loss day must report negative net cash, not be floored at 0");
    console.log("✅ TEST PASSED: REAL calculateTotals: A loss day must report negative net cash, not be floored at 0");

    // 1c. Adding the same product repeatedly must bill every unit. `quantity`
    // is what checkout counts rows off, so it has to track `qty`.
    const { addToCart } = require('../js/sales');
    let cart = addToCart([], { id: 'pollo', name: 'Pollo', price: 1.98 });
    cart = addToCart(cart, { id: 'pollo', name: 'Pollo', price: 1.98 });
    cart = addToCart(cart, { id: 'pollo', name: 'Pollo', price: 1.98 });
    assert.strictEqual(cart.length, 1, "REAL addToCart: Repeated adds of one product stay a single cart line");
    assert.strictEqual(cart[0].quantity, 3, "REAL addToCart: `quantity` must reach 3 -- checkout bills off this field");
    assert.strictEqual(cart[0].qty, 3, "REAL addToCart: `qty` must stay in step with `quantity`");
    console.log("✅ TEST PASSED: REAL addToCart: Repeated adds of one product stay a single cart line");
    console.log("✅ TEST PASSED: REAL addToCart: `quantity` must reach 3 -- checkout bills off this field");
    console.log("✅ TEST PASSED: REAL addToCart: `qty` must stay in step with `quantity`");

    // 2. Inventory Stock Validation Tests
    const adjPass = validateStockAdjustment(5, 1);
    assert.strictEqual(adjPass.allowed, true, "REAL validateStockAdjustment: Adding stock to 5 by 1 should be allowed");
    assert.strictEqual(adjPass.newStock, 6, "REAL validateStockAdjustment: Adding stock to 5 by 1 should result in 6");
    const adjFail = validateStockAdjustment(0, -1);
    assert.strictEqual(adjFail.allowed, false, "REAL validateStockAdjustment: Decreasing 0 stock should be blocked");
    console.log("✅ TEST PASSED: REAL validateStockAdjustment: Adding stock to 5 by 1 should result in 6");
    console.log("✅ TEST PASSED: REAL validateStockAdjustment: Selling item with 0 stock should be blocked");

    // 2b. Daily stock load: `initial_stock` is the day's baseline and every
    // "vendidos reales" figure is `initial_stock - stock`, so a load must move
    // both or the day's totals silently collapse to zero.
    const fresh = { id: 'mechada', stock: 0, max: 0, initial_stock: 0, price: 1.98 };

    applyStockLoad(fresh, 20);
    assert.strictEqual(fresh.stock, 20, "REAL applyStockLoad: Loading 20 into an empty vitrina leaves 20 on the shelf");
    assert.strictEqual(fresh.initial_stock, 20, "REAL applyStockLoad: Loading 20 raises the day's baseline to 20");
    assert.strictEqual(fresh.max, 20, "REAL applyStockLoad: Capacity follows the load");

    // Sell 8, then load a second batch of 10 mid-morning.
    fresh.stock -= 8;
    applyStockLoad(fresh, 10);
    assert.strictEqual(fresh.initial_stock, 30, "REAL applyStockLoad: A second batch adds to the baseline instead of replacing it");
    assert.strictEqual(fresh.initial_stock - fresh.stock, 8, "REAL applyStockLoad: Reported sales survive a mid-day reload (8 sold)");

    // Capacity must never accumulate on its own -- that is what kept telling
    // Cocina to cook batches nobody had loaded.
    // 8 were already sold when the second batch arrived, so the shelf never
    // held all 30 at once: capacity is the high-water mark (22), not the total.
    assert.strictEqual(resolveVitrinaCapacity(fresh), 22, "REAL resolveVitrinaCapacity: Capacity is the shelf high-water mark, not the day's total");
    applyStockLoad(fresh, 0);
    assert.strictEqual(fresh.max, 22, "REAL applyStockLoad: A zero load is a no-op, not a capacity bump");
    assert.strictEqual(applyStockLoad(fresh, -5), false, "REAL applyStockLoad: A negative load is rejected outright");

    // A recount downward is a physical correction: the baseline holds so the
    // missing pieces surface in the Conciliación instead of vanishing.
    const recount = { id: 'queso', stock: 10, max: 10, initial_stock: 10 };
    applyStockCount(recount, 6);
    assert.strictEqual(recount.stock, 6, "REAL applyStockCount: Recounting down sets the physical stock");
    assert.strictEqual(recount.initial_stock, 10, "REAL applyStockCount: Recounting down leaves the day's baseline intact");
    assert.strictEqual(recount.initial_stock - recount.stock, 4, "REAL applyStockCount: The 4 unaccounted pieces stay visible as sales/faltantes");

    // Typing a higher number into the edit modal is how a batch gets loaded.
    applyStockCount(recount, 16);
    assert.strictEqual(recount.initial_stock, 20, "REAL applyStockCount: Recounting up loads the difference into the baseline");
    console.log("✅ TEST PASSED: REAL applyStockLoad: Daily stock load keeps stock and baseline in sync");
    console.log("✅ TEST PASSED: REAL applyStockLoad: Mid-day reload preserves the day's real sales figure");
    console.log("✅ TEST PASSED: REAL applyStockLoad: Vitrina capacity never accumulates on its own");
    console.log("✅ TEST PASSED: REAL applyStockCount: Downward recount keeps missing pieces visible");
    console.log("✅ TEST PASSED: REAL applyStockCount: Upward recount is treated as a load");

    // 3. RBAC Role-Based Access Control Tests
    assert.strictEqual(checkRolePermission('admin', 'day_close'), true, "REAL checkRolePermission: Admin should have permission for Day Close");
    assert.strictEqual(checkRolePermission('ventas', 'day_close'), false, "REAL checkRolePermission: Ventas should NOT have permission for Day Close");
    assert.strictEqual(checkRolePermission('cocina', 'pos'), false, "REAL checkRolePermission: Cocina should NOT have permission for POS register");
    console.log("✅ TEST PASSED: REAL checkRolePermission: Admin should have permission for Day Close");
    console.log("✅ TEST PASSED: REAL checkRolePermission: Ventas should NOT have permission for Day Close");
    console.log("✅ TEST PASSED: REAL checkRolePermission: Cocina should NOT have permission for POS register");

    // 4. BCV rate change guard -- fetchBcvRate polls every 6h + on focus, and the
    // background config read runs on every re-sync. Without this guard each poll
    // that found the SAME published rate still wrote app_config (fanning out over
    // realtime to every device) and ran a full renderAllViews(). That constant
    // churn is what made the till feel slow. The guard must only report a real move.
    assert.strictEqual(bcvRateChangedEnough(732.48, 732.48), false, "REAL bcvRateChangedEnough: identical rate is not a change");
    assert.strictEqual(bcvRateChangedEnough(794.9917, 794.9950), false, "REAL bcvRateChangedEnough: sub-céntimo provider drift is not a change");
    assert.strictEqual(bcvRateChangedEnough(794.99, 795.10), true, "REAL bcvRateChangedEnough: a real rate move is a change");
    assert.strictEqual(bcvRateChangedEnough(732.48, 0), false, "REAL bcvRateChangedEnough: a failed fetch (0) never counts as a change");
    assert.strictEqual(bcvRateChangedEnough(0, 795.10), true, "REAL bcvRateChangedEnough: first real rate over an unset baseline is a change");
    console.log("✅ TEST PASSED: REAL bcvRateChangedEnough: only a real rate move triggers sync + re-render");

    // 5. Fixed bolívar price -- a product with price_bs charges exactly that in
    // Bs at any rate, and products.price (dollars) is never what moves.
    const pastel = { id: 'pollo', price: 2.5, price_bs: 2200 };
    const usdToday = saleUsdPrice(pastel, 884.7496);
    assert.strictEqual((usdToday * 884.7496).toFixed(2), '2200.00', "REAL saleUsdPrice: Bs 2.200 fijo cobra Bs 2.200 a la tasa de hoy");
    assert.strictEqual((saleUsdPrice(pastel, 1000) * 1000).toFixed(2), '2200.00', "REAL saleUsdPrice: sigue en Bs 2.200 si sube la tasa");
    assert.strictEqual((10 * saleUsdPrice(pastel, 931.17) * 931.17).toFixed(2), '22000.00', "REAL saleUsdPrice: 10 pasteles suman Bs 22.000 exactos");
    assert.strictEqual(pastel.price, 2.5, "REAL saleUsdPrice: nunca toca products.price");
    assert.strictEqual(saleUsdPrice({ price: 1.2, price_bs: null }, 884.7496), 1.2, "REAL saleUsdPrice: sin precio fijo cobra el precio en dólares");
    assert.strictEqual(saleUsdPrice(pastel, 0), 2.5, "REAL saleUsdPrice: sin tasa válida cae al precio en dólares");
    console.log("✅ TEST PASSED: REAL saleUsdPrice: precio fijo en Bs sin tocar el precio en dólares");

    // 6. Promo martes/miércoles y combos (js/combos.js), en hora de Caracas.
    const pollo = { id: 'pollo', category: 'pastelitos', price: 2.5, price_bs: 2200 };
    const lunes = new Date('2026-10-26T15:00:00Z');      // lunes 11:00 en Caracas
    const martes = new Date('2026-10-27T15:00:00Z');     // martes 11:00
    const miercolesNoche = new Date('2026-10-29T03:30:00Z'); // miércoles 23:30 en Caracas (jueves en UTC)
    assert.strictEqual(Combos.fixedBsPrice(pollo, lunes), 2200, "REAL Combos: lunes el pastel va a Bs 2.200");
    assert.strictEqual(Combos.fixedBsPrice(pollo, martes), 2200, "REAL Combos: martes el pastel SUELTO sigue a Bs 2.200");
    assert.strictEqual(Combos.comboPastelBsPrice(pollo, lunes), 2200, "REAL Combos: lunes el pastel del combo va a Bs 2.200");
    assert.strictEqual(Combos.comboPastelBsPrice(pollo, martes), 2000, "REAL Combos: martes el pastel del combo va a Bs 2.000");
    assert.strictEqual(Combos.comboPastelBsPrice(pollo, miercolesNoche), 2000, "REAL Combos: el día se cuenta en hora de Caracas");
    assert.strictEqual(Combos.fixedBsPrice({ category: 'pastelitos', price: 2.5 }, martes), 0, "REAL Combos: sin precio fijo no hay promo");
    assert.strictEqual(Combos.fixedBsPrice({ category: 'bebidas', price_bs: 900 }, martes), 900, "REAL Combos: la promo es solo del pastel");
    assert.strictEqual((saleUsdPrice(pollo, 884.7496, martes) * 884.7496).toFixed(2), '2200.00', "REAL saleUsdPrice: martes el suelto cobra Bs 2.200 exactos");
    const byId = id => Combos.COMBOS.find(c => c.id === id);
    assert.strictEqual(Combos.comboBsToday(byId('clasico'), pollo, lunes), 3000, "REAL Combos: Clásico Bs 3.000");
    assert.strictEqual(Combos.comboBsToday(byId('mananero'), pollo, lunes), 2700, "REAL Combos: Mañanero Bs 2.700");
    assert.strictEqual(Combos.comboBsToday(byId('pana'), pollo, lunes), 5000, "REAL Combos: Pana Bs 5.000");
    Combos.COMBOS.forEach(c => assert.strictEqual(c.drinkBs + (c.pastelBs || 2200) * c.pasteles, c.priceBs, `REAL Combos: ${c.name} suma su precio`));
    const mini = { id: 'pastelito_mini', category: 'minis', price: 1, price_bs: null };
    assert.strictEqual(Combos.comboBsToday(byId('mini'), mini, lunes), 5400, "REAL Combos: Combo Mini Bs 5.400");
    assert.strictEqual(Combos.comboBsToday(byId('mini'), mini, martes), 5400, "REAL Combos: Combo Mini sin promo martes/miércoles");
    assert.strictEqual(Combos.comboPastelBsPrice(pollo, martes, byId('mini')), 750, "REAL Combos: el mini va a su precio fijo de combo");
    assert.strictEqual(Combos.comboCategory(byId('mini')), 'minis', "REAL Combos: el Combo Mini sale de los minis");
    assert.strictEqual(Combos.comboCategory(byId('pana')), 'pastelitos', "REAL Combos: los demás salen de los pastelitos");
    const minis = [{ id: 'pastelito_mini', category: 'minis' }, { id: 'toston_ajo', category: 'minis' }, { id: 'pollo', category: 'pastelitos' }];
    assert.deepStrictEqual(Combos.comboProducts(byId('mini'), minis).map(p => p.id), ['pastelito_mini'], "REAL Combos: el Combo Mini va directo con el Pastelito Mini (sin tostones ni elegir)");
    assert.deepStrictEqual(Combos.comboProducts(byId('pana'), minis).map(p => p.id), ['pollo'], "REAL Combos: los demás combos eligen entre los pastelitos");
    assert.strictEqual(Combos.findDrink(byId('mini'), [{ name: 'Coca-Cola desechable 355ml' }]).name, 'Coca-Cola desechable 355ml', "REAL Combos: encuentra la Coca desechable");
    assert.strictEqual(Combos.comboBsToday(byId('clasico'), pollo, martes), 2800, "REAL Combos: en promo el combo también baja");
    assert.strictEqual(Combos.findDrink(byId('mananero'), [{ name: 'Café negro' }]).name, 'Café negro', "REAL Combos: encuentra la bebida");
    assert.strictEqual(Combos.findDrink(byId('clasico'), [{ name: 'MALTA RETORNABLE ' }]).name, 'MALTA RETORNABLE ', "REAL Combos: el nombre no distingue mayúsculas");
    assert.strictEqual(cartKeyOf({ productId: 'pollo' }), 'pollo', "REAL cartKeyOf: línea suelta");
    assert.strictEqual(cartKeyOf({ productId: 'pollo', combo: 'clasico' }), 'pollo|clasico', "REAL cartKeyOf: línea de combo aparte");
    console.log("✅ TEST PASSED: REAL Combos: promo martes/miércoles y combos en Bs fijos");
}

{
    // 7. Consumo del personal: pastel al costo exacto, sin IVA, separado de las ventas.
    assert.strictEqual(Combos.staffBsPrice({ category: 'pastelitos', cost: 1000, price_bs: 2200 }), 1000, "REAL Personal: costo Bs 1.000, sin IVA");
    assert.strictEqual(Combos.staffBsPrice({ category: 'pastelitos', cost: 0 }), 0, "REAL Personal: sin costo no se ofrece");
    assert.strictEqual(Combos.staffBsPrice({ category: 'bebidas', cost: 500 }), 0, "REAL Personal: solo pastelitos");
    assert.strictEqual(Combos.isHiddenFromSale({ id: 'samba_fresa', category: 'dulces' }), true, "REAL Ocultos: los dulces ya no se venden");
    assert.strictEqual(Combos.isHiddenFromSale({ id: 'caja_chica', category: 'dulces' }), false, "REAL Ocultos: las cajas se siguen cobrando en la caja");
    assert.strictEqual(Combos.isHiddenFromSale({ id: 'porcion_tres_leches', category: 'dulces' }), false, "REAL Ocultos: la Porción de Tres Leches se vende en la caja");
    assert.strictEqual(Combos.fixedBsPrice({ id: 'porcion_tres_leches', category: 'dulces', price: 4.49, price_bs: 4100 }), 4100, "REAL Tres Leches: precio fijo Bs 4.100");
    assert.strictEqual(Combos.comboPastelBsPrice({ id: 'porcion_tres_leches', category: 'dulces', price_bs: 4100 }, new Date('2026-11-17T15:00:00Z')), 4100, "REAL Tres Leches: la promo del martes no la toca");
    assert.strictEqual(Combos.isHiddenFromSale({ id: 'porcion_de_torta', category: 'dulces' }), false, "REAL Ocultos: la Porción de Torta se vende en la caja");
    assert.strictEqual(Combos.fixedBsPrice({ id: 'porcion_de_torta', category: 'dulces', price: 1.09, price_bs: 1000 }), 1000, "REAL Torta: precio fijo Bs 1.000");
    assert.strictEqual(Combos.isHiddenFromSale({ id: 'malta', category: 'bebidas' }), false, "REAL Ocultos: bebidas siguen a la venta");
    assert.strictEqual(Combos.isHiddenCategory('dulces'), true, "REAL Ocultos: el menú web oculta toda la categoría");
    assert.strictEqual(Combos.isHiddenFromSale({ id: 'empanada_pollo', category: 'empanadas' }), true, "REAL Ocultos: las empanadas ya no se venden");
    assert.strictEqual(Combos.isHiddenCategory('empanadas'), true, "REAL Ocultos: el menú web oculta las empanadas");
    assert.deepStrictEqual(Combos.visibleCombos(), [], "REAL Ocultos: ningún combo se ofrece (caja ni menú web)");
    assert.ok(Combos.COMBOS.length >= 4, "REAL Ocultos: los combos siguen definidos, solo ocultos");
    assert.ok(Combos.isStaffSale({ name: 'Pollo · Consumo personal [María] (Pagado - Pago Móvil)' }), "REAL Personal: reconoce la venta del personal");
    assert.ok(!Combos.isStaffSale({ name: 'Pollo · Combo Clásico [Cliente]' }), "REAL Personal: un combo no es consumo del personal");
    assert.strictEqual(cartKeyOf({ productId: 'pollo', combo: 'personal' }), 'pollo|personal', "REAL cartKeyOf: línea del personal aparte");
    console.log("✅ TEST PASSED: REAL Personal: pastel al costo, sin IVA, para el personal");
}

// Analytics Tests: weekday pattern, flavor ranking, and daily prep recommendation
function runAnalyticsUnitTests() {
    // Finds the most recent occurrence of `weekday` (0=Domingo..6=Sábado) that
    // is `weeksAgo` weeks before today, so the fixture dates are always valid
    // regardless of when the test suite runs.
    function pastWeekday(weekday, weeksAgo) {
        const d = new Date();
        d.setHours(12, 0, 0, 0);
        const diff = (d.getDay() - weekday + 7) % 7;
        d.setDate(d.getDate() - diff - (weeksAgo * 7));
        return d;
    }

    function saleAt(date, productId, price = 1.50) {
        return { productId, product_id: productId, name: productId, price, timestamp: date.toISOString() };
    }

    const TUESDAY = 2;
    const WEDNESDAY = 3;

    const sales = [];
    // 4 Tuesdays of "mechada" sales: 10, 12, 8, 14 units -> average 11/day
    [10, 12, 8, 14].forEach((qty, weeksAgo) => {
        const d = pastWeekday(TUESDAY, weeksAgo);
        for (let n = 0; n < qty; n++) sales.push(saleAt(d, 'mechada'));
    });
    // Same 4 Tuesdays, much lower "pollo" volume
    [2, 3, 1, 2].forEach((qty, weeksAgo) => {
        const d = pastWeekday(TUESDAY, weeksAgo);
        for (let n = 0; n < qty; n++) sales.push(saleAt(d, 'pollo'));
    });
    // Only 2 Wednesdays of "queso" sales -> too few samples for confidence
    [4, 6].forEach((qty, weeksAgo) => {
        const d = pastWeekday(WEDNESDAY, weeksAgo);
        for (let n = 0; n < qty; n++) sales.push(saleAt(d, 'queso'));
    });

    const products = [
        { id: 'mechada', name: 'Carne Mechada', category: 'pastelitos', max: 20 },
        { id: 'pollo', name: 'Pollo', category: 'pastelitos', max: 20 },
        { id: 'queso', name: 'Queso', category: 'pastelitos', max: 20 }
    ];

    const pattern = getWeekdayPattern(sales);
    const tuesdayBucket = pattern.find(p => p.weekday === TUESDAY);
    assert.strictEqual(tuesdayBucket.sampleSize, 4, "REAL AnalyticsManager.getWeekdayPattern: Tuesday should have 4 sampled days");
    console.log("✅ TEST PASSED: REAL AnalyticsManager.getWeekdayPattern: Tuesday sample size is 4");

    const ranking = getFlavorRanking(sales, products);
    assert.strictEqual(ranking[0].productId, 'mechada', "REAL AnalyticsManager.getFlavorRanking: Mechada should be the top seller");
    assert.strictEqual(ranking[0].quantity, 44, "REAL AnalyticsManager.getFlavorRanking: Mechada total units sold should be 44");
    console.log("✅ TEST PASSED: REAL AnalyticsManager.getFlavorRanking: Ranks Mechada as the top seller with 44 units");

    const tuesdayRec = getDailyPrepRecommendation(sales, products, TUESDAY);
    const mechadaRec = tuesdayRec.find(r => r.productId === 'mechada');
    assert.strictEqual(mechadaRec.avg, 11, "REAL AnalyticsManager.getDailyPrepRecommendation: Mechada average for Tuesday should be 11");
    assert.strictEqual(mechadaRec.suggested, 13, "REAL AnalyticsManager.getDailyPrepRecommendation: Mechada suggested prep should round up avg*1.10 to 13");
    assert.strictEqual(mechadaRec.lowConfidence, false, "REAL AnalyticsManager.getDailyPrepRecommendation: 4 sampled Tuesdays should not be flagged low-confidence");
    console.log("✅ TEST PASSED: REAL AnalyticsManager.getDailyPrepRecommendation: Mechada suggested prep for Tuesday is 13 units (avg 11 + margin)");

    const wednesdayRec = getDailyPrepRecommendation(sales, products, WEDNESDAY);
    const quesoRec = wednesdayRec.find(r => r.productId === 'queso');
    assert.strictEqual(quesoRec.lowConfidence, true, "REAL AnalyticsManager.getDailyPrepRecommendation: Only 2 sampled Wednesdays should be flagged low-confidence");
    console.log("✅ TEST PASSED: REAL AnalyticsManager.getDailyPrepRecommendation: Flags low-confidence when fewer than 3 historical samples");

    const comparison = compareVsWeekdayAverage(tuesdayBucket.avgTotal * 1.5, pattern, TUESDAY);
    assert.ok(comparison.pctChange > 0, "REAL AnalyticsManager.compareVsWeekdayAverage: A total 50% above average should report a positive % change");
    console.log("✅ TEST PASSED: REAL AnalyticsManager.compareVsWeekdayAverage: Reports positive % change above the historical Tuesday average");

    // getRecentTrend: 14 days at $10/day vs. the prior 14 days at $8/day -> +25%
    const trendSales = [];
    for (let i = 0; i < 14; i++) {
        const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - i);
        trendSales.push(saleAt(d, 'mechada', 10));
    }
    for (let i = 14; i < 28; i++) {
        const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - i);
        trendSales.push(saleAt(d, 'mechada', 8));
    }
    const trend = getRecentTrend(trendSales, 2);
    assert.strictEqual(trend.recentAvg, 10, "REAL AnalyticsManager.getRecentTrend: Recent 14-day average should be $10");
    assert.strictEqual(trend.priorAvg, 8, "REAL AnalyticsManager.getRecentTrend: Prior 14-day average should be $8");
    assert.strictEqual(trend.pctChange, 25, "REAL AnalyticsManager.getRecentTrend: % change from $8 to $10 should be +25%");
    console.log("✅ TEST PASSED: REAL AnalyticsManager.getRecentTrend: Detects a +25% trend between two comparable 14-day periods");

    // getUpcomingProjection: each projected day should mirror its weekday's historical bucket
    const fakePattern = Array.from({ length: 7 }, (_, weekday) => ({
        weekday,
        label: WEEKDAY_LABELS[weekday],
        avgTotal: (weekday + 1) * 10,
        avgCount: weekday + 1,
        sampleSize: weekday === 2 ? 1 : 5
    }));
    const projection = getUpcomingProjection(fakePattern, 7);
    assert.strictEqual(projection.length, 7, "REAL AnalyticsManager.getUpcomingProjection: Should project exactly 7 upcoming days");
    projection.forEach(p => {
        const expectedBucket = fakePattern[p.weekday];
        assert.strictEqual(p.projectedTotal, expectedBucket.avgTotal, `REAL AnalyticsManager.getUpcomingProjection: Projected total for weekday ${p.weekday} should match its historical average`);
        assert.strictEqual(p.lowConfidence, expectedBucket.sampleSize < 3, `REAL AnalyticsManager.getUpcomingProjection: lowConfidence flag should reflect sample size for weekday ${p.weekday}`);
    });
    console.log("✅ TEST PASSED: REAL AnalyticsManager.getUpcomingProjection: Projects 7 upcoming days using each weekday's historical average");

    // buildPerformanceInsights: should weave the real numbers into readable Spanish sentences
    const insights = buildPerformanceInsights({ weekdayPattern: pattern, flavorRanking: ranking, trend, todayComparison: comparison });
    assert.ok(Array.isArray(insights) && insights.length > 0, "REAL AnalyticsManager.buildPerformanceInsights: Should return at least one insight");
    assert.ok(insights.some(t => t.includes('Mechada')), "REAL AnalyticsManager.buildPerformanceInsights: Should mention the top-selling flavor (Mechada)");
    console.log("✅ TEST PASSED: REAL AnalyticsManager.buildPerformanceInsights: Generates data-driven insight sentences mentioning the top flavor");

    // --- estimateProductionCost ---
    function saleCost(date, productId, price, costAtSale, rate) {
        return { productId, product_id: productId, name: productId, price,
                 cost_at_sale: costAtSale, bcv_rate: rate, timestamp: date.toISOString() };
    }
    const costProducts = [
        { id: 'mechada', name: 'Mechada', category: 'pastelitos', cost: 800 },
        { id: 'cafe', name: 'Café', category: 'bebidas', cost: 0 }
    ];
    const d1 = pastWeekday(2, 1); // some Tuesday last week
    const d2 = pastWeekday(3, 1); // some Wednesday last week

    // Day 1: real cost recorded (2 x 800 Bs @ rate 40) -> 1600 Bs, 40 USD
    // Day 2: NO cost recorded (old day) -> estimate 3 x 800 = 2400 Bs @ bcvRate 50 -> 48 USD
    const mixedSales = [
        saleCost(d1, 'mechada', 2, 800, 40),
        saleCost(d1, 'mechada', 2, 800, 40),
        saleCost(d2, 'mechada', 2, 0, null),
        saleCost(d2, 'mechada', 2, 0, null),
        saleCost(d2, 'mechada', 2, 0, null)
    ];
    const est = getEstimate(mixedSales, costProducts, 50);
    assert.strictEqual(est.bs, 1600 + 2400, "estimateProductionCost: bs = real 1600 + estimated 2400");
    assert.strictEqual(est.estimatedDays, 1, "estimateProductionCost: exactly 1 day estimated");
    assert.strictEqual(est.realDays, 1, "estimateProductionCost: exactly 1 day real");
    assert.strictEqual(est.isEstimated, true, "estimateProductionCost: isEstimated true when any day estimated");
    assert.strictEqual(Number(est.usd.toFixed(2)), 40 + 48, "estimateProductionCost: usd = 40 real + 48 estimated");
    console.log("✅ TEST PASSED: estimateProductionCost splits real vs estimated days");

    // Only-abono day is not an estimated day
    const abonoOnly = [{ productId: 'abono', product_id: 'abono', name: 'Abono', price: 5, cost_at_sale: 0, bcv_rate: null, timestamp: d1.toISOString() }];
    const est2 = getEstimate(abonoOnly, costProducts, 50);
    assert.strictEqual(est2.estimatedDays, 0, "estimateProductionCost: an abono-only day is never 'estimated'");
    assert.strictEqual(est2.isEstimated, false, "estimateProductionCost: no estimation when nothing to estimate");
    console.log("✅ TEST PASSED: estimateProductionCost ignores abono-only days");

    // A product with cost 0 does not inflate the estimate
    const cafeDay = [saleCost(d2, 'cafe', 1, 0, null)];
    const est3 = getEstimate(cafeDay, costProducts, 50);
    assert.strictEqual(est3.bs, 0, "estimateProductionCost: cost-0 product contributes nothing");
    assert.strictEqual(est3.estimatedDays, 0, "estimateProductionCost: cost-0-only day is not estimated");
    console.log("✅ TEST PASSED: estimateProductionCost ignores cost-0 products");

    // --- aggregatePnl ---
    const pnlProducts = [
        { id: 'mechada', name: 'Mechada [Bandeja]', category: 'pastelitos', cost: 800 },
        { id: 'cafe', name: 'Café', category: 'bebidas', cost: 0 },
        { id: 'bombon', name: 'Bombón', category: 'dulces', cost: 0 }
    ];
    const pStart = new Date(); pStart.setDate(pStart.getDate() - 6); pStart.setHours(0,0,0,0);
    const pEnd = new Date(); pEnd.setHours(23,59,59,999);
    const day = new Date(); day.setHours(12,0,0,0);
    const pnlSales = [
        // 3 mechada @ $2, real cost 800 Bs @ rate 40  -> ventas 6, terceros 60 Bs? -> 3*800=2400 Bs -> /40 = 60 USD
        { productId:'mechada', name:'Mechada [Bandeja]', price:2, cost_at_sale:800, bcv_rate:40, timestamp: day.toISOString() },
        { productId:'mechada', name:'Mechada [Bandeja]', price:2, cost_at_sale:800, bcv_rate:40, timestamp: day.toISOString() },
        { productId:'mechada', name:'Mechada [Bandeja]', price:2, cost_at_sale:800, bcv_rate:40, timestamp: day.toISOString() },
        // 2 café @ $1
        { productId:'cafe', name:'Café', price:1, cost_at_sale:0, bcv_rate:40, timestamp: day.toISOString() },
        { productId:'cafe', name:'Café', price:1, cost_at_sale:0, bcv_rate:40, timestamp: day.toISOString() },
        // 1 abono $5 -> excluded from ventas
        { productId:'abono', name:'Abono', price:5, cost_at_sale:0, bcv_rate:40, timestamp: day.toISOString() }
    ];
    const pnlExpenses = [
        { description:'Arriendo agosto', amount:100, currency:'USD', bcv_rate:null, category:'arriendo', timestamp: day.toISOString() },
        { description:'CANTV', amount:2000, currency:'VES', bcv_rate:40, category:'servicios', timestamp: day.toISOString() }, // -> 50 USD
        { description:'Servilletas', amount:3, currency:'USD', bcv_rate:null, category:null, timestamp: day.toISOString() }    // -> otros
    ];
    const pnl = aggregatePnl(pnlSales, pnlExpenses, pnlProducts,
        { start: pStart, end: pEnd, periodLabel: 'Semana test', bcvRate: 40 });

    assert.strictEqual(pnl.totals.ventasUsd, 8, "aggregatePnl: ventas = 3*2 + 2*1 (abono excluido)");
    assert.strictEqual(pnl.totals.costoTerceros.usd, 60, "aggregatePnl: terceros = 2400 Bs / 40");
    assert.strictEqual(pnl.totals.costoTerceros.isEstimated, false, "aggregatePnl: cost is real, not estimated");
    assert.strictEqual(pnl.totals.gastosUsd, 153, "aggregatePnl: gastos = 100 + 50 + 3");
    assert.strictEqual(pnl.totals.gananciaNetaUsd, 8 - 60 - 153, "aggregatePnl: ganancia neta cascades (negative ok)");
    console.log("✅ TEST PASSED: aggregatePnl totals cascade");

    const past = pnl.categorias.find(c => c.key === 'pasteles');
    assert.strictEqual(past.unidades, 3, "aggregatePnl: pasteles has 3 units");
    assert.strictEqual(past.ventasUsd, 6, "aggregatePnl: pasteles ventas 6");
    assert.strictEqual(past.costoTercerosUsd, 60, "aggregatePnl: pasteles carries the full tercero cost");
    assert.strictEqual(past.margenUsd, -54, "aggregatePnl: pasteles margen = 6 - 60");
    assert.strictEqual(past.productos[0].name, 'Mechada', "aggregatePnl: product name cleaned of [Bandeja]");
    const beb = pnl.categorias.find(c => c.key === 'bebidas');
    assert.strictEqual(beb.costoTercerosUsd, 0, "aggregatePnl: bebidas has no tercero cost");
    console.log("✅ TEST PASSED: aggregatePnl per-category breakdown");

    // --- aggregateRentabilidad (pestaña Rentabilidad) ---
    const rentProducts = [
        { id: 'mechada', name: 'Carne Mechada', category: 'pastelitos', cost: 1000 },
        { id: 'malta', name: 'Malta Retornable', category: 'bebidas', cost: 500 },
        { id: 'agua', name: 'Agua', category: 'bebidas', cost: 0 }
    ];
    const rentSales = [
        // pastel cobrado Bs 2.200 a tasa 880 -> $2,50; costo real guardado 1000
        { productId: 'mechada', name: 'Carne Mechada [Ana]', price: 2.5, cost_at_sale: 1000, bcv_rate: 880, timestamp: day.toISOString() },
        { productId: 'mechada', name: 'Carne Mechada [Ana]', price: 2.5, cost_at_sale: 1000, bcv_rate: 880, timestamp: day.toISOString() },
        // malta vendida antes de cargar el costo: usa el costo actual (500) y queda "estimada"
        { productId: 'malta', name: 'Malta Retornable [Ana]', price: 1, cost_at_sale: 0, bcv_rate: 900, timestamp: day.toISOString() },
        // agua sin costo -> cuenta como "sin costo"
        { productId: 'agua', name: 'Agua [Ana]', price: 1, cost_at_sale: null, bcv_rate: 900, timestamp: day.toISOString() },
        // delivery y abono fuera
        { productId: 'delivery', name: 'Delivery [Ana]', price: 2, bcv_rate: 900, timestamp: day.toISOString() },
        { productId: 'abono', name: 'Abono', price: 5, bcv_rate: 900, timestamp: day.toISOString() }
    ];
    const rent = aggregateRentabilidad(rentSales, rentProducts, { bcvRate: 900 });
    assert.strictEqual(rent.totals.ventasBs, 2200 + 2200 + 900 + 900, "rentabilidad: ventas en Bs con la tasa de cada venta");
    assert.strictEqual(rent.totals.costoBs, 1000 + 1000 + 500, "rentabilidad: costo real + estimado");
    assert.strictEqual(rent.totals.gananciaBs, 6200 - 2500, "rentabilidad: ganancia = ventas - costo");
    assert.strictEqual(rent.estimadas, 1, "rentabilidad: 1 venta con costo estimado");
    assert.strictEqual(rent.sinCosto.unidades, 1, "rentabilidad: 1 venta sin costo");
    assert.strictEqual(rent.delivery.count, 1, "rentabilidad: delivery fuera");
    assert.strictEqual(rent.abonos.count, 1, "rentabilidad: abono fuera");
    const rentPast = rent.categorias.find(c => c.key === 'pasteles');
    assert.strictEqual(rentPast.gananciaBs, 2400, "rentabilidad: pasteles 4400 - 2000");
    const rentBeb = rent.categorias.find(c => c.key === 'bebidas');
    assert.strictEqual(rentBeb.costoBs, 500, "rentabilidad: bebidas con costo cargado");
    console.log("✅ TEST PASSED: aggregateRentabilidad en Bs, costo por venta, delivery fuera");

    const rentSolo = aggregateRentabilidad(rentSales, rentProducts, { bcvRate: 900, soloConCosto: true });
    assert.strictEqual(rentSolo.totals.ventasBs, 2200 + 2200 + 900, "rentabilidad soloConCosto: el agua sin costo no entra");
    assert.strictEqual(rentSolo.excluidas.unidades, 1, "rentabilidad soloConCosto: 1 venta excluida");
    assert.strictEqual(rentSolo.excluidas.ventasBs, 900, "rentabilidad soloConCosto: excluida Bs 900");
    assert.strictEqual(rentSolo.sinCosto.unidades, 0, "rentabilidad soloConCosto: nada sin costo dentro del cálculo");
    console.log("✅ TEST PASSED: aggregateRentabilidad soloConCosto deja fuera lo que no tiene costo");

    // Producto extra (comprado afuera): con costo entra con su ganancia; sin costo va aparte.
    const rentExtra = aggregateRentabilidad([
        { productId: 'extra', name: 'Jugo de naranja [Ana]', price: 2, cost_at_sale: 1000, bcv_rate: 900, timestamp: day.toISOString() },
        { productId: 'extra', name: 'Jugo de naranja [Ana]', price: 2, cost_at_sale: 1000, bcv_rate: 900, timestamp: day.toISOString() },
        { productId: 'extra', name: 'Refresco [Luis]', price: 1, cost_at_sale: 0, bcv_rate: 900, timestamp: day.toISOString() }
    ], rentProducts, { bcvRate: 900, soloConCosto: true });
    const extraCat = rentExtra.categorias.find(c => c.key === 'extra');
    assert.ok(extraCat, "rentabilidad: categoría Productos extra");
    assert.strictEqual(extraCat.ventasBs, 3600, "rentabilidad extra: 2 jugos a Bs 1.800");
    assert.strictEqual(extraCat.gananciaBs, 1600, "rentabilidad extra: ganancia 3600 - 2000");
    assert.strictEqual(extraCat.productos[0].name, 'Jugo de naranja', "rentabilidad extra: agrupa por nombre");
    assert.strictEqual(extraCat.productos[0].id, null, "rentabilidad extra: sin id de producto (no se carga costo en products)");
    assert.deepStrictEqual(rentExtra.extrasSinCosto, { count: 1, bs: 900 }, "rentabilidad extra: sin costo va aparte");
    assert.strictEqual(rentExtra.excluidas.unidades, 0, "rentabilidad extra: no cae en 'cargar costos'");
    console.log("✅ TEST PASSED: aggregateRentabilidad con productos extra");

    // Costo en dólares (cost_usd): cada venta lo pasa a Bs con SU tasa.
    assert.strictEqual(productCostBs({ cost: 400, cost_usd: 0.5 }, 900), 450, "costo usd: 0,50 x 900");
    assert.strictEqual(productCostBs({ cost: 400, cost_usd: null }, 900), 400, "costo bs fijo si no hay usd");
    assert.strictEqual(productCostBs({ cost: 400, cost_usd: 0.5 }, 0), 400, "sin tasa usa el costo en Bs");
    const rentUsdCost = aggregateRentabilidad([
        // venta vieja sin cost_at_sale, tasa 800 -> estimado 0,5 x 800 = 400
        { productId: 'coca', name: 'Coca [Ana]', price: 1, cost_at_sale: null, bcv_rate: 800, timestamp: day.toISOString() },
        // venta nueva con cost_at_sale congelado (0,5 x 900) -> 450
        { productId: 'coca', name: 'Coca [Ana]', price: 1, cost_at_sale: 450, bcv_rate: 900, timestamp: day.toISOString() }
    ], [{ id: 'coca', name: 'Coca', category: 'bebidas', cost: 475, cost_usd: 0.5 }], { bcvRate: 950, soloConCosto: true });
    assert.strictEqual(rentUsdCost.totals.costoBs, 850, "costo usd: cada venta con su tasa, no la de hoy");
    console.log("✅ TEST PASSED: costo en dólares se convierte con la tasa de cada venta");

    const rep = computeReparto(10000);
    assert.strictEqual(rep.asignadoPct, 88, "reparto: 6+6+20+20+16+20 = 88%");
    assert.strictEqual(rep.quedaPct, 12, "reparto: queda 12%");
    assert.strictEqual(rep.quedaBs, 1200, "reparto: queda Bs 1.200 de 10.000");
    assert.strictEqual(rep.filas.find(f => f.nombre === 'Seniat').bs, 1600, "reparto: Seniat 16%");
    const rep2 = computeReparto(1000, [{ nombre: 'A', pct: 50 }, { nombre: 'B', pct: 25 }]);
    assert.strictEqual(rep2.quedaBs, 250, "reparto: porcentajes editables");
    console.log("✅ TEST PASSED: computeReparto con porcentajes por defecto y editables");

    const split = splitRepartoBases({
        categorias: [{ key: 'pasteles', gananciaBs: 30000 }, { key: 'bebidas', gananciaBs: 5000 }, { key: 'dulces', gananciaBs: 2000 }, { key: 'extra', gananciaBs: 500 }],
        totals: { gastosBs: 4000, baseNetaBs: 33500 }
    });
    assert.strictEqual(split.pasteles.baseBs, 26000, "split: pastelitos 30.000 - gastos 4.000");
    assert.strictEqual(split.otros.baseBs, 7500, "split: lo demás 5.000 + 2.000 + 500");
    assert.strictEqual(split.pasteles.baseBs + split.otros.baseBs, 33500, "split: suma = base neta");
    assert.strictEqual(splitRepartoBases(null).otros.baseBs, 0, "split: sin datos = 0");
    console.log("✅ TEST PASSED: reparto separado pastelitos / lo demás");

    // Gastos fijos: se restan completos, sin prorratear por días.
    const fijosItems = [
        { id: 'a', nombre: 'Alquiler del local', monto: 300, moneda: 'usd' },
        { id: 'b', nombre: 'Internet', monto: 30000, moneda: 'bs' },
        { id: 'c', nombre: 'Vacío', monto: 0, moneda: 'bs' }
    ];
    const fTot = fixedExpensesTotal(fijosItems, 100);
    assert.strictEqual(fTot.items.length, 2, "fijos: monto 0 no cuenta");
    assert.strictEqual(fTot.items[0].montoBs, 30000, "fijos: $300 x tasa 100");
    assert.strictEqual(fTot.totalBs, 60000, "fijos: total completo $300 x 100 + Bs 30.000");
    const splitF = splitRepartoBases({
        categorias: [{ key: 'pasteles', gananciaBs: 30000 }, { key: 'bebidas', gananciaBs: 5000 }],
        totals: { gastosBs: 4000 }
    }, 2000);
    assert.strictEqual(splitF.pasteles.fijosBs, 2000, "split: fijos van a pastelitos");
    assert.strictEqual(splitF.pasteles.baseBs, 24000, "split: 30.000 - 4.000 - 2.000");
    assert.strictEqual(splitF.otros.baseBs, 5000, "split: lo demás no carga fijos");
    console.log("✅ TEST PASSED: gastos fijos completos restados del reparto de pastelitos");

    // Cuentas claras: $1.500 de ganancia - $380 de fijos = $1.120 para los socios.
    const resumenSocios = buildSociosResumen([
        { field: 'pct', gananciaBs: 120000, gastosBs: 0, baseBs: 120000 - 38000 },
        { field: 'pctOtros', gananciaBs: 30000, gastosBs: 0, baseBs: 30000 }
    ], [{ nombre: 'Ornella', pct: 25, pctOtros: 25 }, { nombre: 'Kaira', pct: 25, pctOtros: 25 }, { nombre: 'Gustavo', pct: 50, pctOtros: 50 }],
    { totalBs: 38000, items: [{ nombre: 'Local', monto: 300, moneda: 'usd', montoBs: 30000 }, { nombre: 'Relleno', monto: 8000, moneda: 'bs', montoBs: 8000 }] }, 100);
    assert.strictEqual(resumenSocios.ganancia.usd, 1500, "resumen: ganancia $1.500");
    assert.strictEqual(resumenSocios.fijos.usd, 380, "resumen: fijos $380");
    assert.strictEqual(resumenSocios.queda.usd, 1120, "resumen: queda $1.120");
    assert.strictEqual(resumenSocios.fijos.items[0].usd, 300, "resumen: local en $ tal cual");
    assert.strictEqual(resumenSocios.personas.find(p => p.nombre === 'Gustavo').usd, 560, "resumen: Gustavo 50% = $560");
    assert.strictEqual(resumenSocios.personas.find(p => p.nombre === 'Kaira').usd, 280, "resumen: Kaira 25% = $280");
    assert.strictEqual(resumenSocios.sinAsignar.bs, 0, "resumen: todo asignado");
    console.log("✅ TEST PASSED: cuentas claras de los socios ($1.500 - $380 = $1.120)");

    assert.strictEqual(pnl.abonos.count, 1, "aggregatePnl: 1 abono");
    assert.strictEqual(pnl.abonos.montoUsd, 5, "aggregatePnl: abono total 5, outside ventas");
    const gArr = pnl.gastos.porCategoria.find(g => g.key === 'arriendo');
    const gOtros = pnl.gastos.porCategoria.find(g => g.key === 'otros');
    assert.strictEqual(gArr.montoUsd, 100, "aggregatePnl: arriendo 100");
    assert.strictEqual(gOtros.montoUsd, 3, "aggregatePnl: uncategorized expense falls into otros");
    assert.strictEqual(pnl.gastos.porCategoria[0].key, 'arriendo', "aggregatePnl: gasto categories ordered arriendo-first");
    console.log("✅ TEST PASSED: aggregatePnl abonos + expense categories");

    const emptyPnl = aggregatePnl([], [], pnlProducts, { start: pStart, end: pEnd, periodLabel: 'Vacío', bcvRate: 40 });
    assert.strictEqual(emptyPnl.totals.ventasUsd, 0, "aggregatePnl: empty period -> zeros, no throw");
    assert.strictEqual(emptyPnl.categorias.length, 0, "aggregatePnl: empty period -> no categories");
    assert.strictEqual(emptyPnl.totals.gananciaNetaUsd, 0, "aggregatePnl: empty period -> ganancia 0");
    console.log("✅ TEST PASSED: aggregatePnl handles an empty period");

    // >1000-row aggregation invariant — the guardrail this repo keeps needing
    // (see the 2026-08-11 pagination note in js/supabase.js). fetchPnlData /
    // fetchExpensesRange now carry a deterministic .order('uuid') tie-breaker
    // after .order('timestamp') so paging can't drop or double a row when many
    // share an identical timestamp; this asserts the aggregation side stays
    // exact for a large, timestamp-collision-heavy input.
    const bigStart = new Date(); bigStart.setDate(bigStart.getDate() - 20); bigStart.setHours(0,0,0,0);
    const bigEnd = new Date(); bigEnd.setHours(23,59,59,999);
    const collidingTs = new Date(); collidingTs.setDate(collidingTs.getDate() - 3); collidingTs.setHours(10,0,0,0);
    const bigSales = [];
    let expectedVentas = 0;
    for (let i = 0; i < 1500; i++) {
        const price = (i % 5) + 1; // 1..5, exact in float
        expectedVentas += price;
        // ~half the rows share one identical timestamp, the rest walk day-by-day
        const ts = (i % 2 === 0)
            ? collidingTs.toISOString()
            : new Date(bigStart.getTime() + (i % 18) * 86400000 + 3600000).toISOString();
        bigSales.push({ productId: 'mechada', name: 'Mechada [Bandeja]', price, cost_at_sale: 0, bcv_rate: 40, timestamp: ts });
    }
    const bigPnl = aggregatePnl(bigSales, [], pnlProducts,
        { start: bigStart, end: bigEnd, periodLabel: 'Bulk', bcvRate: 40 });
    assert.strictEqual(bigPnl.totals.ventasUsd, Number(expectedVentas.toFixed(2)),
        "aggregatePnl: 1500-row Σ price exact despite timestamp collisions");
    console.log("✅ TEST PASSED: aggregatePnl sums >1000 rows exactly");
}

// Plan B, Task 15 -- pure-JS mirrors of the aggregation formulas that live
// server-side (Postgres trigger `recompute_product_stock`, migrations
// 030/033/026) or as a raw SQL string (fetchProducts' pastelitos-live-query,
// js/supabase.js -- Task 9 follow-up). Neither of those is an importable JS
// function: the trigger only runs inside Postgres, and the SQL template
// string can't be unit tested without a real SQLite/PowerSync instance
// (that's Task 16's convergence harness). This suite exists so the FORMULA
// itself -- the thing that has to stay identical across three
// implementations (Postgres trigger, the offline-reload SQL mirror, and
// this test) -- has one fast, deterministic, DB-free place to catch a
// regression. It intentionally is not wired into the app: production keeps
// computing this in Postgres, exactly as Plan B intends.
function runPlanBAggregationTests() {
    // --- recomputeStock: mirrors recompute_product_stock() (030/033) ---
    // last_close_at() = COALESCE(MAX(day_closes.closed_at), '-infinity') --
    // mirrored here as -Infinity so "no closes yet" compares true for every
    // real timestamp, exactly like the SQL does.
    function recomputeStock(movements, category, lastCloseAtMs, currentMax) {
        // stock_movements.delta is an integer column -- no float rounding needed here
        // (unlike money amounts below).
        const sum = (rows) => rows.reduce((s, m) => s + m.delta, 0);
        const since = movements.filter(m => new Date(m.createdAt).getTime() > lastCloseAtMs);
        let stock, initialStock;
        if (category === 'pastelitos') {
            stock = sum(since);
            initialStock = sum(since.filter(m => m.type === 'load'));
        } else {
            const upToClose = movements.filter(m => new Date(m.createdAt).getTime() <= lastCloseAtMs);
            stock = sum(movements);
            initialStock = sum(upToClose) + sum(since.filter(m => m.type === 'load'));
        }
        return { stock, initialStock, max: Math.max(initialStock, currentMax || 0) };
    }

    const t0 = new Date('2026-09-20T04:00:00.000Z').getTime(); // last_close_at()
    const before = (mins) => new Date(t0 - mins * 60000).toISOString();
    const after = (mins) => new Date(t0 + mins * 60000).toISOString();

    // Pastelitos: only movements strictly after the close count at all.
    const pastelitoMoves = [
        { delta: 20, type: 'load', createdAt: before(30) },  // ayer -- ignorado
        { delta: 20, type: 'load', createdAt: after(10) },
        { delta: -3, type: 'sale', createdAt: after(20) },
        { delta: 1, type: 'sale_return', createdAt: after(21) }
    ];
    let r = recomputeStock(pastelitoMoves, 'pastelitos', t0, 0);
    assert.strictEqual(r.stock, 18, "recomputeStock: pastelitos stock = Σ deltas post-cierre (20-3+1)");
    assert.strictEqual(r.initialStock, 20, "recomputeStock: pastelitos initial_stock = Σ solo 'load' post-cierre");
    assert.strictEqual(r.max, 20, "recomputeStock: max = GREATEST(initial_stock, max_actual) sube");
    console.log("✅ TEST PASSED: recomputeStock (pastelitos) matches recompute_product_stock()'s formula");

    // Otras categorías (bebidas/dulces/etc.): stock es historico completo;
    // initial_stock = lo que había al cierre + lo cargado desde entonces.
    const bebidaMoves = [
        { delta: 60, type: 'load', createdAt: before(2000) },
        { delta: -45, type: 'sale', createdAt: before(100) }, // quedan 15 al cierre
        { delta: 12, type: 'load', createdAt: after(15) },
        { delta: -4, type: 'sale', createdAt: after(30) }
    ];
    r = recomputeStock(bebidaMoves, 'bebidas', t0, 60);
    assert.strictEqual(r.stock, 23, "recomputeStock: no-pastelitos stock = Σ TODO el historial (60-45+12-4)");
    assert.strictEqual(r.initialStock, 27, "recomputeStock: no-pastelitos initial_stock = stock-al-cierre(15) + cargas post-cierre(12)");
    assert.strictEqual(r.max, 60, "recomputeStock: max no baja si el max configurado ya era mayor");
    console.log("✅ TEST PASSED: recomputeStock (no-pastelitos) matches recompute_product_stock()'s formula");

    // Spec R3: una venta que deja stock negativo es legítima, sin floor a 0.
    r = recomputeStock([{ delta: 5, type: 'load', createdAt: after(1) }, { delta: -50, type: 'sale', createdAt: after(2) }], 'bebidas', t0, 5);
    assert.strictEqual(r.stock, -45, "recomputeStock (spec R3): stock negativo es legítimo, no se clampea a 0");
    console.log("✅ TEST PASSED: recomputeStock allows negative stock (spec R3, no floor)");

    // Cierre sin movimientos posteriores: pastelitos vuelve a 0 (se resetea
    // con el día); las demás categorías retienen el stock previo tal cual.
    r = recomputeStock(pastelitoMoves.slice(0, 1), 'pastelitos', t0, 20);
    assert.strictEqual(r.stock, 0, "recomputeStock: pastelitos sin movimientos post-cierre da 0 (se resetea con el día)");
    assert.strictEqual(r.initialStock, 0, "recomputeStock: idem para initial_stock");
    r = recomputeStock([{ delta: 60, type: 'load', createdAt: before(2000) }, { delta: -45, type: 'sale', createdAt: before(100) }], 'bebidas', t0, 60);
    assert.strictEqual(r.stock, 15, "recomputeStock: no-pastelitos sin movimientos post-cierre retiene el stock previo");
    assert.strictEqual(r.initialStock, 15, "recomputeStock: idem para initial_stock (nada nuevo que sumarle)");
    console.log("✅ TEST PASSED: recomputeStock handles a close with no movements since");

    // Producto nuevo sin ningún historial de movimientos.
    r = recomputeStock([], 'pastelitos', t0, 0);
    assert.strictEqual(r.stock, 0, "recomputeStock: producto nuevo sin historial -> stock 0");
    assert.strictEqual(r.initialStock, 0, "recomputeStock: producto nuevo sin historial -> initial_stock 0");
    assert.strictEqual(r.max, 0, "recomputeStock: producto nuevo sin historial -> max 0");
    console.log("✅ TEST PASSED: recomputeStock handles a brand-new product with no movement history");

    // Cruce de categorías: un pastelito y una bebida pasan por el MISMO
    // last_close_at() -- cada uno debe seguir su propia rama de la fórmula,
    // sin que una filtre a la otra (misma frontera, dos resultados distintos).
    const crossPastelito = recomputeStock(pastelitoMoves, 'pastelitos', t0, 0);
    const crossBebida = recomputeStock(bebidaMoves, 'bebidas', t0, 60);
    assert.strictEqual(crossPastelito.stock, 18, "recomputeStock: cruce de categorías -- el pastelito sigue dando 18");
    assert.strictEqual(crossBebida.stock, 23, "recomputeStock: cruce de categorías -- la bebida sigue dando 23 con el mismo t0");
    console.log("✅ TEST PASSED: recomputeStock keeps categories independent across the same day_closes boundary");

    // --- computeDebtBalance / computePaidByDebtUuid: mirrors mapDebtRow +
    // fetchDebts' paidByUuid grouping (js/supabase.js) ---
    function computeDebtBalance(originalAmount, paidAmount) {
        return Number(Math.max(0, originalAmount - paidAmount).toFixed(2));
    }
    function computePaidByDebtUuid(payments) {
        const map = new Map();
        for (const p of payments) map.set(p.debtUuid, Number(((map.get(p.debtUuid) || 0) + p.amount).toFixed(2)));
        return map;
    }

    // Abonos parciales sucesivos, con montos que en punto flotante crudo
    // arrastran error (10.10 + 10.10 + 10.10 = 30.299999999999997 sin redondeo).
    let paid = computePaidByDebtUuid([
        { debtUuid: 'd1', amount: 10.10 }, { debtUuid: 'd1', amount: 10.10 }, { debtUuid: 'd1', amount: 10.10 }
    ]).get('d1');
    assert.strictEqual(paid, 30.30, "computePaidByDebtUuid: abonos parciales sin arrastre de punto flotante");
    assert.strictEqual(computeDebtBalance(100, paid), 69.70, "computeDebtBalance: saldo = original - Σ abonos, exacto");
    console.log("✅ TEST PASSED: computeDebtBalance/computePaidByDebtUuid: multiple partial payments, no float drift");

    // Abono mayor a la deuda restante -> clamp a 0, nunca negativo.
    assert.strictEqual(computeDebtBalance(50, 80), 0, "computeDebtBalance: abono mayor a la deuda restante clampea a 0");
    console.log("✅ TEST PASSED: computeDebtBalance clamps an overpayment to 0");

    // Múltiples deudas con abonos agrupados por debt_uuid -- un abono a d2
    // no debe tocar el saldo de d1.
    const multiPaid = computePaidByDebtUuid([
        { debtUuid: 'd1', amount: 20 }, { debtUuid: 'd2', amount: 5 }, { debtUuid: 'd1', amount: 15 }
    ]);
    assert.strictEqual(computeDebtBalance(100, multiPaid.get('d1') || 0), 65, "computeDebtBalance: deuda d1 solo ve sus propios abonos (35 de 100)");
    assert.strictEqual(computeDebtBalance(10, multiPaid.get('d2') || 0), 5, "computeDebtBalance: deuda d2 solo ve sus propios abonos (5 de 10)");
    assert.strictEqual(computeDebtBalance(30, multiPaid.get('d3') || 0), 30, "computeDebtBalance: una deuda sin ningún abono queda en su monto original");
    console.log("✅ TEST PASSED: multiple debts keep independent balances grouped by debt_uuid");

    // --- computeLastCloseAt: mirrors last_close_at() (migration 026) ---
    function computeLastCloseAt(dayCloses) {
        if (!dayCloses || dayCloses.length === 0) return -Infinity;
        return Math.max(...dayCloses.map(d => new Date(d.closedAt).getTime()));
    }

    // Sin cierres previos -> -Infinity (equivalente a COALESCE(...,'-infinity')),
    // sin arrojar error -- y sigue comparando correctamente contra cualquier
    // timestamp real (todo movimiento cuenta como "post-cierre").
    assert.strictEqual(computeLastCloseAt([]), -Infinity, "computeLastCloseAt: day_closes vacío -> -Infinity, no null ni error");
    assert.ok(new Date('2020-01-01').getTime() > computeLastCloseAt([]), "computeLastCloseAt: -Infinity sigue comparando bien contra timestamps reales");

    // Múltiples cierres, incluso recibidos desordenados/tardíos (el orden de
    // inserción no debe importar) -> converge siempre al más reciente.
    const outOfOrderCloses = [
        { closedAt: '2026-09-15T04:00:00.000Z' },
        { closedAt: '2026-09-20T04:00:00.000Z' }, // el más reciente, llega en el medio
        { closedAt: '2026-09-10T04:00:00.000Z' }  // el más viejo, llega último
    ];
    assert.strictEqual(computeLastCloseAt(outOfOrderCloses), new Date('2026-09-20T04:00:00.000Z').getTime(),
        "computeLastCloseAt: converge al MAX(closed_at) sin importar el orden de llegada");
    console.log("✅ TEST PASSED: computeLastCloseAt = MAX(closed_at), empty -> -Infinity, order-independent");
}

// Security Regression Test: Reject all legacy credentials
async function verifyLegacyLoginRejections() {
    const legacyPasses = ['070821', 'Lucenzo2026!', '1111', 'Ventas2026!', '2222', 'Cocina2026!'];
    for (const pass of legacyPasses) {
        const res = await handleUserLogin('admin', pass);
        assert.strictEqual(res, false, `REAL handleUserLogin: Legacy credential (${pass}) MUST be rejected`);
        console.log(`✅ TEST PASSED: REAL handleUserLogin: Legacy credential (${pass}) MUST be strictly rejected`);
    }
}

async function verifyWhatsAppBot() {
    // 0. Disabled bot check (503 response when WHATSAPP_BOT_ENABLED is not 'true')
    process.env.WHATSAPP_BOT_ENABLED = 'false';
    const { req: r503, res: res503 } = createMockReqRes('GET', {});
    await waWebhookHandler(r503, res503);
    assert.strictEqual(res503.getStatusCode(), 503, "REAL WhatsApp Bot: Missing/disabled WHATSAPP_BOT_ENABLED returns HTTP 503");
    console.log("✅ TEST PASSED: REAL WhatsApp Bot: Disabled flag returns 503 Service Unavailable");
    process.env.WHATSAPP_BOT_ENABLED = 'true';

    // The owner paused the bot outright (WHATSAPP_BOT_MANUALLY_PAUSED in
    // api/whatsapp-webhook.js). Every request short-circuits to 503 before it
    // reaches the handshake, so the assertions below cannot run -- and failing
    // on them would just report the pause as a broken bot, on every run, until
    // someone un-pauses it. Assert the pause is airtight instead, and let the
    // full suite come back automatically when the flag flips.
    if (waWebhookHandler.WHATSAPP_BOT_MANUALLY_PAUSED) {
        const { req: rPaused, res: resPaused } = createMockReqRes('GET', { 'hub.mode': 'subscribe', 'hub.verify_token': 'test_verify_token', 'hub.challenge': '5551212' });
        await waWebhookHandler(rPaused, resPaused);
        assert.strictEqual(resPaused.getStatusCode(), 503, "REAL WhatsApp Bot: Manual pause must override a valid handshake too");

        const { req: rPausedPost, res: resPausedPost } = createMockReqRes('POST', {}, { entry: [{ changes: [{ value: { messages: [{ from: '584141234567', type: 'text', text: { body: 'hola' } }] } }] }] });
        await waWebhookHandler(rPausedPost, resPausedPost);
        assert.strictEqual(resPausedPost.getStatusCode(), 503, "REAL WhatsApp Bot: Manual pause must reject authorized POSTs too");

        console.log("✅ TEST PASSED: REAL WhatsApp Bot: Manual pause returns 503 for every method (handshake + authorized POST)");
        console.log("⏭️  SKIPPED: 4 WhatsApp routing assertions -- bot manually paused by the owner. They run again when WHATSAPP_BOT_MANUALLY_PAUSED is set to false.");
        return;
    }

    // 1. Handshake verification
    const { req: r1, res: res1 } = createMockReqRes('GET', { 'hub.mode': 'subscribe', 'hub.verify_token': 'test_verify_token', 'hub.challenge': '5551212' });
    await waWebhookHandler(r1, res1);
    assert.strictEqual(res1.getStatusCode(), 200, "REAL WhatsApp Bot: GET handshake verification status 200");
    assert.strictEqual(res1.getData(), '5551212', "REAL WhatsApp Bot: GET handshake verification returns challenge");
    console.log("✅ TEST PASSED: REAL WhatsApp Bot: GET handshake verification returns 200 OK with challenge");

    // 2. Invalid Signature Rejection (403 HTTP status)
    const { req: rSig, res: resSig } = createMockReqRes('POST', {}, { test: 'payload' }, { 'x-hub-signature-256': 'sha256=invalid_signature' });
    await waWebhookHandler(rSig, resSig);
    assert.strictEqual(resSig.getStatusCode(), 403, "REAL WhatsApp Bot: Invalid X-Hub-Signature-256 returns HTTP 403");
    console.log("✅ TEST PASSED: REAL WhatsApp Bot: Invalid HMAC signature correctly rejected with HTTP 403");

    // 3. Unauthorized sender rejection
    const { req: r2, res: res2 } = createMockReqRes('POST', {}, { entry: [{ changes: [{ value: { messages: [{ from: '19999999999', type: 'text', text: { body: 'hack' } }] } }] }] });
    await waWebhookHandler(r2, res2);
    assert.strictEqual(res2.getData()?.status, 'unauthorized_sender', "REAL WhatsApp Bot: Unauthorized phone number correctly blocked");
    console.log("✅ TEST PASSED: REAL WhatsApp Bot: Unauthorized phone number correctly blocked");

    // 4. Stock add command with valid HMAC signature
    const { req: r3, res: res3 } = createMockReqRes('POST', {}, { entry: [{ changes: [{ value: { contacts: [{ profile: { name: 'Admin' } }], messages: [{ from: '584141234567', type: 'text', text: { body: 'Cárgame 30 pastelitos de queso' } }] } }] }] });
    await waWebhookHandler(r3, res3);
    assert.strictEqual(res3.getData()?.status, 'success', "REAL WhatsApp Bot: Stock add command returns success status");
    console.log("✅ TEST PASSED: REAL WhatsApp Bot: Stock add command correctly extracted intent 'add_stock'");

    // 5. Viewer-tier phone (WHATSAPP_VIEWER_PHONE) is authorized to chat, distinct from admin
    process.env.WHATSAPP_VIEWER_PHONE = '584248255319';
    const { req: r4, res: res4 } = createMockReqRes('POST', {}, { entry: [{ changes: [{ value: { contacts: [{ profile: { name: 'Consultante' } }], messages: [{ from: '584248255319', type: 'text', text: { body: '¿cómo van las ventas?' } }] } }] }] });
    await waWebhookHandler(r4, res4);
    assert.strictEqual(res4.getData()?.status, 'success', "REAL WhatsApp Bot: Viewer-tier phone is authorized (not 'unauthorized_sender')");
    console.log("✅ TEST PASSED: REAL WhatsApp Bot: Viewer-tier phone (WHATSAPP_VIEWER_PHONE) can chat");
}

async function verifyTelegramBot() {
    // 0. Disabled bot check (503 response when TELEGRAM_BOT_ENABLED is not 'true')
    process.env.TELEGRAM_BOT_ENABLED = 'false';
    const { req: r503, res: res503 } = createMockTelegramReqRes({});
    await tgWebhookHandler(r503, res503);
    assert.strictEqual(res503.getStatusCode(), 503, "REAL Telegram Bot: Missing/disabled TELEGRAM_BOT_ENABLED returns HTTP 503");
    console.log("✅ TEST PASSED: REAL Telegram Bot: Disabled flag returns 503 Service Unavailable");
    process.env.TELEGRAM_BOT_ENABLED = 'true';

    // 1. Wrong secret token rejected (403)
    const { req: rSecret, res: resSecret } = createMockTelegramReqRes({ message: { chat: { id: 1 }, from: { id: 999888777 }, text: 'hola' } }, { 'x-telegram-bot-api-secret-token': 'wrong' });
    await tgWebhookHandler(rSecret, resSecret);
    assert.strictEqual(resSecret.getStatusCode(), 403, "REAL Telegram Bot: Wrong secret token returns HTTP 403");
    console.log("✅ TEST PASSED: REAL Telegram Bot: Invalid secret token correctly rejected with HTTP 403");

    // 2. Unauthorized sender rejection
    const { req: rUnauth, res: resUnauth } = createMockTelegramReqRes({ message: { chat: { id: 2 }, from: { id: 111222333 }, text: 'hola' } });
    await tgWebhookHandler(rUnauth, resUnauth);
    assert.strictEqual(resUnauth.getData()?.status, 'unauthorized_sender', "REAL Telegram Bot: Unauthorized user id correctly blocked");
    console.log("✅ TEST PASSED: REAL Telegram Bot: Unauthorized Telegram user id correctly blocked");

    // 3. Authorized admin can chat
    const { req: rAdmin, res: resAdmin } = createMockTelegramReqRes({ message: { chat: { id: 3 }, from: { id: 999888777, first_name: 'Gustavo' }, text: '¿cómo van las ventas?' } });
    await tgWebhookHandler(rAdmin, resAdmin);
    assert.strictEqual(resAdmin.getData()?.status, 'success', "REAL Telegram Bot: Authorized admin id gets a successful reply");
    console.log("✅ TEST PASSED: REAL Telegram Bot: Authorized admin id (TELEGRAM_ADMIN_ID) can chat");
}

// Every suite runs, even when an earlier one fails. The previous runner was a
// single .then() chain with one .catch(): the first failed assertion aborted
// everything after it, so a red WhatsApp test silently took the entire Telegram
// suite with it and nobody could tell the difference between "5 tests passed"
// and "5 tests never ran".
const SUITES = [
    ['Core', runCoreUnitTests],
    ['Analytics', runAnalyticsUnitTests],
    ['Plan B aggregation formulas', runPlanBAggregationTests],
    ['Legacy credentials', verifyLegacyLoginRejections],
    ['WhatsApp bot', verifyWhatsAppBot],
    ['Telegram bot', verifyTelegramBot]
];

(async () => {
    const failures = [];

    for (const [name, suite] of SUITES) {
        try {
            await suite();
        } catch (err) {
            failures.push({ name, err });
            console.error(`\n❌ SUITE FAILED: ${name}\n${err && err.message ? err.message : err}\n`);
        }
    }

    if (failures.length === 0) {
        // Factura carta (talonario): dibuja lo que manda la base, sin recalcular.
        const InvoiceRenderer = require('../js/invoice');
        const sampleInvoice = {
            number: 46, control_number: '00-00000046', verify_code: 'AB12CD34',
            issued_at: '2026-10-17T12:15:00Z', client_name: 'María <b>Fernández</b>', client_rif: 'V-12.345.678',
            payment_method: 'Pago Móvil', bcv_rate: 880.12,
            items: [{ desc: 'Pastelito de Carne', qty: 4, price: 2.5, total: 10 }],
            total_usd: 10, base_usd: 8.62, iva_usd: 1.38, total_bs: 8801.2, base_bs: 7587.24, iva_bs: 1213.96, status: 'emitida'
        };
        const invoiceHtml = InvoiceRenderer.render(sampleInvoice, { origin: 'https://www.casalucenzo.com' });
        assert.ok(invoiceHtml.includes('>00046<'), 'Invoice: number must be zero-padded to 5 digits');
        assert.ok(invoiceHtml.includes('00000046'), 'Invoice: control number must be printed');
        assert.ok(invoiceHtml.includes('8.801,20'), 'Invoice: Bs total in es-VE format');
        assert.ok(invoiceHtml.includes('7.587,24') && invoiceHtml.includes('1.213,96'), 'Invoice: base imponible + IVA in Bs');
        assert.ok(/>17<[\s\S]*>10<[\s\S]*>2026</.test(invoiceHtml) && invoiceHtml.includes('08:15'), 'Invoice: date/time in Venezuela time');
        assert.ok(!invoiceHtml.includes('<b>Fernández</b>'), 'Invoice: client name must be HTML-escaped');
        assert.strictEqual(InvoiceRenderer.verifyUrl(sampleInvoice, 'https://www.casalucenzo.com'),
            'https://www.casalucenzo.com/factura/?n=46&c=AB12CD34', 'Invoice: verification link');
        console.log("✅ TEST PASSED: Factura carta (talonario) renders invoice data");

        // Factura que sale sola al cobrar: qué lleva y qué cuentas no la llevan.
        const { invoiceDataForAccount } = require('../js/app');
        const ts = '2026-10-31T12:00:00.000Z';
        const sale = (name, price, extra = {}) => ({ uuid: crypto.randomUUID(), productId: 'pastel_pollo', name, price, timestamp: ts, ...extra });
        assert.strictEqual(InvoiceRenderer.isConsumidorFinal({ client_rif: 'V-00000000' }), true, 'Invoice: V-00000000 is consumidor final');
        const cfData = invoiceDataForAccount([
            sale('Pastel de Pollo [chico flaco] (Pagado - Pago Móvil)', 2.5),
            sale('Pastel de Pollo [chico flaco] (Pagado - Pago Móvil)', 2.5),
            sale('Malta [chico flaco] (Pagado - Pago Móvil)', 0.8, { productId: 'malta', bcvRate: 250 })
        ], 240);
        assert.strictEqual(cfData.clientName, 'CONSUMIDOR FINAL', 'AutoInvoice: sin cédula sale a consumidor final, no con el apodo de la cuenta');
        assert.strictEqual(cfData.clientRif, 'V-00000000', 'AutoInvoice: RIF de consumidor final');
        assert.strictEqual(cfData.paymentMethod, 'Pago Móvil', 'AutoInvoice: forma de pago de la cuenta');
        assert.strictEqual(cfData.bcvRate, 250, 'AutoInvoice: tasa con la que se cobró la cuenta');
        assert.deepStrictEqual(cfData.items, [{ desc: 'Pastel de Pollo', qty: 2, price: 2.5 }, { desc: 'Malta', qty: 1, price: 0.8 }], 'AutoInvoice: ítems agrupados');
        const rifData = invoiceDataForAccount([sale('Pastel de Queso [Miceven - J-12345678-9] (Pagado - Punto de Venta)', 2.5)], 240);
        assert.strictEqual(rifData.clientName, 'Miceven', 'AutoInvoice: con RIF usa el nombre de la cuenta');
        assert.strictEqual(rifData.clientRif, 'J-12345678-9', 'AutoInvoice: con RIF usa el RIF de la cuenta');
        assert.strictEqual(rifData.bcvRate, 240, 'AutoInvoice: sin tasa en la venta usa la del día');
        assert.strictEqual(invoiceDataForAccount([sale('Pastel de Pollo [Mesa 3]', 2.5)], 240).skip, 'sin cobrar', 'AutoInvoice: cuenta sin cobrar no lleva factura');
        assert.strictEqual(invoiceDataForAccount([sale('Pastel de Pollo · Consumo personal [Ana] (Pagado - Efectivo Bs.)', 1.2)], 240).skip, 'personal', 'AutoInvoice: consumo del personal no lleva factura');
        assert.strictEqual(invoiceDataForAccount([sale('Abono [Pedro] (Pagado - Efectivo $)', 5, { productId: 'abono' })], 240).skip, 'abono', 'AutoInvoice: abono de fiado no lleva factura');
        // Delivery: va en la cuenta pero fuera de la factura talonario.
        const withDelivery = invoiceDataForAccount([
            sale('Pastel de Pollo [Ana] (Pagado - Pago Móvil)', 2.5),
            sale('Delivery [Ana] (Pagado - Pago Móvil)', 3, { productId: 'delivery' })
        ], 240);
        assert.deepStrictEqual(withDelivery.items, [{ desc: 'Pastel de Pollo', qty: 1, price: 2.5 }], 'AutoInvoice: el delivery no va en la factura');
        assert.strictEqual(invoiceDataForAccount([sale('Delivery [Ana] (Pagado - Efectivo $)', 3, { productId: 'delivery' })], 240).skip, 'delivery', 'AutoInvoice: cuenta de solo delivery no lleva factura');
        console.log("✅ TEST PASSED: Factura talonario automática al cobrar (consumidor final, personal, sin cobrar, delivery)");
        // Precio fijo en Bs: el talonario debe dar los mismos Bs que el ticket POS.
        const fixedRate = 904.4485;
        const fixedUsd = 2200 / fixedRate;
        const fixedData = invoiceDataForAccount([
            sale('Carne Molida [Ana] (Pagado - Pago Móvil)', fixedUsd, { bcvRate: fixedRate }),
            sale('Carne Molida [Ana] (Pagado - Pago Móvil)', fixedUsd, { bcvRate: fixedRate })
        ], 240);
        const fixedLine = fixedData.items[0];
        assert.strictEqual(Math.round(fixedLine.price * fixedRate * 100) / 100, 2200, 'AutoInvoice: precio fijo Bs 2.200 sigue en Bs 2.200 en el talonario (no 2,43 x tasa)');
        assert.strictEqual(Math.round(fixedLine.qty * fixedLine.price * fixedRate * 100) / 100, 4400, 'AutoInvoice: total en Bs igual al del ticket POS');
        console.log("✅ TEST PASSED: Talonario respeta el precio fijo en Bs");

        // Producto extra: venta del local, va en la factura con su nombre.
        const withExtra = invoiceDataForAccount([
            sale('Pastel de Pollo [Ana] (Pagado - Pago Móvil)', 2.5),
            sale('Jugo de naranja [Ana] (Pagado - Pago Móvil)', 1.5, { productId: 'extra' }),
            sale('Jugo de naranja [Ana] (Pagado - Pago Móvil)', 1.5, { productId: 'extra' })
        ], 240);
        assert.deepStrictEqual(withExtra.items, [{ desc: 'Pastel de Pollo', qty: 1, price: 2.5 }, { desc: 'Jugo de naranja', qty: 2, price: 1.5 }], 'AutoInvoice: el producto extra va en la factura');
        assert.strictEqual(Combos.cleanExtraName(' Jugo [x] (grande) · frío '), 'Jugo x grande frío', 'Extra: nombre sin corchetes ni paréntesis');
        assert.strictEqual(Combos.cleanExtraName('   '), '', 'Extra: nombre vacío no sirve');
        assert.strictEqual(Combos.parseAmount('1.500', 'bs'), 1500, 'Extra: Bs con punto de miles');
        assert.strictEqual(Combos.parseAmount('1.500,50', 'bs'), 1500.5, 'Extra: Bs con miles y decimales');
        assert.strictEqual(Combos.parseAmount('800', 'bs'), 800, 'Extra: Bs simple');
        assert.strictEqual(Combos.parseAmount('2,5', 'usd'), 2.5, 'Extra: $ con coma');
        assert.strictEqual(Combos.parseAmount('jugo', 'bs'), null, 'Extra: texto no sirve');
        assert.strictEqual(Combos.parseAmount('500', 'usd'), null, 'Extra: tope en $');
        assert.ok(Combos.isExtraSale({ productId: 'extra', name: 'Jugo [Ana]' }), 'Extra: reconoce la línea');
        assert.ok(!Combos.isExtraSale({ productId: 'pollo', name: 'Pollo [Extra]' }), 'Extra: un cliente llamado Extra no es extra');
        assert.strictEqual(Combos.extraUsdOf([{ productId: 'pollo', price: 2.5, quantity: 2 }, { productId: 'extra', price: 1.5, quantity: 2 }]), 3, 'Extra: monto de la cuenta');
        console.log("✅ TEST PASSED: Producto extra (nombre y precio libres, va en la factura)");

        // Delivery: monto libre en $, fuera de IVA.
        assert.strictEqual(Combos.parseDeliveryUsd('2,5'), 2.5, 'Delivery: acepta coma decimal');
        assert.strictEqual(Combos.parseDeliveryUsd('$3'), 3, 'Delivery: acepta el signo $');
        assert.strictEqual(Combos.parseDeliveryUsd(''), 0, 'Delivery: vacío = sin delivery');
        assert.strictEqual(Combos.parseDeliveryUsd('tres'), null, 'Delivery: texto no sirve');
        assert.strictEqual(Combos.parseDeliveryUsd('500'), null, 'Delivery: tope contra un dedo de más');
        assert.ok(Combos.isDeliverySale({ productId: 'delivery', name: 'Delivery [Ana]' }), 'Delivery: reconoce la línea por producto');
        assert.ok(Combos.isDeliverySale('Delivery [Ana] (Pagado - Pago Móvil)'), 'Delivery: reconoce la venta por nombre');
        assert.ok(!Combos.isDeliverySale({ productId: 'pollo', name: 'Pollo [Delivery]' }), 'Delivery: un cliente llamado Delivery no es delivery');
        assert.strictEqual(Combos.deliveryUsdOf([{ productId: 'pollo', price: 2.5, quantity: 2 }, { productId: 'delivery', price: 3.5, quantity: 1 }]), 3.5, 'Delivery: monto de la cuenta');
        console.log("✅ TEST PASSED: Delivery con monto libre fuera de IVA");

        // Pedido web: entrega + datos del Pago Móvil en el WhatsApp del cliente.
        const PedidoDelivery = require('../js/pedido-delivery');
        const pedidoWeb = {
            customer_name: 'María Pérez', customer_phone: '0412-1234567',
            items: [{ name: 'Pastel de Pollo', qty: 2, price: 2.5 }], total: 5, payment_method: 'Pago Móvil',
            delivery_method: 'delivery', delivery_address: '  Urb. Las Acacias,\n calle 5 ', delivery_reference: 'frente a la farmacia'
        };
        const waText = PedidoDelivery.buildWhatsappText({ ...pedidoWeb, total_bs: 4400 });
        assert.ok(waText.includes('Total: $5.00 (Bs 4.400)'), 'PedidoDelivery: total en Bs para el Pago Móvil');
        assert.ok(waText.includes('Delivery: Urb. Las Acacias, calle 5'), 'PedidoDelivery: dirección limpia en el WhatsApp');
        assert.ok(waText.includes('Referencia: frente a la farmacia'), 'PedidoDelivery: punto de referencia');
        assert.ok(waText.includes('se cobra aparte'), 'PedidoDelivery: nota del costo del delivery');
        assert.ok(waText.includes('Banco Plaza') && waText.includes('J-508183134') && waText.includes('0412-0839311') && waText.includes('comprobante'),
            'PedidoDelivery: datos del Pago Móvil y pedido de comprobante');
        const waRetiro = PedidoDelivery.buildWhatsappText({ ...pedidoWeb, delivery_method: 'retiro', payment_method: 'Transferencia' });
        assert.ok(waRetiro.includes('Retiro en el local') && !waRetiro.includes('Banco Plaza') && !waRetiro.includes('cobra aparte'),
            'PedidoDelivery: retiro sin dirección ni datos de Pago Móvil');
        assert.ok(PedidoDelivery.whatsappUrl(pedidoWeb).startsWith('https://wa.me/584120839311?text='), 'PedidoDelivery: va al WhatsApp de comprobantes');
        console.log("✅ TEST PASSED: Pedido web con dirección y Pago Móvil en el WhatsApp");

        // Buscador de clientes al cobrar: facturas + cuentas con cédula, sin repetidos.
        const CF = require('../js/clientes-frecuentes');
        assert.deepStrictEqual(CF.parseSaleClient('Pollo [Gina España - V-20172306] (Pagado - Pago Móvil)'), { name: 'Gina España', rif: 'V-20172306' }, 'Clientes: cédula desde la venta');
        assert.deepStrictEqual(CF.parseSaleClient('Pollo [MICEVEN C.A - J-41302282-6]'), { name: 'MICEVEN C.A', rif: 'J-41302282-6' }, 'Clientes: RIF con guion');
        assert.strictEqual(CF.parseSaleClient('Pollo [señor de lentes] (Pagado - Pago Móvil)'), null, 'Clientes: apodo sin cédula no cuenta');
        assert.strictEqual(CF.rifKey('V- 20.172.306'), CF.rifKey('V-20172306'), 'Clientes: misma cédula escrita distinto');
        assert.strictEqual(CF.rifKey('V-00000000'), null, 'Clientes: Consumidor final no entra');
        const dir = CF.buildDirectory(CF.entriesFrom(
            [{ client_name: 'Gina  España', client_rif: 'V- 20172306', sale_timestamp: '2026-11-01T10:00:00Z' },
             { client_name: 'CONSUMIDOR FINAL', client_rif: 'V-00000000', sale_timestamp: '2026-11-02T10:00:00Z' },
             { client_name: 'CVCONCA', client_rif: 'J-41297754', sale_timestamp: '2026-11-04T10:00:00Z' }],
            [{ name: 'Pollo [Gina España - V-20172306] (Pagado - Pago Móvil)', timestamp: '2026-11-05T10:00:00Z' },
             { name: 'Malta [Gina España - V-20172306] (Pagado - Pago Móvil)', timestamp: '2026-11-05T10:00:00Z' },
             { name: 'Pollo [Cliente #4 - V-20172306]', timestamp: '2026-11-06T10:00:00Z' }]
        ));
        assert.strictEqual(dir.length, 2, 'Clientes: uno por cédula, sin Consumidor final');
        assert.deepStrictEqual([dir[0].name, dir[0].rif, dir[0].visits], ['Gina España', 'V-20172306', 3], 'Clientes: nombre más reciente no genérico y visitas');
        assert.strictEqual(CF.search(dir, 'gina espana')[0].rif, 'V-20172306', 'Clientes: busca sin acentos');
        assert.strictEqual(CF.search(dir, '41297')[0].name, 'CVCONCA', 'Clientes: busca por número de cédula');
        assert.strictEqual(CF.search(dir, 'pedro').length, 0, 'Clientes: sin resultados');
        console.log("✅ TEST PASSED: Buscador de clientes frecuentes al cobrar");

        console.log("\n🎉 ALL UNIT TESTS PASSED ON REAL APPLICATION CODE! (100% Verification)");
        process.exit(0);
    }

    console.error(`\n💥 ${failures.length} of ${SUITES.length} suite(s) failed: ${failures.map(f => f.name).join(', ')}`);
    process.exit(1);
})();
