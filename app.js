/* ==========================================================================
   TiendaCalc MX v2.0 — Calculadora de Mostrador + Granel + Equivalencias
   Sin catálogos, sin POS redundante · Súper clara y rápida para toda la familia
   ========================================================================== */

(() => {
  'use strict';

  const STORAGE_KEY = 'tiendacalc_v2_state';

  const defaultPrefs = () => ({
    theme: 'light',
    largeText: false,
    voice: false,
    round50: false,
    tape: [],
    pastSums: []
  });

  let state = loadState();
  let activeTab = 'calc';
  let calcInput = '0';
  let calcExpr = '';
  let justEvaluated = false;
  let paidCash = 0;
  let litLastMode = 'ml';

  const $ = (id) => document.getElementById(id);

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return defaultPrefs();
      return { ...defaultPrefs(), ...JSON.parse(raw) };
    } catch {
      return defaultPrefs();
    }
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch { /* ignore */ }
  }

  function fmtMoney(n) {
    const v = Number(n) || 0;
    const sign = v < 0 ? '-' : '';
    return `${sign}$${Math.abs(v).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }

  function roundTo50(n) {
    return Math.round((Number(n) || 0) * 2) / 2;
  }

  function escapeHtml(s) {
    return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function toast(msg) {
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = msg;
    $('toastContainer').appendChild(el);
    setTimeout(() => el.remove(), 2400);
  }

  // Optional Spanish voice readout for older eyes / quick counter confirmation
  function speak(text, force = false) {
    if (!force && !state.voice) return;
    if (!('speechSynthesis' in window)) return;
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'es-MX';
      u.rate = 0.98;
      window.speechSynthesis.speak(u);
    } catch { /* ignore */ }
  }

  function moneyToWords(n) {
    const val = Math.max(0, Number(n) || 0);
    const pesos = Math.floor(val);
    const cents = Math.round((val - pesos) * 100);
    if (cents === 0) return `${pesos} pesos`;
    return `${pesos} pesos con ${cents} centavos`;
  }

  // Safe arithmetic parser (+, -, *, /, %)
  function safeEval(exprStr) {
    let s = String(exprStr || '').replace(/×/g, '*').replace(/÷/g, '/').replace(/−/g, '-').replace(/,/g, '').trim();
    if (!s) return null;
    s = s.replace(/(\d+(?:\.\d+)?)\s*([+\-])\s*(\d+(?:\.\d+)?)%/g, (_, a, op, b) => `${a}${op}(${a}*${b}/100)`);
    s = s.replace(/(\d+(?:\.\d+)?)%/g, '($1/100)');

    const tokens = [];
    let i = 0;
    while (i < s.length) {
      const ch = s[i];
      if (/\s/.test(ch)) { i++; continue; }
      if (/[0-9.]/.test(ch)) {
        let num = '';
        while (i < s.length && /[0-9.]/.test(s[i])) num += s[i++];
        if (isNaN(Number(num))) return null;
        tokens.push({ t: 'n', v: Number(num) });
        continue;
      }
      if ('+-*/()'.includes(ch)) {
        tokens.push({ t: 'o', v: ch });
        i++;
        continue;
      }
      return null;
    }
    if (!tokens.length) return null;

    let pos = 0;
    const peek = () => tokens[pos];
    const eat = () => tokens[pos++];

    function expr() {
      let l = term();
      while (peek() && peek().t === 'o' && (peek().v === '+' || peek().v === '-')) {
        const op = eat().v;
        l = op === '+' ? l + term() : l - term();
      }
      return l;
    }
    function term() {
      let l = factor();
      while (peek() && peek().t === 'o' && (peek().v === '*' || peek().v === '/')) {
        const op = eat().v;
        const r = factor();
        if (op === '/') { if (r === 0) return NaN; l = l / r; }
        else l = l * r;
      }
      return l;
    }
    function factor() {
      const tok = peek();
      if (!tok) return NaN;
      if (tok.t === 'o' && tok.v === '-') { eat(); return -factor(); }
      if (tok.t === 'o' && tok.v === '+') { eat(); return factor(); }
      if (tok.t === 'o' && tok.v === '(') {
        eat();
        const v = expr();
        if (peek() && peek().v === ')') eat();
        return v;
      }
      if (tok.t === 'n') { eat(); return tok.v; }
      return NaN;
    }

    const res = expr();
    if (pos !== tokens.length || !Number.isFinite(res)) return null;
    return Math.round(res * 10000) / 10000;
  }

  // ==================== NAVIGATION & PREFS ====================
  function switchTab(tab) {
    activeTab = tab;
    document.querySelectorAll('.nav-tab').forEach((b) => {
      const act = b.dataset.tab === tab;
      b.classList.toggle('active', act);
      b.setAttribute('aria-selected', String(act));
    });
    document.querySelectorAll('.tab-panel').forEach((p) => {
      p.classList.toggle('active', p.id === `tab-${tab}`);
    });
    updateTopbarBadge();
  }

  function applyPrefs() {
    document.body.classList.toggle('dark', state.theme === 'dark');
    $('themeToggleBtn').textContent = state.theme === 'dark' ? '☀️' : '🌙';

    document.body.classList.toggle('large-text', Boolean(state.largeText));
    $('largeTextBtn').classList.toggle('active', Boolean(state.largeText));
    $('largeTextBtn').setAttribute('aria-pressed', String(Boolean(state.largeText)));

    $('voiceToggleBtn').classList.toggle('active', Boolean(state.voice));
    $('voiceToggleBtn').textContent = state.voice ? '🔊 Voz ON' : '🔇 Voz';
    $('voiceToggleBtn').setAttribute('aria-pressed', String(Boolean(state.voice)));

    $('round50Toggle').checked = Boolean(state.round50);
  }

  // ==================== CALCULATOR + TAPE ====================
  function updateCalcScreen() {
    $('calcDisplay').textContent = calcInput;
    $('calcExpr').textContent = calcExpr || '\u00a0';
  }

  function pressKey(key) {
    if (key === 'C') {
      calcInput = '0';
      calcExpr = '';
      justEvaluated = false;
      updateCalcScreen();
      return;
    }
    if (key === 'BACK') {
      calcInput = (justEvaluated || calcInput.length <= 1) ? '0' : calcInput.slice(0, -1);
      if (justEvaluated) calcExpr = '';
      justEvaluated = false;
      updateCalcScreen();
      return;
    }
    if (key === '=') {
      const rawExpr = calcInput.trim();
      const res = safeEval(rawExpr);
      if (res === null) { toast('Operación no válida'); return; }
      const rounded = Math.round(res * 100) / 100;
      const niceExpr = rawExpr.replace(/\*/g, ' × ').replace(/\//g, ' ÷ ').replace(/\+/g, ' + ').replace(/-/g, ' − ');
      calcExpr = `${niceExpr} =`;
      calcInput = String(rounded);
      justEvaluated = true;
      // Auto-record every '=' calculation into History so users always see their operations!
      if (/[+\-*/%]/.test(rawExpr)) {
        const timeStr = new Date().toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' });
        state.pastSums.unshift({
          id: `op_${Date.now()}`,
          kind: 'op',
          time: timeStr,
          expr: niceExpr,
          total: rounded,
          count: 1,
          items: [{ id: `t_${Date.now()}`, amount: rounded, label: niceExpr, detail: `Operación ${timeStr}` }]
        });
        if (state.pastSums.length > 40) state.pastSums.length = 40;
        saveState();
        renderTape();
      }
      updateCalcScreen();
      speak(`Resultado ${moneyToWords(rounded)}`);
      return;
    }
    if (['+', '-', '*', '/', '%'].includes(key)) {
      justEvaluated = false;
      const last = calcInput.slice(-1);
      if (['+', '-', '*', '/'].includes(last) && key !== '%') {
        calcInput = calcInput.slice(0, -1) + key;
      } else {
        calcInput += key;
      }
      updateCalcScreen();
      return;
    }

    if (justEvaluated) {
      calcInput = key === '.' ? '0.' : (key === '00' ? '0' : key);
      calcExpr = '';
      justEvaluated = false;
    } else if (calcInput === '0' && key !== '.') {
      calcInput = key === '00' ? '0' : key;
    } else {
      if (key === '.') {
        const parts = calcInput.split(/[+\-*/%]/);
        if (parts[parts.length - 1].includes('.')) return;
      }
      calcInput += key;
    }
    updateCalcScreen();
  }

  function addEntryToTape(amount, label, detail = '') {
    const cleanAmt = Math.round((Number(amount) || 0) * 100) / 100;
    if (cleanAmt === 0) {
      toast('Escribe un número mayor a 0');
      return;
    }
    state.tape.push({
      id: `t_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      amount: cleanAmt,
      label,
      detail
    });
    saveState();
    renderTape();
    const { finalTotal } = getTapeTotals();
    speak(`Sumado ${moneyToWords(cleanAmt)}. Total ${moneyToWords(finalTotal)}`);
  }

  function addCalcToTape() {
    const raw = calcInput.trim();
    const val = safeEval(raw);
    if (val === null || val === 0) {
      toast('Escribe una cantidad primero');
      return;
    }
    const niceExpr = raw.replace(/\*/g, ' × ').replace(/\//g, ' ÷ ').replace(/\+/g, ' + ').replace(/-/g, ' − ');
    const isComplex = /[+\-*/%]/.test(raw);
    addEntryToTape(val, isComplex ? niceExpr : 'Suma directa', isComplex ? `Resultado de ${niceExpr}` : '');
    calcInput = '0';
    calcExpr = '';
    justEvaluated = false;
    updateCalcScreen();
  }

  function getTapeTotals() {
    const exact = Math.round(state.tape.reduce((a, r) => a + r.amount, 0) * 100) / 100;
    const finalTotal = state.round50 ? roundTo50(exact) : exact;
    return { exact, finalTotal };
  }

  function updateTopbarBadge() {
    const { finalTotal } = getTapeTotals();
    $('topbarSumVal').textContent = fmtMoney(finalTotal);
    $('totalBadgeBtn').classList.toggle('hidden', activeTab === 'calc' || state.tape.length === 0);
  }

  function renderTape() {
    const list = $('tapeList');
    $('tapeCount').textContent = `${state.tape.length} ${state.tape.length === 1 ? 'renglón' : 'renglones'}`;
    $('pastCount').textContent = String(state.pastSums.length);

    if (!state.tape.length) {
      list.innerHTML = `
        <div class="tape-empty">
          <div class="tape-empty-icon">🧾</div>
          <strong>Tu lista está en ceros</strong>
          <span>Escribe un monto y presiona <b>＋ Sumar a la lista</b>, o calcula algo en <b>⚖️ Granel</b>.</span>
        </div>`;
    } else {
      list.innerHTML = state.tape.map((item, idx) => `
        <div class="tape-row">
          <span class="tape-num mono">${idx + 1}</span>
          <div class="tape-info">
            <div class="tape-label">${escapeHtml(item.label)}</div>
            ${item.detail ? `<div class="tape-sub mono">${escapeHtml(item.detail)}</div>` : ''}
          </div>
          <div class="tape-amount mono">${fmtMoney(item.amount)}</div>
          <button class="tape-del" data-del-id="${item.id}" title="Quitar este renglón">✕</button>
        </div>
      `).join('');
      list.scrollTop = list.scrollHeight;
    }

    const { exact, finalTotal } = getTapeTotals();
    const showExact = state.round50 && Math.abs(exact - finalTotal) > 0.001;
    $('exactBeforeRound').classList.toggle('hidden', !showExact);
    $('exactBeforeRound').textContent = `Exacto sin redondeo: ${fmtMoney(exact)}`;
    $('tapeGrandTotal').textContent = fmtMoney(finalTotal);

    // Mini-tape strip right inside calculator screen (super visible on phones!)
    const mini = $('miniTapeStrip');
    if (mini) {
      if (state.tape.length > 0) {
        const last = state.tape[state.tape.length - 1];
        mini.classList.remove('hidden');
        mini.innerHTML = `<span>🧾 Último: <b>${escapeHtml(last.label)}</b> (${fmtMoney(last.amount)})</span><strong class="mono text-primary">Suma: ${fmtMoney(finalTotal)}</strong>`;
      } else if (state.pastSums.length > 0) {
        const lastOp = state.pastSums[0];
        mini.classList.remove('hidden');
        mini.innerHTML = `<span>🕒 Historial: <b>${escapeHtml(lastOp.expr || 'Cuenta guardada')}</b></span><strong class="mono text-primary">${fmtMoney(lastOp.total)}</strong>`;
      } else {
        mini.classList.add('hidden');
      }
    }

    updateChange();
    updateTopbarBadge();
    renderPastSums();
  }

  function updateChange() {
    const { finalTotal } = getTapeTotals();
    const banner = $('changeBanner');
    const lbl = $('changeLabel');
    const val = $('changeValue');

    if (finalTotal <= 0 || paidCash <= 0) {
      banner.className = 'change-banner neutral';
      lbl.textContent = 'Cambio a dar';
      val.textContent = '$0.00';
      return;
    }

    const diff = Math.round((paidCash - finalTotal) * 100) / 100;
    if (diff >= 0) {
      banner.className = 'change-banner ok';
      lbl.textContent = 'Cambio a dar';
      val.textContent = fmtMoney(diff);
    } else {
      banner.className = 'change-banner short';
      lbl.textContent = 'Falta por pagar';
      val.textContent = fmtMoney(Math.abs(diff));
    }
  }

  function archiveAndResetTape() {
    if (!state.tape.length) {
      paidCash = 0;
      $('paidInput').value = '';
      updateChange();
      toast('La lista ya está en ceros');
      return;
    }
    const { finalTotal } = getTapeTotals();
    const timeStr = new Date().toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' });
    state.pastSums.unshift({
      id: `p_${Date.now()}`,
      kind: 'sum',
      time: timeStr,
      total: finalTotal,
      count: state.tape.length,
      items: structuredClone(state.tape)
    });
    if (state.pastSums.length > 40) state.pastSums.length = 40;
    state.tape = [];
    paidCash = 0;
    $('paidInput').value = '';
    saveState();
    renderTape();
    toast(`✅ Cuenta de ${fmtMoney(finalTotal)} guardada en Historial`);
  }

  function renderPastSums() {
    const box = $('pastHistoryList');
    if (!state.pastSums.length) {
      box.innerHTML = `<p class="step-hint" style="padding:16px;text-align:center;">Todavía no hay historial.<br>Haz una operación con <b>=</b> o guarda una lista con <b>🔄 Nueva suma</b> y aquí aparecerá.</p>`;
      return;
    }
    box.innerHTML = state.pastSums.map((p, idx) => {
      const isOp = p.kind === 'op';
      const title = isOp ? `🧮 ${escapeHtml(p.expr)}` : `🧾 Cuenta guardada (${p.count} renglones)`;
      const hint = isOp ? `${p.time} · Toca para sumar a tu lista` : `${p.time} · Toca para volver a abrir`;
      return `
        <div class="past-item" data-restore-idx="${idx}">
          <div style="min-width:0;">
            <div style="font-weight:700;" class="mono">${title}</div>
            <div class="step-hint">${hint}</div>
          </div>
          <strong class="mono text-primary" style="font-size:1.08rem;white-space:nowrap;">${fmtMoney(p.total)}</strong>
        </div>`;
    }).join('');
  }

  // ==================== GRANEL (SIN CATÁLOGO) ====================
  function recalcGranel() {
    const priceKg = Math.max(0, parseFloat($('granelPriceKg').value) || 0);
    $('sheetPriceTitle').textContent = fmtMoney(priceKg);

    // Mode A: Weight -> Money
    const grams = Math.max(0, parseFloat($('inputGrams').value) || 0);
    const exactMoney = (grams / 1000) * priceKg;
    const roundedMoney = roundTo50(exactMoney);
    $('outWeightMoney').textContent = fmtMoney(exactMoney);
    $('outWeightDetail').textContent = `Redondeado a $0.50: ${fmtMoney(roundedMoney)} · (${grams} g a ${fmtMoney(priceKg)}/kg)`;

    // Mode B: Money -> Weight
    const pesos = Math.max(0, parseFloat($('inputPesos').value) || 0);
    const neededGrams = priceKg > 0 ? Math.round((pesos / priceKg) * 1000) : 0;
    $('outMoneyGrams').textContent = `${neededGrams.toLocaleString('es-MX')} g`;
    $('outMoneyKilos').textContent = `En kilos: ${(neededGrams / 1000).toFixed(3)} kg · (Por ${fmtMoney(pesos)} a ${fmtMoney(priceKg)}/kg)`;
    $('addMoneyExactBtn').textContent = `＋ Sumar ${fmtMoney(pesos)} a la calculadora`;

    // Live Cheat-Sheet Tables
    const weights = [
      { lbl: '100 g', g: 100 },
      { lbl: '⅛ kg (125 g)', g: 125 },
      { lbl: '¼ kg (250 g)', g: 250 },
      { lbl: '½ kg (500 g)', g: 500 },
      { lbl: '¾ kg (750 g)', g: 750 },
      { lbl: '1 kg (1000 g)', g: 1000 }
    ];
    $('sheetByWeight').innerHTML = weights.map((w) => {
      const m = (w.g / 1000) * priceKg;
      return `
        <tr>
          <td><strong>${w.lbl}</strong></td>
          <td class="mono"><strong>${fmtMoney(m)}</strong></td>
          <td><button class="btn btn-soft btn-xs" data-sheet-g="${w.g}">+ Sumar</button></td>
        </tr>`;
    }).join('');

    const monies = [5, 10, 15, 20, 30, 50];
    $('sheetByMoney').innerHTML = monies.map((m) => {
      const g = priceKg > 0 ? Math.round((m / priceKg) * 1000) : 0;
      return `
        <tr>
          <td class="mono"><strong>${fmtMoney(m)}</strong></td>
          <td class="mono"><strong>${g} g</strong></td>
          <td><button class="btn btn-soft btn-xs" data-sheet-m="${m}">+ Sumar</button></td>
        </tr>`;
    }).join('');
  }

  function sendGranelToCalc({ grams, pesos }) {
    const priceKg = Math.max(0, parseFloat($('granelPriceKg').value) || 0);
    if (priceKg <= 0) { toast('Primero escribe el precio por kilo'); return; }

    let finalPrice, finalGrams;
    if (pesos !== undefined) {
      finalPrice = Math.round(pesos * 100) / 100;
      finalGrams = Math.round((pesos / priceKg) * 1000);
    } else {
      finalGrams = Math.round(grams);
      finalPrice = Math.round(((grams / 1000) * priceKg) * 100) / 100;
    }
    if (finalPrice <= 0) { toast('Ingresa un peso o monto mayor a cero'); return; }

    const wStr = finalGrams >= 1000 ? `${(finalGrams / 1000).toFixed(3)} kg` : `${finalGrams} g`;
    addEntryToTape(finalPrice, `Granel (${wStr})`, `${wStr} @ ${fmtMoney(priceKg)}/kg`);
    toast(`⚖️ Sumado ${fmtMoney(finalPrice)} (${wStr})`);
  }

  // ==================== OTRAS MEDIDAS Y EQUIVALENCIAS ====================
  function recalcLitros() {
    const priceL = Math.max(0, parseFloat($('litPrice').value) || 0);
    if (litLastMode === 'money') {
      const pesos = Math.max(0, parseFloat($('litMoney').value) || 0);
      const ml = priceL > 0 ? Math.round((pesos / priceL) * 1000) : 0;
      $('litMl').value = ml;
      $('litResLabel').textContent = `Por ${fmtMoney(pesos)} debes dar:`;
      $('litResValue').textContent = `${ml.toLocaleString('es-MX')} ml (${(ml / 1000).toFixed(2)} L)`;
    } else {
      const ml = Math.max(0, parseFloat($('litMl').value) || 0);
      const cost = (ml / 1000) * priceL;
      $('litResLabel').textContent = `Total por ${ml} ml (${(ml / 1000).toFixed(2)} L)`;
      $('litResValue').textContent = fmtMoney(cost);
    }
  }

  function recalcPack() {
    const packPrice = Math.max(0, parseFloat($('packPrice').value) || 0);
    const units = Math.max(1, parseFloat($('packTotalUnits').value) || 1);
    const qty = Math.max(1, parseFloat($('packBuyQty').value) || 1);
    const unitPrice = packPrice / units;
    const total = unitPrice * qty;
    $('packUnitHint').textContent = `Cada pieza sale a ${fmtMoney(unitPrice)} (${qty} pzas)`;
    $('packTotalValue').textContent = fmtMoney(total);
  }

  function recalcPct() {
    const base = Math.max(0, parseFloat($('pctBase').value) || 0);
    const pct = Math.max(0, parseFloat($('pctVal').value) || 0);
    document.querySelectorAll('.pctEcho').forEach((el) => { el.textContent = String(pct); });
    const minus = base * (1 - pct / 100);
    const plus = base * (1 + pct / 100);
    $('pctMinusOut').textContent = fmtMoney(minus);
    $('pctPlusOut').textContent = fmtMoney(plus);
  }

  // ==================== EVENTS ====================
  function bindEvents() {
    // Tabs
    document.querySelectorAll('.nav-tab').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });
    $('totalBadgeBtn').addEventListener('click', () => switchTab('calc'));

    // Senior-friendly toggles
    $('largeTextBtn').addEventListener('click', () => {
      state.largeText = !state.largeText;
      saveState();
      applyPrefs();
      toast(state.largeText ? '🔍 Letra grande activada' : 'Tamaño de letra normal');
    });

    $('voiceToggleBtn').addEventListener('click', () => {
      state.voice = !state.voice;
      saveState();
      applyPrefs();
      if (state.voice) speak('Voz activada', true);
      toast(state.voice ? '🔊 Voz activada' : '🔇 Voz desactivada');
    });

    $('themeToggleBtn').addEventListener('click', () => {
      state.theme = state.theme === 'dark' ? 'light' : 'dark';
      saveState();
      applyPrefs();
    });

    // Calculator keypad
    $('calcKeypad').addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (!btn) return;
      if (btn.id === 'addToTapeBtn') addCalcToTape();
      else if (btn.dataset.key) pressKey(btn.dataset.key);
    });

    // Tape events
    $('tapeList').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-del-id]');
      if (!btn) return;
      state.tape = state.tape.filter((r) => r.id !== btn.dataset.delId);
      saveState();
      renderTape();
    });

    $('round50Toggle').addEventListener('change', (e) => {
      state.round50 = e.target.checked;
      saveState();
      renderTape();
    });

    $('speakTotalBtn').addEventListener('click', () => {
      const { finalTotal } = getTapeTotals();
      if (paidCash > 0 && paidCash >= finalTotal) {
        const chg = Math.round((paidCash - finalTotal) * 100) / 100;
        speak(`Total ${moneyToWords(finalTotal)}. Su cambio es ${moneyToWords(chg)}`, true);
      } else {
        speak(`Total ${moneyToWords(finalTotal)}`, true);
      }
    });

    function setHistoryVisible(show) {
      $('pastHistoryPanel').classList.toggle('hidden', !show);
      $('activeTapeSection').classList.toggle('hidden', show);
      $('toggleHistoryBtn').classList.toggle('btn-primary', show);
      $('toggleHistoryBtn').classList.toggle('btn-soft', !show);
    }

    $('newSumBtn').addEventListener('click', () => {
      setHistoryVisible(false);
      archiveAndResetTape();
    });
    $('toggleHistoryBtn').addEventListener('click', () => {
      const willShow = $('pastHistoryPanel').classList.contains('hidden');
      setHistoryVisible(willShow);
    });
    $('closeHistoryBtn')?.addEventListener('click', () => setHistoryVisible(false));

    $('pastHistoryList').addEventListener('click', (e) => {
      const row = e.target.closest('[data-restore-idx]');
      if (!row) return;
      const picked = state.pastSums[Number(row.dataset.restoreIdx)];
      if (!picked) return;
      if (picked.kind === 'op') {
        addEntryToTape(picked.total, picked.expr, `Desde historial (${picked.time})`);
        setHistoryVisible(false);
        toast(`＋ Sumado ${fmtMoney(picked.total)} a tu lista`);
      } else {
        state.tape = structuredClone(picked.items);
        saveState();
        renderTape();
        setHistoryVisible(false);
        toast(`🕒 Abriste la cuenta de las ${picked.time}`);
      }
    });

    $('clearAllPastBtn').addEventListener('click', () => {
      state.pastSums = [];
      saveState();
      renderTape();
      toast('Historial limpiado');
    });

    // Quick Change
    $('paidInput').addEventListener('input', (e) => {
      paidCash = Math.max(0, parseFloat(e.target.value) || 0);
      updateChange();
    });

    $('clearPaidBtn').addEventListener('click', () => {
      paidCash = 0;
      $('paidInput').value = '';
      updateChange();
    });

    document.querySelectorAll('[data-bill]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const bill = Number(btn.dataset.bill);
        const { finalTotal } = getTapeTotals();
        paidCash = (paidCash > 0 && paidCash < finalTotal) ? paidCash + bill : bill;
        $('paidInput').value = paidCash;
        updateChange();
        if (paidCash >= finalTotal && finalTotal > 0) {
          speak(`Cambio ${moneyToWords(paidCash - finalTotal)}`);
        }
      });
    });

    // ==================== GRANEL EVENTS ====================
    $('granelPriceKg').addEventListener('input', recalcGranel);
    document.querySelectorAll('[data-pkg]').forEach((btn) => {
      btn.addEventListener('click', () => {
        $('granelPriceKg').value = btn.dataset.pkg;
        recalcGranel();
      });
    });

    $('btnModeWeight').addEventListener('click', () => {
      $('btnModeWeight').classList.add('active');
      $('btnModeMoney').classList.remove('active');
      $('panelByWeight').classList.remove('hidden');
      $('panelByMoney').classList.add('hidden');
    });

    $('btnModeMoney').addEventListener('click', () => {
      $('btnModeMoney').classList.add('active');
      $('btnModeWeight').classList.remove('active');
      $('panelByMoney').classList.remove('hidden');
      $('panelByWeight').classList.add('hidden');
      setTimeout(() => $('inputPesos').select(), 25);
    });

    $('inputGrams').addEventListener('input', () => {
      const g = Math.max(0, parseFloat($('inputGrams').value) || 0);
      $('inputKilos').value = (g / 1000).toFixed(3);
      recalcGranel();
    });

    $('inputKilos').addEventListener('input', () => {
      const k = Math.max(0, parseFloat($('inputKilos').value) || 0);
      $('inputGrams').value = Math.round(k * 1000);
      recalcGranel();
    });

    $('inputPesos').addEventListener('input', recalcGranel);

    document.querySelectorAll('[data-grams]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const g = Number(btn.dataset.grams);
        $('inputGrams').value = g;
        $('inputKilos').value = (g / 1000).toFixed(3);
        recalcGranel();
        const priceKg = parseFloat($('granelPriceKg').value) || 0;
        speak(`Se cobran ${moneyToWords((g / 1000) * priceKg)}`);
      });
    });

    document.querySelectorAll('[data-pesos]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const p = Number(btn.dataset.pesos);
        $('inputPesos').value = p;
        recalcGranel();
        const priceKg = parseFloat($('granelPriceKg').value) || 0;
        if (priceKg > 0) speak(`Pesar ${Math.round((p / priceKg) * 1000)} gramos`);
      });
    });

    $('addWeightExactBtn').addEventListener('click', () => {
      sendGranelToCalc({ grams: parseFloat($('inputGrams').value) || 0 });
    });

    $('addMoneyExactBtn').addEventListener('click', () => {
      sendGranelToCalc({ pesos: parseFloat($('inputPesos').value) || 0 });
    });

    $('tab-granel').addEventListener('click', (e) => {
      const gBtn = e.target.closest('[data-sheet-g]');
      if (gBtn) { sendGranelToCalc({ grams: Number(gBtn.dataset.sheetG) }); return; }
      const mBtn = e.target.closest('[data-sheet-m]');
      if (mBtn) { sendGranelToCalc({ pesos: Number(mBtn.dataset.sheetM) }); }
    });

    // ==================== MEDIDAS EVENTS ====================
    $('litPrice').addEventListener('input', recalcLitros);
    $('litMl').addEventListener('input', () => { litLastMode = 'ml'; $('litMoney').value = ''; recalcLitros(); });
    $('litMoney').addEventListener('input', () => { litLastMode = 'money'; recalcLitros(); });
    document.querySelectorAll('[data-ml]').forEach((b) => {
      b.addEventListener('click', () => {
        litLastMode = 'ml';
        $('litMl').value = b.dataset.ml;
        $('litMoney').value = '';
        recalcLitros();
      });
    });
    $('addLitToCalcBtn').addEventListener('click', () => {
      const priceL = Math.max(0, parseFloat($('litPrice').value) || 0);
      const ml = Math.max(0, parseFloat($('litMl').value) || 0);
      const total = litLastMode === 'money' ? (parseFloat($('litMoney').value) || 0) : ((ml / 1000) * priceL);
      if (total <= 0) return;
      addEntryToTape(total, `Líquido (${ml} ml)`, `${ml} ml @ ${fmtMoney(priceL)}/L`);
      toast(`🧴 Sumado ${fmtMoney(total)}`);
    });

    ['packPrice', 'packTotalUnits', 'packBuyQty'].forEach((id) => $(id).addEventListener('input', recalcPack));
    document.querySelectorAll('[data-pack]').forEach((b) => {
      b.addEventListener('click', () => {
        $('packTotalUnits').value = b.dataset.pack;
        recalcPack();
      });
    });
    $('addPackToCalcBtn').addEventListener('click', () => {
      const packPrice = Math.max(0, parseFloat($('packPrice').value) || 0);
      const units = Math.max(1, parseFloat($('packTotalUnits').value) || 1);
      const qty = Math.max(1, parseFloat($('packBuyQty').value) || 1);
      const total = (packPrice / units) * qty;
      if (total <= 0) return;
      addEntryToTape(total, `${qty} pzas (paquete de ${units})`, `${fmtMoney(packPrice / units)} c/u`);
      toast(`🥚 Sumado ${fmtMoney(total)}`);
    });

    ['pctBase', 'pctVal'].forEach((id) => $(id).addEventListener('input', recalcPct));
    document.querySelectorAll('[data-pct]').forEach((b) => {
      b.addEventListener('click', () => {
        $('pctVal').value = b.dataset.pct;
        recalcPct();
      });
    });
    $('addPctMinusBtn').addEventListener('click', () => {
      const base = parseFloat($('pctBase').value) || 0;
      const pct = parseFloat($('pctVal').value) || 0;
      addEntryToTape(base * (1 - pct / 100), `Con −${pct}% de ${fmtMoney(base)}`);
      toast(`🏷️ Sumado con −${pct}%`);
    });
    $('addPctPlusBtn').addEventListener('click', () => {
      const base = parseFloat($('pctBase').value) || 0;
      const pct = parseFloat($('pctVal').value) || 0;
      addEntryToTape(base * (1 + pct / 100), `Con +${pct}% de ${fmtMoney(base)}`);
      toast(`🏷️ Sumado con +${pct}%`);
    });

    // Global keyboard support (Numpad & F1-F3)
    window.addEventListener('keydown', (e) => {
      if (e.key === 'F1') { e.preventDefault(); switchTab('calc'); return; }
      if (e.key === 'F2') { e.preventDefault(); switchTab('granel'); return; }
      if (e.key === 'F3') { e.preventDefault(); switchTab('medidas'); return; }

      if (activeTab !== 'calc') return;
      if (['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName)) return;

      if (/^[0-9.]$/.test(e.key) || ['+', '-', '*', '/', '%'].includes(e.key)) {
        e.preventDefault();
        pressKey(e.key);
      } else if (e.key === 'Backspace') { e.preventDefault(); pressKey('BACK'); }
      else if (e.key === 'Escape') { e.preventDefault(); pressKey('C'); }
      else if (e.key === 'Enter') { e.preventDefault(); addCalcToTape(); }
      else if (e.key === '=') { e.preventDefault(); pressKey('='); }
    });
  }

  // PWA Install button (Android Chrome / Desktop Edge & Chrome)
  let deferredInstallPrompt = null;
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    $('installPwaBtn')?.classList.remove('hidden');
  });

  $('installPwaBtn')?.addEventListener('click', async () => {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    const { outcome } = await deferredInstallPrompt.userChoice;
    if (outcome === 'accepted') {
      toast('🎉 ¡TiendaCalc MX instalada!');
      $('installPwaBtn')?.classList.add('hidden');
    }
    deferredInstallPrompt = null;
  });

  // Service Worker for PWA
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }

  function init() {
    applyPrefs();
    bindEvents();
    updateCalcScreen();
    renderTape();
    recalcGranel();
    recalcLitros();
    recalcPack();
    recalcPct();
  }

  init();
})();
