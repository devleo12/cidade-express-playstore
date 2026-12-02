import { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, Crown, Gift, Percent, Star, ChevronRight, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Link } from 'react-router-dom';

interface VipCoupon {
  id: string;
  code: string;
  discount: number;
  discountType: 'percentage' | 'fixed';
  minOrder: number;
  maxUses: number;
  currentUses: number;
  expiresAt: string;
  title: string;
  description: string;
}

interface VipClubPopupProps {
  isOpen: boolean;
  onClose: () => void;
  coupons?: VipCoupon[];
}

const defaultCoupons: VipCoupon[] = [
  {
    id: '1',
    code: 'VIP30OFF',
    discount: 30,
    discountType: 'percentage',
    minOrder: 50,
    maxUses: 100,
    currentUses: 45,
    expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
    title: '30% OFF',
    description: 'Em qualquer pedido acima de R$ 50',
  },
  {
    id: '2',
    code: 'FRETEVIP',
    discount: 100,
    discountType: 'fixed',
    minOrder: 30,
    maxUses: 200,
    currentUses: 120,
    expiresAt: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString(),
    title: 'Frete Grátis',
    description: 'Pedidos acima de R$ 30',
  },
  {
    id: '3',
    code: 'PRIMEIRACOMPRA',
    discount: 20,
    discountType: 'percentage',
    minOrder: 0,
    maxUses: 500,
    currentUses: 234,
    expiresAt: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString(),
    title: '20% OFF',
    description: 'Na sua primeira compra',
  },
];

