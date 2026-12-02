import { Link } from "react-router-dom";
import { StoryInteractions } from "./StoryInteractions";
import { useEffect, useState } from "react";
import { Star, Play } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
const db = supabase as any;

export function StoreExtras({ companyId, onLoaded }: { companyId: string; onLoaded?: (ready: boolean) => void }) {
  const [reviews, setReviews] = useState<any[]>([]);
  const [stories, setStories] = useState<any[]>([]);
  const [active, setActive] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [errors, setErrors] = useState({ reviews: false, stories: false });
  useEffect(() => {
    let live = true;
    setLoading(true);
    setReviews([]);
    setStories([]);
    setActive(null);
    void Promise.all([
      db.from("reviews").select("id,company_rating,comment,created_at").eq("company_id", companyId)
        .order("created_at", { ascending: false }).limit(8),
      db.from("ce_market_stories").select("id,media_url,media_type,caption,product_id").eq("company_id", companyId)
        .eq("is_active", true).gt("expires_at", new Date().toISOString()).limit(10),
    ]).then(([r, s]) => {
      if (!live) return;
      setReviews(r.data || []);
      setStories(s.data || []);
      setErrors({ reviews: Boolean(r.error), stories: Boolean(s.error) });
    }).catch(() => {
      if (live) setErrors({ reviews: true, stories: true });
    }).finally(() => {
      if (live) {
        setLoading(false);
        onLoaded?.(true);
      }
    });
    return () => { live = false; };
  }, [companyId, onLoaded]);

  const story = stories.find(item => item.id === active);
  return (
    <>
      <section id="ce-reviews" aria-labelledby="ce-reviews-title" className="ce-store-section container mx-auto px-4 py-6">
        <h2 id="ce-reviews-title" className="ce-extra-title">
          <Star className="inline h-5 w-5 text-amber-500" /> Avaliações de clientes
        </h2>
        {loading ? <p role="status" className="text-sm text-muted-foreground">Carregando avaliações…</p>
          : errors.reviews ? <p role="alert" className="text-sm text-muted-foreground">Não foi possível carregar as avaliações. Atualize a página para tentar novamente.</p>
          : reviews.length ? (
          <div className="grid gap-3 md:grid-cols-2">
            {reviews.map(review => (
              <article key={review.id} className="rounded-2xl border bg-card p-4">
                <div className="mb-2 flex gap-1" aria-label={`${review.company_rating || 0} de 5 estrelas`}>
                  {Array.from({ length: 5 }, (_, index) => (
                    <Star key={index} className={`h-4 w-4 ${index < (review.company_rating || 0) ? "fill-amber-400 text-amber-400" : "text-gray-300"}`} />
                  ))}
                </div>
                <p className="text-sm">{review.comment || "Avaliação registrada após pedido."}</p>
                <small className="text-muted-foreground">{new Date(review.created_at).toLocaleDateString("pt-BR")}</small>
              </article>
            ))}
          </div>
        ) : <p className="text-sm text-muted-foreground">Esta loja ainda não recebeu avaliações.</p>}
      </section>
      <section id="ce-stories" aria-labelledby="ce-stories-title" className="ce-store-section container mx-auto px-4 py-6">
        <h2 id="ce-stories-title" className="ce-extra-title">Stories da loja</h2>
        {loading ? <p role="status" className="text-sm text-muted-foreground">Carregando stories…</p>
          : errors.stories ? <p role="alert" className="text-sm text-muted-foreground">Não foi possível carregar os stories. Atualize a página para tentar novamente.</p>
          : stories.length ? (
          <div className="ce-scroll-row gap-3">
            {stories.map(item => (
              <button type="button" key={item.id} onClick={() => setActive(item.id)} className="ce-story-avatar">
                <div className="ce-story-ring">
                  {item.media_type === "video" ? <div className="grid h-full place-items-center bg-black text-white"><Play /></div>
                    : <img src={item.media_url} alt={item.caption || "Story da loja"} loading="lazy" />}
                </div>
                <span>{item.caption || "Novidade"}</span>
              </button>
            ))}
          </div>
        ) : <p className="text-sm text-muted-foreground">Esta loja está sem stories ativos no momento.</p>}
      </section>
      <Dialog open={Boolean(story)} onOpenChange={open => { if (!open) setActive(null); }}>
        <DialogContent className="max-h-[90dvh] max-w-md overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Story da loja</DialogTitle>
            <DialogDescription>{story?.caption || "Novidade do estabelecimento"}</DialogDescription>
          </DialogHeader>
          {story?.media_type === "video" ? <video autoPlay controls playsInline src={story.media_url} className="max-h-[70dvh] w-full object-contain" />
            : story && <img src={story.media_url} alt={story.caption || "Story da loja"} className="max-h-[70dvh] w-full object-contain" />}
          {story && <StoryInteractions key={story.id} storyId={story.id} />}
          {story?.product_id && (
            <Link className="text-sm font-medium text-primary" onClick={() => setActive(null)}
              to={`/store/${companyId}?product=${story.product_id}`}>Ver produto</Link>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

export function ProductMedia({
  productId,
  fallback,
}: {
  productId: string;
  fallback?: string;
}) {
  const [media, setMedia] = useState<
    { id: string; url: string; media_type: "image" | "video" }[]
  >([]);
  const [active, setActive] = useState(0);
  useEffect(() => {
    let mounted = true;
    void db
      .from("ce_product_media")
      .select("id,url,media_type")
      .eq("product_id", productId)
      .order("sort_order")
      .limit(10)
      .then((r: any) => {
        if (mounted) setMedia(r.data || []);
      });
    return () => {
      mounted = false;
    };
  }, [productId]);
  const assets = media.length
    ? media
    : fallback
      ? [{ id: "original", url: fallback, media_type: "image" as const }]
      : [];
  if (!assets.length) return null;
  const current = assets[Math.min(active, assets.length - 1)];
  return (
    <div className="ce-product-media">
      <div className="ce-product-media-main">
        {current.media_type === "video" ? (
          <video
            key={current.id}
            controls
            playsInline
            preload="metadata"
            src={current.url}
          />
        ) : (
          <img src={current.url} alt="Imagem do produto" />
        )}
      </div>
      {assets.length > 1 && (
        <div className="ce-product-media-thumbs">
          {assets.map((m, i) => (
            <button
              key={m.id}
              className={i === active ? "active" : ""}
              onClick={() => setActive(i)}
              aria-label={`Ver mídia ${i + 1}`}
            >
              {m.media_type === "video" ? (
                <span>
                  <Play size={24} />
                  Vídeo
                </span>
              ) : (
                <img src={m.url} alt="" />
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
