import { supabase } from '@/integrations/supabase/client';

export interface FraudLog {
  id: string;
  user_id: string | null;
  event: string;
  description: string | null;
  created_at: string;
}

export interface FraudEvent {
  id: string;
  user_id: string | null;
  event_type: string;
  score_delta: number;
  description: string | null;
  metadata: Record<string, any>;
  created_at: string;
}

export interface UserRiskStatus {
  user_id: string;
  fraud_score: number;
  risk_level: 'low' | 'medium' | 'high' | 'critical';
  can_purchase: boolean;
  can_deliver: boolean;
  requires_biometric: boolean;
  requires_full_validation: boolean;
}

export interface SystemEventLog {
  id: string;
  event_type: string;
  event_category: string;
  description: string | null;
  user_id: string | null;
  entity_type: string | null;
  entity_id: string | null;
  metadata: Record<string, any>;
  severity: string;
  created_at: string;
}

class FraudService {
  // ========== FRAUD LOGS ==========
  
  async getFraudLogs(limit: number = 50): Promise<FraudLog[]> {
    const { data, error } = await supabase
      .from('fraud_logs')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(limit);

    if (error) {
      console.error('[FraudService] Error fetching fraud logs:', error);
      return [];
    }

    return data || [];
  }

  async createFraudLog(log: {
    user_id?: string;
    event: string;
    description?: string;
  }): Promise<void> {
    const { error } = await supabase
      .from('fraud_logs')
      .insert({
        user_id: log.user_id || null,
        event: log.event,
        description: log.description || null,
      });

    if (error) {
      console.error('[FraudService] Error creating fraud log:', error);
    }
  }

  // ========== BLOCKED USERS ==========

  async getBlockedUsers(): Promise<any[]> {
    const { data, error } = await supabase
      .from('users')
      .select('id, name, email, is_blocked')
      .eq('is_blocked', true);

    if (error) {
      console.error('[FraudService] Error fetching blocked users:', error);
      return [];
    }

    return data || [];
  }

  async unblockUser(userId: string): Promise<boolean> {
    const { error } = await supabase
      .from('users')
      .update({ is_blocked: false })
      .eq('id', userId);

    if (error) {
      console.error('[FraudService] Error unblocking user:', error);
      return false;
    }

    // Log the unblock action
    await this.createFraudLog({
      user_id: userId,
      event: 'user_unblocked',
      description: 'Usuário desbloqueado por administrador',
    });

    return true;
  }

  async blockUser(userId: string, reason?: string): Promise<boolean> {
    const { error } = await supabase
      .from('users')
      .update({ is_blocked: true })
      .eq('id', userId);

    if (error) {
      console.error('[FraudService] Error blocking user:', error);
      return false;
    }

    // Log the block action
    await this.createFraudLog({
      user_id: userId,
      event: 'account_blocked',
      description: reason || 'Conta bloqueada por administrador',
    });

    return true;
  }

  // ========== SYSTEM EVENT LOGS ==========

  async getSystemLogs(params?: {
    limit?: number;
    severity?: string;
    category?: string;
    userId?: string;
  }): Promise<SystemEventLog[]> {
    let query = supabase
      .from('system_event_logs')
      .select('*')
      .order('created_at', { ascending: false });

    if (params?.limit) {
      query = query.limit(params.limit);
    }

    if (params?.severity && params.severity !== 'all') {
      query = query.eq('severity', params.severity);
    }

    if (params?.category && params.category !== 'all') {
      query = query.eq('event_category', params.category);
    }

    if (params?.userId) {
      query = query.eq('user_id', params.userId);
    }

    const { data, error } = await query;

    if (error) {
      console.error('[FraudService] Error fetching system logs:', error);
      return [];
    }

    return data || [];
  }

  async createSystemLog(log: {
    event_type: string;
    event_category: string;
    description?: string;
    user_id?: string;
    entity_type?: string;
    entity_id?: string;
    metadata?: Record<string, any>;
    severity?: string;
  }): Promise<void> {
    const { error } = await supabase
      .from('system_event_logs')
      .insert({
        event_type: log.event_type,
        event_category: log.event_category,
        description: log.description || null,
        user_id: log.user_id || null,
        entity_type: log.entity_type || null,
        entity_id: log.entity_id || null,
        metadata: log.metadata || {},
        severity: log.severity || 'info',
      });

    if (error) {
      console.error('[FraudService] Error creating system log:', error);
    }
  }

