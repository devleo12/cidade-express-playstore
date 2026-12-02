import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { Advertisement } from '@/components/advertisements';

interface AdvertisementContextType {
  advertisements: Advertisement[];
  addAdvertisement: (ad: Advertisement) => void;
  removeAdvertisement: (id: string) => void;
  refreshAdvertisements: () => void;
}

const defaultAds: Advertisement[] = [
  {
    id: '1',
    type: 'vip',
    title: 'Comércio da sua cidade',
    subtitle: 'Encontre produtos e serviços dos estabelecimentos locais',
    ctaText: 'Ver lojas',
    ctaLink: '/search',
    gradient: 'from-amber-500 via-orange-500 to-red-500',
    icon: React.createElement('span', null, '👑'),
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
    icon: React.createElement('span', null, '🎁'),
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
    icon: React.createElement('span', null, '✨'),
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
    icon: React.createElement('span', null, '🏷️'),
    badge: 'HOJE',
  },
];

const AdvertisementContext = createContext<AdvertisementContextType | undefined>(undefined);

export function AdvertisementProvider({ children }: { children: React.ReactNode }) {
  const [advertisements, setAdvertisements] = useState<Advertisement[]>(defaultAds);

  const addAdvertisement = useCallback((ad: Advertisement) => {
    setAdvertisements(prev => [...prev, ad]);
  }, []);

  const removeAdvertisement = useCallback((id: string) => {
    setAdvertisements(prev => prev.filter(ad => ad.id !== id));
  }, []);

  const refreshAdvertisements = useCallback(() => {
    // In a real app, this would fetch from an API
    setAdvertisements(defaultAds);
  }, []);

  return (
    <AdvertisementContext.Provider
      value={{
        advertisements,
        addAdvertisement,
        removeAdvertisement,
        refreshAdvertisements,
      }}
    >
      {children}
    </AdvertisementContext.Provider>
  );
}

export function useAdvertisements() {
  const ctx = useContext(AdvertisementContext);
  if (!ctx) throw new Error('useAdvertisements must be used within AdvertisementProvider');
  return ctx;
}
