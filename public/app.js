const CATEGORIES = [
  'Lebensmittel',
  'Restaurant & Café',
  'Transport',
  'Wohnen & Nebenkosten',
  'Gesundheit',
  'Freizeit & Hobby',
  'Kleidung',
  'Abos & Online-Dienste',
  'Sonstiges'
];

const DB_NAME = 'expenseTrackerDB';
const DB_VERSION = 2;
const STORE_NAME = 'expenses';
const RECURRING_STORE_NAME = 'recurringTemplates';

let inlineEditingId = null;

function loadCustomCategories() {
  try {
    const raw = JSON.parse(localStorage.getItem('customCategories') || '[]');
    const deduped = [...new Set(raw)];
    if (deduped.length !== raw.length) saveCustomCategories(deduped);
    return deduped;
  } catch {
    return [];
  }
}

function removeCustomCategory(name) {
  saveCustomCategories(loadCustomCategories().filter((c) => c !== name));
}

function saveCustomCategories(cats) {
  localStorage.setItem('customCategories', JSON.stringify(cats));
}

function getAllCategories() {
  return [...CATEGORIES, ...loadCustomCategories()];
}

// Repariert die Kategorie-Auswahl, falls eine eigene Kategorie (z.B. durch geleerte
// Browserdaten) aus localStorage verschwunden ist: jede Kategorie, die noch in echten
// Ausgaben/wiederkehrenden Zahlungen vorkommt, aber nicht mehr in der Liste steht, wird
// automatisch wieder als eigene Kategorie aufgenommen.
async function reconcileCustomCategories() {
  const known = new Set(getAllCategories());
  const [expenses, templates] = await Promise.all([getAllExpenses(), getAllRecurringTemplates()]);
  const recovered = new Set();
  for (const e of expenses) {
    if (e.category && !known.has(e.category)) recovered.add(e.category);
  }
  for (const t of templates) {
    if (t.category && !known.has(t.category)) recovered.add(t.category);
  }
  if (recovered.size === 0) return false;
  saveCustomCategories([...loadCustomCategories(), ...recovered]);
  return true;
}

function categoryOptionsHtml(selected) {
  const options = getAllCategories()
    .map(c => `<option value="${c}" ${c === selected ? 'selected' : ''}>${c}</option>`)
    .join('');
  return options + `<option value="__new__">+ Neue Kategorie…</option>`;
}

function attachCategoryAddHandler(select) {
  let previousValue = select.value;
  select.addEventListener('focus', () => { previousValue = select.value; });
  select.addEventListener('change', async () => {
    if (select.value !== '__new__') {
      previousValue = select.value;
      return;
    }
    const name = (prompt('Name der neuen Kategorie:') || '').trim();
    if (!name) {
      select.value = previousValue;
      return;
    }
    const custom = loadCustomCategories();
    if (!getAllCategories().includes(name)) {
      custom.push(name);
      saveCustomCategories(custom);
      await autoSyncIfConnected();
    }
    select.innerHTML = categoryOptionsHtml(name);
    previousValue = name;
  });
}

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'id', autoIncrement: true });
        store.createIndex('date', 'date');
        store.createIndex('category', 'category');
      }
      if (!db.objectStoreNames.contains(RECURRING_STORE_NAME)) {
        db.createObjectStore(RECURRING_STORE_NAME, { keyPath: 'id', autoIncrement: true });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function addExpense(expense) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).add(expense);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function updateExpense(expense) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(expense);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function getExpense(id) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).get(id);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function getAllExpenses() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).getAll();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function deleteExpense(id) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function addRecurringTemplate(t) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(RECURRING_STORE_NAME, 'readwrite');
    tx.objectStore(RECURRING_STORE_NAME).add(t);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function updateRecurringTemplate(t) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(RECURRING_STORE_NAME, 'readwrite');
    tx.objectStore(RECURRING_STORE_NAME).put(t);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function deleteRecurringTemplate(id) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(RECURRING_STORE_NAME, 'readwrite');
    tx.objectStore(RECURRING_STORE_NAME).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function getRecurringTemplate(id) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(RECURRING_STORE_NAME, 'readonly');
    const req = tx.objectStore(RECURRING_STORE_NAME).get(id);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function getAllRecurringTemplates() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(RECURRING_STORE_NAME, 'readonly');
    const req = tx.objectStore(RECURRING_STORE_NAME).getAll();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function parseAmount(str) {
  const normalized = String(str).trim().replace(',', '.');
  const value = parseFloat(normalized);
  if (isNaN(value) || value < 0) return null;
  return value;
}

function formatCurrency(value) {
  return value.toLocaleString('de-DE', { style: 'currency', currency: 'EUR' });
}

