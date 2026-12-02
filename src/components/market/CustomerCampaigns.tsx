import { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowUpRight, ChevronLeft, ChevronRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { campaignDestination, listCampaigns, type Campaign, type CampaignFormat, type CampaignSlot } from '@/lib/customer-campaigns';

export function CampaignCard({ campaign, index = 0, previewFormat }: { campaign: Campaign; index?: number; previewFormat?: CampaignFormat }) {
  const preview = Boolean(previewFormat);
  const [failedUrl, setFailedUrl] = useState<string>();
  const href = campaignDestination(campaign.destination);
  const tile = previewFormat ? previewFormat === 'square_image' : campaign.placement === 'home_cards';
  const defaultArt = tile
    ? campaign.square_image || campaign.mobile_image || campaign.desktop_image
    : campaign.mobile_image || campaign.desktop_image || campaign.square_image;
  const fallback = (previewFormat && campaign[previewFormat]) || defaultArt;
  const wide = !preview && !tile && campaign.desktop_image;
  if (!href && !preview) return null;
  const priorityImage = campaign.placement === 'home_hero' && index === 0 && !preview;
  const showArt = fallback && failedUrl !== fallback;
  const body = <>
    {showArt && <picture>
      {wide && <source media="(min-width: 768px)" srcSet={wide} />}
      <img src={fallback} alt="" loading={priorityImage ? 'eager' : 'lazy'}
        decoding="async" fetchPriority={priorityImage ? 'high' : 'auto'}
        onError={() => setFailedUrl(fallback)} />
    </picture>}
    {(!showArt || !campaign.artwork_only) && <div className="ce-campaign-copy">
      <strong>{campaign.title}</strong>
      {campaign.subtitle && <p>{campaign.subtitle}</p>}
      <span>{campaign.button_label} <ArrowUpRight aria-hidden="true" size={15} /></span>
    </div>}
  </>;
  const formatClass = tile ? 'ce-campaign--tile' : previewFormat === 'mobile_image' ? 'ce-campaign--mobile-preview'
    : previewFormat === 'desktop_image' ? 'ce-campaign--desktop-preview' : '';
  const className = `ce-campaign ce-campaign--${campaign.theme} ${formatClass}`;
  return preview ? <div className={className}>{body}</div>
    : <Link className={className} to={href!} aria-label={`${campaign.title}. ${campaign.button_label}`}>{body}</Link>;
}

export function CustomerCampaigns({ placement, category }: { placement: CampaignSlot; category?: string | null }) {
  const rail = useRef<HTMLDivElement>(null);
  const { data = [] } = useQuery({
    queryKey: ['customer-campaigns', placement],
    queryFn: () => listCampaigns(placement),
    staleTime: 60_000,
    refetchInterval: 60_000,
  });
  const visible = data.filter(campaign => {
    const destination = campaignDestination(campaign.destination);
    return destination && (!category || destination === `/?category=${category}`);
  });
  if (!visible.length) return null;
  const scroll = (direction: number) => {
    const element = rail.current;
    if (!element) return;
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    element.scrollBy({ left: direction * element.clientWidth, behavior: reduceMotion ? 'instant' : 'smooth' });
  };
  return <section className="ce-campaign-section" aria-label={placement === 'home_cards' ? 'Destaques do comércio local' : 'Campanhas do Cidade Express'}>
    <div ref={rail} className={`ce-campaigns ce-campaigns--${placement}`}>
      {visible.map((campaign, index) => <CampaignCard campaign={campaign} index={index} key={campaign.id} />)}
    </div>
    {visible.length > 1 && placement !== 'home_cards' && <div className="flex justify-end gap-2">
      <button type="button" className="ce-campaign-arrow" onClick={() => scroll(-1)} aria-label="Campanha anterior"><ChevronLeft size={19} /></button>
      <button type="button" className="ce-campaign-arrow" onClick={() => scroll(1)} aria-label="Próxima campanha"><ChevronRight size={19} /></button>
    </div>}
  </section>;
}
