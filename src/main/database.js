const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_ANON_KEY;
const HISTORY_TOKEN = process.env.ARIBA_HISTORY_TOKEN;

function isConfigured() {
  return !!(SUPABASE_URL && SUPABASE_KEY && /^[a-f0-9]{64}$/.test(HISTORY_TOKEN || ''));
}

function historyRequest(path, options = {}) {
  if (!isConfigured()) throw new Error('Histórico não configurado');
  const url = new URL('/rest/v1/' + path, SUPABASE_URL);
  if (url.protocol !== 'https:') throw new Error('O histórico exige HTTPS');
  return fetch(url, {
    ...options,
    redirect: 'error',
    headers: {
      ...options.headers,
      apikey: SUPABASE_KEY,
      'x-ariba-history': HISTORY_TOKEN,
    },
  });
}

async function supabasePost(table, body) {
  if (!isConfigured()) return null;
  const res = await historyRequest(table, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Prefer': 'return=representation',
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Supabase POST ${table}: ${await res.text()}`);
  const rows = await res.json();
  return rows?.[0] ?? null;
}

async function supabasePatch(table, id, body) {
  if (!isConfigured()) return;
  const res = await historyRequest(`${table}?id=eq.${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Supabase PATCH ${table}: ${await res.text()}`);
}

async function startMeeting(sourceLang, targetLang) {
  try {
    const row = await supabasePost('meetings', { source_lang: sourceLang, target_lang: targetLang });
    console.log(`[DB] Sessão iniciada: ${row?.id}`);
    return row?.id ?? null;
  } catch (e) {
    console.error('[DB] Erro ao iniciar sessão:', e.message);
    return null;
  }
}

async function saveTurn(meetingId, { originalText, translatedText, isQuestion, suggestedResponse, suggestedResponsePT, keyPoints }) {
  if (!meetingId) return;
  try {
    await supabasePost('meeting_turns', {
      meeting_id: meetingId,
      original_text: originalText,
      translated_text: translatedText ?? null,
      is_question: isQuestion ?? false,
      suggested_response: suggestedResponse ?? null,
      suggested_response_pt: suggestedResponsePT ?? null,
      key_points: keyPoints ?? [],
    });
  } catch (e) {
    console.error('[DB] Erro ao salvar turno:', e.message);
  }
}

async function endMeeting(meetingId) {
  if (!meetingId) return;
  try {
    await supabasePatch('meetings', meetingId, { ended_at: new Date().toISOString() });
    console.log(`[DB] Sessão encerrada: ${meetingId}`);
  } catch (e) {
    console.error('[DB] Erro ao encerrar sessão:', e.message);
  }
}

async function supabaseGet(path) {
  if (!isConfigured()) return [];
  const res = await historyRequest(path);
  if (!res.ok) throw new Error(`Supabase GET ${path}: ${await res.text()}`);
  return res.json();
}

async function getMeetings() {
  return supabaseGet('meetings?order=started_at.desc&limit=100');
}

async function getTurns(meetingId) {
  return supabaseGet(`meeting_turns?meeting_id=eq.${encodeURIComponent(meetingId)}&order=created_at.asc`);
}

module.exports = { startMeeting, saveTurn, endMeeting, getMeetings, getTurns, isConfigured };
