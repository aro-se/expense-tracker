require('dotenv').config();
const express = require('express');
const path = require('path');
const fs = require('fs');
const { google } = require('googleapis');
const Anthropic = require('@anthropic-ai/sdk');

const app = express();
app.use(express.json({ limit: '10mb' }));
app.use(express.static(path.join(__dirname, 'public'), {
  setHeaders: (res) => {
    // Immer revalidieren, damit App-Updates ohne manuelles Cache-Löschen ankommen
    res.setHeader('Cache-Control', 'no-cache');
  }
}));

const STORE_PATH = path.join(__dirname, 'data', 'google-store.json');

function loadStore() {
  try {
    return JSON.parse(fs.readFileSync(STORE_PATH, 'utf8'));
  } catch {
    return {};
  }
}

function saveStore(store) {
  fs.mkdirSync(path.dirname(STORE_PATH), { recursive: true });
  fs.writeFileSync(STORE_PATH, JSON.stringify(store, null, 2));
}

function getUserEmail(req) {
  return req.headers['cf-access-authenticated-user-email'] || null;
}

function getOAuthClient() {
  return new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    process.env.GOOGLE_REDIRECT_URI
  );
}

const SCOPES = [
  'https://www.googleapis.com/auth/spreadsheets',
  'https://www.googleapis.com/auth/drive.file'
];

app.get('/auth/google/status', (req, res) => {
  const email = getUserEmail(req);
  if (!email) return res.status(401).json({ error: 'Kein Access-Benutzer erkannt' });
  const store = loadStore();
  const me = store[email] || {};
  res.json({
    connected: !!me.tokens,
    spreadsheetUrl: me.spreadsheetId
      ? `https://docs.google.com/spreadsheets/d/${me.spreadsheetId}`
      : null
  });
});

app.get('/auth/google', (req, res) => {
  const email = getUserEmail(req);
  if (!email) return res.status(401).send('Kein Access-Benutzer erkannt');
  const oauth2Client = getOAuthClient();
  const url = oauth2Client.generateAuthUrl({
    access_type: 'offline',
    prompt: 'consent',
    scope: SCOPES,
    state: encodeURIComponent(email)
  });
  res.redirect(url);
});

app.get('/auth/google/callback', async (req, res) => {
  const { code, error, state } = req.query;
  if (error) return res.status(400).send('Google hat den Zugriff verweigert: ' + error);
  if (!code) return res.status(400).send('Fehlender Code');

  const email = getUserEmail(req) || (state ? decodeURIComponent(state) : null);
  if (!email) return res.status(401).send('Kein Access-Benutzer erkannt');

  try {
    const oauth2Client = getOAuthClient();
    const { tokens } = await oauth2Client.getToken(code);
    const store = loadStore();
    store[email] = { ...(store[email] || {}), tokens };
    saveStore(store);
    res.redirect('/?google=connected');
  } catch (err) {
    console.error('OAuth callback error:', err);
    res.status(500).send('Fehler bei der Google-Anmeldung: ' + err.message);
  }
});

async function getAuthedClient(email) {
  const store = loadStore();
  const me = store[email];
  if (!me || !me.tokens) return null;
  const oauth2Client = getOAuthClient();
  oauth2Client.setCredentials(me.tokens);
  oauth2Client.on('tokens', (newTokens) => {
    const s = loadStore();
    s[email] = { ...(s[email] || {}), tokens: { ...(s[email]?.tokens || {}), ...newTokens } };
    saveStore(s);
  });
  return oauth2Client;
}

const SHEET_HEADER = ['Datum', 'Händler', 'Betrag', 'Kategorie', 'Notiz', 'Beleg-ID'];
const RECURRING_TAB = 'Wiederkehrend';
const RECURRING_SHEET_HEADER = ['Bezeichnung', 'Betrag', 'Kategorie', 'Intervall', 'Start', 'Notiz', 'LetztePeriode'];
const CATEGORIES_TAB = 'Kategorien';
const CATEGORIES_SHEET_HEADER = ['Kategorie'];

