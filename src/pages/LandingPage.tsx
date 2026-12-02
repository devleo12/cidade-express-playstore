import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  Apple,
  Facebook,
  Instagram,
  MessageCircle,
  ChevronRight,
  Clock3,
  LocateFixed,
  MapPin,
  Menu,
  PackageCheck,
  Play,
  Search,
  ShieldCheck,
  ShoppingBag,
  Star,
  Store,
  Tag,
  Truck,
  X,
} from "lucide-react";
import { Logo } from "@/components/Logo";
import { productsApi } from "@/lib/api/client";
import { supabase } from "@/integrations/supabase/client";
import {
  BUSINESS_CATEGORIES,
  matchesBusinessCategory,
  CATEGORY_ICONS,
  CATEGORY_LABELS,
  type BusinessCategory,
  type Company,
} from "@/lib/types";
import { companyService } from "@/services/companyService";
import { openCookiePreferences } from "@/components/CookieConsent";
import { SafeImage } from "@/components/SafeImage";

type PublicProduct = {
  id: string;
  company_id: string;
  name: string;
  description?: string | null;
  price: number;
  image?: string | null;
  image_url?: string | null;
  category?: string | null;
};
type VisitorLocation = { latitude: number; longitude: number };
const normalize = (value: string | null | undefined) =>
  (value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
const money = (value: number) =>
  Number(value || 0).toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
  });
function distanceKm(origin: VisitorLocation, company: Company) {
  if (company.latitude == null || company.longitude == null) return null;
  const rad = (v: number) => (v * Math.PI) / 180;
  const dLat = rad(company.latitude - origin.latitude),
    dLng = rad(company.longitude - origin.longitude);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(origin.latitude)) *
      Math.cos(rad(company.latitude)) *
      Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}
const StoreSkeleton = () => (
  <div className="animate-pulse rounded-2xl border bg-card p-3">
    <div className="h-36 rounded-xl bg-muted" />
    <div className="mt-3 h-4 w-2/3 rounded bg-muted" />
    <div className="mt-2 h-3 w-1/2 rounded bg-muted" />
  </div>
);

