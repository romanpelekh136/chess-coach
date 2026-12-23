export async function fetchGeminiModels(
  apiKey: string
): Promise<Array<{ id: string; displayName: string }>> {
  const resp = await fetch('/api/coach/models', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Gemini-Api-Key': apiKey,
    },
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(data.error || 'Could not load Gemini models.');
  }
  return Array.isArray(data.models) ? data.models : [];
}

export async function testGeminiKey(
  apiKey: string,
  model: string
): Promise<{ ok: boolean; model: string }> {
  const resp = await fetch('/api/coach/test-key', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Gemini-Api-Key': apiKey,
    },
    body: JSON.stringify({ model }),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(data.error || 'Gemini API key test failed.');
  }
  return { ok: true, model: data.model || model };
}