function formatDate(isoDate) {
  const d = new Date(isoDate + 'T00:00:00');
  return d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

function populateCategorySelect() {
  const select = document.getElementById('category');
  select.innerHTML = categoryOptionsHtml(getAllCategories()[0]);
  attachCategoryAddHandler(select);
}

function renderExpenseRows(expenses, container, limit) {
  const sorted = [...expenses].sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);
  const list = limit ? sorted.slice(0, limit) : sorted;
  if (list.length === 0) {
    container.innerHTML = '<div class="empty-state">Noch keine Ausgaben erfasst.</div>';
    return;
  }
  container.innerHTML = list.map(e => {
    if (e.id === inlineEditingId) return renderInlineEditRow(e);
    return `
    <div class="expense-item">
      <div class="expense-main">
        <span class="expense-merchant">${escapeHtml(e.merchant)}</span>
        <span class="expense-meta">${formatDate(e.date)}${e.note ? ' · ' + escapeHtml(e.note) : ''}</span>
        <span class="badge">${escapeHtml(e.category)}</span>
      </div>
      <div class="expense-actions">
        <span class="expense-amount">${formatCurrency(e.amount)}</span>
        ${e.paperlessDocumentId
          ? `<a href="https://docs.schlak.it/documents/${e.paperlessDocumentId}/" target="_blank" rel="noopener" class="archive-btn" title="Beleg ansehen">📄</a>`
          : ''}
        <button class="edit-btn" data-id="${e.id}" title="Bearbeiten">✎</button>
        <button class="delete-btn" data-id="${e.id}" title="Löschen">✕</button>
      </div>
    </div>
  `;
  }).join('');

  container.querySelectorAll('.delete-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      await deleteExpense(Number(btn.dataset.id));
      await refresh();
      await autoSyncIfConnected();
    });
  });

  container.querySelectorAll('.edit-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      inlineEditingId = Number(btn.dataset.id);
      refresh();
    });
  });

  const inlineCategorySelect = container.querySelector('.edit-category');
  if (inlineCategorySelect) attachCategoryAddHandler(inlineCategorySelect);

  const saveBtn = container.querySelector('.save-inline-btn');
  if (saveBtn) {
    saveBtn.addEventListener('click', async () => {
      const id = Number(saveBtn.dataset.id);
      const row = container.querySelector(`.expense-item.editing[data-editing-id="${id}"]`);
      const amount = parseAmount(row.querySelector('.edit-amount').value);
      if (amount === null) {
        alert('Bitte einen gültigen Betrag eingeben.');
        return;
      }
      const updated = {
        id,
        amount,
        merchant: row.querySelector('.edit-merchant').value.trim(),
        date: row.querySelector('.edit-date').value,
        category: row.querySelector('.edit-category').value,
        note: row.querySelector('.edit-note').value.trim(),
        source: 'manual',
        createdAt: Date.now()
      };
      await updateExpense(updated);
      inlineEditingId = null;
      await refresh();
      await autoSyncIfConnected();
    });
  }

  const cancelBtn = container.querySelector('.cancel-inline-btn');
  if (cancelBtn) {
    cancelBtn.addEventListener('click', () => {
      inlineEditingId = null;
      refresh();
    });
  }
}

function renderInlineEditRow(e) {
  return `
    <div class="expense-item editing" data-editing-id="${e.id}">
      <div class="inline-edit-form">
        <div class="inline-edit-label">✎ Bearbeiten</div>
        <div>
          <label>Betrag (€)</label>
          <input type="text" class="edit-amount" inputmode="decimal" pattern="[0-9]*[.,]?[0-9]*" value="${e.amount}">
        </div>
        <div>
          <label>Händler</label>
          <input type="text" class="edit-merchant" value="${escapeHtml(e.merchant)}">
        </div>
        <div class="row-2">
          <div>
            <label>Datum</label>
            <input type="date" class="edit-date" value="${e.date}">
          </div>
          <div>
            <label>Kategorie</label>
            <select class="edit-category">${categoryOptionsHtml(e.category)}</select>
          </div>
        </div>
        <div>
          <label>Notiz</label>
          <input type="text" class="edit-note" value="${escapeHtml(e.note || '')}">
        </div>
        <div class="row-2">
          <button type="button" class="save-inline-btn" data-id="${e.id}">Speichern</button>
          <button type="button" class="secondary cancel-inline-btn">Abbrechen</button>
        </div>
      </div>
    </div>
  `;
}

function renderSummary(expenses) {
  const now = new Date();
  const monthPrefix = now.toISOString().slice(0, 7);
  const thisMonth = expenses.filter(e => e.date.startsWith(monthPrefix));

  const total = thisMonth.reduce((sum, e) => sum + e.amount, 0);
  document.getElementById('month-total').textContent = formatCurrency(total);

  const byCategory = {};
  for (const e of thisMonth) {
    byCategory[e.category] = (byCategory[e.category] || 0) + e.amount;
  }
  const rows = Object.entries(byCategory).sort((a, b) => b[1] - a[1]);
  const breakdown = document.getElementById('category-breakdown');
  if (rows.length === 0) {
    breakdown.innerHTML = '<div class="empty-state">Noch keine Daten für diesen Monat.</div>';
    return;
  }
  breakdown.innerHTML = rows.map(([cat, sum]) => `
    <div class="category-row"><span>${escapeHtml(cat)}</span><span>${formatCurrency(sum)}</span></div>
  `).join('');
}

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

async function refresh() {
  const expenses = await getAllExpenses();
  renderExpenseRows(expenses, document.getElementById('expense-list'), 5);
  const allModal = document.getElementById('all-expenses-modal');
  if (allModal.style.display !== 'none') {
    renderExpenseRows(expenses, document.getElementById('all-expenses-list'), null);
  }
  renderSummary(expenses);
}

async function openAllExpensesModal() {
  document.getElementById('all-expenses-modal').style.display = 'flex';
  const expenses = await getAllExpenses();
  renderExpenseRows(expenses, document.getElementById('all-expenses-list'), null);
}

function closeAllExpensesModal() {
  document.getElementById('all-expenses-modal').style.display = 'none';
}

