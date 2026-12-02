import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/lib/auth-context';
import { Button } from '@/components/ui/button';

const reactions = [
  { symbol: '😍', label: 'Adorei' },
  { symbol: '🔥', label: 'Em alta' },
  { symbol: '👏', label: 'Parabéns' },
  { symbol: '😋', label: 'Delícia' },
];

type Engagement = { liked: boolean; reaction: string | null };
type Action = 'view' | 'like' | 'reaction' | 'reply';

function interact(storyId: string, action: Action, value: string | null = null) {
  return (supabase as any).rpc('ce_story_interact', {
    p_story_id: storyId,
    p_action: action,
    p_value: value,
  });
}

export function StoryInteractions({ storyId }: { storyId: string }) {
  const { user } = useAuth();
  const [state, setState] = useState<Engagement>({ liked: false, reaction: null });
  const [ready, setReady] = useState(false);
  const [pending, setPending] = useState(false);
  const [reply, setReply] = useState('');

  useEffect(() => {
    let active = true;
    setReady(false);
    if (user?.id) {
      void interact(storyId, 'view').then(({ data, error }: { data: Engagement; error: unknown }) => {
        if (active && !error) {
          setState(data);
          setReady(true);
        }
      });
    }
    return () => { active = false; };
  }, [storyId, user?.id]);

  async function update(action: Action, value: string | null) {
    if (pending || !ready) return;
    setPending(true);
    try {
      const { data, error } = await interact(storyId, action, value);
      if (error) {
        toast.error(error.message || 'Não foi possível registrar a interação.');
        return;
      }
      setState(data);
      if (action === 'reply') {
        setReply('');
        toast.success('Resposta enviada. Veja a conversa em Mensagens.');
      }
    } catch {
      toast.error('Não foi possível registrar a interação.');
    } finally {
      setPending(false);
    }
  }

  if (!user) return <Link to="/login">Entre para reagir ou responder</Link>;

  return (
    <div className="my-2 space-y-2 rounded-lg bg-background/95 p-2 text-foreground [text-shadow:none]">
      <div className="flex flex-wrap gap-1">
        <Button type="button" size="sm" variant={state.liked ? 'default' : 'outline'}
          aria-pressed={state.liked} disabled={!ready || pending}
          onClick={() => void update('like', String(!state.liked))}>
          {state.liked ? 'Curtido' : 'Curtir'}
        </Button>
        {reactions.map(({ symbol, label }) => (
          <Button key={symbol} type="button" size="sm" variant={state.reaction === symbol ? 'default' : 'outline'}
            aria-label={label} aria-pressed={state.reaction === symbol} disabled={!ready || pending}
            onClick={() => void update('reaction', state.reaction === symbol ? null : symbol)}>
            {symbol}
          </Button>
        ))}
      </div>
      <form className="flex gap-2" onSubmit={event => {
        event.preventDefault();
        if (reply.trim()) void update('reply', reply.trim());
      }}>
        <input className="min-w-0 flex-1 rounded border bg-background px-2 text-sm"
          aria-label="Responder à loja" placeholder="Responder à loja" value={reply}
          maxLength={500} disabled={!ready || pending} onChange={event => setReply(event.target.value)} />
        <Button type="submit" size="sm" disabled={!ready || pending || !reply.trim()}>Enviar</Button>
      </form>
    </div>
  );
}