export default function LandingPage() {
  const [companies, setCompanies] = useState<Company[]>([]),
    [products, setProducts] = useState<PublicProduct[]>([]);
  const [loading, setLoading] = useState(true),
    [search, setSearch] = useState(""),
    [category, setCategory] = useState<BusinessCategory | null>(null),
    [city, setCity] = useState("");
  const [location, setLocation] = useState<VisitorLocation | null>(null),
    [locating, setLocating] = useState(false),
    [mobileMenu, setMobileMenu] = useState(false);
  const [locationMessage, setLocationMessage] = useState(
    "Escolha a cidade ou use sua localização",
  );
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [stores, result] = await Promise.all([
          companyService.getAll(),
          productsApi.getSearchCatalog(),
        ]);
        if (active) {
          setCompanies(stores);
          setProducts((result.data || []) as PublicProduct[]);
        }
      } catch (error) {
        console.error("[public-marketplace] Falha ao carregar vitrine", error);
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);
  const cities = useMemo(
    () =>
      Array.from(
        new Set(companies.map((item) => item.city).filter(Boolean) as string[]),
      ).sort(),
    [companies],
  );
  const visibleCompanies = useMemo(() => {
    const term = normalize(search);
    return companies
      .filter((item) => !city || normalize(item.city) === normalize(city))
      .filter(
        (item) =>
          !category || matchesBusinessCategory(item.category, category),
      )
      .filter(
        (item) =>
          !term ||
          normalize(
            `${item.name} ${item.description} ${CATEGORY_LABELS[item.category] || item.category}`,
          ).includes(term) ||
          products.some(
            (product) =>
              product.company_id === item.id &&
              normalize(
                `${product.name} ${product.description} ${product.category}`,
              ).includes(term),
          ),
      )
      .map((item) => ({
        item,
        distance: location ? distanceKm(location, item) : null,
      }))
      .sort((a, b) =>
        a.distance != null && b.distance != null
          ? a.distance - b.distance
          : a.distance != null
            ? -1
            : b.distance != null
              ? 1
              : Number(b.item.rating || 0) - Number(a.item.rating || 0),
      );
  }, [category, city, companies, location, products, search]);
  const visibleProducts = useMemo(() => {
    const allowed = new Set(visibleCompanies.map(({ item }) => item.id)),
      term = normalize(search);
    return products
      .filter(
        (p) =>
          allowed.has(p.company_id) &&
          (!term ||
            normalize(`${p.name} ${p.description} ${p.category}`).includes(
              term,
            )),
      )
      .slice(0, 12);
  }, [products, search, visibleCompanies]);
  const useMyLocation = () => {
    if (!navigator.geolocation) {
      setLocationMessage("Localização não disponível neste dispositivo");
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setLocation({
          latitude: p.coords.latitude,
          longitude: p.coords.longitude,
        });
        setCity("");
        setLocationMessage("Lojas ordenadas pela distância até você");
        setLocating(false);
      },
      () => {
        setLocationMessage(
          "Não foi possível acessar sua localização. Escolha a cidade.",
        );
        setLocating(false);
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 300000 },
    );
  };
  const loginFor = (path: string) => `/login?next=${encodeURIComponent(path)}`;
  return (
    <div className="min-h-screen bg-[#f6f6f6] text-foreground">
      <header className="sticky top-0 z-40 border-b bg-card/95 shadow-sm backdrop-blur">
        <div className="mx-auto flex h-16 max-w-7xl items-center gap-4 px-4 sm:px-6">
          <Link to="/" aria-label="Cidade Express">
            <Logo />
          </Link>
          <div className="relative hidden flex-1 md:block">
            <Search className="absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar produtos, lojas e serviços"
              className="h-11 w-full rounded-xl border bg-background pl-11 pr-10 text-sm outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/15"
            />
            {search && (
              <button
                aria-label="Limpar busca"
                onClick={() => setSearch("")}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
          <nav className="hidden items-center gap-2 md:flex">
            <Link
              to="/login"
              className="rounded-xl px-4 py-2 text-sm font-semibold hover:bg-muted"
            >
              Entrar
            </Link>
            <Link
              to="/register?type=client"
              className="rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground"
            >
              Criar conta
            </Link>
          </nav>
          <button
            className="ml-auto rounded-lg p-2 md:hidden"
            aria-label="Abrir menu"
            onClick={() => setMobileMenu((v) => !v)}
          >
            <Menu className="h-5 w-5" />
          </button>
        </div>
        {mobileMenu && (
          <div className="border-t bg-card px-4 py-3 md:hidden">
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="O que você procura?"
              className="mb-3 h-10 w-full rounded-lg border bg-background px-3 text-sm"
            />
            <div className="flex gap-2">
              <Link
                to="/login"
                className="flex-1 rounded-lg border px-3 py-2 text-center text-sm font-semibold"
              >
                Entrar
              </Link>
              <Link
                to="/register?type=client"
                className="flex-1 rounded-lg bg-primary px-3 py-2 text-center text-sm font-semibold text-primary-foreground"
              >
                Criar conta
              </Link>
            </div>
          </div>
        )}
      </header>
      <main>
        <section className="border-b bg-card">
          <div className="mx-auto max-w-7xl px-4 py-5 sm:px-6">
            <div className="grid gap-4 lg:grid-cols-[1.7fr_1fr]">
              <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-amber-500 via-orange-500 to-orange-700 p-7 text-white sm:p-10">
                <div className="absolute -right-12 -top-16 h-64 w-64 rounded-full bg-white/10" />
                <div className="relative max-w-xl">
                  <span className="inline-flex rounded-full bg-white/20 px-3 py-1 text-xs font-bold uppercase tracking-wider">
                    Comércio local, entrega rápida
                  </span>
                  <h1 className="mt-4 font-display text-3xl font-extrabold leading-tight sm:text-5xl">
                    Tudo da sua cidade, em um só lugar.
                  </h1>
                  <p className="mt-3 max-w-lg text-sm leading-6 text-white/90 sm:text-base">
                    Descubra lojas próximas, compare produtos e encontre ofertas
                    antes mesmo de criar sua conta.
                  </p>
                  <div className="mt-6 flex flex-col gap-2 sm:flex-row">
                    <select
                      value={city}
                      onChange={(e) => {
                        setCity(e.target.value);
                        setLocation(null);
                        setLocationMessage(
                          e.target.value
                            ? `Mostrando lojas de ${e.target.value}`
                            : "Mostrando todas as cidades",
                        );
                      }}
                      className="h-11 min-w-52 rounded-xl border-0 bg-white px-4 text-sm font-medium text-slate-900"
                    >
                      <option value="">Todas as cidades</option>
                      {cities.map((item) => (
                        <option key={item}>{item}</option>
                      ))}
                    </select>
                    <button
                      onClick={useMyLocation}
                      disabled={locating}
                      className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-slate-950 px-4 text-sm font-semibold text-white"
                    >
                      <LocateFixed className="h-4 w-4" />
                      {locating ? "Localizando…" : "Usar minha localização"}
                    </button>
                  </div>
                  <p className="mt-3 flex items-center gap-1.5 text-xs text-white/80">
                    <MapPin className="h-3.5 w-3.5" />
                    {locationMessage}
                  </p>
                </div>
              </div>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-1">
                <div className="rounded-3xl bg-slate-950 p-6 text-white">
                  <Tag className="h-7 w-7 text-amber-400" />
                  <p className="mt-5 text-xs font-bold uppercase tracking-widest text-amber-400">
                    Ofertas perto de você
                  </p>
                  <h2 className="mt-1 text-2xl font-bold">
                    Produtos e promoções das lojas locais
                  </h2>
                  <a
                    href="#ofertas"
                    className="mt-4 inline-flex items-center gap-1 text-sm font-semibold"
                  >
                    Explorar agora <ChevronRight className="h-4 w-4" />
                  </a>
                </div>
                <div className="rounded-3xl border bg-amber-50 p-5 text-amber-950">
                  <ShieldCheck className="h-6 w-6" />
                  <p className="mt-3 font-bold">Comprar é fácil e seguro</p>
                  <p className="mt-1 text-sm text-amber-900/75">
                    Entre somente quando quiser adicionar itens, usar cupons ou
                    finalizar o pedido.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </section>
        <section className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
          <div className="flex gap-3 overflow-x-auto pb-2 hide-scrollbar">
            <button type="button" aria-pressed={!category} onClick={() => setCategory(null)}
              className="min-w-24 shrink-0 rounded-2xl border bg-card px-4 py-4 text-xs font-semibold aria-pressed:border-primary aria-pressed:text-primary">
              Todas as categorias
            </button>
            {BUSINESS_CATEGORIES.map(({ value: key, label }) => (
              <button
                key={key}
                type="button"
                aria-pressed={category === key}
                onClick={() => setCategory(category === key ? null : key)}
                className={`flex min-w-24 shrink-0 flex-col items-center gap-2 rounded-2xl border px-4 py-4 text-xs font-semibold transition ${category === key ? "border-primary bg-primary/10 text-primary shadow-sm" : "bg-card hover:border-primary/40 hover:shadow-sm"}`}
              >
                <span className="text-2xl">{CATEGORY_ICONS[key] || "🏬"}</span>
                {label}
              </button>
            ))}
          </div>
        </section>
        <section className="mx-auto max-w-7xl px-4 pb-4 sm:px-6">
          <div className="grid gap-3 md:grid-cols-3">
            {[
              [
                "from-emerald-600 to-teal-500",
                "ENTREGA",
                "Receba sem sair de casa",
                "Acompanhe pedido e entrega pelo sistema.",
              ],
              [
                "from-violet-600 to-fuchsia-500",
                "NOVIDADES",
                "Novas lojas toda semana",
                "Descubra quem vende perto de você.",
              ],
              [
                "from-rose-600 to-orange-500",
                "CUPONS",
                "Benefícios para clientes",
                "Entre para consultar cupons ativos do sistema e das lojas.",
              ],
            ].map(([gradient, badge, title, text]) => (
              <article
                key={badge}
                className={`rounded-2xl bg-gradient-to-r ${gradient} p-5 text-white`}
              >
                <span className="rounded-full bg-white/20 px-2 py-1 text-[10px] font-bold">
                  {badge}
                </span>
                <h3 className="mt-4 text-xl font-bold">{title}</h3>
                <p className="mt-1 text-sm text-white/80">{text}</p>
              </article>
            ))}
          </div>
        </section>
        <section id="lojas" className="scroll-mt-24 mx-auto max-w-7xl px-4 py-8 sm:px-6">
          <div className="mb-5 flex items-end justify-between gap-4">
            <div>
              <p className="text-xs font-bold uppercase tracking-widest text-primary">
                Na sua região
              </p>
              <h2 className="mt-1 font-display text-2xl font-bold">
                Lojas para conhecer agora
              </h2>
            </div>
            <span className="text-xs text-muted-foreground">
              {visibleCompanies.length} resultado
              {visibleCompanies.length === 1 ? "" : "s"}
            </span>
          </div>
          {loading ? (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {[1, 2, 3, 4].map((i) => (
                <StoreSkeleton key={i} />
              ))}
            </div>
          ) : visibleCompanies.length ? (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {visibleCompanies.slice(0, 8).map(({ item, distance }) => (
                <Link
                  key={item.id}
                  to={loginFor(`/store/${item.id}`)}
                  className="group overflow-hidden rounded-2xl border bg-card shadow-sm transition hover:-translate-y-1 hover:border-primary/40 hover:shadow-lg"
                >
                  <div className="relative h-36 overflow-hidden bg-muted">
                    <SafeImage
                      src={item.bannerUrl || item.logoUrl}
                      alt={item.name}
                      className={`h-full w-full transition duration-300 group-hover:scale-105 ${item.bannerUrl ? "object-cover" : "object-contain p-4"}`}
                      fallback={
                        <div className="flex h-full items-center justify-center text-5xl">
                          {CATEGORY_ICONS[item.category as BusinessCategory] ||
                            "🏪"}
                        </div>
                      }
                    />
                    <span
                      className={`absolute left-3 top-3 rounded-full px-2.5 py-1 text-[10px] font-bold ${item.isCurrentlyOpen ? "bg-emerald-600" : "bg-slate-900/75"} text-white`}
                    >
                      {item.isCurrentlyOpen ? "ABERTO" : "FECHADO"}
                    </span>
                  </div>
                  <div className="p-4">
                    <div className="flex justify-between gap-2">
                      <h3 className="truncate font-bold group-hover:text-primary">
                        {item.name}
                      </h3>
                      <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {CATEGORY_LABELS[item.category] || item.category} ·{" "}
                      {item.city}
                      {item.state ? `/${item.state}` : ""}
                    </p>
                    <div className="mt-3 flex flex-wrap gap-3 text-xs text-muted-foreground">
                      {item.rating > 0 && (
                        <span className="flex items-center gap-1 font-semibold text-amber-600">
                          <Star className="h-3.5 w-3.5 fill-current" />
                          {item.rating.toFixed(1)}
                        </span>
                      )}
                      {item.deliveryTime && (
                        <span className="flex items-center gap-1">
                          <Clock3 className="h-3.5 w-3.5" />
                          {item.deliveryTime}
                        </span>
                      )}
                      {distance != null && (
                        <span className="flex items-center gap-1">
                          <MapPin className="h-3.5 w-3.5" />
                          {distance.toFixed(1)} km
                        </span>
                      )}
                    </div>
                  </div>
                </Link>
              ))}
            </div>
          ) : (
            <div className="rounded-3xl border border-dashed bg-card px-6 py-14 text-center">
              <Store className="mx-auto h-10 w-10 text-muted-foreground" />
              <h3 className="mt-3 font-bold">Nenhuma loja encontrada</h3>
              <p className="mt-1 text-sm text-muted-foreground">
                Tente outra cidade, categoria ou busca.
              </p>
              <button
                onClick={() => {
                  setSearch("");
                  setCategory(null);
                  setCity("");
                  setLocation(null);
                }}
                className="mt-4 text-sm font-semibold text-primary"
              >
                Limpar filtros
              </button>
            </div>
          )}
        </section>
        <section id="ofertas" className="scroll-mt-24 border-y bg-card">
          <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6">
            <div className="mb-5 flex items-end justify-between">
              <div>
                <p className="text-xs font-bold uppercase tracking-widest text-primary">
                  Destaques
                </p>
                <h2 className="mt-1 font-display text-2xl font-bold">
                  Produtos para descobrir
                </h2>
              </div>
              <Link to="/login" className="text-sm font-semibold text-primary">
                Entrar para comprar
              </Link>
            </div>
            {visibleProducts.length ? (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                {visibleProducts.map((p) => {
                  const store = companies.find((c) => c.id === p.company_id);
                  return (
                    <Link
                      key={p.id}
                      to={loginFor(`/store/${p.company_id}?product=${p.id}`)}
                      className="group overflow-hidden rounded-2xl border bg-background transition hover:border-primary/40 hover:shadow-md"
                    >
                      <div className="aspect-square overflow-hidden bg-muted">
                        {p.image || p.image_url ? (
                          <img
                            src={p.image || p.image_url || ""}
                            alt={p.name}
                            loading="lazy"
                            decoding="async"
                            className="h-full w-full object-contain transition group-hover:scale-105"
                          />
                        ) : (
                          <div className="flex h-full items-center justify-center text-4xl">
                            🛍️
                          </div>
                        )}
                      </div>
                      <div className="p-3">
                        <p className="line-clamp-2 min-h-10 text-sm font-medium">
                          {p.name}
                        </p>
                        <p className="mt-2 font-extrabold text-primary">
                          {money(p.price)}
                        </p>
                        <p className="mt-1 truncate text-[11px] text-muted-foreground">
                          {store?.name || "Cidade Express"}
                        </p>
                      </div>
                    </Link>
                  );
                })}
              </div>
            ) : (
              <div className="rounded-2xl bg-muted/50 p-8 text-center text-sm text-muted-foreground">
                Os produtos das lojas selecionadas aparecerão aqui.
              </div>
            )}
          </div>
        </section>
        <section className="mx-auto max-w-7xl px-4 py-10 sm:px-6">
          <div className="grid overflow-hidden rounded-3xl bg-slate-950 text-white lg:grid-cols-[1.2fr_0.8fr]">
            <div className="p-8 sm:p-12">
              <p className="text-xs font-bold uppercase tracking-[0.2em] text-amber-400">
                Aplicativo Cidade Express
              </p>
              <h2 className="mt-3 font-display text-3xl font-bold sm:text-4xl">
                Sua cidade no bolso.
              </h2>
              <p className="mt-3 max-w-xl text-sm leading-6 text-slate-300">
                Baixe agora o aplicativo Cidade Express para Android. A versão
                para iPhone estará disponível em breve.
              </p>
              <div className="mt-7 flex flex-wrap gap-3">
                <a
                  href="https://play.google.com/store/apps/details?id=cidade.express"
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="Baixar Cidade Express no Google Play"
                  className="flex items-center gap-3 rounded-xl border border-white/20 bg-white px-4 py-3 text-left text-slate-950 transition hover:bg-amber-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-950"
                >
                  <Play className="h-7 w-7 fill-current" />
                  <span>
                    <small className="block text-[10px] uppercase text-slate-600">
                      Baixe agora no
                    </small>
                    <strong>Google Play</strong>
                  </span>
                </a>
                <button
                  disabled
                  className="flex items-center gap-3 rounded-xl border border-white/15 bg-white/10 px-4 py-3 text-left opacity-75"
                >
                  <Apple className="h-7 w-7 fill-white" />
                  <span>
                    <small className="block text-[10px] uppercase text-slate-300">
                      Em breve na
                    </small>
                    <strong>App Store</strong>
                  </span>
                </button>
              </div>
            </div>
            <div className="flex items-center justify-center bg-gradient-to-br from-amber-400 to-orange-600 p-10">
              <div className="w-56 rounded-[2.5rem] border-8 border-slate-900 bg-white p-4 shadow-2xl">
                <div className="mx-auto h-1.5 w-16 rounded-full bg-slate-900" />
                <div className="mt-7 text-center text-slate-900">
                  <ShoppingBag className="mx-auto h-12 w-12 text-orange-500" />
                  <p className="mt-3 font-display text-xl font-extrabold">
                    Cidade Express
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    Lojas, ofertas e entregas locais
                  </p>
                </div>
              </div>
            </div>
          </div>
        </section>
        <section className="border-t bg-card">
          <div className="mx-auto grid max-w-7xl gap-6 px-4 py-9 sm:grid-cols-3 sm:px-6">
            {[
              [
                PackageCheck,
                "Compre local",
                "Fortaleça lojas e profissionais da sua cidade.",
              ],
              [
                Truck,
                "Entrega acompanhada",
                "Veja cada etapa do pedido em um único lugar.",
              ],
              [
                ShieldCheck,
                "Ações protegidas",
                "Comprar, anunciar e administrar exigem uma conta.",
              ],
            ].map(([Icon, title, text]) => (
              <div key={String(title)} className="flex gap-3">
                <Icon className="h-6 w-6 shrink-0 text-primary" />
                <div>
                  <h3 className="font-bold">{String(title)}</h3>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {String(text)}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </section>
      </main>
      <footer className="bg-slate-950 text-slate-300">
        <div className="mx-auto grid max-w-7xl gap-8 px-4 py-10 sm:grid-cols-4 sm:px-6">
          <div className="sm:col-span-2">
            <Logo />
            <p className="mt-3 max-w-md text-sm leading-6 text-slate-400">
              O marketplace que aproxima pessoas, lojas, serviços e entregadores
              dentro da própria cidade.
            </p>
            <div
              className="mt-5 flex flex-wrap items-center gap-3"
              aria-label="Redes sociais e atendimento Cidade Express"
            >
              <a
                href="https://www.instagram.com/cidadeexpressapp/"
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Cidade Express no Instagram"
                className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-white/20 text-white transition hover:border-orange-400 hover:bg-orange-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-400"
              >
                <Instagram className="h-5 w-5" />
              </a>
              <a
                href="https://www.facebook.com/cidadeexpress"
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Cidade Express no Facebook"
                className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-white/20 text-white transition hover:border-orange-400 hover:bg-orange-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-400"
              >
                <Facebook className="h-5 w-5" />
              </a>
              <a
                href="https://wa.me/5516991799438"
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Falar com o Cidade Express pelo WhatsApp"
                className="inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-emerald-500/50 bg-emerald-600 px-4 text-sm font-semibold text-white transition hover:bg-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
              >
                <MessageCircle className="h-5 w-5" /> Fale no WhatsApp
              </a>
            </div>
          </div>
          <div>
            <p className="font-bold text-white">Comece agora</p>
            <div className="mt-3 space-y-2 text-sm">
              <Link
                className="block hover:text-white"
                to="/register?type=client"
              >
                Criar conta
              </Link>
              <Link
                className="block hover:text-white"
                to="/register?type=company"
              >
                Cadastrar empresa
              </Link>
              <Link
                className="block hover:text-white"
                to="/register?type=courier"
              >
                Ser entregador
              </Link>
            </div>
          </div>
          <div>
            <p className="font-bold text-white">Informações</p>
            <div className="mt-3 space-y-2 text-sm">
              <Link className="block hover:text-white" to="/termos">
                Termos de uso
              </Link>
              <Link className="block hover:text-white" to="/privacidade">
                Privacidade
              </Link>
              <button
                onClick={openCookiePreferences}
                className="block hover:text-white"
              >
                Preferências de cookies
              </button>
            </div>
          </div>
        </div>
        <div className="border-t border-white/10 px-4 py-5 text-center text-xs text-slate-500">
          © {new Date().getFullYear()} Cidade Express. Todos os direitos
          reservados.
        </div>
      </footer>
    </div>
  );
}