async function ensureSpreadsheet(auth, email) {
  const sheets = google.sheets({ version: 'v4', auth });
  const store = loadStore();
  const me = store[email] || {};

  let spreadsheetId = null;
  let meta = null;
  if (me.spreadsheetId) {
    try {
      meta = (await sheets.spreadsheets.get({ spreadsheetId: me.spreadsheetId })).data;
      spreadsheetId = me.spreadsheetId;
    } catch {
      // Sheet nicht mehr erreichbar -> neu anlegen
    }
  }

  if (!spreadsheetId) {
    const created = await sheets.spreadsheets.create({
      requestBody: {
        properties: { title: 'Ausgaben Tracker' },
        sheets: [{ properties: { title: 'Ausgaben' } }]
      }
    });
    spreadsheetId = created.data.spreadsheetId;
    meta = created.data;

    await sheets.spreadsheets.values.update({
      spreadsheetId,
      range: 'Ausgaben!A1',
      valueInputOption: 'RAW',
      requestBody: { values: [SHEET_HEADER] }
    });

    const s = loadStore();
    s[email] = { ...(s[email] || {}), spreadsheetId };
    saveStore(s);
  }

  const hasRecurringTab = (meta.sheets || []).some((s) => s.properties.title === RECURRING_TAB);
  if (!hasRecurringTab) {
    await sheets.spreadsheets.batchUpdate({
      spreadsheetId,
      requestBody: { requests: [{ addSheet: { properties: { title: RECURRING_TAB } } }] }
    });
    await sheets.spreadsheets.values.update({
      spreadsheetId,
      range: `${RECURRING_TAB}!A1`,
      valueInputOption: 'RAW',
      requestBody: { values: [RECURRING_SHEET_HEADER] }
    });
  }

  const hasCategoriesTab = (meta.sheets || []).some((s) => s.properties.title === CATEGORIES_TAB);
  if (!hasCategoriesTab) {
    await sheets.spreadsheets.batchUpdate({
      spreadsheetId,
      requestBody: { requests: [{ addSheet: { properties: { title: CATEGORIES_TAB } } }] }
    });
    await sheets.spreadsheets.values.update({
      spreadsheetId,
      range: `${CATEGORIES_TAB}!A1`,
      valueInputOption: 'RAW',
      requestBody: { values: [CATEGORIES_SHEET_HEADER] }
    });
  }

  return spreadsheetId;
}

