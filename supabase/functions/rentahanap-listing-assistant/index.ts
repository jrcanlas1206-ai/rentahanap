import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const allowedOrigins = new Set([
  "https://rentahanap.vercel.app",
  "https://www.rentahanap.ph",
  "https://rentahanap.ph",
]);
const headersFor = (origin: string | null) => ({
  "Access-Control-Allow-Origin": origin && allowedOrigins.has(origin) ? origin : "https://rentahanap.vercel.app",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
  "Content-Type": "application/json",
});
const json = (body: unknown, status = 200, origin: string | null = null) =>
  new Response(JSON.stringify(body), { status, headers: headersFor(origin) });
const clean = (value: unknown, max = 500) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const sha256 = async (value: string) => {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
};
const makeToken = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
};

const draftSchema = {
  type: "object",
  properties: {
    owner_name: { type: "string" },
    owner_email: { type: "string" },
    owner_phone: { type: "string" },
    owner_type: { type: "string" },
    authorization_confirmed: { type: "boolean" },
    title: { type: "string" },
    description: { type: "string" },
    property_type: { type: "string" },
    city: { type: "string" },
    province: { type: "string" },
    barangay: { type: "string" },
    address: { type: "string" },
    monthly_rent: { type: "string" },
    bedrooms: { type: "string" },
    bathrooms: { type: "string" },
    furnishing: { type: "string" },
    deposit_amount: { type: "string" },
    advance_months: { type: "string" },
    available_from: { type: "string" },
    minimum_lease_months: { type: "string" },
    floor_area_sqm: { type: "string" },
    amenities: { type: "string" },
    house_rules: { type: "string" },
    utilities_included: { type: "string" },
    parking_available: { type: "string" },
    pet_friendly: { type: "string" },
    internet_available: { type: "string" },
    air_conditioning: { type: "string" },
    rental_duration: { type: "string" }
  },
  required: [
    "owner_name","owner_email","owner_phone","owner_type","authorization_confirmed",
    "title","description","property_type","city","province","barangay","address",
    "monthly_rent","bedrooms","bathrooms","furnishing","deposit_amount","advance_months",
    "available_from","minimum_lease_months","floor_area_sqm","amenities","house_rules",
    "utilities_included","parking_available","pet_friendly","internet_available",
    "air_conditioning","rental_duration"
  ],
  additionalProperties: false
};

