import { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { ChevronLeft, ChevronRight, Sparkles, Gift, Percent, Crown } from 'lucide-react';
import { Link } from 'react-router-dom';

export interface Advertisement {
  id: string;
  type: 'promo' | 'vip' | 'featured' | 'new_store';
  title: string;
  subtitle: string;
  ctaText?: string;
  ctaLink?: string;
  gradient: string;
  icon?: React.ReactNode;
  badge?: string;
}

interface AdvertisementBannerProps {
  advertisements: Advertisement[];
  autoPlay?: boolean;
  interval?: number;
  variant?: 'full' | 'compact' | 'sidebar';
}

const defaultAdvertisements: Advertisement[] = [
  {
    id: '1',
    type: 'vip',
    title: 'Comércio da sua cidade',
    subtitle: 'Encontre produtos e serviços dos estabelecimentos locais',
    ctaText: 'Ver lojas',
    ctaLink: '/search',
    gradient: 'from-amber-500 via-orange-500 to-red-500',
    icon: <Crown className="h-6 w-6" />,
    badge: 'PERTO DE VOCÊ',
  },
  {
    id: '2',
    type: 'promo',
    title: 'Frete Grátis',
    subtitle: 'Em pedidos acima de R$ 50,00',
    ctaText: 'Ver lojas',
    ctaLink: '/search',
    gradient: 'from-emerald-500 via-teal-500 to-cyan-500',
    icon: <Gift className="h-6 w-6" />,
    badge: 'PROMOÇÃO',
  },
  {
    id: '3',
    type: 'new_store',
    title: 'Novas Lojas',
    subtitle: 'Descubra os novos parceiros da sua região',
    ctaText: 'Explorar',
    ctaLink: '/search',
    gradient: 'from-violet-500 via-purple-500 to-fuchsia-500',
    icon: <Sparkles className="h-6 w-6" />,
    badge: 'NOVIDADE',
  },
  {
    id: '4',
    type: 'featured',
    title: 'Domingo de Ofertas',
    subtitle: 'Descontos especiais em lojas selecionadas',
    ctaText: 'Aproveitar',
    ctaLink: '/search?category=',
    gradient: 'from-rose-500 via-pink-500 to-red-500',
    icon: <Percent className="h-6 w-6" />,
    badge: 'HOJE',
  },
];

export function AdvertisementBanner({ 
  advertisements = defaultAdvertisements, 
  autoPlay = true, 
  interval = 5000,
  variant = 'full'
}: AdvertisementBannerProps) {
  const [currentIndex, setCurrentIndex] = useState(0);
  const [direction, setDirection] = useState(0);

  useEffect(() => {
    if (!autoPlay || advertisements.length <= 1) return;

    const timer = setInterval(() => {
      setDirection(1);
      setCurrentIndex((prev) => (prev + 1) % advertisements.length);
    }, interval);

    return () => clearInterval(timer);
  }, [autoPlay, advertisements.length, interval]);

  const goTo = (index: number) => {
    setDirection(index > currentIndex ? 1 : -1);
    setCurrentIndex(index);
  };

  const goToPrevious = () => {
    setDirection(-1);
    setCurrentIndex((prev) => (prev - 1 + advertisements.length) % advertisements.length);
  };

  const goToNext = () => {
    setDirection(1);
    setCurrentIndex((prev) => (prev + 1) % advertisements.length);
  };

  const variants = {
    enter: (direction: number) => ({
      x: direction > 0 ? 300 : -300,
      opacity: 0,
      scale: 0.9,
    }),
    center: {
      x: 0,
      opacity: 1,
      scale: 1,
    },
    exit: (direction: number) => ({
      x: direction < 0 ? 300 : -300,
      opacity: 0,
      scale: 0.9,
    }),
  };

  if (variant === 'sidebar') {
    const ad = advertisements[currentIndex];
    return (
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-slate-800 to-slate-900 border border-slate-700"
      >
        <div className={`absolute inset-0 bg-gradient-to-br ${ad.gradient} opacity-20`} />
        <div className="relative p-6">
          {ad.badge && (
            <span className="inline-block px-2 py-0.5 rounded-full bg-white/20 text-white text-[10px] font-bold uppercase tracking-wider mb-3">
              {ad.badge}
            </span>
          )}
          <h3 className="text-white font-bold text-lg mb-1">{ad.title}</h3>
          <p className="text-slate-300 text-sm mb-4">{ad.subtitle}</p>
          {ad.ctaText && ad.ctaLink && (
            <Link
              to={ad.ctaLink}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-white/10 hover:bg-white/20 text-white text-sm font-medium transition-colors"
            >
              {ad.ctaText}
              <ChevronRight className="h-4 w-4" />
            </Link>
          )}
        </div>
      </motion.div>
    );
  }

  if (variant === 'compact') {
    const ad = advertisements[currentIndex];
    return (
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        className="relative overflow-hidden rounded-xl"
      >
        <div className={`absolute inset-0 bg-gradient-to-r ${ad.gradient}`} />
        <div className="relative flex items-center gap-3 p-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-white/20">
            {ad.icon}
          </div>
          <div className="flex-1 min-w-0">
            <h3 className="text-white font-semibold text-sm truncate">{ad.title}</h3>
            <p className="text-white/80 text-xs truncate">{ad.subtitle}</p>
          </div>
          {ad.ctaText && ad.ctaLink && (
            <Link
              to={ad.ctaLink}
              className="shrink-0 px-3 py-1.5 rounded-lg bg-white/20 hover:bg-white/30 text-white text-xs font-medium transition-colors"
            >
              {ad.ctaText}
            </Link>
          )}
        </div>
      </motion.div>
    );
  }

  // Full variant
  return (
    <div className="relative overflow-hidden rounded-2xl">
      <div className="relative h-36 md:h-44">
        <AnimatePresence initial={false} custom={direction} mode="wait">
          <motion.div
            key={currentIndex}
            custom={direction}
            variants={variants}
            initial="enter"
            animate="center"
            exit="exit"
            transition={{ type: 'tween', duration: 0.4, ease: 'easeInOut' }}
            className="absolute inset-0"
          >
            <div className={`absolute inset-0 bg-gradient-to-r ${advertisements[currentIndex].gradient}`} />
            <div className="absolute inset-0 bg-[url('data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iNjAiIGhlaWdodD0iNjAiIHZpZXdCb3g9IjAgMCA2MCA2MCIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj48ZyBmaWxsPSJub25lIiBmaWxsLXJ1bGU9ImV2ZW5vZGQiPjxnIGZpbGw9IiNmZmYiIGZpbGwtb3BhY2l0eT0iMC4xIj48Y2lyY2xlIGN4PSIzMCIgY3k9IjMwIiByPSIyIi8+PC9nPjwvZz48L3N2Zz4=')] opacity-30" />
            
            <div className="relative h-full flex items-center p-5 md:p-6">
              <div className="flex-1 min-w-0">
                {advertisements[currentIndex].badge && (
                  <motion.span
                    initial={{ opacity: 0, scale: 0.8 }}
                    animate={{ opacity: 1, scale: 1 }}
                    transition={{ delay: 0.1 }}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/20 backdrop-blur-sm text-white text-[10px] font-bold uppercase tracking-wider mb-2"
                  >
                    {advertisements[currentIndex].icon}
                    {advertisements[currentIndex].badge}
                  </motion.span>
                )}
                <motion.h3
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: 0.15 }}
                  className="text-white font-bold text-xl md:text-2xl mb-1"
                >
                  {advertisements[currentIndex].title}
                </motion.h3>
                <motion.p
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: 0.2 }}
                  className="text-white/90 text-sm md:text-base"
                >
                  {advertisements[currentIndex].subtitle}
                </motion.p>
                {advertisements[currentIndex].ctaText && advertisements[currentIndex].ctaLink && (
                  <motion.div
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: 0.25 }}
                  >
                    <Link
                      to={advertisements[currentIndex].ctaLink!}
                      className="inline-flex items-center gap-2 mt-3 px-4 py-2 rounded-xl bg-white/20 backdrop-blur-sm hover:bg-white/30 text-white text-sm font-semibold transition-all"
                    >
                      {advertisements[currentIndex].ctaText}
                      <ChevronRight className="h-4 w-4" />
                    </Link>
                  </motion.div>
                )}
              </div>
            </div>
          </motion.div>
        </AnimatePresence>

        {/* Navigation Arrows */}
        {advertisements.length > 1 && (
          <>
            <button
              onClick={goToPrevious}
              className="absolute left-2 top-1/2 -translate-y-1/2 flex h-8 w-8 items-center justify-center rounded-full bg-black/20 backdrop-blur-sm text-white hover:bg-black/30 transition-colors"
            >
              <ChevronLeft className="h-5 w-5" />
            </button>
            <button
              onClick={goToNext}
              className="absolute right-2 top-1/2 -translate-y-1/2 flex h-8 w-8 items-center justify-center rounded-full bg-black/20 backdrop-blur-sm text-white hover:bg-black/30 transition-colors"
            >
              <ChevronRight className="h-5 w-5" />
            </button>
          </>
        )}
      </div>

      {/* Dots */}
      {advertisements.length > 1 && (
        <div className="absolute bottom-3 left-1/2 -translate-x-1/2 flex gap-1.5">
          {advertisements.map((_, index) => (
            <button
              key={index}
              onClick={() => goTo(index)}
              className={`h-1.5 rounded-full transition-all ${
                index === currentIndex
                  ? 'w-6 bg-white'
                  : 'w-1.5 bg-white/40 hover:bg-white/60'
              }`}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export function MiniBanner({ advertisement }: { advertisement: Advertisement }) {
  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.95 }}
      animate={{ opacity: 1, scale: 1 }}
      whileHover={{ scale: 1.02 }}
      className="relative overflow-hidden rounded-xl cursor-pointer"
    >
      <div className={`absolute inset-0 bg-gradient-to-r ${advertisement.gradient}`} />
      <div className="relative flex items-center gap-3 p-4">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-white/20 backdrop-blur-sm text-white">
          {advertisement.icon}
        </div>
        <div className="flex-1 min-w-0">
          <h3 className="text-white font-semibold text-sm truncate">{advertisement.title}</h3>
          <p className="text-white/80 text-xs truncate">{advertisement.subtitle}</p>
        </div>
      </div>
    </motion.div>
  );
}