  // ========== FRAUD EVENTS (NOVO SISTEMA DE SCORE) ==========

  async getFraudEvents(limit: number = 50): Promise<FraudEvent[]> {
    const { data, error } = await supabase
      .from('fraud_events')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(limit);

    if (error) {
      console.error('[FraudService] Error fetching fraud events:', error);
      return [];
    }

    return data || [];
  }

  async getFraudEventsByUser(userId: string, limit: number = 20): Promise<FraudEvent[]> {
    const { data, error } = await supabase
      .from('fraud_events')
      .select('*')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(limit);

    if (error) {
      console.error('[FraudService] Error fetching user fraud events:', error);
      return [];
    }

    return data || [];
  }

  async updateFraudScore(
    userId: string,
    eventType: string,
    description?: string,
    metadata?: Record<string, any>
  ): Promise<{ success: boolean; new_score?: number; risk_level?: string; error?: string }> {
    try {
      const { data, error } = await supabase.rpc('update_fraud_score', {
        p_user_id: userId,
        p_event_type: eventType,
        p_description: description || null,
        p_metadata: metadata || {}
      });

      if (error) {
        console.error('[FraudService] Error updating fraud score:', error);
        return { success: false, error: error.message };
      }

      return {
        success: true,
        new_score: data?.new_score,
        risk_level: data?.risk_level
      };
    } catch (error: any) {
      console.error('[FraudService] Error updating fraud score:', error);
      return { success: false, error: error.message };
    }
  }

  async getUserRiskStatus(userId: string): Promise<UserRiskStatus | null> {
    try {
      const { data, error } = await supabase.rpc('get_user_risk_status', {
        p_user_id: userId
      });

      if (error) {
        console.error('[FraudService] Error getting user risk status:', error);
        return null;
      }

      return data;
    } catch (error) {
      console.error('[FraudService] Error getting user risk status:', error);
      return null;
    }
  }

  async resetFraudScore(userId: string, adminId: string): Promise<{ success: boolean; error?: string }> {
    try {
      const { data, error } = await supabase.rpc('reset_fraud_score', {
        p_user_id: userId,
        p_admin_id: adminId
      });

      if (error) {
        console.error('[FraudService] Error resetting fraud score:', error);
        return { success: false, error: error.message };
      }

      return { success: data?.success || false, error: data?.error };
    } catch (error: any) {
      console.error('[FraudService] Error resetting fraud score:', error);
      return { success: false, error: error.message };
    }
  }

  async getUsersByRiskLevel(riskLevel: string): Promise<any[]> {
    const { data, error } = await supabase
      .from('profiles')
      .select(`
        id,
        first_name,
        last_name,
        email,
        fraud_score,
        risk_level,
        updated_at
      `)
      .eq('risk_level', riskLevel)
      .order('fraud_score', { ascending: false });

    if (error) {
      console.error('[FraudService] Error fetching users by risk level:', error);
      return [];
    }

    return data || [];
  }

  async getAllRiskyUsers(): Promise<any[]> {
    const { data, error } = await supabase
      .from('profiles')
      .select(`
        id,
        first_name,
        last_name,
        email,
        fraud_score,
        risk_level,
        updated_at
      `)
      .in('risk_level', ['medium', 'high', 'critical'])
      .order('fraud_score', { ascending: false });

    if (error) {
      console.error('[FraudService] Error fetching risky users:', error);
      return [];
    }

    return data || [];
  }

  // ========== STATISTICS ==========