function initAllExpenses() {
  document.getElementById('open-all-expenses-btn').addEventListener('click', openAllExpensesModal);
  document.getElementById('close-all-expenses-btn').addEventListener('click', closeAllExpensesModal);
  document.getElementById('all-expenses-modal').addEventListener('click', (ev) => {
    if (ev.target.id === 'all-expenses-modal') closeAllExpensesModal();
  });
}

async function suggestCategoryForMerchant(merchantName) {
  const name = merchantName.trim().toLowerCase();
  if (!name) return null;
  const expenses = await getAllExpenses();
  const matches = expenses.filter((e) => e.merchant.trim().toLowerCase() === name);
  if (matches.length === 0) return null;
  matches.sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);
  return matches[0].category;
}

function initForm() {
  const form = document.getElementById('expense-form');
  document.getElementById('date').valueAsDate = new Date();

  document.getElementById('merchant').addEventListener('blur', async () => {
    const merchantVal = document.getElementById('merchant').value;
    const suggested = await suggestCategoryForMerchant(merchantVal);
    if (suggested) document.getElementById('category').value = suggested;
  });

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const amount = parseAmount(document.getElementById('amount').value);
    if (amount === null) {
      alert('Bitte einen gültigen Betrag eingeben.');
      return;
    }
    const expense = {
      amount,
      merchant: document.getElementById('merchant').value.trim(),
      date: document.getElementById('date').value,
      category: document.getElementById('category').value,
      note: document.getElementById('note').value.trim(),
      source: 'manual',
      createdAt: Date.now()
    };

    await addExpense(expense);
    form.reset();
    document.getElementById('date').valueAsDate = new Date();
    await refresh();
    await autoSyncIfConnected();
  });
}

function resizeImageFile(file, maxDim = 1600, quality = 0.8) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Bild konnte nicht gelesen werden.'));
    reader.onload = (e) => {
      const img = new Image();
      img.onerror = () => reject(new Error('Bild konnte nicht geladen werden.'));
      img.onload = () => {
        let { width, height } = img;
        if (width > height && width > maxDim) {
          height = Math.round(height * (maxDim / width));
          width = maxDim;
        } else if (height >= width && height > maxDim) {
          width = Math.round(width * (maxDim / height));
          height = maxDim;
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        canvas.getContext('2d').drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.src = e.target.result;
    };
    reader.readAsDataURL(file);
  });
}

function fileToBase64DataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Datei konnte nicht gelesen werden.'));
    reader.onload = (e) => resolve(e.target.result);
    reader.readAsDataURL(file);
  });
}

let pendingArchiveDocumentId = null;

async function openArchiveLinkModal() {
  const expenses = await getAllExpenses();
  const recent = [...expenses].sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id).slice(0, 10);
  const container = document.getElementById('archive-link-list');

  if (recent.length === 0) {
    container.innerHTML = '<div class="empty-state">Noch keine Ausgaben vorhanden.</div>';
  } else {
    container.innerHTML = recent.map(e => `
      <div class="expense-item">
        <div class="expense-main">
          <span class="expense-merchant">${escapeHtml(e.merchant)}</span>
          <span class="expense-meta">${formatDate(e.date)}${e.note ? ' · ' + escapeHtml(e.note) : ''}</span>
          <span class="badge">${escapeHtml(e.category)}</span>
        </div>
        <div class="expense-actions">
          <span class="expense-amount">${formatCurrency(e.amount)}</span>
          <button class="link-archive-btn" data-id="${e.id}">Verknüpfen</button>
        </div>
      </div>
    `).join('');

    container.querySelectorAll('.link-archive-btn').forEach(btn => {
      btn.addEventListener('click', async () => {
        const expense = await getExpense(Number(btn.dataset.id));
        if (!expense) return;
        expense.paperlessDocumentId = pendingArchiveDocumentId;
        await updateExpense(expense);
        closeArchiveLinkModal();
        document.getElementById('scan-status').textContent = 'Beleg archiviert und verknüpft.';
        await refresh();
        await autoSyncIfConnected();
      });
    });
  }

  document.getElementById('archive-link-modal').style.display = 'flex';
}

function closeArchiveLinkModal() {
  document.getElementById('archive-link-modal').style.display = 'none';
  pendingArchiveDocumentId = null;
}

function initArchiveReceipt() {
  const input = document.getElementById('archive-receipt-input');
  const btn = document.getElementById('archive-receipt-btn');
  const statusEl = document.getElementById('scan-status');

  btn.addEventListener('click', () => input.click());

  input.addEventListener('change', async () => {
    const file = input.files[0];
    input.value = '';
    if (!file) return;

    statusEl.textContent = 'Beleg wird archiviert…';
    try {
      const dataUrl = file.type === 'application/pdf'
        ? await fileToBase64DataUrl(file)
        : await resizeImageFile(file);
      const match = dataUrl.match(/^data:(.+);base64,(.*)$/);
      if (!match) throw new Error('Unerwartetes Dateiformat.');
      const [, mimeType, imageBase64] = match;

      const res = await fetch('/api/archive-receipt', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imageBase64, mimeType, title: file.name })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Fehler beim Archivieren.');
      if (data.pending) {
        statusEl.textContent = data.message;
        return;
      }

      statusEl.textContent = '';
      pendingArchiveDocumentId = data.paperlessDocumentId;
      await openArchiveLinkModal();
    } catch (err) {
      statusEl.textContent = 'Fehler: ' + err.message;
    }
  });

  document.getElementById('skip-archive-link-btn').addEventListener('click', () => {
    closeArchiveLinkModal();
    document.getElementById('scan-status').textContent = 'Beleg archiviert (ohne Verknüpfung).';
  });
  document.getElementById('close-archive-link-modal-btn').addEventListener('click', closeArchiveLinkModal);
  document.getElementById('archive-link-modal').addEventListener('click', (ev) => {
    if (ev.target.id === 'archive-link-modal') closeArchiveLinkModal();
  });
}

