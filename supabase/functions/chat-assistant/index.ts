import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};


// Uses the Gemini Interactions API (the recommended API for current models
// such as gemini-3.5-flash-lite). The legacy generateContent endpoint hangs
// for this model, so it is not used here. If the primary model is
// overloaded (HTTP 503), the request is retried a couple of times.
const MODEL = 'gemini-3.5-flash-lite';


// --- Auth + rate + size caps (2026-12-12) ---
// Before this, anyone who knew the function URL could burn the Gemini
// quota with unbounded message/history/context. Now: the caller must
// present the project anon/publishable key (guest, as the app does) or
// a valid user JWT (verified against Auth); per-caller rate limits and
// hard size caps apply either way. Rate state is per-isolate in memory
// (best effort across isolates) — enough to stop casual abuse; a
// durable counter table is the next step if abuse appears.
const MAX_BODY_BYTES = 64 * 1024;
const MAX_MESSAGE_CHARS = 1000;
const MAX_HISTORY_ITEMS = 10;
const MAX_HISTORY_CHARS = 1000;
const MAX_CONTEXT_CHARS = 30000;
const RATE_WINDOW_MS = 60_000;
const RATE_MAX_PER_WINDOW = 10;
const rateBuckets = new Map<string, number[]>();

function jsonError(status: number, error: string, extra: Record<string, string> = {}) {
  return new Response(JSON.stringify({ error }), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json', ...extra },
  });
}

async function callerIdentity(req: Request): Promise<string | null> {
  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const auth = req.headers.get('authorization') ?? '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  const apikey = req.headers.get('apikey') ?? '';
  if (!token && !apikey) return null;
  // Guest path: the app's own anon/publishable key.
  if (anonKey && (token === anonKey || apikey === anonKey)) {
    const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
    return `guest:${ip}`;
  }
  // Signed-in path: verify the user JWT with Auth.
  if (supabaseUrl && anonKey && token) {
    try {
      const res = await fetch(`${supabaseUrl}/auth/v1/user`, {
        headers: { apikey: anonKey, Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const user = await res.json();
        if (user?.id) return `user:${user.id}`;
      }
    } catch {
      // fall through to rejection
    }
  }
  return null;
}

function rateLimited(identity: string): boolean {
  const now = Date.now();
  const hits = (rateBuckets.get(identity) ?? []).filter((t) => now - t < RATE_WINDOW_MS);
  if (hits.length >= RATE_MAX_PER_WINDOW) {
    rateBuckets.set(identity, hits);
    return true;
  }
  hits.push(now);
  rateBuckets.set(identity, hits);
  if (rateBuckets.size > 5000) rateBuckets.clear();
  return false;
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'POST') return jsonError(405, 'Method not allowed');

  const identity = await callerIdentity(req);
  if (!identity) return jsonError(401, 'Unauthorized');
  if (rateLimited(identity)) {
    return jsonError(429, 'Too many requests, try again in a minute', { 'Retry-After': '60' });
  }
  const declaredLength = Number(req.headers.get('content-length') ?? 0);
  if (declaredLength > MAX_BODY_BYTES) return jsonError(413, 'Request too large');

  try {
    const rawBody = await req.text();
    if (new TextEncoder().encode(rawBody).length > MAX_BODY_BYTES) {
      return jsonError(413, 'Request too large');
    }
    const parsed = JSON.parse(rawBody);
    const message = typeof parsed?.message === 'string' ? parsed.message.slice(0, MAX_MESSAGE_CHARS) : '';
    if (!message.trim()) return jsonError(400, 'Message is required');
    const history = (Array.isArray(parsed?.history) ? parsed.history : [])
      .slice(-MAX_HISTORY_ITEMS)
      .filter((h: unknown) => h && typeof h === 'object')
      .map((h: { role?: unknown; content?: unknown }) => ({
        role: h.role === 'assistant' ? 'assistant' : 'user',
        content: typeof h.content === 'string' ? h.content.slice(0, MAX_HISTORY_CHARS) : '',
      }))
      .filter((h: { content: string }) => h.content);
    const context = typeof parsed?.context === 'string' ? parsed.context.slice(0, MAX_CONTEXT_CHARS) : '';
    const apiKey = Deno.env.get('GEMINI_API_KEY');
    if (!apiKey) {
      throw new Error('GEMINI_API_KEY is not set in Supabase secrets');
    }
    
    const systemInstruction = `أنت مساعد سوق قرية أبو جرين، تكلّم بالعربية وبودّ وبشكل حواري طبيعي. أجب فقط من بيانات Supabase الحقيقية المرفقة في السياق، ولا تخترع أبداً دكاناً أو منتجاً أو سعراً أو توفراً. وإذا كانت قاعدة البيانات فارغة، قل ذلك بصدق. التحيات ردّ عليها بتحية طبيعية، والأسئلة تجب عنها بصدق. بيانات السوق الحالية:
${context || 'لا توجد بيانات متاحة حالياً'}`;

    const input = [];
    {
      for (const h of history) {
        input.push({
          type: h.role === 'assistant' ? 'model_output' : 'user_input',
          content: [{ type: 'text', text: h.content }],
        });
      }
    }
    input.push({
      type: 'user_input',
      content: [{ type: 'text', text: message }],
    });

    let lastError = '';
    for (let attempt = 0; attempt < 3; attempt++) {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 20000);
      let geminiRes;
      try {
        geminiRes = await fetch(
          'https://generativelanguage.googleapis.com/v1beta/interactions',
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-goog-api-key': apiKey,
            },
            body: JSON.stringify({
              model: MODEL,
              system_instruction: systemInstruction,
              generation_config: { thinking_level: 'low' },
              store: false,
              input,
            }),
            signal: controller.signal,
          },
        );
      } catch (err) {
        clearTimeout(timeoutId);
        lastError = err instanceof Error ? err.message : String(err);
        continue;
      }
      clearTimeout(timeoutId);

      if (!geminiRes.ok) {
        const errText = await geminiRes.text();
        lastError = `Gemini API error ${geminiRes.status}: ${errText.slice(0, 300)}`;
        // Only retry on overload / transient server errors, not on
        // client errors (400/401/403/404) or quota errors (429).
        if (geminiRes.status === 503 || geminiRes.status >= 500) continue;
        throw new Error(lastError);
      }

      const data = await geminiRes.json();
      const steps = Array.isArray(data?.steps) ? data.steps : [];
      let reply = '';
      for (const step of steps) {
        if (step?.type === 'model_output' && Array.isArray(step.content)) {
          reply += step.content.map((c) => c.text || '').join('');
        }
      }
      if (!reply) reply = 'عذراً، لم أتمكن من صياغة رد.';

      return new Response(
        JSON.stringify({ reply }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    throw new Error(lastError || 'Gemini request failed');
  } catch (error: unknown) {
    // التفاصيل (اسم سر ناقص، جسم خطأ Gemini) في سجل الخادم فقط؛
    // المتصل يرى رداً عاماً ثابتاً (كونان 2026-12-20).
    console.error('Chat assistant error:', error);
    return new Response(
      JSON.stringify({ error: 'Assistant unavailable' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});
