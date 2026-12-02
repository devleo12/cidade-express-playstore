import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { BookOpen, PlayCircle, Search, ArrowRight, CheckCircle2 } from 'lucide-react';
import { tutorials, type Tutorial, type TutorialRole } from '@/data/tutorials';
import { canViewTutorial, normalizeTutorialSearch } from '@/lib/tutorial-access';
import { useAuth } from '@/lib/auth-context';

const roles: { id: TutorialRole; label: string }[] = [
  { id: 'cliente', label: 'Cliente' }, { id: 'loja', label: 'Loja' }, { id: 'entregador', label: 'Entregador' },
];

export default function TutorialsPage() {
  const { role, user } = useAuth();
  const [params] = useSearchParams();
  const initial: TutorialRole = role === 'company' ? 'loja' : role === 'courier' ? 'entregador' : 'cliente';
  const [category, setCategory] = useState<TutorialRole>(initial);
  const [search, setSearch] = useState(params.get('assunto') || '');
  const [topic, setTopic] = useState('Todos');
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [watched, setWatched] = useState<string[]>([]);
  const [mediaError, setMediaError] = useState(false);
  const playerSection = useRef<HTMLElement>(null);
  const storageKey = `cidade-express:tutorials-seen:${user?.id || 'public'}`;
  useEffect(() => {
    try {
      const value: unknown = JSON.parse(localStorage.getItem(storageKey) || '[]');
      setWatched(Array.isArray(value) ? value.filter((x): x is string => typeof x === 'string') : []);
    } catch { setWatched([]); }
  }, [storageKey]);
  const allowed = useMemo(() => tutorials.filter(t => canViewTutorial(t, role)), [role]);
  const categoryItems = allowed.filter(t => t.role === category).sort((a, b) => Number(b.captureScope === 'authenticated') - Number(a.captureScope === 'authenticated'));
  const topics = [...new Set(categoryItems.map(t => t.topic))];
  const visible = categoryItems.filter(t => (topic === 'Todos' || t.topic === topic) && normalizeTutorialSearch(`${t.title} ${t.description} ${t.topic} ${t.steps.join(' ')}`).includes(normalizeTutorialSearch(search)));
  const selected = allowed.find(t => `${t.role}:${t.id}` === selectedKey);
  const done = categoryItems.filter(t => watched.includes(`${t.role}:${t.id}`)).length;
  const related = selected ? categoryItems.filter(t => t.id !== selected.id && t.topic === selected.topic).slice(0, 3) : [];
  const helpHref = role ? '/support' : '/login?next=%2Fsupport';
  function select(t: Tutorial) {
    setSelectedKey(`${t.role}:${t.id}`); setMediaError(false);
    requestAnimationFrame(() => playerSection.current?.focus());
  }
  function markAsWatched(t: Tutorial) {
    const next = [...new Set([...watched, `${t.role}:${t.id}`])];
    setWatched(next);
    try { localStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* Private browsing may deny storage. */ }
  }
  return <div className="mx-auto max-w-6xl space-y-6 p-4 pb-24 sm:p-8">
    <section className="rounded-3xl gradient-brand p-6 text-white sm:p-9">
      <div className="mb-3 flex items-center gap-2 text-sm"><BookOpen size={18} /> Central de ajuda</div>
      <h1 className="text-3xl font-bold sm:text-4xl">Aprenda a usar o Cidade Express</h1>
      <p className="mt-3 max-w-2xl">Comece pelos vídeos de navegação com telas reais e descubra onde acessar cada função.</p>
      <p className="mt-4 text-sm">Cada material informa se é captura real, guia ilustrativo ou passo a passo escrito.</p>
    </section>
    {!role && <p className="rounded-xl border p-4 text-sm">Você está vendo os materiais introdutórios públicos. <Link to="/login?next=%2Ftutoriais" className="text-primary underline">Entre na sua conta</Link> para consultar os guias do seu perfil.</p>}
    <div className="flex flex-wrap gap-2" aria-label="Tipo de usuário">
      {roles.filter(r => allowed.some(t => t.role === r.id)).map(r => <button key={r.id} type="button" aria-pressed={category === r.id} onClick={() => { setCategory(r.id); setTopic('Todos'); setSelectedKey(null); }} className={`rounded-full px-4 py-2 text-sm font-semibold ${category === r.id ? 'bg-primary text-primary-foreground' : 'border bg-card'}`}>{r.label}</button>)}
    </div>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h2 className="text-xl font-semibold">{roles.find(r => r.id === category)?.label}</h2><p className="text-sm text-muted-foreground" aria-live="polite">{done} de {categoryItems.length} materiais concluídos neste dispositivo</p></div>
      <label className="flex w-full items-center gap-2 rounded-xl border bg-card px-3 py-2 sm:w-80"><Search size={18}/><input aria-label="Pesquisar tutoriais" value={search} onChange={e => setSearch(e.target.value)} className="w-full bg-transparent text-sm" placeholder="Buscar por título ou funcionalidade"/></label>
      <label className="text-sm">Categoria <select aria-label="Filtrar categoria" className="rounded-lg border bg-background p-2" value={topic} onChange={e => setTopic(e.target.value)}><option>Todos</option>{topics.map(value => <option key={value}>{value}</option>)}</select></label>
    </div>
    {selected && <section ref={playerSection} tabIndex={-1} className="space-y-4 rounded-2xl border bg-card p-4 sm:p-6" aria-label={`Tutorial: ${selected.title}`}>
      <div className="flex flex-wrap justify-between gap-3"><div><h3 className="text-xl font-bold">{selected.title}</h3><p className="text-sm text-muted-foreground">{selected.description}</p></div><button type="button" className="text-sm underline" onClick={() => setSelectedKey(null)}>Fechar tutorial</button></div>
      {selected.blockedReason && <p role="status" className="rounded-xl border p-3 text-sm">{selected.blockedReason}</p>}
      {selected.video && <video key={selected.video} className="aspect-video w-full rounded-xl bg-slate-950" controls playsInline preload="none" poster={selected.poster} src={selected.video} onError={() => setMediaError(true)} onEnded={() => markAsWatched(selected)} aria-label={selected.title}>
        {selected.captions && <track kind="captions" src={selected.captions} srcLang="pt-BR" label="Português brasileiro" default/>}Seu navegador não oferece suporte ao vídeo.
      </video>}
      {mediaError && <p role="alert" className="text-sm">O vídeo não carregou. Confira sua conexão e utilize as instruções abaixo.</p>}
      <p className="text-xs text-muted-foreground">{selected.kind === 'illustration' ? 'Guia ilustrativo herdado, sem áudio. Não é uma gravação do sistema.' : selected.kind === 'capture' ? (selected.captureScope === 'authenticated' ? 'Sequência de capturas reais em contas autenticadas. Apresentação de navegação, sem áudio e sem operações financeiras.' : 'Montagem de capturas reais da interface pública. Não demonstra operações autenticadas.') : 'Passo a passo escrito. Vídeo real pendente.'}</p>
      <ol className="list-decimal space-y-3 pl-6 text-sm">{selected.steps.map((step,i) => <li key={i}>{step}</li>)}</ol>
      <div className="flex flex-wrap gap-3"><button type="button" className="rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground" onClick={() => markAsWatched(selected)}>{watched.includes(`${selected.role}:${selected.id}`) ? 'Concluído' : 'Marcar como concluído'}</button>{role && !selected.blockedReason && (role === 'admin' || selected.role === initial) && <Link to={selected.href} className="inline-flex items-center gap-1 rounded-xl border px-4 py-2 text-sm">Abrir funcionalidade <ArrowRight size={15}/></Link>}<Link to={helpHref} className="rounded-xl border px-4 py-2 text-sm">Não consegui, preciso de ajuda</Link></div>
      {!!related.length && <div><h4 className="font-semibold">Continue aprendendo</h4><div className="mt-2 flex flex-wrap gap-3">{related.map(t => <button key={t.id} onClick={() => select(t)} className="text-sm text-primary underline">{t.title}</button>)}</div></div>}
    </section>}
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{visible.map(t => <button key={`${t.role}:${t.id}`} type="button" onClick={() => select(t)} className="overflow-hidden rounded-2xl border bg-card text-left transition hover:border-primary/50 hover:shadow-md">
      {t.poster ? <img src={t.poster} alt="" loading="lazy" width="640" height="360" className="aspect-video w-full object-cover"/> : <div className="flex aspect-video items-center justify-center bg-primary/10"><BookOpen className="h-12 w-12 text-primary"/></div>}
      <div className="p-5"><div className="mb-3 flex items-center justify-between text-xs text-muted-foreground"><span>{t.topic} · {t.kind === 'illustration' ? 'Ilustrativo' : t.kind === 'capture' ? 'Capturas reais' : 'Guia escrito'}</span>{watched.includes(`${t.role}:${t.id}`) && <CheckCircle2 aria-label="Concluído" size={18}/>}</div><h3 className="font-semibold">{t.title}</h3><p className="mt-2 text-sm text-muted-foreground">{t.description}</p><span className="mt-4 inline-flex items-center gap-2 text-sm font-medium text-primary"><PlayCircle size={18}/>{t.video ? 'Abrir tutorial' : 'Ler passo a passo'}</span></div>
    </button>)}</div>
    {visible.length === 0 && <p role="status" className="rounded-xl border p-6">Nenhum tutorial encontrado. Experimente outra busca ou categoria.</p>}
    <p className="rounded-xl border p-4 text-sm">Precisa de ajuda? <Link to={helpHref} className="font-semibold text-primary underline">Fale com o suporte</Link>. Nunca envie senhas ou códigos de autenticação.</p>
  </div>;
}