function initReceiptScan() {
  const input = document.getElementById('receipt-input');
  const btn = document.getElementById('scan-btn');
  const statusEl = document.getElementById('scan-status');

  btn.addEventListener('click', () => input.click());

  input.addEventListener('change', async () => {
    const file = input.files[0];
    input.value = '';
    if (!file) return;

    statusEl.textContent = 'Bon wird analysiert…';
    try {
      const dataUrl = await resizeImageFile(file);
      const match = dataUrl.match(/^data:(.+);base64,(.*)$/);
      if (!match) throw new Error('Unerwartetes Bildformat.');
      const [, mimeType, imageBase64] = match;

      const res = await fetch('/api/scan-receipt', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imageBase64, mimeType, categories: getAllCategories() })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Fehler beim Scannen.');

      if (data.amount !== null && data.amount !== undefined) {
        document.getElementById('amount').value = String(data.amount).replace('.', ',');
      }
      if (data.merchant) document.getElementById('merchant').value = data.merchant;
      if (data.date) document.getElementById('date').value = data.date;
      if (data.category) document.getElementById('category').value = data.category;
      if (data.note) document.getElementById('note').value = data.note;

      statusEl.textContent = 'Erkannt – bitte prüfen und unten mit "Hinzufügen" bestätigen.';
      document.getElementById('expense-form').scrollIntoView({ behavior: 'smooth' });
    } catch (err) {
      statusEl.textContent = 'Fehler: ' + err.message;
    }
  });
}

let photoImportCandidates = [];

function renderPhotoImportList() {
  const container = document.getElementById('photo-import-list');
  if (photoImportCandidates.length === 0) {
    container.innerHTML = '<div class="empty-state">Keine Ausgaben mehr in der Liste.</div>';
    return;
  }
  container.innerHTML = photoImportCandidates.map((it, idx) => `
    <div class="expense-item">
      <div class="expense-main">
        <span class="expense-merchant">${escapeHtml(it.merchant)}</span>
        <span class="expense-meta">${formatDate(it.date)}</span>
        <span class="badge">${escapeHtml(it.category)}</span>
      </div>
      <div class="expense-actions">
        <span class="expense-amount">${formatCurrency(it.amount)}</span>
        <button class="delete-btn" data-idx="${idx}" title="Entfernen">✕</button>
      </div>
    </div>
  `).join('');
  container.querySelectorAll('.delete-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      photoImportCandidates.splice(Number(btn.dataset.idx), 1);
      renderPhotoImportList();
    });
  });
}

function openPhotoImportModal() {
  renderPhotoImportList();
  document.getElementById('photo-import-modal').style.display = 'flex';
}

function closePhotoImportModal() {
  document.getElementById('photo-import-modal').style.display = 'none';
  photoImportCandidates = [];
}

async function confirmPhotoImport() {
  const count = photoImportCandidates.length;
  for (const it of photoImportCandidates) {
    await addExpense({ ...it, source: 'photo-import', createdAt: Date.now() });
  }
  closePhotoImportModal();
  await refresh();
  await autoSyncIfConnected();
  document.getElementById('scan-status').textContent = `${count} Ausgabe(n) hinzugefügt.`;
}

function initPhotoImport() {
  const input = document.getElementById('photo-import-input');
  const btn = document.getElementById('photo-import-btn');
  const statusEl = document.getElementById('scan-status');

  btn.addEventListener('click', () => input.click());

  input.addEventListener('change', async () => {
    const file = input.files[0];
    input.value = '';
    if (!file) return;

    statusEl.textContent = 'Foto wird analysiert…';
    try {
      const dataUrl = await resizeImageFile(file);
      const match = dataUrl.match(/^data:(.+);base64,(.*)$/);
      if (!match) throw new Error('Unerwartetes Bildformat.');
      const [, mimeType, imageBase64] = match;

      const res = await fetch('/api/scan-photo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imageBase64, mimeType, categories: getAllCategories() })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Fehler beim Einlesen.');

      if (!data.items || data.items.length === 0) {
        statusEl.textContent = 'Keine Ausgaben im Foto erkannt.';
        return;
      }
      photoImportCandidates = data.items;
      statusEl.textContent = '';
      openPhotoImportModal();
    } catch (err) {
      statusEl.textContent = 'Fehler: ' + err.message;
    }
  });

  document.getElementById('close-photo-import-modal-btn').addEventListener('click', closePhotoImportModal);
  document.getElementById('photo-import-modal').addEventListener('click', (ev) => {
    if (ev.target.id === 'photo-import-modal') closePhotoImportModal();
  });
  document.getElementById('confirm-photo-import-btn').addEventListener('click', confirmPhotoImport);
}

let analysisExpensesCache = [];
const MONTH_NAMES = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];

function formatMonthLabel(ym) {
  const [y, m] = ym.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('de-DE', { month: 'long', year: 'numeric' });
}