export function VipClubPopup({ isOpen, onClose, coupons = defaultCoupons }: VipClubPopupProps) {
  const [selectedCoupon, setSelectedCoupon] = useState<VipCoupon | null>(null);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  const handleCopyCode = (code: string) => {
    navigator.clipboard.writeText(code);
    setCopiedCode(code);
    setTimeout(() => setCopiedCode(null), 2000);
  };

  const formatDate = (date: string) => {
    return new Date(date).toLocaleDateString('pt-BR', {
      day: '2-digit',
      month: 'short',
    });
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <>
          {/* Backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm"
          />

          {/* Modal */}
          <motion.div
            initial={{ opacity: 0, scale: 0.9, y: 20 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.9, y: 20 }}
            transition={{ type: 'spring', damping: 25, stiffness: 300 }}
            className="fixed inset-4 z-50 flex items-center justify-center md:inset-auto md:left-1/2 md:top-1/2 md:w-full md:max-w-lg md:-translate-x-1/2 md:-translate-y-1/2"
          >
            <div className="relative w-full max-h-[90vh] overflow-hidden rounded-3xl bg-gradient-to-br from-slate-900 via-slate-800 to-slate-900 shadow-2xl">
              {/* Background Pattern */}
              <div className="absolute inset-0 bg-[url('data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iNjAiIGhlaWdodD0iNjAiIHZpZXdCb3g9IjAgMCA2MCA2MCIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj48ZyBmaWxsPSJub25lIiBmaWxsLXJ1bGU9ImV2ZW5vZGQiPjxnIGZpbGw9IiNmZmYiIGZpbGwtb3BhY2l0eT0iMC4wMyI+PGNpcmNsZSBjeD0iMzAiIGN5PSIzMCIgcj0iMiIvPjwvZz48L2c+PC9zdmc+')] opacity-40" />
              
              {/* Glow Effect */}
              <div className="absolute -top-20 -left-20 h-40 w-40 rounded-full bg-amber-500/20 blur-3xl" />
              <div className="absolute -bottom-20 -right-20 h-40 w-40 rounded-full bg-orange-500/20 blur-3xl" />

              {/* Close Button */}
              <button
                onClick={onClose}
                className="absolute right-4 top-4 z-10 flex h-8 w-8 items-center justify-center rounded-full bg-white/10 text-white/60 hover:bg-white/20 hover:text-white transition-colors"
              >
                <X className="h-4 w-4" />
              </button>

              {/* Header */}
              <div className="relative p-6 pb-4 text-center">
                <motion.div
                  initial={{ scale: 0 }}
                  animate={{ scale: 1 }}
                  transition={{ type: 'spring', delay: 0.1 }}
                  className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-amber-400 via-orange-500 to-red-500 shadow-lg shadow-orange-500/30"
                >
                  <Crown className="h-8 w-8 text-white" />
                </motion.div>
                
                <motion.h2
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: 0.15 }}
                  className="text-2xl font-bold text-white"
                >
                  Clube VIP
                </motion.h2>
                
                <motion.p
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: 0.2 }}
                  className="mt-1 text-slate-400 text-sm"
                >
                  Cupons exclusivos para membros
                </motion.p>
              </div>

              {/* Coupons */}
              <div className="relative px-6 pb-6 space-y-3 max-h-[50vh] overflow-y-auto">
                {coupons.map((coupon, index) => (
                  <motion.div
                    key={coupon.id}
                    initial={{ opacity: 0, x: -20 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ delay: 0.25 + index * 0.1 }}
                    className={`relative overflow-hidden rounded-xl border transition-all cursor-pointer ${
                      selectedCoupon?.id === coupon.id
                        ? 'border-orange-500 bg-orange-500/10'
                        : 'border-slate-700 bg-slate-800/50 hover:border-slate-600'
                    }`}
                    onClick={() => setSelectedCoupon(coupon)}
                  >
                    <div className="flex items-stretch">
                      {/* Discount Badge */}
                      <div className="flex flex-col items-center justify-center px-4 py-3 bg-gradient-to-b from-orange-500/20 to-transparent border-r border-slate-700">
                        {coupon.discountType === 'percentage' ? (
                          <span className="text-2xl font-bold text-orange-400">{coupon.discount}%</span>
                        ) : (
                          <span className="text-lg font-bold text-orange-400">FRETE<br/>GRÁTIS</span>
                        )}
                      </div>

                      {/* Content */}
                      <div className="flex-1 p-3">
                        <div className="flex items-center gap-2">
                          <h3 className="font-semibold text-white">{coupon.title}</h3>
                          <Sparkles className="h-4 w-4 text-amber-400" />
                        </div>
                        <p className="text-xs text-slate-400 mt-0.5">{coupon.description}</p>
                        
                        <div className="flex items-center justify-between mt-2">
                          <div className="flex items-center gap-2">
                            <code className="px-2 py-0.5 rounded bg-slate-700 text-xs font-mono text-orange-400">
                              {coupon.code}
                            </code>
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                handleCopyCode(coupon.code);
                              }}
                              className="text-xs text-slate-500 hover:text-orange-400 transition-colors"
                            >
                              {copiedCode === coupon.code ? 'Copiado!' : 'Copiar'}
                            </button>
                          </div>
                          <span className="text-[10px] text-slate-500">
                            Vence em {formatDate(coupon.expiresAt)}
                          </span>
                        </div>
                      </div>
                    </div>
                  </motion.div>
                ))}
              </div>

              {/* Footer */}
              <div className="relative p-6 pt-2 border-t border-slate-700">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 text-xs text-slate-400">
                    <Star className="h-4 w-4 text-amber-400" />
                    <span>Participe gratuitamente</span>
                  </div>
                  <Link to="/search" onClick={onClose}>
                    <Button className="bg-gradient-to-r from-orange-500 to-red-500 hover:from-orange-600 hover:to-red-600 text-white">
                      Explorar lojas
                      <ChevronRight className="h-4 w-4 ml-1" />
                    </Button>
                  </Link>
                </div>
              </div>
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}

// Hook para controlar o popup
export function useVipPopup() {
  const [isOpen, setIsOpen] = useState(false);

  useEffect(() => {
    // Mostrar popup após 30 segundos apenas para clientes
    const timer = setTimeout(() => {
      const hasSeenPopup = localStorage.getItem('vip_popup_seen');
      if (!hasSeenPopup) {
        setIsOpen(true);
      }
    }, 30000);

    return () => clearTimeout(timer);
  }, []);

  const openPopup = () => setIsOpen(true);
  const closePopup = () => {
    setIsOpen(false);
    localStorage.setItem('vip_popup_seen', 'true');
  };

  return { isOpen, openPopup, closePopup };
}
