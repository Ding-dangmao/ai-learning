import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import {
  BookGraphBridgeError,
  fetchKnowledgePack,
  formatKnowledgeReserve,
  retrieveInBook,
} from "../_shared/bookgraph.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const body = await req.json();
    const bookId = body.bookId || body.bookgraph_book_id;
    if (!bookId) {
      return new Response(JSON.stringify({ error: "bookId required" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (body.mode === "retrieve" && body.query) {
      const data = await retrieveInBook(bookId, body.query);
      const reserve = formatKnowledgeReserve(data, body.maxChars || 8000);
      return new Response(
        JSON.stringify({ ok: true, mode: "retrieve", data, reserve }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const pack = await fetchKnowledgePack(bookId, {
      page: body.page || 1,
      page_size: body.page_size || 40,
      focus_entity_ids: body.focus_entity_ids || body.selected_entity_ids || [],
      chapter_ids: body.chapter_ids || body.chapterIds || body.selected_chapter_ids || body.selectedChapterIds || [],
      selected_chapter_titles: body.selected_chapter_titles || body.selectedChapterTitles || [],
      max_entities: body.max_entities,
      include_evidence: body.include_evidence !== false,
    });
    const reserve = formatKnowledgeReserve(pack, body.maxChars || 12000);

    return new Response(
      JSON.stringify({
        ok: true,
        mode: "pack",
        pack_version: pack.pack_version,
        stats: pack.stats,
        total_entities: pack.total_entities,
        has_more: pack.has_more,
        reserve,
        pack,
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
