import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { BookGraphBridgeError, fetchCatalog, fetchOverview } from "../_shared/bookgraph.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const supabase = createClient(supabaseUrl, serviceKey);

    const reqBody = await req.json().catch(() => ({}));
    const onlyBookId =
      typeof reqBody?.bookId === "string" && reqBody.bookId.trim()
        ? reqBody.bookId.trim()
        : null;

    const catalog = await fetchCatalog();
    const items = (catalog.items || []).filter((item: { id: string }) =>
      onlyBookId ? item.id === onlyBookId : true,
    );
    let upserted = 0;
    const errors: string[] = [];

    for (const item of items) {
      try {
        const overview = await fetchOverview(item.id, 24);
        const { error } = await supabase.from("book_learning_catalog").upsert(
          {
            bookgraph_book_id: item.id,
            title: item.title,
            author: item.author,
            category: item.category,
            stats: {
              entity_count: item.entity_count,
              relation_count: item.relation_count,
              unit_count: item.unit_count,
              graph_status: item.graph_status,
            },
            overview_json: overview,
            status: "ready",
            synced_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          },
          { onConflict: "bookgraph_book_id" },
        );
        if (error) {
          errors.push(`${item.title}: ${error.message}`);
        } else {
          upserted += 1;
        }
      } catch (e) {
        errors.push(`${item.title}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }

    return new Response(
      JSON.stringify({
        ok: true,
        total: items.length,
        upserted,
        errors,
      }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (e) {
    const status = e instanceof BookGraphBridgeError ? e.status : 500;
    return new Response(
      JSON.stringify({
        ok: false,
        error: e instanceof Error ? e.message : String(e),
      }),
      { status, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  }
});