function renderBarRows(byCategory, total, containerId) {
  const rows = Object.entries(byCategory).sort((a, b) => b[1] - a[1]);
  const container = document.getElementById(containerId);
  if (rows.length === 0) {
    container.innerHTML = '<div class="empty-state">Keine Daten vorhanden.</div>';
    return;
  }
  const max = rows[0][1];
  container.innerHTML = rows.map(([cat, sum]) => `
    <div class="bar-row">
      <div class="bar-row-label">
        <span>${escapeHtml(cat)}</span>
        <span>${formatCurrency(sum)} · ${total > 0 ? Math.round(sum / total * 100) : 0}%</span>
      </div>
      <div class="bar-track"><div class="bar-fill" style="width:${(sum / max * 100).toFixed(1)}%"></div></div>
    </div>
  `).join('');
}

function sumByCategory(expenses) {
  const byCategory = {};
  for (const e of expenses) byCategory[e.category] = (byCategory[e.category] || 0) + e.amount;
  return byCategory;
}

function populateMonthYearSelects() {
  const months = [...new Set(analysisExpensesCache.map(e => e.date.slice(0, 7)))].sort().reverse();
  const years = [...new Set(analysisExpensesCache.map(e => e.date.slice(0, 4)))].sort().reverse();
  const currentMonth = new Date().toISOString().slice(0, 7);
  const currentYear = String(new Date().getFullYear());
  if (!months.includes(currentMonth)) months.unshift(currentMonth);
  if (!years.includes(currentYear)) years.unshift(currentYear);

  const monthSelect = document.getElementById('month-select');
  monthSelect.innerHTML = months.map(m => `<option value="${m}">${formatMonthLabel(m)}</option>`).join('');
  monthSelect.value = currentMonth;

  const yearSelect = document.getElementById('year-select');
  yearSelect.innerHTML = years.map(y => `<option value="${y}">${y}</option>`).join('');
  yearSelect.value = currentYear;
}

function renderMonthAnalysis() {
  const ym = document.getElementById('month-select').value;
  const monthExpenses = analysisExpensesCache.filter(e => e.date.startsWith(ym));
  const total = monthExpenses.reduce((s, e) => s + e.amount, 0);
  document.getElementById('analysis-month-total').textContent = formatCurrency(total);
  const byCategory = sumByCategory(monthExpenses);
  renderBarRows(byCategory, total, 'analysis-month-breakdown');
  renderTrendFlags(ym, byCategory);
}

function renderTrendFlags(ym, byCategoryCurrent) {
  const container = document.getElementById('analysis-month-trends');
  const [y, m] = ym.split('-').map(Number);
  const prevPeriods = [];
  for (let i = 1; i <= 3; i++) {
    let pm = m - i;
    let py = y;
    if (pm <= 0) { pm += 12; py -= 1; }
    prevPeriods.push(`${py}-${String(pm).padStart(2, '0')}`);
  }
  const prevExpenses = analysisExpensesCache.filter(e => prevPeriods.includes(e.date.slice(0, 7)));
  const prevByCategory = sumByCategory(prevExpenses);

  const flags = [];
  for (const [cat, sum] of Object.entries(byCategoryCurrent)) {
    const avg = (prevByCategory[cat] || 0) / 3;
    if (avg > 5 && sum > avg * 1.25) {
      flags.push({ cat, pct: Math.round(((sum - avg) / avg) * 100), sum, avg });
    }
  }
  flags.sort((a, b) => b.pct - a.pct);

  if (flags.length === 0) {
    container.innerHTML = '';
    return;
  }
  container.innerHTML = `
    <div style="font-size:0.75rem; color:var(--text-muted); text-transform:uppercase; letter-spacing:0.05em; margin-bottom:0.5rem;">Auffälligkeiten ggü. 3-Monats-Schnitt</div>
    ${flags.map(f => `
      <div class="bar-row-label" style="margin-bottom:0.4rem;">
        <span>${escapeHtml(f.cat)}</span>
        <span style="color:var(--danger);">▲ ${f.pct}% (${formatCurrency(f.sum)} statt ⌀ ${formatCurrency(f.avg)})</span>
      </div>
    `).join('')}
  `;
}

function renderYearAnalysis() {
  const year = document.getElementById('year-select').value;
  const yearExpenses = analysisExpensesCache.filter(e => e.date.startsWith(year));
  const total = yearExpenses.reduce((s, e) => s + e.amount, 0);
  document.getElementById('analysis-year-total').textContent = formatCurrency(total);

  const monthlyTotals = Array(12).fill(0);
  for (const e of yearExpenses) {
    monthlyTotals[Number(e.date.slice(5, 7)) - 1] += e.amount;
  }
  const maxMonth = Math.max(...monthlyTotals, 1);
  document.getElementById('analysis-year-chart').innerHTML = `
    <div class="year-chart">
      ${monthlyTotals.map((v, i) => `
        <div class="year-chart-col">
          <div class="year-chart-bar" style="height:${(v / maxMonth * 100).toFixed(1)}%" title="${MONTH_NAMES[i]}: ${formatCurrency(v)}"></div>
          <div class="year-chart-label">${MONTH_NAMES[i]}</div>
        </div>
      `).join('')}
    </div>
  `;

  renderBarRows(sumByCategory(yearExpenses), total, 'analysis-year-breakdown');
}

function switchAnalysisTab(tab) {
  document.querySelectorAll('.tab-btn').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  document.getElementById('analysis-month-view').style.display = tab === 'month' ? 'block' : 'none';
  document.getElementById('analysis-year-view').style.display = tab === 'year' ? 'block' : 'none';
}

async function openAnalysisModal() {
  analysisExpensesCache = await getAllExpenses();
  populateMonthYearSelects();
  renderMonthAnalysis();
  renderYearAnalysis();
  document.getElementById('analysis-modal').style.display = 'flex';
}

