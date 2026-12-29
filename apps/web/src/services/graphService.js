import { apiRequest } from './apiClient.js';

export async function saveUserGraph({ title, rawInput, directed, weighted, metadata }) {
  const { data } = await apiRequest('/graphs', {
    method: 'POST',
    body: { title, rawInput, directed, weighted, metadata },
  });
  return data.graph;
}

export async function uploadUserGraphFile({
  file,
  title,
  inputFormat,
  directed,
  weighted,
  zeroIndexed,
  preferExplicitFlags = false,
}) {
  const form = new FormData();
  form.append('file', file);
  if (title) form.append('title', title);
  if (inputFormat && inputFormat !== 'AUTO') form.append('inputFormat', inputFormat);
  form.append('directed', String(Boolean(directed)));
  form.append('weighted', String(Boolean(weighted)));
  form.append('zeroIndexed', String(Boolean(zeroIndexed)));
  if (preferExplicitFlags) form.append('preferExplicitFlags', 'true');

  const { data } = await apiRequest('/graphs/upload', {
    method: 'POST',
    body: form,
  });
  return data.graph;
}

export async function listUserGraphs({ cursor, limit = 20 } = {}) {
  const params = new URLSearchParams();
  params.set('limit', String(limit));
  if (cursor) params.set('cursor', cursor);
  const { data, meta } = await apiRequest(`/graphs?${params.toString()}`);
  return {
    graphs: data.graphs || [],
    nextCursor: meta?.nextCursor || null,
  };
}

export async function getUserGraphDetail(id) {
  const { data } = await apiRequest(`/graphs/${encodeURIComponent(id)}`);
  return data.graph;
}

export async function searchUserGraphVertices(id, { q = '', limit = 50 } = {}) {
  const params = new URLSearchParams();
  if (q) params.set('q', q);
  params.set('limit', String(limit));
  const { data } = await apiRequest(`/graphs/${encodeURIComponent(id)}/vertices?${params.toString()}`);
  return {
    vertices: data?.vertices || [],
    total: data?.total ?? 0,
  };
}

export async function deleteUserGraph(id) {
  await apiRequest(`/graphs/${encodeURIComponent(id)}`, { method: 'DELETE' });
}
