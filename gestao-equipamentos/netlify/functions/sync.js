const { getStore, connectLambda } = require('@netlify/blobs');

const DEFAULT_USERS = [
  { id: 'usr-master', name: 'Controlador Master', username: 'master', pass: '123456', role: 'MASTER', allowedTech: 'all' },
  { id: 'usr-operador', name: 'Operador Geral', username: 'operador', pass: 'operador123', role: 'OPERATOR', allowedTech: 'all' },
  { id: 'usr-anderson', name: 'Técnico Anderson', username: 'anderson', pass: 'anderson123', role: 'TECH', allowedTech: 'Técnico Anderson' },
  { id: 'usr-caue', name: 'Técnico Cauê', username: 'caue', pass: 'caue123', role: 'TECH', allowedTech: 'Técnico Cauê' },
  { id: 'usr-edson', name: 'Técnico Edson', username: 'edson', pass: 'edson123', role: 'TECH', allowedTech: 'Técnico Edson' },
  { id: 'usr-francisco', name: 'Técnico Francisco', username: 'francisco', pass: 'francisco123', role: 'TECH', allowedTech: 'Técnico Francisco' },
  { id: 'usr-bruno', name: 'Técnico Bruno', username: 'bruno', pass: 'bruno123', role: 'TECH', allowedTech: 'Técnico Bruno' },
  { id: 'usr-antonio', name: 'Técnico Antônio', username: 'antonio', pass: 'antonio123', role: 'TECH', allowedTech: 'Técnico Antônio' },
  { id: 'usr-otavio', name: 'Técnico Otávio', username: 'otavio', pass: 'otavio123', role: 'TECH', allowedTech: 'Técnico Otávio' }
];

const KEY = 'fleet-state';

async function loadStore(store) {
  const state = { occurrences: [], users: DEFAULT_USERS, history: [], catalog: null, softwareUpdates: {}, monthlyOms: {} };
  const saved = await store.get(KEY, { type: 'json' });
  if (saved) {
    if (Array.isArray(saved.occurrences)) state.occurrences = saved.occurrences;
    if (Array.isArray(saved.users) && saved.users.length > 0) state.users = saved.users;
    if (Array.isArray(saved.history)) state.history = saved.history;
    if (Array.isArray(saved.catalog)) state.catalog = saved.catalog;
    if (saved.softwareUpdates && typeof saved.softwareUpdates === 'object' && !Array.isArray(saved.softwareUpdates)) {
      state.softwareUpdates = saved.softwareUpdates;
    }
    if (saved.monthlyOms && typeof saved.monthlyOms === 'object' && !Array.isArray(saved.monthlyOms)) {
      state.monthlyOms = saved.monthlyOms;
    }
  }
  return state;
}

exports.handler = async (event) => {
  const headers = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store'
  };

  if (event.httpMethod === 'OPTIONS') return { statusCode: 200, headers, body: '' };

  try {
    connectLambda(event);
    const store = getStore({ name: 'gestao-equipamentos' });

    if (event.httpMethod === 'POST' || event.httpMethod === 'PUT') {
      const body = JSON.parse(event.body || '{}');
      const data = body.data || body;
      const state = await loadStore(store);

      // Ocorrências: merge individual (updatedAt mais recente vence)
      if (Array.isArray(data.changes)) {
        const map = new Map(state.occurrences.map(o => [o.id, o]));
        data.changes.forEach(c => {
          if (!c || !c.id) return;
          if (c.status === 'NORMAL') {
            map.delete(c.id);
            return;
          }
          const existing = map.get(c.id);
          const cTime = c.updatedAt || new Date().toISOString();
          if (existing && existing.updatedAt && existing.updatedAt > cTime) return;
          map.set(c.id, { ...c, updatedAt: cTime });
        });
        state.occurrences = Array.from(map.values());
      }

      // Exclusões explícitas imediatas (por ID)
      if (Array.isArray(data.deletions) && data.deletions.length) {
        const map = new Map(state.occurrences.map(o => [o.id, o]));
        data.deletions.forEach(delId => {
          if (delId) map.delete(delId);
        });
        state.occurrences = Array.from(map.values());
      }

      // Histórico: união por id
      if (Array.isArray(data.historyAdd) && data.historyAdd.length) {
        const ids = new Set(state.history.map(h => h.id));
        data.historyAdd.forEach(h => { if (h && h.id && !ids.has(h.id)) state.history.push(h); });
        state.history.sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''));
        state.history = state.history.slice(0, 1000);
      }

      if (Array.isArray(data.users) && data.users.length > 0) state.users = data.users;
      if (Array.isArray(data.catalog)) state.catalog = data.catalog;

      // Atualizações de Software: merge individual por ID de equipamento (savedAt mais recente vence)
      if (data.softwareChanges && typeof data.softwareChanges === 'object' && !Array.isArray(data.softwareChanges)) {
        if (!state.softwareUpdates || typeof state.softwareUpdates !== 'object') state.softwareUpdates = {};
        Object.entries(data.softwareChanges).forEach(([eqId, sw]) => {
          if (!eqId) return;
          if (sw === null) {
            delete state.softwareUpdates[eqId];
            return;
          }
          const existing = state.softwareUpdates[eqId];
          const incomingTime = sw.savedAt || new Date().toISOString();
          if (existing && existing.savedAt && existing.savedAt > incomingTime) return;
          state.softwareUpdates[eqId] = { ...sw, savedAt: incomingTime };
        });
      }

      // Atendimentos Mensais (OMs importadas por mês YYYY-MM; updatedAt mais recente vence)
      if (data.monthlyOmsChanges && typeof data.monthlyOmsChanges === 'object' && !Array.isArray(data.monthlyOmsChanges)) {
        if (!state.monthlyOms || typeof state.monthlyOms !== 'object') state.monthlyOms = {};
        Object.entries(data.monthlyOmsChanges).forEach(([monthKey, payload]) => {
          if (!monthKey) return;
          if (payload === null) {
            delete state.monthlyOms[monthKey];
            return;
          }
          const existing = state.monthlyOms[monthKey];
          const incomingTime = payload.updatedAt || new Date().toISOString();
          if (existing && existing.updatedAt && existing.updatedAt > incomingTime) return;
          state.monthlyOms[monthKey] = { ...payload, updatedAt: incomingTime };
        });
      }

      await store.setJSON(KEY, state);
      return { statusCode: 200, headers, body: JSON.stringify({ success: true, data: state }) };
    }

    const state = await loadStore(store);
    return { statusCode: 200, headers, body: JSON.stringify({ data: state }) };
  } catch (err) {
    console.error('sync error', err);
    return { statusCode: 500, headers, body: JSON.stringify({ error: err.message }) };
  }
};