function closeAnalysisModal() {
  document.getElementById('analysis-modal').style.display = 'none';
}

function initAnalysis() {
  document.getElementById('open-analysis-btn').addEventListener('click', openAnalysisModal);
  document.getElementById('close-analysis-btn').addEventListener('click', closeAnalysisModal);
  document.getElementById('analysis-modal').addEventListener('click', (ev) => {
    if (ev.target.id === 'analysis-modal') closeAnalysisModal();
  });
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => switchAnalysisTab(btn.dataset.tab));
  });
  document.getElementById('month-select').addEventListener('change', renderMonthAnalysis);
  document.getElementById('year-select').addEventListener('change', renderYearAnalysis);
}

function renderCategoryManageList() {
  const custom = loadCustomCategories();
  const list = document.getElementById('category-manage-list');
  if (custom.length === 0) {
    list.innerHTML = '<div class="empty-state">Noch keine eigenen Kategorien angelegt.</div>';
    return;
  }
  list.innerHTML = custom.map((c) => `
    <div class="expense-item">
      <div class="expense-main"><span class="expense-merchant">${escapeHtml(c)}</span></div>
      <div class="expense-actions">
        <button class="delete-btn" data-name="${escapeHtml(c)}" title="Entfernen">✕</button>
      </div>
    </div>
  `).join('');
  list.querySelectorAll('.delete-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      removeCustomCategory(btn.dataset.name);
      renderCategoryManageList();
      populateCategorySelect();
      await autoSyncIfConnected();
    });
  });
}

function openCategoryModal() {
  renderCategoryManageList();
  document.getElementById('category-modal').style.display = 'flex';
}

function closeCategoryModal() {
  document.getElementById('category-modal').style.display = 'none';
}

function initCategoryManage() {
  document.getElementById('manage-categories-btn').addEventListener('click', openCategoryModal);
  document.getElementById('close-category-modal-btn').addEventListener('click', closeCategoryModal);
  document.getElementById('category-modal').addEventListener('click', (ev) => {
    if (ev.target.id === 'category-modal') closeCategoryModal();
  });
}

function daysInMonth(year, monthIndex) {
  return new Date(year, monthIndex + 1, 0).getDate();
}

function computeDueDateForCurrentPeriod(template, today) {
  const [, sm, sd] = template.startDate.split('-').map(Number);
  if (template.interval === 'yearly') {
    return new Date(today.getFullYear(), sm - 1, sd);
  }
  const day = Math.min(sd, daysInMonth(today.getFullYear(), today.getMonth()));
  return new Date(today.getFullYear(), today.getMonth(), day);
}

async function processRecurringPayments() {
  const templates = await getAllRecurringTemplates();
  if (templates.length === 0) return;

  const today = new Date();
  const todayStr = today.toISOString().slice(0, 10);
  let anyGenerated = false;

  for (const t of templates) {
    if (t.startDate > todayStr) continue;

    const currentPeriod = t.interval === 'yearly'
      ? String(today.getFullYear())
      : today.toISOString().slice(0, 7);

    if (t.lastGeneratedPeriod === currentPeriod) continue;

    const dueDate = computeDueDateForCurrentPeriod(t, today);
    if (dueDate > today) continue;

    await addExpense({
      amount: t.amount,
      merchant: t.merchant,
      date: dueDate.toISOString().slice(0, 10),
      category: t.category,
      note: t.note || '',
      source: 'recurring',
      recurringId: t.id,
      createdAt: Date.now()
    });

    t.lastGeneratedPeriod = currentPeriod;
    await updateRecurringTemplate(t);
    anyGenerated = true;
  }

  if (anyGenerated) {
    await refresh();
    await autoSyncIfConnected();
  }
}

let editingRecurringId = null;

function populateRecurringCategorySelect() {
  const select = document.getElementById('recurring-category');
  select.innerHTML = categoryOptionsHtml(getAllCategories()[0]);
  attachCategoryAddHandler(select);
}

async function renderRecurringList() {
  const templates = await getAllRecurringTemplates();
  const container = document.getElementById('recurring-list');
  if (templates.length === 0) {
    container.innerHTML = '<div class="empty-state">Noch keine wiederkehrenden Zahlungen.</div>';
    return;
  }
  const sorted = [...templates].sort((a, b) => a.merchant.localeCompare(b.merchant));
  container.innerHTML = sorted.map(t => `
    <div class="expense-item">
      <div class="expense-main">
        <span class="expense-merchant">${escapeHtml(t.merchant)}</span>
        <span class="expense-meta">${t.interval === 'monthly' ? 'Monatlich' : 'Jährlich'} · ab ${formatDate(t.startDate)}</span>
        <span class="badge">${escapeHtml(t.category)}</span>
      </div>
      <div class="expense-actions">
        <span class="expense-amount">${formatCurrency(t.amount)}</span>
        <button class="edit-btn" data-id="${t.id}" title="Bearbeiten">✎</button>
        <button class="delete-btn" data-id="${t.id}" title="Löschen">✕</button>
      </div>
    </div>
  `).join('');

  container.querySelectorAll('.delete-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!confirm('Diese wiederkehrende Zahlung wirklich entfernen? Bereits erstellte Ausgaben bleiben erhalten, es werden nur keine neuen mehr automatisch angelegt.')) return;
      await deleteRecurringTemplate(Number(btn.dataset.id));
      await renderRecurringList();
      await autoSyncIfConnected();
    });
  });
  container.querySelectorAll('.edit-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const t = await getRecurringTemplate(Number(btn.dataset.id));
      if (t) openRecurringModal(t);
    });
  });
}

