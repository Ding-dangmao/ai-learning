import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.3';
import { corsHeaders } from './utils.ts';

interface AuthContext {
  supabaseClient: ReturnType<typeof createClient>;
  user: {
    id: string;
    email?: string;
  };
}

function bookgraphBase(): string {
  return (
    Deno.env.get('BOOKGRAPH_BASE_URL') ||
    Deno.env.get('TOPC_AUTH_BASE_URL') ||
    'http://host.docker.internal:8088'
  ).replace(/\/$/, '');
}

/**
 * TOPC / BookGraph opaque session tokens are not Supabase JWTs.
 * Resolve them via BookGraph GET /api/auth/me.
 */
async function resolveTopcUser(
  accessToken: string,
): Promise<{ id: string; email?: string } | null> {
  try {
    const res = await fetch(`${bookgraphBase()}/api/auth/me`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
      },
    });
    if (!res.ok) return null;
    const body = await res.json();
    const user = body?.data || body?.user || body;
    const id = user?.id ? String(user.id) : '';
    if (!id) return null;
    return {
      id,
      email: user.email ? String(user.email) : undefined,
    };
  } catch (err) {
    console.warn('[auth] BookGraph /api/auth/me failed:', err);
    return null;
  }
}

export async function getAuthContext(req: Request): Promise<
  | AuthContext
  | {
      errorResponse: Response;
    }
> {
  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

  if (!supabaseUrl || !serviceRoleKey) {
    return {
      errorResponse: new Response(
        JSON.stringify({ error: 'Supabase environment variables are not configured' }),
        {
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          status: 500,
        }
      ),
    };
  }

  const authHeader = req.headers.get('Authorization') || '';
  const topcHeader =
    req.headers.get('X-Topc-Token') ||
    req.headers.get('x-topc-token') ||
    '';
  const bearerToken = authHeader.replace(/^Bearer\s+/i, '').trim();
  // Prefer dedicated TOPC header when present; else Authorization bearer.
  const accessToken = (topcHeader || bearerToken).trim();

  if (!accessToken) {
    return {
      errorResponse: new Response(JSON.stringify({ error: 'Missing access token' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 401,
      }),
    };
  }

  const supabaseClient = createClient(supabaseUrl, serviceRoleKey);

  // 1) Native Supabase JWT (legacy / demo)
  const {
    data: { user: supabaseUser },
    error,
  } = await supabaseClient.auth.getUser(accessToken);

  if (!error && supabaseUser?.id) {
    return {
      supabaseClient,
      user: { id: supabaseUser.id, email: supabaseUser.email },
    };
  }

  // 2) TOPC opaque session via BookGraph
  const topcUser = await resolveTopcUser(accessToken);
  if (topcUser) {
    return { supabaseClient, user: topcUser };
  }

  return {
    errorResponse: new Response(JSON.stringify({ error: 'Invalid or expired access token' }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      status: 401,
    }),
  };
}
