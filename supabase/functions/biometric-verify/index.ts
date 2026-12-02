import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') || '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';

serve(async (req) => {
  console.log("[biometric-verify] Iniciando verificação biométrica");

  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    // Autenticação manual
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      console.log("[biometric-verify] Erro: Authorization header ausente");
      return new Response(
        JSON.stringify({ success: false, error: 'Unauthorized' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
    
    // Verificar token JWT
    const token = authHeader.replace('Bearer ', '');
    const { data: { user }, error: authError } = await supabase.auth.getUser(token);
    
    if (authError || !user) {
      console.log("[biometric-verify] Erro: Token inválido", authError?.message);
      return new Response(
        JSON.stringify({ success: false, error: 'Invalid token' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    console.log("[biometric-verify] Usuário autenticado:", user.id);

    // Parse do body
    const { face_hash, biometric_image } = await req.json();

    if (!face_hash) {
      console.log("[biometric-verify] Erro: face_hash não fornecido");
      return new Response(
        JSON.stringify({ success: false, error: 'face_hash é obrigatório' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    console.log("[biometric-verify] Recebido face_hash:", face_hash);

    // ============================================
    // VERIFICAÇÃO DE BIOMETRIA DUPLICADA
    // ============================================
    
    // Buscar usuários com o mesmo biometric_provider_id (excluindo o usuário atual)
    const { data: existingUsers, error: searchError } = await supabase
      .from('profiles')
      .select('id, first_name, last_name, biometric_provider_id')
      .eq('biometric_provider_id', face_hash)
      .neq('id', user.id)
      .limit(10);

    if (searchError) {
      console.log("[biometric-verify] Erro ao buscar biometria duplicada:", searchError.message);
      return new Response(
        JSON.stringify({ success: false, error: 'Erro ao verificar biometria' }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    console.log("[biometric-verify] Usuários com biometria duplicada encontrados:", existingUsers?.length || 0);

    // Se encontrou biometria duplicada
    if (existingUsers && existingUsers.length > 0) {
      console.log("[biometric-verify] FRAUDE DETECTADA: Biometria duplicada");
      
      // Marcar o usuário atual como fraude
      await supabase
        .from('profiles')
        .update({
          biometric_status: 'rejected',
          fraud_flag: true,
          fraud_reason: 'biometria duplicada',
          biometric_provider_id: face_hash
        })
        .eq('id', user.id);

      // Registrar em fraud_logs
      await supabase
        .from('fraud_logs')
        .insert({
          user_id: user.id,
          event: 'duplicate_face',
          description: `Biometria duplicada detectada. Hash: ${face_hash}. Usuários com mesma biometria: ${existingUsers.map(u => u.id).join(', ')}`
        });

      console.log("[biometric-verify] Usuário marcado como fraude e log registrado");

      return new Response(
        JSON.stringify({
          success: false,
          error: 'Biometria duplicada detectada',
          fraud_detected: true,
          fraud_type: 'duplicate_face',
          message: 'Sua biometria já está cadastrada em outra conta'
        }),
        { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // ============================================
    // APROVAR BIOMETRIA
    // ============================================
    
    console.log("[biometric-verify] Biometria aprovada, atualizando perfil");

    // Atualizar perfil com biometria aprovada
    const { error: updateError } = await supabase
      .from('profiles')
      .update({
        biometric_provider_id: face_hash,
        biometric_status: 'verified',
        fraud_flag: false,
        fraud_reason: null
      })
      .eq('id', user.id);

    if (updateError) {
      console.log("[biometric-verify] Erro ao atualizar perfil:", updateError.message);
      return new Response(
        JSON.stringify({ success: false, error: 'Erro ao salvar biometria' }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    console.log("[biometric-verify] Biometria verificada com sucesso para usuário:", user.id);

    return new Response(
      JSON.stringify({
        success: true,
        message: 'Biometria verificada com sucesso',
        biometric_status: 'verified'
      }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );

  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.log("[biometric-verify] Erro inesperado:", message);
    return new Response(
      JSON.stringify({ success: false, error: 'Erro interno do servidor' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});