app.post('/api/sync-sheet', async (req, res) => {
  const email = getUserEmail(req);
  if (!email) return res.status(401).json({ error: 'Kein Access-Benutzer erkannt' });

  const auth = await getAuthedClient(email);
  if (!auth) return res.status(401).json({ error: 'Nicht mit Google verbunden' });

  const expenses = Array.isArray(req.body.expenses) ? req.body.expenses : [];
  const recurringTemplates = Array.isArray(req.body.recurringTemplates) ? req.body.recurringTemplates : [];
  const customCategories = Array.isArray(req.body.customCategories) ? req.body.customCategories : [];

  try {
    const spreadsheetId = await ensureSpreadsheet(auth, email);
    const sheets = google.sheets({ version: 'v4', auth });

    if (expenses.length === 0) {
      const existing = await sheets.spreadsheets.values.get({
        spreadsheetId,
        range: 'Ausgaben!A2:A2'
      });
      if (existing.data.values && existing.data.values.length > 0 && existing.data.values[0][0]) {
        return res.status(409).json({
          error: 'Sync abgebrochen: Lokal sind keine Ausgaben vorhanden, im Sheet aber schon. Das sieht nach Datenverlust auf diesem Gerät aus (z.B. Browser-Cache geleert), nicht nach einer gewollten Löschung. Nutze stattdessen "Aus Sheet wiederherstellen".'
        });
      }
    }
    if (recurringTemplates.length === 0) {
      const existingRecurring = await sheets.spreadsheets.values.get({
        spreadsheetId,
        range: `${RECURRING_TAB}!A2:A2`
      });
      if (existingRecurring.data.values && existingRecurring.data.values.length > 0 && existingRecurring.data.values[0][0]) {
        return res.status(409).json({
          error: 'Sync abgebrochen: Lokal sind keine wiederkehrenden Zahlungen vorhanden, im Sheet aber schon. Das sieht nach Datenverlust auf diesem Gerät aus, nicht nach einer gewollten Löschung. Nutze stattdessen "Aus Sheet wiederherstellen".'
        });
      }
    }
    if (customCategories.length === 0) {
      const existingCategories = await sheets.spreadsheets.values.get({
        spreadsheetId,
        range: `${CATEGORIES_TAB}!A2:A2`
      });
      if (existingCategories.data.values && existingCategories.data.values.length > 0 && existingCategories.data.values[0][0]) {
        return res.status(409).json({
          error: 'Sync abgebrochen: Lokal sind keine eigenen Kategorien vorhanden, im Sheet aber schon. Das sieht nach Datenverlust auf diesem Gerät aus, nicht nach einer gewollten Löschung. Nutze stattdessen "Aus Sheet wiederherstellen".'
        });
      }
    }

    const sorted = [...expenses].sort((a, b) => a.date.localeCompare(b.date));
    const rows = sorted.map(e => [e.date, e.merchant, e.amount, e.category, e.note || '', e.paperlessDocumentId || '']);

    await sheets.spreadsheets.values.clear({
      spreadsheetId,
      range: 'Ausgaben!A2:Z100000'
    });
    if (rows.length > 0) {
      await sheets.spreadsheets.values.update({
        spreadsheetId,
        range: 'Ausgaben!A2',
        valueInputOption: 'RAW',
        requestBody: { values: rows }
      });
    }

    const recurringRows = recurringTemplates.map(t => [
      t.merchant, t.amount, t.category, t.interval, t.startDate, t.note || '', t.lastGeneratedPeriod || ''
    ]);
    await sheets.spreadsheets.values.clear({
      spreadsheetId,
      range: `${RECURRING_TAB}!A2:Z100000`
    });
    if (recurringRows.length > 0) {
      await sheets.spreadsheets.values.update({
        spreadsheetId,
        range: `${RECURRING_TAB}!A2`,
        valueInputOption: 'RAW',
        requestBody: { values: recurringRows }
      });
    }

    const categoryRows = customCategories.filter((c) => typeof c === 'string' && c.trim()).map((c) => [c]);
    await sheets.spreadsheets.values.clear({
      spreadsheetId,
      range: `${CATEGORIES_TAB}!A2:Z100000`
    });
    if (categoryRows.length > 0) {
      await sheets.spreadsheets.values.update({
        spreadsheetId,
        range: `${CATEGORIES_TAB}!A2`,
        valueInputOption: 'RAW',
        requestBody: { values: categoryRows }
      });
    }

    res.json({
      ok: true,
      count: rows.length,
      recurringCount: recurringRows.length,
      categoriesCount: categoryRows.length,
      spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${spreadsheetId}`
    });
  } catch (err) {
    console.error('Sync error:', err);
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/sheet-data', async (req, res) => {
  const email = getUserEmail(req);
  if (!email) return res.status(401).json({ error: 'Kein Access-Benutzer erkannt' });

  const auth = await getAuthedClient(email);
  if (!auth) return res.status(401).json({ error: 'Nicht mit Google verbunden' });

  const store = loadStore();
  const me = store[email] || {};
  if (!me.spreadsheetId) return res.json({ rows: [] });

  try {
    const sheets = google.sheets({ version: 'v4', auth });
    const result = await sheets.spreadsheets.values.get({
      spreadsheetId: me.spreadsheetId,
      range: 'Ausgaben!A2:F100000'
    });
    const values = result.data.values || [];
    const rows = values
      .filter((r) => r && r.length > 0 && r[0])
      .map((r) => ({
        date: String(r[0] || ''),
        merchant: String(r[1] || ''),
        amount: parseFloat(String(r[2] ?? '0').replace(',', '.')) || 0,
        category: String(r[3] || 'Sonstiges'),
        note: String(r[4] || ''),
        paperlessDocumentId: r[5] ? String(r[5]) : null
      }));

    let recurringTemplates = [];
    try {
      const recurringResult = await sheets.spreadsheets.values.get({
        spreadsheetId: me.spreadsheetId,
        range: `${RECURRING_TAB}!A2:G100000`
      });
      const recurringValues = recurringResult.data.values || [];
      recurringTemplates = recurringValues
        .filter((r) => r && r.length > 0 && r[0])
        .map((r) => ({
          merchant: String(r[0] || ''),
          amount: parseFloat(String(r[1] ?? '0').replace(',', '.')) || 0,
          category: String(r[2] || 'Sonstiges'),
          interval: r[3] === 'yearly' ? 'yearly' : 'monthly',
          startDate: String(r[4] || ''),
          note: String(r[5] || ''),
          lastGeneratedPeriod: r[6] || null,
          active: true
        }));
    } catch {
      // Tab existiert bei alten Sheets evtl. noch nicht -> einfach leer
    }

    let customCategories = [];
    try {
      const categoriesResult = await sheets.spreadsheets.values.get({
        spreadsheetId: me.spreadsheetId,
        range: `${CATEGORIES_TAB}!A2:A100000`
      });
      customCategories = (categoriesResult.data.values || [])
        .map((r) => String(r[0] || '').trim())
        .filter(Boolean);
    } catch {
      // Tab existiert bei alten Sheets evtl. noch nicht -> einfach leer
    }

    res.json({ rows, recurringTemplates, customCategories });
  } catch (err) {
    console.error('Sheet read error:', err);
    res.status(500).json({ error: err.message });
  }
});

function getAnthropicClient() {
  if (!process.env.ANTHROPIC_API_KEY) return null;
  return new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
}

function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

function buildReceiptPrompt(categories) {
  return `Du bekommst das Foto eines Kassenbons. Heutiges Datum (zur Orientierung, NICHT automatisch übernehmen wenn ein Datum auf dem Bon steht): ${todayIso()}.

Extrahiere die folgenden Informationen und antworte AUSSCHLIESSLICH mit einem validen JSON-Objekt, ohne Markdown-Codeblock, ohne zusätzliche Erklärung, in genau diesem Format:

{
  "merchant": "Name des Händlers/Geschäfts",
  "amount": 12.50,
  "date": "YYYY-MM-DD",
  "category": "eine der folgenden Kategorien: ${categories.join(', ')}",
  "note": "kurze Notiz, z.B. 1-2 auffällige Artikel, darf leer sein"
}

Regeln:
- "amount" ist der Gesamtbetrag als Zahl mit Punkt als Dezimaltrennzeichen (z.B. 12.50, NICHT 12,50).
- "date" im Format YYYY-MM-DD. Falls auf dem Bon ein Datum ohne Jahr steht, nimm das aktuelle Jahr (siehe oben) an. Falls GAR KEIN Datum auf dem Bon erkennbar ist, nimm exakt das heutige Datum (${todayIso()}) — rate NIEMALS ein anderes Datum.
- "category" MUSS exakt einer der übergebenen Kategorien entsprechen. Falls nichts passt, nimm "Sonstiges".
- Falls Betrag oder Händler unklar sind, gib deine beste Schätzung ab, aber antworte trotzdem im exakten JSON-Format ohne Kommentare.`;
}

function extractJson(text) {
  const trimmed = text.trim();
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenceMatch ? fenceMatch[1].trim() : trimmed;
  return JSON.parse(candidate);
}

app.post('/api/scan-receipt', async (req, res) => {
  const client = getAnthropicClient();
  if (!client) {
    return res.status(500).json({ error: 'ANTHROPIC_API_KEY ist auf dem Server noch nicht konfiguriert.' });
  }

  const { imageBase64, mimeType, categories } = req.body;
  if (!imageBase64 || !mimeType) {
    return res.status(400).json({ error: 'Kein Bild übermittelt.' });
  }
  const allowedMimeTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
  if (!allowedMimeTypes.includes(mimeType)) {
    return res.status(400).json({ error: 'Bildformat wird nicht unterstützt.' });
  }
  const categoryList = Array.isArray(categories) && categories.length > 0 ? categories : ['Sonstiges'];

  try {
    const message = await client.messages.create({
      model: 'claude-haiku-4-5-20251001',
      max_tokens: 500,
      messages: [{
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: mimeType, data: imageBase64 } },
          { type: 'text', text: buildReceiptPrompt(categoryList) }
        ]
      }]
    });

    const textBlock = message.content.find((b) => b.type === 'text');
    if (!textBlock) throw new Error('Keine Textantwort von Claude erhalten.');

    const parsed = extractJson(textBlock.text);
    const amount = typeof parsed.amount === 'number'
      ? parsed.amount
      : parseFloat(String(parsed.amount).replace(',', '.'));

    res.json({
      merchant: typeof parsed.merchant === 'string' ? parsed.merchant : '',
      amount: Number.isFinite(amount) ? amount : null,
      date: typeof parsed.date === 'string' && parsed.date ? parsed.date : todayIso(),
      category: categoryList.includes(parsed.category) ? parsed.category : 'Sonstiges',
      note: typeof parsed.note === 'string' ? parsed.note : ''
    });
  } catch (err) {
    console.error('Receipt scan error:', err);
    res.status(500).json({ error: 'Fehler bei der Bon-Erkennung: ' + err.message });
  }
});

function buildMultiPrompt(categories) {
  return `Du bekommst ein Foto oder einen Screenshot. Heutiges Datum (zur Orientierung, NICHT automatisch übernehmen wenn ein Datum im Bild steht): ${todayIso()}. Das Bild kann sein:
- ein einzelner Kassenbon/Kassenzettel (auch digital, z.B. aus einer App wie dm)
- ein Screenshot einer Banking-App mit mehreren Buchungen/Transaktionen in einer Liste

Extrahiere ALLE erkennbaren AUSGABEN (nicht Einnahmen, Gutschriften, Gehalt, Rückerstattungen oder Umbuchungen zwischen eigenen Konten) und antworte AUSSCHLIESSLICH mit einem validen JSON-Objekt in genau diesem Format, ohne Markdown-Codeblock, ohne zusätzliche Erklärung:

{
  "items": [
    {
      "merchant": "Name des Händlers/Zahlungsempfängers",
      "amount": 12.50,
      "date": "YYYY-MM-DD",
      "category": "eine der folgenden Kategorien: ${categories.join(', ')}",
      "note": "kurze Notiz, darf leer sein"
    }
  ]
}

Regeln:
- "amount" immer als POSITIVE Zahl mit Punkt als Dezimaltrennzeichen, auch wenn im Bild ein Minuszeichen davorsteht.
- Bei einem Screenshot mit mehreren Buchungen: ein eigener Eintrag in "items" pro Ausgabe.
- Ignoriere alles, was keine Ausgabe ist (Einnahmen, Gehalt, Gutschriften, eigene Umbuchungen).
- "date" im Format YYYY-MM-DD. Falls ein Datum ohne Jahr angegeben ist, nimm das aktuelle Jahr (siehe oben) an. Falls für eine Position GAR KEIN Datum erkennbar ist, nimm exakt das heutige Datum (${todayIso()}) — rate NIEMALS ein anderes Datum.
- "category" MUSS exakt einer der übergebenen Kategorien entsprechen, sonst "Sonstiges".
- Falls du nichts Verwertbares erkennen kannst, gib {"items": []} zurück.`;
}

app.post('/api/scan-photo', async (req, res) => {
  const client = getAnthropicClient();
  if (!client) {
    return res.status(500).json({ error: 'ANTHROPIC_API_KEY ist auf dem Server noch nicht konfiguriert.' });
  }

  const { imageBase64, mimeType, categories } = req.body;
  if (!imageBase64 || !mimeType) {
    return res.status(400).json({ error: 'Kein Bild übermittelt.' });
  }
  const allowedMimeTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
  if (!allowedMimeTypes.includes(mimeType)) {
    return res.status(400).json({ error: 'Bildformat wird nicht unterstützt.' });
  }
  const categoryList = Array.isArray(categories) && categories.length > 0 ? categories : ['Sonstiges'];

  try {
    const message = await client.messages.create({
      model: 'claude-haiku-4-5-20251001',
      max_tokens: 2000,
      messages: [{
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: mimeType, data: imageBase64 } },
          { type: 'text', text: buildMultiPrompt(categoryList) }
        ]
      }]
    });

    const textBlock = message.content.find((b) => b.type === 'text');
    if (!textBlock) throw new Error('Keine Textantwort von Claude erhalten.');

    const parsed = extractJson(textBlock.text);
    const rawItems = Array.isArray(parsed.items) ? parsed.items : [];

    const items = rawItems.map((it) => {
      const amount = typeof it.amount === 'number'
        ? it.amount
        : parseFloat(String(it.amount).replace(',', '.'));
      return {
        merchant: typeof it.merchant === 'string' ? it.merchant : '',
        amount: Number.isFinite(amount) ? Math.abs(amount) : null,
        date: typeof it.date === 'string' && it.date ? it.date : todayIso(),
        category: categoryList.includes(it.category) ? it.category : 'Sonstiges',
        note: typeof it.note === 'string' ? it.note : ''
      };
    }).filter((it) => it.merchant && it.amount !== null && it.date);

    res.json({ items });
  } catch (err) {
    console.error('Photo scan error:', err);
    res.status(500).json({ error: 'Fehler bei der Bild-Erkennung: ' + err.message });
  }
});

const PAPERLESS_URL = process.env.PAPERLESS_URL || 'http://paperless-webserver-1:8000';

function getPaperlessHeaders() {
  if (!process.env.PAPERLESS_API_TOKEN) return null;
  return { Authorization: `Token ${process.env.PAPERLESS_API_TOKEN}` };
}

app.post('/api/archive-receipt', async (req, res) => {
  const headers = getPaperlessHeaders();
  if (!headers) {
    return res.status(500).json({ error: 'PAPERLESS_API_TOKEN ist auf dem Server noch nicht konfiguriert.' });
  }

  const { imageBase64, mimeType, title, date } = req.body;
  if (!imageBase64 || !mimeType) {
    return res.status(400).json({ error: 'Kein Beleg übermittelt.' });
  }
  const allowedMimeTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'application/pdf'];
  if (!allowedMimeTypes.includes(mimeType)) {
    return res.status(400).json({ error: 'Dateiformat wird nicht unterstützt.' });
  }

  try {
    const buffer = Buffer.from(imageBase64, 'base64');
    const ext = mimeType === 'application/pdf' ? 'pdf' : mimeType.split('/')[1];
    const form = new FormData();
    form.append('document', new Blob([buffer], { type: mimeType }), `beleg.${ext}`);
    if (title) form.append('title', title);
    if (date) form.append('created', date);

    const uploadRes = await fetch(`${PAPERLESS_URL}/api/documents/post_document/`, {
      method: 'POST',
      headers,
      body: form
    });
    if (!uploadRes.ok) {
      throw new Error(`Paperless-Upload fehlgeschlagen (${uploadRes.status}): ${await uploadRes.text()}`);
    }
    const taskId = await uploadRes.json();

    let documentId = null;
    let failureReason = null;
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, 1500));
      const statusRes = await fetch(`${PAPERLESS_URL}/api/tasks/?task_id=${taskId}`, { headers });
      if (!statusRes.ok) continue;
      const tasks = await statusRes.json();
      const task = Array.isArray(tasks) ? tasks[0] : null;
      if (!task) continue;

      if (task.status === 'success') {
        documentId = task.related_document
          ?? (Array.isArray(task.related_document_ids) ? task.related_document_ids[0] : null);
        break;
      }
      if (task.status === 'failure') {
        failureReason = task.result || 'unbekannter Fehler';
        break;
      }
    }

    if (failureReason) {
      return res.status(500).json({ error: 'Paperless konnte den Beleg nicht verarbeiten: ' + failureReason });
    }
    if (!documentId) {
      return res.status(202).json({ pending: true, message: 'Beleg wird noch verarbeitet, bitte gleich nochmal versuchen.' });
    }

    res.json({ paperlessDocumentId: documentId });
  } catch (err) {
    console.error('Archive receipt error:', err);
    res.status(500).json({ error: err.message });
  }
});

app.listen(3000, () => console.log('expense-app listening on port 3000'));