function openRecurringModal(template) {
  editingRecurringId = template && template.id ? template.id : null;
  const isEdit = editingRecurringId !== null;
  document.getElementById('recurring-modal-title').textContent = isEdit ? 'Wiederkehrende Zahlung bearbeiten' : 'Neue wiederkehrende Zahlung';
  document.getElementById('recurring-merchant').value = template ? template.merchant : '';
  document.getElementById('recurring-amount').value = template ? String(template.amount).replace('.', ',') : '';
  populateRecurringCategorySelect();
  if (template && template.category) document.getElementById('recurring-category').value = template.category;
  document.getElementById('recurring-interval').value = template ? template.interval : 'monthly';
  document.getElementById('recurring-start').value = template && template.startDate ? template.startDate : new Date().toISOString().slice(0, 10);
  document.getElementById('recurring-note').value = template ? (template.note || '') : '';
  document.getElementById('recurring-modal').style.display = 'flex';
}

function closeRecurringModal() {
  document.getElementById('recurring-modal').style.display = 'none';
  document.getElementById('recurring-form').reset();
  editingRecurringId = null;
}

function loadDismissedSuggestions() {
  try {
    return JSON.parse(localStorage.getItem('dismissedRecurringSuggestions') || '[]');
  } catch {
    return [];
  }
}

function dismissSuggestion(key) {
  const list = loadDismissedSuggestions();
  if (!list.includes(key)) {
    list.push(key);
    localStorage.setItem('dismissedRecurringSuggestions', JSON.stringify(list));
  }
}

async function detectRecurringSuggestions() {
  const [expenses, templates] = await Promise.all([getAllExpenses(), getAllRecurringTemplates()]);
  const dismissed = loadDismissedSuggestions();
  const existingMerchants = new Set(templates.map((t) => t.merchant.trim().toLowerCase()));

  const groups = {};
  for (const e of expenses) {
    if (e.source === 'recurring') continue;
    const key = e.merchant.trim().toLowerCase();
    if (!key) continue;
    (groups[key] = groups[key] || []).push(e);
  }

  const suggestions = [];
  for (const [key, items] of Object.entries(groups)) {
    if (existingMerchants.has(key) || dismissed.includes(key)) continue;

    const months = new Set(items.map((e) => e.date.slice(0, 7)));
    if (months.size < 2) continue;

    const amounts = items.map((e) => e.amount);
    const avg = amounts.reduce((a, b) => a + b, 0) / amounts.length;
    const spread = Math.max(...amounts) - Math.min(...amounts);
    if (avg <= 0 || spread / avg > 0.15) continue;

    const catCounts = {};
    for (const e of items) catCounts[e.category] = (catCounts[e.category] || 0) + 1;
    const category = Object.entries(catCounts).sort((a, b) => b[1] - a[1])[0][0];

    suggestions.push({
      key,
      merchant: items[0].merchant,
      amount: Math.round(avg * 100) / 100,
      category,
      count: items.length
    });
  }
  return suggestions.sort((a, b) => b.count - a.count).slice(0, 3);
}

async function renderRecurringSuggestions() {
  const suggestions = await detectRecurringSuggestions();
  const container = document.getElementById('recurring-suggestions');
  if (suggestions.length === 0) {
    container.innerHTML = '';
    return;
  }
  container.innerHTML = suggestions.map((s) => `
    <div class="suggestion-row">
      <div><strong>${escapeHtml(s.merchant)}</strong> (${formatCurrency(s.amount)}) taucht regelmäßig auf – als wiederkehrende Zahlung anlegen?</div>
      <div class="row-2" style="margin-top:0.5rem;">
        <button type="button" class="suggestion-accept" data-key="${escapeHtml(s.key)}">Anlegen</button>
        <button type="button" class="secondary suggestion-dismiss" data-key="${escapeHtml(s.key)}">Nicht vorschlagen</button>
      </div>
    </div>
  `).join('');

  container.querySelectorAll('.suggestion-accept').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const s = suggestions.find((x) => x.key === btn.dataset.key);
      dismissSuggestion(btn.dataset.key);
      openRecurringModal({
        merchant: s.merchant,
        amount: s.amount,
        category: s.category,
        interval: 'monthly',
        startDate: new Date().toISOString().slice(0, 10),
        note: ''
      });
      await renderRecurringSuggestions();
    });
  });
  container.querySelectorAll('.suggestion-dismiss').forEach((btn) => {
    btn.addEventListener('click', async () => {
      dismissSuggestion(btn.dataset.key);
      await renderRecurringSuggestions();
    });
  });
}

function initRecurring() {
  document.getElementById('add-recurring-btn').addEventListener('click', () => openRecurringModal(null));
  document.getElementById('close-recurring-modal-btn').addEventListener('click', closeRecurringModal);
  document.getElementById('cancel-recurring-btn').addEventListener('click', closeRecurringModal);
  document.getElementById('recurring-modal').addEventListener('click', (ev) => {
    if (ev.target.id === 'recurring-modal') closeRecurringModal();
  });

  document.getElementById('recurring-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const amount = parseAmount(document.getElementById('recurring-amount').value);
    if (amount === null) {
      alert('Bitte einen gültigen Betrag eingeben.');
      return;
    }
    const template = {
      merchant: document.getElementById('recurring-merchant').value.trim(),
      amount,
      category: document.getElementById('recurring-category').value,
      interval: document.getElementById('recurring-interval').value,
      startDate: document.getElementById('recurring-start').value,
      note: document.getElementById('recurring-note').value.trim(),
      active: true
    };

    if (editingRecurringId !== null) {
      const existing = await getRecurringTemplate(editingRecurringId);
      template.id = editingRecurringId;
      template.lastGeneratedPeriod = existing ? existing.lastGeneratedPeriod : null;
      await updateRecurringTemplate(template);
    } else {
      template.lastGeneratedPeriod = null;
      await addRecurringTemplate(template);
    }

    closeRecurringModal();
    await renderRecurringList();
    await processRecurringPayments();
    await autoSyncIfConnected();
  });
}

