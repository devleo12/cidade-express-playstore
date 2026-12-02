import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { motion } from 'framer-motion';
import { Loader2, Send, Star, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { supabase } from '@/integrations/supabase/client';
import reviewService from '@/services/reviewService';
import { toast } from 'sonner';

interface OrderData {
  orderId: string;
  companyId?: string;
  courierId?: string;
  companyName?: string;
  status: string;
}

export default function ReviewPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [companyRating, setCompanyRating] = useState(0);
  const [courierRating, setCourierRating] = useState(0);
  const [companyComment, setCompanyComment] = useState('');
  const [courierComment, setCourierComment] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [orderData, setOrderData] = useState<OrderData | null>(null);
  const [alreadyReviewed, setAlreadyReviewed] = useState(false);

  useEffect(() => {
    if (!id || !/^[0-9a-f-]{36}$/i.test(id)) {
      navigate('/orders');
      return;
    }

    const load = async () => {
      setIsLoading(true);
      try {
        const { data: order, error } = await supabase
          .from('orders')
          .select('id, status, company_id, courier_id, company:order_companies(name)')
          .eq('id', id)
          .single();

        if (error || !order) {
          toast.error('Pedido nao encontrado');
          navigate('/orders');
          return;
        }

        if (order.status !== 'delivered') {
          toast.error('So e possivel avaliar pedidos entregues');
          navigate('/orders');
          return;
        }

        const existing = await reviewService.getByOrder(id);
        if (existing) {
          setAlreadyReviewed(true);
        }

        setOrderData({
          orderId: order.id,
          companyId: order.company_id,
          courierId: order.courier_id,
          companyName: (order.company as any)?.name,
          status: order.status,
        });
      } finally {
        setIsLoading(false);
      }
    };

    load();
  }, [id, navigate]);

  const handleSubmit = async () => {
    if (!id || !orderData) return;

    if (companyRating === 0 && courierRating === 0) {
      toast.error('Selecione pelo menos uma avaliacao');
      return;
    }

    setIsSubmitting(true);
    try {
      await reviewService.create({
        orderId: id,
        companyId: companyRating > 0 ? orderData.companyId : undefined,
        courierId: courierRating > 0 ? orderData.courierId : undefined,
        companyRating: companyRating > 0 ? companyRating : undefined,
        courierRating: courierRating > 0 ? courierRating : undefined,
        comment: (companyComment || courierComment) || undefined,
      });

      toast.success('Obrigado pela sua avaliacao!');
      navigate('/orders');
    } catch (error: any) {
      if (error.message === 'Pedido ja avaliado') {
        setAlreadyReviewed(true);
        toast.info('Este pedido ja foi avaliado');
        return;
      }
      toast.error(error.message || 'Erro ao enviar avaliacao');
    } finally {
      setIsSubmitting(false);
    }
  };

  const renderStars = (
    rating: number,
    setRating: (rating: number) => void,
    label: string,
    comment: string,
    setComment: (comment: string) => void
  ) => (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      className="rounded-xl border bg-card p-4"
    >
      <h3 className="mb-3 text-sm font-semibold text-foreground">{label}</h3>
      <div className="mb-3 flex items-center justify-center gap-2">
        {[1, 2, 3, 4, 5].map((star) => (
          <button key={star} type="button" onClick={() => setRating(star)} className="transition-transform hover:scale-110">
            <Star className={`h-8 w-8 ${star <= rating ? 'fill-warning text-warning' : 'fill-muted text-muted'}`} />
          </button>
        ))}
      </div>
      <p className="mb-2 text-center text-xs text-muted-foreground">
        {rating === 0 ? 'Toque nas estrelas para avaliar'
          : rating === 1 ? 'Pessimo'
          : rating === 2 ? 'Ruim'
          : rating === 3 ? 'Regular'
          : rating === 4 ? 'Bom'
          : 'Excelente!'}
      </p>
      <textarea
        placeholder="Comentario (opcional)"
        value={comment}
        onChange={(event) => setComment(event.target.value)}
        className="mt-2 w-full resize-none rounded-lg border bg-background p-3 text-sm text-foreground outline-none placeholder:text-muted-foreground placeholder:opacity-70 focus:border-primary"
        rows={2}
      />
    </motion.div>
  );

  if (isLoading) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-primary" />
      </div>
    );
  }

  if (alreadyReviewed) {
    return (
      <div className="container py-8 text-center">
        <Star className="mx-auto mb-4 h-12 w-12 fill-warning text-warning" />
        <h2 className="mb-2 text-lg font-semibold">Pedido ja avaliado</h2>
        <p className="mb-6 text-sm text-muted-foreground">Voce ja enviou uma avaliacao para este pedido.</p>
        <Button onClick={() => navigate('/orders')}>Ver meus pedidos</Button>
      </div>
    );
  }

  return (
    <div className="container py-4">
      <div className="mb-4 flex items-center justify-between">
        <div>
          <h1 className="font-display text-lg font-bold text-foreground">Avaliar Pedido</h1>
          {orderData?.companyName && (
            <p className="text-xs text-muted-foreground">{orderData.companyName}</p>
          )}
        </div>
        <button onClick={() => navigate('/orders')} className="flex h-8 w-8 items-center justify-center rounded-full border">
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="space-y-4">
        {orderData?.companyId && renderStars(companyRating, setCompanyRating, 'Avaliar Empresa', companyComment, setCompanyComment)}
        {orderData?.courierId && renderStars(courierRating, setCourierRating, 'Avaliar Entregador', courierComment, setCourierComment)}
      </div>

      <Button
        onClick={handleSubmit}
        disabled={isSubmitting || (companyRating === 0 && courierRating === 0)}
        className="mt-6 w-full"
        size="lg"
      >
        {isSubmitting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Send className="mr-2 h-4 w-4" />}
        {isSubmitting ? 'Enviando...' : 'Enviar Avaliacao'}
      </Button>
    </div>
  );
}
