import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

// Configurações
const MAX_SPEED_KMH = 800; // Velocidade máxima considerada possível
const STATE_CHANGE_THRESHOLD_HOURS = 1; // 1 hora

interface SessionData {
  user_id: string;
  latitude?: number;
  longitude?: number;
  city?: string;
  state?: string;
  device_info?: {
    user_agent?: string;
    device_id?: string;
    platform?: string;
    browser?: string;
  };
}

interface GeoIPData {
  latitude?: number;
  longitude?: number;
  city?: string;
  region?: string;
  country?: string;
}

// Função para obter geolocalização por IP
async function getGeoIPData(ip: string): Promise<GeoIPData> {
  try {
    // Usando ip-api.com (gratuito, 45 req/min)
    const response = await fetch(`http://ip-api.com/json/${ip}?fields=lat,lon,city,region,country`);
    if (response.ok) {
      const data = await response.json();
      return {
        latitude: data.lat,
        longitude: data.lon,
        city: data.city,
        region: data.region,
        country: data.country
      };
    }
  } catch (error) {
    console.error("[track-session] Erro ao obter dados de geolocalização por IP:", error);
  }
  return {};
}

// Função para calcular distância usando Haversine
function calculateDistance(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371; // Raio da Terra em km
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
    Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

function toRad(deg: number): number {
  return deg * (Math.PI / 180);
}

serve(async (req) => {
  // Handle CORS preflight
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  console.log("[track-session] Iniciando processamento de sessão");

  // Manual authentication
  const authHeader = req.headers.get('Authorization');
  if (!authHeader) {
    return new Response(JSON.stringify({ error: 'Unauthorized' }), {
      status: 401,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    });
  }

  const token = authHeader.replace('Bearer ', '');
  
  // Criar cliente Supabase com service role para operações internas
  const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
  const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
  const supabase = createClient(supabaseUrl, supabaseServiceKey);

  // Verificar token e obter usuário
  const { data: { user }, error: authError } = await supabase.auth.getUser(token);
  
  if (authError || !user) {
    console.error("[track-session] Erro de autenticação:", authError);
    return new Response(JSON.stringify({ error: 'Invalid token' }), {
      status: 401,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    });
  }

  console.log("[track-session] Usuário autenticado:", user.id);

  // Obter dados do request
  let body: SessionData;
  try {
    body = await req.json();
  } catch {
    return new Response(JSON.stringify({ error: 'Invalid JSON body' }), {
      status: 400,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    });
  }

  const { 
    latitude, 
    longitude, 
    city, 
    state, 
    device_info 
  } = body;

  // Obter IP do request
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 
             req.headers.get('x-real-ip') || 
             '0.0.0.0';

  console.log("[track-session] IP:", ip);

  // Se não houver coordenadas, tentar obter via IP
  let finalLat = latitude;
  let finalLon = longitude;
  let finalCity = city;
  let finalState = state;

  if (!finalLat || !finalLon) {
    console.log("[track-session] Obtendo geolocalização via IP");
    const geoData = await getGeoIPData(ip);
    finalLat = geoData.latitude;
    finalLon = geoData.longitude;
    finalCity = geoData.city;
    finalState = geoData.region;
  }

  // Obter última sessão do usuário
  const { data: lastSession } = await supabase
    .from('user_sessions')
    .select('*')
    .eq('user_id', user.id)
    .order('created_at', { ascending: false })
    .limit(1)
    .single();

  console.log("[track-session] Última sessão:", lastSession?.id || 'Nenhuma');

  // Análise de fraude
  const fraudFlags: string[] = [];
  let isSuspicious = false;
  let requiresBiometric = false;
  let travelAnalysis = null;
  let stateAnalysis = null;
  let deviceAnalysis = null;

  // 1. Verificar velocidade impossível
  if (lastSession && lastSession.latitude && lastSession.longitude && finalLat && finalLon) {
    const distanceKm = calculateDistance(
      lastSession.latitude, 
      lastSession.longitude, 
      finalLat, 
      finalLon
    );
    
    const timeDiffHours = lastSession.created_at 
      ? (Date.now() - new Date(lastSession.created_at).getTime()) / (1000 * 60 * 60)
      : 0;
    
    const speedKmh = timeDiffHours > 0 ? distanceKm / timeDiffHours : 0;
    
    travelAnalysis = {
      distance_km: Math.round(distanceKm * 100) / 100,
      time_hours: Math.round(timeDiffHours * 10000) / 10000,
      speed_kmh: Math.round(speedKmh * 100) / 100,
      max_speed_kmh: MAX_SPEED_KMH
    };

    if (speedKmh > MAX_SPEED_KMH) {
      fraudFlags.push('impossible_travel');
      isSuspicious = true;
      console.log("[track-session] Velocidade impossível detectada:", speedKmh, "km/h");
    }
  }

  // 2. Verificar mudança de estado (SP -> outro estado em < 1 hora)
  if (lastSession && lastSession.state && finalState) {
    const timeDiffHours = lastSession.created_at 
      ? (Date.now() - new Date(lastSession.created_at).getTime()) / (1000 * 60 * 60)
      : 0;

    stateAnalysis = {
      from_state: lastSession.state,
      to_state: finalState,
      time_hours: Math.round(timeDiffHours * 10000) / 10000
    };

    if (lastSession.state === 'SP' && 
        lastSession.state !== finalState && 
        timeDiffHours < STATE_CHANGE_THRESHOLD_HOURS) {
      fraudFlags.push('state_change_impossible');
      isSuspicious = true;
      requiresBiometric = true;
      console.log("[track-session] Mudança de estado impossível detectada");
    }
  }

  // 3. Verificar dispositivo diferente
  if (lastSession && lastSession.device_info && device_info) {
    const lastDeviceId = lastSession.device_info?.device_id;
    const newDeviceId = device_info?.device_id;
    const lastUserAgent = lastSession.device_info?.user_agent;
    const newUserAgent = device_info?.user_agent;

    deviceAnalysis = {
      is_new_device: lastDeviceId !== newDeviceId || lastUserAgent !== newUserAgent
    };

    if (lastDeviceId && newDeviceId && lastDeviceId !== newDeviceId) {
      // Verificar se é uma localização nova também
      if (finalLat && finalLon && lastSession.latitude && lastSession.longitude) {
        const distanceKm = calculateDistance(
          lastSession.latitude,
          lastSession.longitude,
          finalLat,
          finalLon
        );
        
        // Se mudou de dispositivo E localização > 50km, é suspeito
        if (distanceKm > 50) {
          fraudFlags.push('new_device_different_location');
          isSuspicious = true;
          requiresBiometric = true;
          console.log("[track-session] Novo dispositivo + localização diferente detectada");
        }
      }
    }
  }

  // Se há qualquer flag de fraude, aumentar score e exigir biometria
  if (isSuspicious) {
    console.log("[track-session] Comportamento suspeito detectado, atualizando fraud_score");
    
    // Atualizar fraud_score
    const scoreDelta = fraudFlags.length * 25;
    
    // Inserir evento de fraude
    await supabase.from('fraud_events').insert({
      user_id: user.id,
      event_type: fraudFlags[0],
      score_delta: scoreDelta,
      description: `Flags: ${fraudFlags.join(', ')}`,
      metadata: {
        travel_analysis: travelAnalysis,
        state_analysis: stateAnalysis,
        device_analysis: deviceAnalysis,
        current_ip: ip
      }
    });

    // Atualizar perfil do usuário
    const { data: profile } = await supabase
      .from('profiles')
      .select('fraud_score, risk_level')
      .eq('id', user.id)
      .single();

    const currentScore = profile?.fraud_score || 0;
    const newScore = currentScore + scoreDelta;
    
    let newRiskLevel = 'low';
    if (newScore > 120) newRiskLevel = 'critical';
    else if (newScore > 70) newRiskLevel = 'high';
    else if (newScore > 30) newRiskLevel = 'medium';

    await supabase
      .from('profiles')
      .update({
        fraud_score: newScore,
        risk_level: newRiskLevel,
        requires_biometric: true,
        updated_at: new Date().toISOString()
      })
      .eq('id', user.id);

    console.log("[track-session] Score atualizado:", newScore, "Risk:", newRiskLevel);
  }

  // Registrar sessão
  const { data: session, error: sessionError } = await supabase
    .from('user_sessions')
    .insert({
      user_id: user.id,
      ip: ip,
      latitude: finalLat,
      longitude: finalLon,
      city: finalCity,
      state: finalState,
      device_info: device_info || {},
      is_suspicious: isSuspicious,
      fraud_flags: fraudFlags
    })
    .select()
    .single();

  if (sessionError) {
    console.error("[track-session] Erro ao registrar sessão:", sessionError);
    return new Response(JSON.stringify({ error: 'Failed to register session' }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    });
  }

  console.log("[track-session] Sessão registrada:", session.id);

  // Retornar resultado
  const response = {
    success: true,
    session_id: session.id,
    is_suspicious: isSuspicious,
    requires_biometric: requiresBiometric || isSuspicious,
    fraud_flags: fraudFlags,
    analysis: {
      travel: travelAnalysis,
      state_change: stateAnalysis,
      device: deviceAnalysis
    },
    location: {
      latitude: finalLat,
      longitude: finalLon,
      city: finalCity,
      state: finalState
    }
  };

  return new Response(JSON.stringify(response), {
    headers: { ...corsHeaders, 'Content-Type': 'application/json' }
  });
});