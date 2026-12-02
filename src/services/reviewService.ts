import { supabase } from '@/integrations/supabase/client';

export interface Review {
  id: string;
  orderId: string;
  clientId: string;
  client?: {
    name: string;
  };
  companyId?: string;
  courierId?: string;
  companyRating?: number;
  courierRating?: number;
  comment?: string;
  createdAt: string;
}

export interface CreateReviewRequest {
  orderId: string;
  companyId?: string;
  courierId?: string;
  companyRating?: number;
  courierRating?: number;
  comment?: string;
}

class ReviewService {
  async create(data: CreateReviewRequest): Promise<Review> {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) throw new Error('Usuário não autenticado');

    // Pré-checagem: se já existe avaliação, evita o insert e mostra mensagem amigável.
    const existing = await this.getByOrder(data.orderId);
    if (existing) {
      throw new Error('Pedido ja avaliado');
    }

    // orders.courier_id e reviews.courier_id apontam ambos para couriers.id.
    // resolveCourierId permanece por compatibilidade com pedidos antigos que
    // ainda guardam users.id em orders.courier_id.
    const resolvedCourierId = data.courierId
      ? await this.resolveCourierId(data.courierId)
      : undefined;

    const { data: review, error } = await supabase
      .from('reviews')
      .insert({
        order_id: data.orderId,
        client_id: user.id,
        company_id: data.companyId,
        courier_id: resolvedCourierId,
        company_rating: data.companyRating,
        courier_rating: data.courierRating,
        comment: data.comment,
      })
      .select()
      .maybeSingle();

    if (error) {
      // Loga o código REAL do Postgres para diagnóstico (aparece no teu logger).
      console.error('[reviewService.create] insert falhou', {
        code: error.code,
        message: error.message,
        details: error.details,
        hint: error.hint,
        payload: {
          order_id: data.orderId,
          client_id: user.id,
          company_id: data.companyId,
          courier_id: data.courierId,
        },
      });

      switch (error.code) {
        case '23505': // unique_violation -> já existe avaliação para esse pedido
          throw new Error('Pedido ja avaliado');
        case '23503': // foreign_key_violation -> company_id / courier_id / client_id não existem na tabela referenciada
          throw new Error(
            'Não foi possível registrar a avaliação: empresa ou entregador inválido. ' +
            'Verifique se reviews.courier_id referencia o mesmo tipo de ID que orders.courier_id.'
          );
        case '23514': // check_violation -> nota fora do range permitido (ex.: 1..5)
          throw new Error('Nota inválida. Use valores de 1 a 5.');
        case '42501': // insufficient_privilege -> bloqueio de RLS no INSERT
          throw new Error('Sem permissão para enviar a avaliação (RLS). Verifique a policy de INSERT em reviews.');
        default:
          throw error;
      }
    }

    if (!review) {
      // maybeSingle retornou null sem erro: normalmente RLS bloqueando o SELECT pós-insert.
      throw new Error('Avaliação enviada, mas não foi possível confirmar a leitura (verifique a policy de SELECT em reviews).');
    }

    if (data.companyId && data.companyRating) {
      await this.updateCompanyRating(data.companyId);
    }

    if (resolvedCourierId && data.courierRating) {
      await this.updateCourierRating(resolvedCourierId);
    }

    return this.mapReview(review);
  }

  /**
   * Devolve sempre couriers.id. Aceita couriers.id ou users.id — este ultimo
   * apenas para pedidos gravados antes da unificacao do modelo.
   */
  private async resolveCourierId(value: string): Promise<string | undefined> {
    // 1) já é um couriers.id?
    const { data: byId } = await supabase
      .from('couriers')
      .select('id')
      .eq('id', value)
      .maybeSingle();
    if (byId?.id) return byId.id;

    // 2) é um users.id -> busca o couriers.id correspondente
    const { data: byUser } = await supabase
      .from('couriers')
      .select('id')
      .eq('user_id', value)
      .maybeSingle();
    if (byUser?.id) return byUser.id;

    console.warn('[reviewService] não foi possível resolver courier_id:', value);
    return undefined; // sem entregador válido: insere review só da empresa
  }

  async getByCompany(companyId: string): Promise<Review[]> {
    const { data, error } = await supabase
      .from('public_reviews')
      .select('id,company_id,company_rating,comment,created_at')
      .eq('company_id', companyId)
      .order('created_at', { ascending: false });

    if (error) {
      console.error('Erro ao buscar avaliações:', error);
      return [];
    }

    return (data || []).map(this.mapReview);
  }

  async getByOrder(orderId: string): Promise<Review | null> {
    const { data, error } = await supabase
      .from('reviews')
      .select('*')
      .eq('order_id', orderId)
      .maybeSingle(); // <- não trata "0 linhas" como erro (acaba com o 406 / PGRST116)

    if (error) {
      // Aqui só caem erros REAIS (ex.: RLS, rede). "Sem avaliação" não passa mais por aqui.
      console.error('Erro ao buscar avaliação:', error);
      return null;
    }

    if (!data) return null; // pedido ainda não avaliado: estado normal, sem log de erro
    return this.mapReview(data);
  }

  private async updateCompanyRating(companyId: string): Promise<void> {
    const { data: reviews, error } = await supabase
      .from('reviews')
      .select('company_rating')
      .eq('company_id', companyId)
      .not('company_rating', 'is', null);

    if (error) {
      console.error('Erro ao atualizar rating da empresa:', error);
      return;
    }

    const reviewList = reviews ?? [];
    if (reviewList.length === 0) return;

    const avgRating = reviewList.reduce((sum, review) => sum + (review.company_rating ?? 0), 0) / reviewList.length;
    await supabase
      .from('companies')
      .update({ rating: avgRating, review_count: reviewList.length })
      .eq('id', companyId);
  }

  private async updateCourierRating(courierId: string): Promise<void> {
    const { data: reviews, error } = await supabase
      .from('reviews')
      .select('courier_rating')
      .eq('courier_id', courierId)
      .not('courier_rating', 'is', null);

    if (error) {
      console.error('Erro ao atualizar rating do entregador:', error);
      return;
    }

    const reviewList = reviews ?? [];
    if (reviewList.length === 0) return;

    const avgRating = reviewList.reduce((sum, review) => sum + (review.courier_rating ?? 0), 0) / reviewList.length;
    await supabase
      .from('couriers')
      .update({ rating: avgRating })
      .eq('id', courierId);
  }

  private mapReview(data: any): Review {
    return {
      id: data.id,
      orderId: data.order_id,
      clientId: data.client_id,
      client: data.client,
      companyId: data.company_id,
      courierId: data.courier_id,
      companyRating: data.company_rating,
      courierRating: data.courier_rating,
      comment: data.comment,
      createdAt: data.created_at,
    };
  }
}

export default new ReviewService();
