import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "https://rentahanap.vercel.app",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-rental-cron-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: cors });
const clean = (v: unknown) => String(v ?? "").replace(/\s+/g, " ").trim();
const first = (o: Record<string, unknown>, keys: string[]) => {
  for (const key of keys) if (o[key] !== undefined && o[key] !== null && clean(o[key])) return o[key];
  return "";
};
const rentValue = (v: unknown) => { const n = Number(clean(v).replace(/[^0-9.]/g, "")); return Number.isFinite(n) && n > 0 ? n : null; };
const normalize = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, " ").trim();
const duplicateKey = (title: string, address: string, city: string, province: string, rent: number | null) =>
  [normalize(title), normalize(address), normalize(city), normalize(province), rent ?? ""].join("|");

function safeFeedUrl(raw: string) {
  const u = new URL(raw);
  const host = u.hostname.toLowerCase();
  if (u.protocol !== "https:" || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") ||
      host === "metadata.google.internal" || /^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host) ||
      /^169\.254\./.test(host) || /^172\.(1[6-9]|2\d|3[01])\./.test(host) || host === "::1" || host.startsWith("fc") || host.startsWith("fd")) {
    throw new Error("Use a public HTTPS feed URL. Private and local network addresses are blocked.");
  }
  return u.toString();
}
function xmlItems(xml: string) {
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  if (!doc || doc.querySelector("parsererror")) throw new Error("The RSS/XML feed could not be parsed.");
  return [...doc.querySelectorAll("item")].map((node) => {
    const get = (...names: string[]) => { for (const n of names) { const el = node.getElementsByTagName(n)[0]; if (el?.textContent) return el.textContent.trim(); } return ""; };
    const linkEl = node.getElementsByTagName("link")[0];
    const link = linkEl?.textContent?.trim() || linkEl?.getAttribute("href") || "";
    return { title:get("title"), description:get("description","content:encoded"), source_url:link, external_listing_id:get("guid","id")||link,
      monthly_rent:get("monthly_rent","rent","price"), property_type:get("property_type","type"), city:get("city","municipality"),
      province:get("province"), barangay:get("barangay"), address:get("address"), bedrooms:get("bedrooms"), bathrooms:get("bathrooms"), furnishing:get("furnishing") };
  });
}
function jsonItems(data: unknown) {
  if (Array.isArray(data)) return data;
  if (data && typeof data === "object") { const o=data as Record<string,unknown>; const v=o.items??o.listings??o.data; if(Array.isArray(v)) return v; }
  throw new Error("JSON feed must contain an array or an items/listings/data array.");
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);
  const url = Deno.env.get("SUPABASE_URL"), key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) return json({ error: "Server configuration is incomplete." }, 500);
  const db = createClient(url, key, { auth: { persistSession:false, autoRefreshToken:false } });
  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\\s+/i, "");
  const cronToken = req.headers.get("x-rental-cron-secret") || "";
  let actorId: string | null = null;
  let triggerType: "manual" | "scheduled" = "manual";
  let authorized = false;
  if (cronToken) {
    const { data: authRow, error: authRowError } = await db.from("rental_bot_cron_auth").select("secret_hash").eq("id",true).maybeSingle();
    if (authRowError) return json({ error: "Scheduled authentication is unavailable." }, 500);
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(cronToken));
    const hash = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2,"0")).join("");
    if (authRow?.secret_hash && hash.length === authRow.secret_hash.length) {
      let diff = 0; for (let i=0;i<hash.length;i++) diff |= hash.charCodeAt(i) ^ authRow.secret_hash.charCodeAt(i);
      authorized = diff === 0;
    }
    triggerType = "scheduled";
  } else if (token) {
    const { data: auth, error: authError } = await db.auth.getUser(token);
    if (authError || !auth.user) return json({ error: "Your session is invalid or expired." }, 401);
    const { data: profile, error: profileError } = await db.from("profiles").select("role").eq("id",auth.user.id).maybeSingle();
    if (profileError || profile?.role !== "admin") return json({ error: "Only Rentahanap administrators can run source collection." }, 403);
    actorId = auth.user.id;
    authorized = true;
  }
  if (!authorized) return json({ error: "Administrator sign-in or valid scheduled-job authentication is required." }, 401);
  const body = await req.json().catch(() => ({}));
  const sourceId = typeof body?.sourceId === "string" ? body.sourceId : null;
  let query = db.from("rental_sources").select("*").eq("is_enabled",true).order("created_at",{ascending:true});
  if (sourceId) query = query.eq("id",sourceId);
  const { data:sources,error:sourceError } = await query;
  if (sourceError) return json({error:sourceError.message},500);
  if (!sources?.length) return json({ok:true,message:"No enabled authorized sources are configured.",sourcesProcessed:0,staged:0});
  const results:any[]=[];
  for (const source of sources) {
    let runId:string|null=null, batchId:string|null=null;
    try {
      const {data:run,error:runError}=await db.from("rental_source_runs").insert({source_id:source.id,source_name:source.name,triggered_by:actorId,trigger_type:triggerType,status:"running"}).select("id").single();
      if(runError) throw runError; runId=run.id;
      const feedUrl=safeFeedUrl(source.feed_url), controller=new AbortController(), timeout=setTimeout(()=>controller.abort(),12000);
      let response:Response;
      try { response=await fetch(feedUrl,{headers:{Accept:source.feed_format==="rss"?"application/rss+xml, application/xml, text/xml":"application/json"},signal:controller.signal,redirect:"error"}); }
      finally { clearTimeout(timeout); }
      if(!response.ok) throw new Error("Feed returned HTTP "+response.status+".");
      if(Number(response.headers.get("content-length")||0)>2000000) throw new Error("Feed exceeds the 2 MB response limit.");
      const textBody=await response.text(); if(textBody.length>2000000) throw new Error("Feed exceeds the 2 MB response limit.");
      const raw=source.feed_format==="rss"?xmlItems(textBody):jsonItems(JSON.parse(textBody));
      const items=raw.slice(0,source.max_items_per_run||50);
      const batchLookup=await db.from("property_import_batches").select("id").eq("source_name",source.name).order("created_at",{ascending:false}).limit(100);
      const batchIds=(batchLookup.data||[]).map((x:any)=>x.id);
      const [props,rows]=await Promise.all([
        db.from("properties").select("source_listing_id,title,address,barangay,city,province,monthly_rent").eq("source_name",source.name).limit(5000),
        batchIds.length?db.from("property_import_rows").select("external_listing_id,duplicate_key").in("batch_id",batchIds).limit(5000):Promise.resolve({data:[],error:null} as any)
      ]);
      if(props.error) throw props.error; if(rows.error) throw rows.error;
      const ids=new Set<string>([...(props.data||[]).map((x:any)=>clean(x.source_listing_id)),...(rows.data||[]).map((x:any)=>clean(x.external_listing_id))].filter(Boolean));
      const keys=new Set<string>((rows.data||[]).map((x:any)=>clean(x.duplicate_key)).filter(Boolean));
      const propertyKeys=new Set<string>((props.data||[]).map((x:any)=>duplicateKey(clean(x.title),clean(x.address||x.barangay),clean(x.city),clean(x.province),rentValue(x.monthly_rent))));
      const runIds=new Set<string>(),runKeys=new Set<string>();
      const normalized=items.map((rawItem:unknown,index:number)=>{
        const item=(rawItem&&typeof rawItem==="object"?rawItem:{}) as Record<string,unknown>;
        const title=clean(first(item,["title","property_title","listing_title","name"]));
        const rent=rentValue(first(item,["monthly_rent","rent","price","amount"]));
        const type=clean(first(item,["property_type","type","category"])),city=clean(first(item,["city","municipality"]));
        const province=clean(first(item,["province","region"])),barangay=clean(first(item,["barangay","brgy"]));
        const address=clean(first(item,["address","full_address","location"]));
        const external=clean(first(item,["external_listing_id","source_listing_id","listing_id","guid","id","url"]));
        const key=duplicateKey(title,address||barangay,city,province,rent),notes:string[]=[];
        let status="pending";
        if(!title||!rent||!type||!city){status="needs_review";notes.push("Missing or invalid title, monthly rent, property type, or city.");}
        if((external&&(ids.has(external)||runIds.has(external)))||(key&&(keys.has(key)||propertyKeys.has(key)||runKeys.has(key)))){status="duplicate";notes.push("Possible duplicate based on source ID or title, location and rent.");}
        if(external)runIds.add(external);if(key)runKeys.add(key);
        return {external_listing_id:external||null,row_number:index+1,row_data:item,normalized_title:title||null,
          normalized_address:[address,barangay,city,province].filter(Boolean).join(", ")||null,monthly_rent:rent,
          duplicate_key:key||null,status,review_notes:notes.join(" ")||null};
      });
      const {data:batch,error:batchError}=await db.from("property_import_batches").insert({
        created_by:actorId,source_name:source.name,source_url:feedUrl,permission_reference:source.permission_reference,status:"processing",total_rows:normalized.length
      }).select("id").single();
      if(batchError) throw batchError; batchId=batch.id;
      const stagedRows=normalized.map((r:any)=>({...r,batch_id:batchId}));
      for(let i=0;i<stagedRows.length;i+=100){const {error}=await db.from("property_import_rows").insert(stagedRows.slice(i,i+100));if(error)throw error;}
      const duplicates=stagedRows.filter((r:any)=>r.status==="duplicate").length;
      const needsReview=stagedRows.filter((r:any)=>r.status==="needs_review").length;
      const ready=stagedRows.length-duplicates-needsReview;
      const {error:finishBatch}=await db.from("property_import_batches").update({status:"completed",accepted_rows:ready,rejected_rows:duplicates+needsReview,completed_at:new Date().toISOString()}).eq("id",batchId);
      if(finishBatch) throw finishBatch;
      await db.from("rental_sources").update({last_run_at:new Date().toISOString(),updated_at:new Date().toISOString()}).eq("id",source.id);
      await db.from("rental_source_runs").update({status:"completed",fetched_count:items.length,staged_count:ready,duplicate_count:duplicates,finished_at:new Date().toISOString()}).eq("id",runId);
      results.push({source:source.name,fetched:items.length,staged:ready,duplicates,needsReview});
    } catch(error) {
      const message=error instanceof Error?error.message:"Source collection failed.";
      if(batchId) await db.from("property_import_batches").update({status:"failed",notes:message,completed_at:new Date().toISOString()}).eq("id",batchId);
      if(runId) await db.from("rental_source_runs").update({status:"failed",error_message:message.slice(0,1000),finished_at:new Date().toISOString()}).eq("id",runId);
      results.push({source:source.name,error:message});
    }
  }
  return json({ok:true,sourcesProcessed:sources.length,staged:results.reduce((n,r)=>n+(r.staged||0),0),results});
});