async function autoSyncIfConnected() {
  try {
    const res = await fetch('/auth/google/status');
    const data = await res.json();
    if (data.connected) await syncToSheet();
  } catch {
    // Auto-Sync ist ein Komfort-Feature, still ignorieren
  }
}

function registerServiceWorker() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/service-worker.js').catch(err => {
      console.error('Service worker registration failed:', err);
    });
  }
}

document.addEventListener('DOMContentLoaded', async () => {
  await reconcileCustomCategories();
  populateCategorySelect();
  initForm();
  initReceiptScan();
  initPhotoImport();
  initArchiveReceipt();
  initAnalysis();
  initCategoryManage();
  initAllExpenses();
  initRecurring();
  registerServiceWorker();
  await refresh();
  await renderRecurringList();
  await processRecurringPayments();
  await renderRecurringSuggestions();
  // Bei jedem App-Start synchronisieren, nicht nur bei Änderungen — sonst können
  // wiederkehrende Zahlungen/Kategorien wochenlang ungesichert bleiben, wenn zufällig
  // nichts geändert wird, und ein Leeren der Browserdaten würde sie endgültig löschen.
  await autoSyncIfConnected();
});

async function refreshGoogleStatus() {
  const statusEl = document.getElementById('google-status');
  const actionsEl = document.getElementById('google-actions');
  try {
    const res = await fetch('/auth/google/status');
    const data = await res.json();

    if (data.connected) {
      statusEl.textContent = 'Verbunden mit Google';
      actionsEl.innerHTML = `
        <button id="sync-btn">Jetzt synchronisieren</button>
        <button type="button" id="restore-btn" class="secondary" style="margin-top:0.5rem;">🔄 Aus Sheet wiederherstellen</button>
        ${data.spreadsheetUrl ? `<div style="margin-top:0.5rem;"><a href="${data.spreadsheetUrl}" target="_blank" rel="noopener" style="color:var(--accent);">Sheet öffnen ↗</a></div>` : ''}
      `;
      document.getElementById('sync-btn').addEventListener('click', syncToSheet);
      document.getElementById('restore-btn').addEventListener('click', restoreFromSheet);
    } else {
      statusEl.textContent = 'Noch nicht verbunden.';
      actionsEl.innerHTML = `<a href="/auth/google"><button type="button" class="secondary">Mit Google verbinden</button></a>`;
    }
  } catch (err) {
    statusEl.textContent = 'Status konnte nicht geladen werden.';
  }
}

async function syncToSheet() {
  const resultEl = document.getElementById('sync-result');
  resultEl.textContent = 'Synchronisiere…';
  try {
    const [expenses, recurringTemplates] = await Promise.all([getAllExpenses(), getAllRecurringTemplates()]);
    const customCategories = loadCustomCategories();
    const res = await fetch('/api/sync-sheet', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ expenses, recurringTemplates, customCategories })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Unbekannter Fehler');
    resultEl.textContent = `${data.count} Ausgaben, ${data.recurringCount} wiederkehrende Zahlungen, ${data.categoriesCount} eigene Kategorien synchronisiert.`;
    refreshGoogleStatus();
  } catch (err) {
    resultEl.textContent = 'Fehler: ' + err.message;
  }
}

async function restoreFromSheet() {
  const resultEl = document.getElementById('sync-result');
  const localExpenses = await getAllExpenses();
  const confirmMsg = localExpenses.length > 0
    ? `Das ersetzt deine ${localExpenses.length} lokal gespeicherten Ausgaben durch den Stand aus dem Google Sheet. Fortfahren?`
    : 'Ausgaben aus dem Google Sheet in die App laden?';
  if (!confirm(confirmMsg)) return;

  resultEl.textContent = 'Stelle wieder her…';
  try {
    const res = await fetch('/api/sheet-data');
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Fehler beim Laden.');

    const db = await openDB();
    await new Promise((resolve, reject) => {
      const tx = db.transaction([STORE_NAME, RECURRING_STORE_NAME], 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.objectStore(RECURRING_STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });

    for (const row of data.rows) {
      await addExpense({ ...row, source: 'restored', createdAt: Date.now() });
    }
    for (const t of (data.recurringTemplates || [])) {
      await addRecurringTemplate(t);
    }
    if (Array.isArray(data.customCategories) && data.customCategories.length > 0) {
      saveCustomCategories([...new Set([...loadCustomCategories(), ...data.customCategories])]);
    }
    await reconcileCustomCategories();
    populateCategorySelect();

    resultEl.textContent = `${data.rows.length} Ausgaben und ${(data.recurringTemplates || []).length} wiederkehrende Zahlungen aus dem Sheet wiederhergestellt.`;
    await refresh();
    await renderRecurringList();
  } catch (err) {
    resultEl.textContent = 'Fehler: ' + err.message;
  }
}

document.addEventListener('DOMContentLoaded', refreshGoogleStatus);
