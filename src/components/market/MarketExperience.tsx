import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import {
  Play,
  X,
  ChevronLeft,
  ChevronRight,
  Star,
  BadgePercent,
  Store,
  Sparkles,
  ArrowRight,
  MapPin,
  Clock,
} from "lucide-react";
import { StoryInteractions } from "./StoryInteractions";
import { supabase } from "@/integrations/supabase/client";
import type { Company } from "@/lib/types";
import { findNearbyStores, type LocationAnchor } from "@/lib/nearby-stores";

type Story = {
  id: string;
  company_id: string;
  media_url: string;
  media_type: "image" | "video";
  caption: string | null;
  expires_at: string;
  product_id?: string | null;
  companies?: { name: string; logo_url: string | null } | null;
};
type Ad = {
  id: string;
  company_id: string;
  title: string;
  subtitle: string | null;
  media_url: string | null;
  media_type: "image" | "video";
  companies?: { name: string } | null;
};
const db = supabase as any;
const money = (n: number) =>
  n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
export function MarketExperience({
  companies,
  products,
  coords,
  locationAnchor,
}: {
  companies: Company[];
  products: any[];
  coords?: { latitude: number; longitude: number } | null;
  locationAnchor?: LocationAnchor | null;
}) {
  const [stories, setStories] = useState<Story[]>([]);
  const [ads, setAds] = useState<Ad[]>([]);
  const [openStory, setOpenStory] = useState(-1);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      const now = new Date().toISOString();
      const [s, a] = await Promise.all([
        db
          .from("ce_market_stories")
          .select("id,company_id,media_url,media_type,caption,expires_at,product_id")
          .eq("is_active", true)
          .gt("expires_at", now)
          .order("created_at", { ascending: false })
          .limit(80),
        db
          .from("ce_market_ads")
          .select("id,company_id,title,subtitle,media_url,media_type")
          .eq("is_active", true)
          .lte("starts_at", now)
          .gt("ends_at", now)
          .order("created_at", { ascending: false })
          .limit(20),
      ]);
      if (alive) {
        const allowed = new Set(companies.map((x) => x.id));
        setStories(
          (s.data || []).filter((x: Story) => allowed.has(x.company_id)),
        );
        setAds((a.data || []).filter((x: Ad) => allowed.has(x.company_id)));

      }
    };
    void load();
    return () => {
      alive = false;
    };
  }, [companies]);
  const story = stories[openStory];
  const name = (id: string) =>
    companies.find((c) => c.id === id)?.name || "Loja";
  const logo = (id: string) =>
    companies.find((c) => c.id === id)?.logoUrl || "";
  const local = findNearbyStores(companies, coords, locationAnchor, 5);
  const highlightedProducts = products
    .filter((x) =>
      companies.some((c) => c.id === (x.company_id || x.companyId)),
    )
    .filter((x) => x.image || x.image_url)
    .map((x) => ({
      x,
      score:
        (Array.from(String(x.id)).reduce(
          (v: number, c: string) => v + c.charCodeAt(0),
          0,
        ) +
          Math.floor(Date.now() / 86400000) * 37) %
        997,
    }))
    .sort((a, b) => a.score - b.score)
    .map((y) => y.x);
  const visibleProducts = highlightedProducts.slice(0, 12);
  const shownStores = new Set<string>();
  const latestStories = stories.filter(story => {
    if (shownStores.has(story.company_id)) return false;
    shownStores.add(story.company_id);
    return true;
  });
  return (
    <div className="ce-market-experience space-y-7 pb-3">
      {stories.length > 0 && (
        <section>
          <div className="ce-section-title">
            <h2>
              <Sparkles size={19} /> Stories das lojas
            </h2>
            <button
              onClick={() => {
                setOpenStory(0);
              }}
            >
              Ver todos <ChevronRight size={16} />
            </button>
          </div>
          <div className="ce-scroll-row gap-4">
            {latestStories.map((s) => (
              <button
                key={s.id}
                onClick={() => {
                  setOpenStory(stories.findIndex((x) => x.id === s.id));
                }}
                className="ce-story-avatar"
              >
                <div className="ce-story-ring">
                  <img
                    src={logo(s.company_id) || s.media_url}
                    alt=""
                    loading="lazy"
                  />
                </div>
                <span>{name(s.company_id)}</span>
              </button>
            ))}
          </div>
        </section>
      )}
      <section>
        <div className="ce-section-title">
          <h2>
            <MapPin size={19} />
            <span>Lojas perto de você</span>
            <span className="ce-section-kicker">até 5 km</span>
          </h2>
        </div>
        {!coords && !locationAnchor ? (
          <p className="ce-market-empty">
            Autorize a localização ou complete seu endereço para ver lojas
            próximas. Você pode continuar comprando pelas lojas da sua cidade.
          </p>
        ) : local.length ? (
          <div className="ce-scroll-row ce-card-rail gap-3">
            {local.map(({ company: c, distanceKm, proximity }) => {
              const proximityLabel =
                proximity === "same_address"
                  ? "Mesmo endereço"
                  : proximity === "same_postal_code"
                    ? "Mesmo CEP"
                    : `${distanceKm!.toFixed(1).replace(".", ",")} km`;
              return (
                <Link
                  key={c.id}
                  to={`/store/${c.id}`}
                  className="ce-nearby-card"
                  aria-label={`Conhecer ${c.name}, ${proximityLabel}`}
                >
                  <div className="ce-nearby-banner">
                    {c.bannerUrl ? (
                      <img src={c.bannerUrl} loading="lazy" alt="" />
                    ) : (
                      <Store size={36} />
                    )}
                    <span className="ce-nearby-open-cue">
                      <ArrowRight size={15} />
                    </span>
                  </div>
                  <div className="ce-nearby-body">
                    <b title={c.name}>{c.name}</b>
                    <div className="ce-nearby-meta">
                      <span className="ce-nearby-category" title={c.category}>
                        {c.category}
                      </span>
                      <span className="ce-nearby-distance">
                        <MapPin size={12} />
                        {proximityLabel}
                      </span>
                    </div>
                    <div className="ce-nearby-stats">
                      <span>
                        <Star size={13} />
                        {Number(c.rating || 0).toFixed(1)}
                      </span>
                      {c.deliveryTime && (
                        <span>
                          <Clock size={13} />
                          {c.deliveryTime}
                        </span>
                      )}
                    </div>
                  </div>
                </Link>
              );
            })}
          </div>
        ) : (
          <p className="ce-market-empty">
            Nenhuma loja foi encontrada a até 5 km ou no mesmo endereço/CEP
            informado.
          </p>
        )}
      </section>
      {ads.length > 0 && (
        <section>
          <div className="ce-section-title">
            <h2>
              <BadgePercent size={19} /> Anúncios e destaques · Cidade Express
              ADS
            </h2>
            <span className="ce-muted-tag">Novidades</span>
          </div>
          <div className="ce-scroll-row gap-3">
            {ads.map((ad) => (
              <Link
                key={ad.id}
                to={`/store/${ad.company_id}`}
                className="ce-ad-card"
              >
                <div className="ce-ad-cover">
                  {ad.media_url ? (
                    ad.media_type === "video" ? (
                      <video
                        src={ad.media_url}
                        muted
                        playsInline
                        preload="metadata"
                      />
                    ) : (
                      <img src={ad.media_url} alt="" loading="lazy" />
                    )
                  ) : (
                    <Store size={34} />
                  )}
                  <span>Publicidade</span>
                </div>
                <div className="p-3">
                  <b>{ad.title}</b>
                  <p>{ad.subtitle || name(ad.company_id)}</p>
                  <small>
                    Conhecer loja <ArrowRight size={13} />
                  </small>
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}
      {visibleProducts.length > 0 && (
        <section>
          <div className="ce-section-title">
            <h2>
              <Star size={19} /> Produtos em destaque
            </h2>
          </div>
          <div className="ce-scroll-row gap-3">
            {visibleProducts.map((pr) => (
              <Link
                className="ce-featured-product"
                key={pr.id}
                to={`/store/${pr.company_id || pr.companyId}?product=${pr.id}`}
              >
                <img
                  src={pr.image || pr.image_url}
                  loading="lazy"
                  alt={pr.name}
                />
                <div className="p-3">
                  <b>{pr.name}</b>
                  <small>{name(pr.company_id || pr.companyId)}</small>
                  <strong>{money(Number(pr.price || 0))}</strong>
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}
      <AnimatePresence>
        {story && (
          <motion.div
            className="ce-story-overlay"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            role="dialog"
            aria-modal="true"
            aria-label={`Story de ${name(story.company_id)}`}
          >
            <div className="ce-story-window">
              <div className="ce-story-progress">
                <span
                  style={{
                    width: `${Math.max(8, ((openStory + 1) / stories.length) * 100)}%`,
                  }}
                />
              </div>
              {story.media_type === "video" ? (
                <video
                  key={story.id}
                  src={story.media_url}
                  controls
                  autoPlay
                  playsInline
                />
              ) : (
                <img
                  src={story.media_url}
                  alt={story.caption || "Story da loja"}
                />
              )}
              <div className="ce-story-top">
                <img src={logo(story.company_id) || story.media_url} alt="" />
                <b>{name(story.company_id)}</b>
                <button onClick={() => setOpenStory(-1)} aria-label="Fechar">
                  <X />
                </button>
              </div>
              <div className="ce-story-bottom">
                {story.caption && <p>{story.caption}</p>}
                <StoryInteractions key={story.id} storyId={story.id} />
                <Link
                  to={`/store/${story.company_id}${story.product_id ? `?product=${story.product_id}` : ""}`}
                  onClick={() => setOpenStory(-1)}
                >
                  {story.product_id ? "Ver produto" : "Visitar loja"} <ArrowRight size={16} />
                </Link>
              </div>
              <button
                aria-label="Story anterior"
                className="ce-story-prev"
                onClick={() => {
                  setOpenStory(Math.max(0, openStory - 1));
                }}
              >
                <ChevronLeft />
              </button>
              <button
                aria-label="Próximo story"
                className="ce-story-next"
                onClick={() => {
                  if (openStory + 1 < stories.length) {
                    setOpenStory(openStory + 1);
                  } else setOpenStory(-1);
                }}
              >
                <ChevronRight />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