  async getFraudStats(): Promise<{
    highValueOrders: number;
    failedPayments: number;
    rateLimitExceeded: number;
    suspiciousActivity: number;
    blockedAccounts: number;
  }> {
    const logs = await this.getFraudLogs(100);
    const blockedUsers = await this.getBlockedUsers();

    return {
      highValueOrders: logs.filter(l => l.event === 'high_value_order').length,
      failedPayments: logs.filter(l => l.event === 'multiple_failed_payments').length,
      rateLimitExceeded: logs.filter(l => l.event === 'rate_limit_exceeded').length,
      suspiciousActivity: logs.filter(l => l.event === 'suspicious_activity').length,
      blockedAccounts: blockedUsers.length,
    };
  }

  async getSystemStats(): Promise<{
    total: number;
    bySeverity: Record<string, number>;
    byCategory: Record<string, number>;
  }> {
    const logs = await this.getSystemLogs({ limit: 1000 });

    const bySeverity: Record<string, number> = {};
    const byCategory: Record<string, number> = {};

    logs.forEach(log => {
      bySeverity[log.severity] = (bySeverity[log.severity] || 0) + 1;
      byCategory[log.event_category] = (byCategory[log.event_category] || 0) + 1;
    });

    return {
      total: logs.length,
      bySeverity,
      byCategory,
    };
  }

  // ========== GEOLOCATION TRACKING ==========
  
    async trackSession(sessionData: {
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
    }): Promise<{
      success: boolean;
      session_id?: string;
      is_suspicious: boolean;
      requires_biometric: boolean;
      fraud_flags: string[];
      analysis?: {
        travel?: {
          distance_km: number;
          time_hours: number;
          speed_kmh: number;
          max_speed_kmh: number;
        };
        state_change?: {
          from_state: string;
          to_state: string;
          time_hours: number;
        };
        device?: {
          is_new_device: boolean;
        };
      };
      location?: {
        latitude: number;
        longitude: number;
        city: string;
        state: string;
      };
      error?: string;
    }> {
      try {
        // Obter sessão atual
        const { data: { session } } = await supabase.auth.getSession();
        
        if (!session) {
          return { success: false, is_suspicious: false, requires_biometric: false, fraud_flags: [], error: 'No session' };
        }
  
        // Chamar Edge Function
        const { data, error } = await supabase.functions.invoke('track-session', {
          body: sessionData
        });
  
        if (error) {
          console.error('[FraudService] Error tracking session:', error);
          return { success: false, is_suspicious: false, requires_biometric: false, fraud_flags: [], error: error.message };
        }
  
        return data;
      } catch (error: any) {
        console.error('[FraudService] Error tracking session:', error);
        return { success: false, is_suspicious: false, requires_biometric: false, fraud_flags: [], error: error.message };
      }
    }
  
    // Obter histórico de sessões do usuário
    async getUserSessions(userId: string, limit: number = 10): Promise<any[]> {
      const { data, error } = await supabase
        .from('user_sessions')
        .select('*')
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
        .limit(limit);
  
      if (error) {
        console.error('[FraudService] Error fetching user sessions:', error);
        return [];
      }
  
      return data || [];
    }
  
    // ========== SCORE STATISTICS ==========
  
    async getScoreStats(): Promise<{
      totalUsers: number;
      lowRisk: number;
      mediumRisk: number;
      highRisk: number;
      criticalRisk: number;
      totalEvents: number;
    }> {
    const [profilesResult, eventsResult] = await Promise.all([
      supabase
        .from('profiles')
        .select('risk_level', { count: 'exact', head: true }),
      supabase
        .from('fraud_events')
        .select('*', { count: 'exact', head: true })
    ]);

    const profiles = await supabase
      .from('profiles')
      .select('risk_level');

    const riskCounts = { low: 0, medium: 0, high: 0, critical: 0 };
    profiles.data?.forEach(p => {
      if (p.risk_level && riskCounts[p.risk_level as keyof typeof riskCounts] !== undefined) {
        riskCounts[p.risk_level as keyof typeof riskCounts]++;
      }
    });

    return {
      totalUsers: profilesResult.count || 0,
      lowRisk: riskCounts.low,
      mediumRisk: riskCounts.medium,
      highRisk: riskCounts.high,
      criticalRisk: riskCounts.critical,
      totalEvents: eventsResult.count || 0,
    };
  }
}

export default new FraudService();
