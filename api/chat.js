const SUPABASE_URL = 'https://negpzbenqxcosmsmhfzx.supabase.co';
const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable__5AGM2PrnxXHKj-rUxoKqw_gQ8zQ7dm';
const MODEL = 'google/gemini-3.1-flash-lite';
const WINDOW_MS = 10 * 60 * 1000;
const MAX_REQUESTS = 8;
const requestWindows = new Map();

function sendJson(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

function allowedOrigin(origin) {
  if (!origin) return false;
  try {
    const url = new URL(origin);
    return url.protocol === 'https:' &&
      /^rentahanap(?:-[a-z0-9-]+)?\.vercel\.app$/i.test(url.hostname);
  } catch {
    return false;
  }
}

function checkRateLimit(req) {
  const forwarded = req.headers['x-forwarded-for'];
  const ip = String(forwarded || 'unknown').split(',')[0].trim().slice(0, 80);
  const now = Date.now();
  const prior = requestWindows.get(ip) || [];
  const recent = prior.filter((time) => now - time < WINDOW_MS);
  if (recent.length >= MAX_REQUESTS) return false;
  recent.push(now);
  requestWindows.set(ip, recent);
  return true;
}

function cleanMessages(value) {
  if (!Array.isArray(value)) return [];
  return value.slice(-10).map((item) => {
    if (!item || !['user', 'assistant'].includes(item.role)) return null;
    if (typeof item.content !== 'string') return null;
    const content = item.content.trim().slice(0, 1200);
    return content ? { role: item.role, content } : null;
  }).filter(Boolean);
}

async function getApprovedListings() {
  const fields = [
    'id','title','description','monthly_rent','property_type','city','province',
    'barangay','address','bedrooms','bathrooms','furnishing','available_from',
    'deposit_amount','advance_months','minimum_lease_months','floor_area_sqm',
    'amenities','utilities_included','parking_available','pet_friendly',
    'internet_available','air_conditioning','rental_duration',
    'listing_provider_type','map_latitude','map_longitude',
    'map_location_precision','created_at'
  ].join(',');
  const url = new URL('/rest/v1/properties', SUPABASE_URL);
  url.searchParams.set('select', fields);
  url.searchParams.set('status', 'eq.approved');
  url.searchParams.set('order', 'created_at.desc');
  url.searchParams.set('limit', '25');
  const response = await fetch(url, {
    headers: {
      apikey: SUPABASE_PUBLISHABLE_KEY,
      Authorization: 'Bearer ' + SUPABASE_PUBLISHABLE_KEY
    }
  });
  if (!response.ok) throw new Error('Listings service returned ' + response.status);
  return response.json();
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return sendJson(res, 405, { error: 'Method not allowed.' });
  }

  const origin = req.headers.origin;
  if (!allowedOrigin(origin)) {
    return sendJson(res, 403, { error: 'This chat request is not allowed from this website.' });
  }

  // Keep the endpoint disabled until the project owner approves a monthly spend cap.
  if (process.env.RENTANAP_CHAT_ENABLED !== 'true') {
    return sendJson(res, 503, { error: 'AI chat is being prepared. Please check back soon.' });
  }

  if (!checkRateLimit(req)) {
    return sendJson(res, 429, { error: 'You have sent several messages. Please wait a few minutes and try again.' });
  }

  const token = process.env.VERCEL_OIDC_TOKEN;
  if (!token) {
    return sendJson(res, 503, { error: 'AI Gateway authentication is not available for this deployment yet.' });
  }

  const messages = cleanMessages(req.body && req.body.messages);
  if (!messages.length || messages[messages.length - 1].role !== 'user') {
    return sendJson(res, 400, { error: 'Please enter a message to continue.' });
  }
  const totalChars = messages.reduce((sum, item) => sum + item.content.length, 0);
  if (totalChars > 7000) {
    return sendJson(res, 413, { error: 'Please shorten the conversation and try again.' });
  }

  try {
    const listings = await getApprovedListings();
    const systemPrompt = [
      'You are Rentahanap AI, a helpful rental-search assistant for the Philippines.',
      'Help renters understand listings, compare rent and move-in costs, narrow down location and property type, and explain how to use Rentahanap.',
      'Use only the live approved listing data supplied in this request for claims about available properties, prices, addresses, amenities, and listing details.',
      'Never invent a listing, price, property feature, owner contact, availability date, travel time, distance, or route.',
      'If no suitable approved listing exists, say so clearly. Do not present pending, rejected, expired, imported staging rows, or fictional examples as available rentals.',
      'The listing provider type is self-declared and is not independently verified. Never describe a landlord or agent as verified.',
      'For commute questions, direct the renter to the Rentahanap map page at /map.html, where Google Maps can calculate route options from listings that have map coordinates. Do not estimate commute times yourself.',
      'Ask one concise follow-up when the renter has not provided enough information, such as target area or monthly budget.',
      'Give practical, concise answers. Be transparent about missing data. Do not claim that Rentahanap provides legal, financial, or background-check guarantees.',
      'When mentioning a listing, include its exact listing ID so the user can locate it on the website.'
    ].join(' ');
    const listingContext = 'Current approved Rentahanap listings (JSON; empty means no approved listings): ' +
      JSON.stringify((listings || []).map((item) => ({
        id: item.id, title: item.title, monthly_rent: item.monthly_rent,
        property_type: item.property_type, city: item.city, province: item.province,
        barangay: item.barangay, address: item.address, bedrooms: item.bedrooms,
        bathrooms: item.bathrooms, furnishing: item.furnishing,
        available_from: item.available_from, deposit_amount: item.deposit_amount,
        advance_months: item.advance_months, minimum_lease_months: item.minimum_lease_months,
        floor_area_sqm: item.floor_area_sqm, amenities: item.amenities,
        utilities_included: item.utilities_included, parking_available: item.parking_available,
        pet_friendly: item.pet_friendly, internet_available: item.internet_available,
        air_conditioning: item.air_conditioning, rental_duration: item.rental_duration,
        listing_provider_type: item.listing_provider_type,
        has_map_pin: item.map_latitude != null && item.map_longitude != null,
        map_location_precision: item.map_location_precision
      })));

    const gatewayResponse = await fetch('https://ai-gateway.vercel.sh/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: MODEL,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'system', content: listingContext },
          ...messages
        ],
        temperature: 0.25,
        max_tokens: 650
      })
    });

    const result = await gatewayResponse.json().catch(() => ({}));
    if (!gatewayResponse.ok) {
      const message = result.error && (result.error.message || result.error.type);
      return sendJson(res, gatewayResponse.status >= 500 ? 502 : gatewayResponse.status, {
        error: message || 'The AI service could not complete your request. Please try again later.'
      });
    }
    const reply = result.choices && result.choices[0] &&
      result.choices[0].message && result.choices[0].message.content;
    if (typeof reply !== 'string' || !reply.trim()) {
      return sendJson(res, 502, { error: 'The assistant returned an empty response. Please try again.' });
    }
    return sendJson(res, 200, { reply: reply.trim() });
  } catch (error) {
    return sendJson(res, 502, { error: 'The assistant could not reach the listings service. Please try again later.' });
  }
}