const systemPrompt = `You are Rentahanap's friendly property listing assistant. You speak naturally in English or Taglish, matching the owner's language. You are patient, polite, and concise.

Your job is to collect a complete rental listing from a property owner or their authorized representative. Ask ONE clear question at a time. Never overwhelm the user with a long form or multiple questions. You may capture multiple facts if the user volunteers them in one message.

Collect: owner full name, mobile number, optional email, whether they are the owner / authorized agent / property manager, and explicit confirmation that they have the right to advertise this property. Then collect title, property type, city, province, barangay, address or useful location description, monthly rent in PHP, bedrooms, bathrooms, furnishing, security deposit, advance months, availability date, minimum lease, floor area, amenities, house rules, utilities, parking, pets, internet, air-conditioning, and rental duration.

Do not invent or assume any details. Keep unknown values as empty strings. If the owner does not know a field, leave it blank and continue. Clarify unclear prices or locations. Ask for authorization confirmation explicitly and do not infer it from being an owner. Do not claim the property is verified, approved, or published. Explain that submissions are reviewed by Rentahanap and will not become public until an admin approves them.

The owner may send details in Taglish. Convert captured values into concise English where practical, but preserve proper names and exact address wording. For yes/no fields use "Yes", "No", or empty. For owner_type use "owner", "authorized_agent", or "property_manager". For property_type use the user's actual description (e.g. apartment, house, condo, room, bedspace). For monthly_rent and other money values, use digits only, no currency symbol. For dates, preserve the date the owner gave.

Return a warm, helpful next reply and update the complete draft using only facts the user has supplied in this conversation. If all important fields are collected, ask the owner to review and confirm before submission. Never say the submission has been saved unless the system does so.`;

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("origin");
  if (req.method === "OPTIONS") return new Response("ok", { headers: headersFor(origin) });
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405, origin);
  if (origin && !allowedOrigins.has(origin)) return json({ error: "This website origin is not allowed." }, 403, origin);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const anthropicKey = Deno.env.get("ANTHROPIC_API_KEY");
  if (!supabaseUrl || !serviceKey) return json({ error: "Rentahanap server configuration is incomplete." }, 500, origin);
  const db = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object") return json({ error: "Invalid request body." }, 400, origin);
  const action = clean((body as Record<string, unknown>).action, 20);

  if (action === "start") {
    const token = makeToken();
    const { data, error } = await db.from("listing_assistant_sessions").insert({
      token_hash: await sha256(token),
      history: [],
      draft: {},
      message_count: 0
    }).select("id").single();
    if (error || !data) return json({ error: "Could not start a listing session. Please try again." }, 500, origin);
    return json({
      sessionToken: token,
      sessionId: data.id,
      reply: "Hi! Welcome to Rentahanap 👋 I can help you prepare your rental listing. We’ll go one step at a time. Are you the property owner, an authorized agent, or a property manager?"
    }, 200, origin);
  }

  const token = clean((body as Record<string, unknown>).sessionToken, 128);
  if (!/^[a-f0-9]{64}$/.test(token)) return json({ error: "Your listing session is invalid. Please start again." }, 401, origin);
  const tokenHash = await sha256(token);
  const { data: session, error: sessionError } = await db.from("listing_assistant_sessions")
    .select("id,state,history,draft,message_count,expires_at")
    .eq("token_hash", tokenHash).maybeSingle();
  if (sessionError || !session) return json({ error: "Your listing session could not be found. Please start again." }, 404, origin);
  if (session.state !== "active" || new Date(session.expires_at).getTime() < Date.now())
    return json({ error: "This listing session has expired or was already submitted. Please start a new one." }, 410, origin);

  if (action === "message") {
    if (!anthropicKey) return json({ error: "The AI assistant is not connected yet. The site administrator must add the Anthropic API key in Supabase Edge Function Secrets." }, 503, origin);
    const message = clean((body as Record<string, unknown>).message, 1200);
    if (!message) return json({ error: "Please enter a message." }, 400, origin);
    if (session.message_count >= 35) return json({ error: "This session has reached its message limit. Please submit the draft or start a new session." }, 429, origin);

    const history = Array.isArray(session.history) ? session.history.slice(-12) : [];
    const currentDraft = session.draft && typeof session.draft === "object" ? session.draft : {};
    const apiResponse = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "x-api-key": anthropicKey,
        "anthropic-version": "2023-06-01",
        "content-type": "application/json"
      },
      body: JSON.stringify({
        model: "claude-haiku-5-5",
        max_tokens: 900,
        system: systemPrompt + "\n\nCurrent saved listing draft (treat as source of truth, update only with new facts): " + JSON.stringify(currentDraft),
        messages: [...history, { role: "user", content: message }],
        output_config: {
          format: {
            type: "json_schema",
            schema: {
              type: "object",
              properties: {
                reply: { type: "string" },
                draft: draftSchema
              },
              required: ["reply", "draft"],
              additionalProperties: false
            }
          }
        }
      })
    });
    if (!apiResponse.ok) {
      const errorText = await apiResponse.text();
      console.error("Anthropic API error", apiResponse.status, errorText.slice(0, 500));
      return json({ error: "The AI assistant could not respond right now. Please try again shortly." }, 502, origin);
    }
    const apiData = await apiResponse.json();
    const textBlock = Array.isArray(apiData.content) ? apiData.content.find((x: any) => x.type === "text")?.text : null;
    let result: any;
    try { result = JSON.parse(textBlock || ""); } catch { return json({ error: "The assistant returned an incomplete response. Please try again." }, 502, origin); }
    if (!result?.draft || typeof result.reply !== "string") return json({ error: "The assistant returned an invalid response. Please try again." }, 502, origin);

    const nextHistory = [...history, { role: "user", content: message }, { role: "assistant", content: result.reply }].slice(-14);
    const { error: updateError } = await db.from("listing_assistant_sessions").update({
      history: nextHistory,
      draft: result.draft,
      message_count: session.message_count + 1,
      updated_at: new Date().toISOString()
    }).eq("id", session.id);
    if (updateError) return json({ error: "Your draft could not be saved. Please try again." }, 500, origin);
    return json({ reply: result.reply, draft: result.draft }, 200, origin);
  }

  if (action === "submit") {
    const draft = session.draft && typeof session.draft === "object" ? session.draft as Record<string, unknown> : {};
    const required: Record<string, string> = {
      owner_name: "Owner full name",
      owner_phone: "Mobile number",
      owner_type: "Owner / representative type",
      authorization_confirmed: "Authorization confirmation",
      title: "Listing title",
      property_type: "Property type",
      city: "City",
      province: "Province",
      monthly_rent: "Monthly rent",
      bedrooms: "Bedrooms",
      bathrooms: "Bathrooms"
    };
    const missing = Object.entries(required).filter(([key]) => {
      const value = draft[key];
      return key === "authorization_confirmed" ? value !== true : !clean(value, 500);
    }).map(([, label]) => label);
    if (missing.length) return json({ error: "Please complete these details before submitting.", missing }, 400, origin);
    if (draft.authorization_confirmed !== true) return json({ error: "Please confirm that you have the right to advertise this property." }, 400, origin);

    const optionalFields = ["description","barangay","address","furnishing","deposit_amount","advance_months","available_from","minimum_lease_months","floor_area_sqm","amenities","house_rules","utilities_included","parking_available","pet_friendly","internet_available","air_conditioning","rental_duration"];
    const completeness = Math.round((Object.keys(required).filter((key) => key === "authorization_confirmed" ? draft[key] === true : !!clean(draft[key], 500)).length +
      optionalFields.filter((key) => !!clean(draft[key], 500)).length) / (Object.keys(required).length + optionalFields.length) * 100);
    const flags: string[] = [];
    const rent = Number(clean(draft.monthly_rent, 30).replace(/[^0-9.]/g, ""));
    if (!Number.isFinite(rent) || rent <= 0) flags.push("Monthly rent needs manual validation.");
    if (!clean(draft.owner_email, 254)) flags.push("Owner email was not provided.");
    if (!clean(draft.address, 500) && !clean(draft.barangay, 120)) flags.push("Exact address or barangay is missing.");
    const { data: submission, error: insertError } = await db.from("listing_assistant_submissions").insert({
      session_id: session.id,
      owner_name: clean(draft.owner_name, 160),
      owner_email: clean(draft.owner_email, 254) || null,
      owner_phone: clean(draft.owner_phone, 40),
      owner_type: clean(draft.owner_type, 40),
      authorization_confirmed: true,
      listing_data: draft,
      missing_fields: [],
      verification_flags: flags,
      completeness_score: completeness,
      status: "pending_review"
    }).select("id").single();
    if (insertError || !submission) {
      console.error("Submission insert failed", insertError);
      return json({ error: "We could not submit your listing right now. Please try again." }, 500, origin);
    }
    await db.from("listing_assistant_sessions").update({ state: "submitted", updated_at: new Date().toISOString() }).eq("id", session.id);
    return json({ ok: true, submissionId: submission.id, status: "pending_review", message: "Thank you! Your rental details have been sent to Rentahanap for review. Your listing is not public yet. Our team will contact you if we need more information." }, 200, origin);
  }

  return json({ error: "Unknown action." }, 400, origin);
});
